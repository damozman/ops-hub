"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireAppUser } from "@/server/auth/session";
import { createSupabaseServerClient } from "@/server/db/server-client";
import { getOrgBySlug, hasPerm } from "@/server/permissions";
import { fail, ok, str, type ActionState } from "@/server/crm/action-utils";
import { storeJobScreenshot } from "@/server/gbp/files";
import { DIRECTORIES, toProfileInput } from "@/server/gbp/queries";
import { RUBRIC_VERSION, scoreGbp, severityFor, type CitationInput } from "@/server/gbp/score";
import type { Json } from "@/types/db";

// Manual Google profile audit (Slim 3). Every write uses the signed-in user's client, so RLS and the
// "answers freeze after delivery" trigger apply; only the screenshot upload uses the service role, after the checks.

const uuid = z.uuid();
const OPEN_STAGES = ["intake", "audit", "drafts"];

async function jobCtx(formData: FormData) {
  const session = await requireAppUser();
  const org = await getOrgBySlug(str(formData.get("org")));
  const allowed = await hasPerm(org.id, "jobs.write");
  const supabase = await createSupabaseServerClient();
  const jobId = str(formData.get("job_id"));
  const { data: job } = uuid.safeParse(jobId).success
    ? await supabase
        .from("jobs")
        .select("id, org_id, brand_id, offer, stage, client_accounts(data_sensitivity)")
        .eq("id", jobId)
        .eq("org_id", org.id)
        .maybeSingle()
    : { data: null };
  return { session, org, allowed, supabase, job };
}

function refresh(slug: string) {
  revalidatePath(`/${slug}`, "layout");
}

/** "" = not checked (null); "none" = an empty list; otherwise one item per line or comma. */
function list(v: FormDataEntryValue | null): string[] | null {
  const s = str(v).trim();
  if (!s) return null;
  if (/^none$/i.test(s)) return [];
  return s
    .split(/[\n,]/)
    .map((x) => x.trim())
    .filter(Boolean)
    .slice(0, 50)
    .map((x) => x.slice(0, 120));
}
function num(v: FormDataEntryValue | null, min: number, max: number, decimals = false): number | null | "bad" {
  const s = str(v).trim();
  if (!s) return null;
  const n = Number(s);
  if (!Number.isFinite(n) || n < min || n > max || (!decimals && !Number.isInteger(n))) return "bad";
  return n;
}
function date(v: FormDataEntryValue | null): string | null {
  const s = str(v);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
}
function text(v: FormDataEntryValue | null, max: number): string | null {
  const s = str(v).trim();
  return s ? s.slice(0, max) : null;
}

export async function saveProfile(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { org, allowed, supabase, job } = await jobCtx(formData);
  if (!allowed) return fail("Your role can't edit audits.");
  if (!job || job.offer !== "B") return fail("Job not found.");
  if (!OPEN_STAGES.includes(job.stage)) return fail("The audit is frozen once the job moves to review.");
  const position = Number(str(formData.get("position")));
  if (![0, 1, 2, 3].includes(position)) return fail("Bad profile.");

  const nums = {
    photo_count: num(formData.get("photo_count"), 0, 100000),
    review_count: num(formData.get("review_count"), 0, 1000000),
    review_rating: num(formData.get("review_rating"), 0, 5, true),
    reviews_90d: num(formData.get("reviews_90d"), 0, 100000),
    reply_rate_pct: num(formData.get("reply_rate_pct"), 0, 100),
  };
  const bad = Object.entries(nums).find(([, v]) => v === "bad");
  if (bad) return fail(`Check the number in "${bad[0].replace(/_/g, " ")}".`);
  const hours = z.enum(["complete", "partial", "missing", "unknown"]).safeParse(str(formData.get("hours_status")));
  const qa = z.enum(["present", "thin", "none", "unknown"]).safeParse(str(formData.get("qa_status")));
  if (!hours.success || !qa.success) return fail("Pick the hours and Q&A status.");

  const fields = {
    name: text(formData.get("name"), 200),
    profile_url: text(formData.get("profile_url"), 500),
    primary_category: text(formData.get("primary_category"), 120),
    secondary_categories: list(formData.get("secondary_categories")),
    hours_status: hours.data,
    hours_text: text(formData.get("hours_text"), 1000),
    services: list(formData.get("services")),
    // Blank = not checked; the "no description" box records that the profile has none. Typed text always wins.
    description: text(formData.get("description"), 5000) ?? (formData.get("description_none") === "on" ? "" : null),
    newest_photo_on: date(formData.get("newest_photo_on")),
    last_post_on: date(formData.get("last_post_on")),
    posts_never: formData.get("posts_never") === "on",
    qa_status: qa.data,
    attributes: list(formData.get("attributes")),
    nap_name: text(formData.get("nap_name"), 200),
    nap_address: text(formData.get("nap_address"), 300),
    nap_phone: text(formData.get("nap_phone"), 40),
    ...(nums as Record<keyof typeof nums, number | null>),
  };
  if (position > 0 && !fields.name) return fail("Give the competitor a name.");

  const { data: existing } = await supabase
    .from("gbp_profiles")
    .select("id")
    .eq("job_id", job.id)
    .eq("position", position)
    .maybeSingle();
  const { error } = existing
    ? await supabase.from("gbp_profiles").update(fields).eq("id", existing.id)
    : await supabase
        .from("gbp_profiles")
        .insert({ ...fields, org_id: org.id, brand_id: job.brand_id, job_id: job.id, position });
  if (error)
    return fail(error.code === "42501" ? (error.message ?? "Not allowed.") : "Could not save. Nothing was changed.");
  refresh(org.slug);
  return ok(position === 0 ? "Client profile saved." : `Competitor ${position} saved.`);
}

export async function removeCompetitor(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { org, allowed, supabase, job } = await jobCtx(formData);
  if (!allowed) return fail("Your role can't edit audits.");
  if (!job || job.offer !== "B") return fail("Job not found.");
  if (!OPEN_STAGES.includes(job.stage)) return fail("The audit is frozen once the job moves to review.");
  const position = Number(str(formData.get("position")));
  if (![1, 2, 3].includes(position)) return fail("Bad competitor.");
  const { error } = await supabase.from("gbp_profiles").delete().eq("job_id", job.id).eq("position", position);
  if (error) return fail(error.message ?? "Could not remove it.");
  refresh(org.slug);
  return ok("Competitor removed.");
}

export async function saveCitations(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { org, allowed, supabase, job } = await jobCtx(formData);
  if (!allowed) return fail("Your role can't edit audits.");
  if (!job || job.offer !== "B") return fail("Job not found.");
  if (!OPEN_STAGES.includes(job.stage)) return fail("The audit is frozen once the job moves to review.");
  const { data: rows } = await supabase.from("gbp_citations").select("id, directory").eq("job_id", job.id);
  for (const dir of DIRECTORIES) {
    const status = z.enum(["match", "mismatch", "missing", "unknown"]).safeParse(str(formData.get(`status_${dir}`)));
    if (!status.success) continue;
    const fields = {
      status: status.data,
      url: text(formData.get(`url_${dir}`), 500),
      note: text(formData.get(`note_${dir}`), 500),
      other_name: dir === "other" ? text(formData.get("other_name"), 80) : null,
    };
    const existing = rows?.find((r) => r.directory === dir);
    const { error } = existing
      ? await supabase.from("gbp_citations").update(fields).eq("id", existing.id)
      : await supabase
          .from("gbp_citations")
          .insert({ ...fields, org_id: org.id, brand_id: job.brand_id, job_id: job.id, directory: dir });
    if (error) return fail(error.message ?? "Could not save the directories.");
  }
  refresh(org.slug);
  return ok("Directories saved.");
}

export async function uploadScreenshot(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { session, org, allowed, job } = await jobCtx(formData);
  if (!allowed) return fail("Your role can't add screenshots.");
  if (!job || job.offer !== "B") return fail("Job not found.");
  if (!OPEN_STAGES.includes(job.stage)) return fail("The audit is frozen once the job moves to review.");
  const file = formData.get("file");
  if (!(file instanceof File)) return fail("Pick an image.");
  const res = await storeJobScreenshot({
    orgId: org.id,
    brandId: job.brand_id,
    jobId: job.id,
    userId: session.userId,
    sensitivity: job.client_accounts?.data_sensitivity === "client_confidential" ? "client_confidential" : "internal",
    purpose: "audit_screenshot",
    caption: text(formData.get("caption"), 200),
    file,
  });
  if ("error" in res) return fail(res.error);
  refresh(org.slug);
  return ok("Screenshot added.");
}

export async function addSpotCheck(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { session, org, allowed, supabase, job } = await jobCtx(formData);
  if (!allowed) return fail("Your role can't edit audits.");
  if (!job || job.offer !== "B") return fail("Job not found.");
  if (!OPEN_STAGES.includes(job.stage)) return fail("The audit is frozen once the job moves to review.");
  const engine = z
    .enum(["chatgpt", "gemini", "perplexity", "grok", "copilot", "other"])
    .safeParse(str(formData.get("engine")));
  const query = text(formData.get("query"), 500);
  const mentioned = str(formData.get("mentioned"));
  if (!engine.success || !query || !["yes", "no"].includes(mentioned))
    return fail("Pick the AI tool, type the question, and say whether the business was mentioned.");
  const position = num(formData.get("position"), 1, 100);
  if (position === "bad") return fail("Position is a whole number from 1, or leave it blank.");

  let screenshotId: string | null = null;
  const file = formData.get("file");
  if (file instanceof File && file.size > 0) {
    const res = await storeJobScreenshot({
      orgId: org.id,
      brandId: job.brand_id,
      jobId: job.id,
      userId: session.userId,
      sensitivity: job.client_accounts?.data_sensitivity === "client_confidential" ? "client_confidential" : "internal",
      purpose: "spot_check",
      caption: `Spot check: ${query.slice(0, 150)}`,
      file,
    });
    if ("error" in res) return fail(res.error);
    screenshotId = res.fileId;
  }
  const { error } = await supabase.from("ai_visibility_checks").insert({
    org_id: org.id,
    brand_id: job.brand_id,
    job_id: job.id,
    engine: engine.data,
    query,
    answer: text(formData.get("answer"), 10000),
    mentioned: mentioned === "yes",
    position,
    screenshot_file_id: screenshotId,
  });
  if (error) return fail(error.message ?? "Could not save the spot check.");
  refresh(org.slug);
  return ok("Spot check saved.");
}

export async function deleteSpotCheck(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { org, allowed, supabase, job } = await jobCtx(formData);
  if (!allowed) return fail("Your role can't edit audits.");
  if (!job || job.offer !== "B") return fail("Job not found.");
  if (!OPEN_STAGES.includes(job.stage)) return fail("The audit is frozen once the job moves to review.");
  const id = str(formData.get("check_id"));
  if (!uuid.safeParse(id).success) return fail("Bad id.");
  const { error } = await supabase.from("ai_visibility_checks").delete().eq("id", id).eq("job_id", job.id);
  if (error) return fail(error.message ?? "Could not remove it.");
  refresh(org.slug);
  return ok("Removed.");
}

/**
 * Scores the answers with the published rubric and writes a finished audit (rules_version gbp-manual-v1) plus one
 * finding per yellow or red item, so the Draft step's "Send to review" (G2) can pass.
 */
export async function scoreAudit(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { org, allowed, supabase, job } = await jobCtx(formData);
  if (!allowed) return fail("Your role can't run audits.");
  if (!job || job.offer !== "B") return fail("Job not found.");
  if (!OPEN_STAGES.includes(job.stage)) return fail("The audit is frozen once the job moves to review.");
  const [{ data: profiles }, { data: citations }] = await Promise.all([
    supabase.from("gbp_profiles").select("*").eq("job_id", job.id).order("position"),
    supabase.from("gbp_citations").select("directory, status, other_name").eq("job_id", job.id),
  ]);
  const clientRow = profiles?.find((p) => p.position === 0);
  if (!clientRow) return fail("Fill in and save the client's profile first.");
  const client = toProfileInput(clientRow);
  const competitors = (profiles ?? []).filter((p) => p.position > 0).map(toProfileInput);
  const cits = (citations ?? []) as CitationInput[];
  const asOf = new Date();
  const result = scoreGbp({ client, competitors, citations: cits, asOf });
  const summary = {
    ...result,
    as_of: asOf.toISOString().slice(0, 10),
    snapshot: { client, competitors, citations: cits },
  };

  const { data: audit, error } = await supabase
    .from("audits")
    .insert({
      org_id: org.id,
      brand_id: job.brand_id,
      job_id: job.id,
      engine: "manual",
      rules_version: RUBRIC_VERSION,
      summary: summary as unknown as { [key: string]: Json },
    })
    .select("id")
    .single();
  if (error || !audit) return fail("Could not record the audit.");
  if (result.fixes.length) {
    const { error: fErr } = await supabase.from("audit_findings").insert(
      result.fixes.map((f) => ({
        org_id: org.id,
        brand_id: job.brand_id,
        audit_id: audit.id,
        rule_key: f.key,
        severity: severityFor(f.color),
        field: f.area,
        message: f.message,
      })),
    );
    if (fErr) return fail("Could not record the findings.");
  }
  const { error: finErr } = await supabase
    .from("audits")
    .update({ status: "finished", score: result.score })
    .eq("id", audit.id);
  if (finErr) return fail("Could not finish the audit.");
  refresh(org.slug);
  return ok(`Scored ${result.score}/100.`);
}
