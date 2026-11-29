import "server-only";
import { createSupabaseServerClient } from "@/server/db/server-client";
import { signedUrls } from "./files";
import { type CitationInput, type GbpProfileInput, type GbpScore } from "./score";

// Reads for the Google profile audit, through the user's own client (RLS decides what is visible).

export const DIRECTORIES = ["google", "apple", "bing", "yelp", "facebook", "bbb", "other"] as const;

export type AuditSummary = GbpScore & {
  as_of: string;
  snapshot?: { client: GbpProfileInput; competitors: GbpProfileInput[]; citations: CitationInput[] };
};

export async function getGbpAudit(jobId: string) {
  const supabase = await createSupabaseServerClient();
  const [profiles, citations, checks, files, audits] = await Promise.all([
    supabase.from("gbp_profiles").select("*").eq("job_id", jobId).order("position"),
    supabase.from("gbp_citations").select("*").eq("job_id", jobId),
    supabase.from("ai_visibility_checks").select("*").eq("job_id", jobId).order("checked_at", { ascending: false }),
    supabase
      .from("job_files")
      .select("id, purpose, caption, created_at, file_id, files(path, mime, size)")
      .eq("job_id", jobId)
      .order("created_at", { ascending: false }),
    supabase
      .from("audits")
      .select("id, score, summary, rules_version, finished_at")
      .eq("job_id", jobId)
      .eq("status", "finished")
      .order("created_at", { ascending: false })
      .limit(1),
  ]);
  const fileRows = files.data ?? [];
  const urls = await signedUrls(fileRows.map((f) => f.files?.path).filter((p): p is string => !!p));
  const latest = audits.data?.[0];
  return {
    profiles: profiles.data ?? [],
    citations: citations.data ?? [],
    spotChecks: checks.data ?? [],
    files: fileRows.map((f) => ({ ...f, url: f.files?.path ? (urls[f.files.path] ?? null) : null })),
    latest: latest ? { ...latest, summary: latest.summary as unknown as AuditSummary } : null,
  };
}

/** Last month's job and its latest finished Google profile audit, for a re-check. */
export async function getParentAudit(parentJobId: string | null) {
  if (!parentJobId) return null;
  const supabase = await createSupabaseServerClient();
  const [{ data: job }, { data: audit }] = await Promise.all([
    supabase.from("jobs").select("id, title").eq("id", parentJobId).maybeSingle(),
    supabase
      .from("audits")
      .select("score, summary, finished_at")
      .eq("job_id", parentJobId)
      .eq("status", "finished")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);
  if (!job) return null;
  return { job, audit: audit ? { ...audit, summary: audit.summary as unknown as AuditSummary } : null };
}

/** The row in the shape the rubric reads. */
export function toProfileInput(row: {
  position: number;
  name: string | null;
  primary_category: string | null;
  secondary_categories: string[] | null;
  hours_status: string;
  services: string[] | null;
  description: string | null;
  photo_count: number | null;
  newest_photo_on: string | null;
  last_post_on: string | null;
  posts_never: boolean;
  qa_status: string;
  attributes: string[] | null;
  review_count: number | null;
  review_rating: number | null;
  reviews_90d: number | null;
  reply_rate_pct: number | null;
}): GbpProfileInput {
  return {
    position: row.position,
    name: row.name,
    primary_category: row.primary_category,
    secondary_categories: row.secondary_categories,
    hours_status: row.hours_status as GbpProfileInput["hours_status"],
    services: row.services,
    description: row.description,
    photo_count: row.photo_count,
    newest_photo_on: row.newest_photo_on,
    last_post_on: row.last_post_on,
    posts_never: row.posts_never,
    qa_status: row.qa_status as GbpProfileInput["qa_status"],
    attributes: row.attributes,
    review_count: row.review_count,
    review_rating: row.review_rating === null ? null : Number(row.review_rating),
    reviews_90d: row.reviews_90d,
    reply_rate_pct: row.reply_rate_pct,
  };
}

/** Approved Google profile drafts with their text, for "Copy into Google" on the Deliver step. */
export async function listPostables(jobId: string) {
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase
    .from("drafts")
    .select(
      "id, kind, title, status, applied_at, applied_by, draft_versions!drafts_current_version_fk(content, content_hash)",
    )
    .eq("job_id", jobId)
    .eq("in_scope", true)
    .in("kind", ["gbp_description", "gbp_post", "review_reply"])
    .in("status", ["approved", "delivered"])
    .order("created_at");
  return (data ?? []).map((d) => {
    const v = d.draft_versions as { content: Record<string, unknown> } | null;
    return { ...d, body: typeof v?.content?.body === "string" ? (v.content.body as string) : "" };
  });
}
