"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireAppUser } from "@/server/auth/session";
import { createSupabaseServerClient } from "@/server/db/server-client";
import { createSvcWorkerClient } from "@/server/db/worker-client";
import { getOrgBySlug, hasPerm } from "@/server/permissions";
import { fail, ok, optStr, str, type ActionState } from "@/server/crm/action-utils";
import { serverEnv } from "@/server/config/env";
import { buildJobData, renderMessages } from "@/server/ai/context";
import { gatewayProvider } from "@/server/ai/gateway";
import { aiSettings, listPrompts, workerConnected } from "@/server/ai/queries";
import { requestAiDraft } from "@/server/ai/request";
import { decideRoute } from "@/server/ai/routing";
import { isAiDraftKind } from "@/server/ai/templates";
import { runChecksForVersion } from "@/server/checks/run";
import { jobTypeLabel } from "@/lib/job-steps";
import type { Json } from "@/types/db";

// "Draft with AI": the prompt is built here from this job only, then queued for the local worker (default) or,
// only when allowed, sent to the cloud fallback. The result is always a draft version that goes through the
// checks and needs a human approval like any other.

const uuid = z.uuid();
const idOf = (fd: FormData, name: string) => {
  const v = str(fd.get(name));
  return uuid.safeParse(v).success ? v : null;
};

export async function draftWithAi(_prev: ActionState, formData: FormData): Promise<ActionState> {
  await requireAppUser();
  const org = await getOrgBySlug(str(formData.get("org")));
  if (!(await hasPerm(org.id, "drafts.write"))) return fail("Your role can't write drafts.");
  const supabase = await createSupabaseServerClient();
  const jobId = idOf(formData, "job_id");
  const templateKey = str(formData.get("template"));
  if (!jobId) return fail("Bad job id.");

  const prompts = await listPrompts();
  const prompt = prompts.find((p) => p.key === templateKey);
  if (!prompt?.latest || !isAiDraftKind(prompt.draft_kind)) return fail("Pick a saved prompt.");
  const kind = prompt.draft_kind;

  const { data: job } = await supabase
    .from("jobs")
    .select("id, org_id, brand_id, title, offer, stage, client_accounts(ai_policy, companies(name))")
    .eq("id", jobId)
    .eq("org_id", org.id)
    .maybeSingle();
  if (!job) return fail("Job not found.");
  if (["delivered", "upkeep", "closed", "cancelled"].includes(job.stage)) return fail("This job's drafts are frozen.");

  // Route first, so nothing is created when the AI can't run.
  const env = serverEnv();
  const gateway =
    env.AI_GATEWAY_API_KEY && env.AI_GATEWAY_MODEL
      ? gatewayProvider({
          apiKey: env.AI_GATEWAY_API_KEY,
          model: env.AI_GATEWAY_MODEL,
          baseUrl: env.AI_GATEWAY_BASE_URL,
        })
      : null;
  const settings = await aiSettings(org.id);
  const route = {
    aiPolicy: (job.client_accounts?.ai_policy === "local_only" ? "local_only" : "default") as "local_only" | "default",
    useLocalAi: settings.useLocalAi,
    workerConnected: await workerConnected(org.id),
    cloudFallback: settings.cloudFallback,
  };
  const decided = decideRoute({ ...route, gatewayConfigured: gateway !== null });
  if ("error" in decided) return fail(decided.error);

  // The draft: an existing one (redraft) or a new one of the prompt's type.
  let draftId = idOf(formData, "draft_id");
  const createdHere = !draftId;
  let itemId = idOf(formData, "job_item_id");
  let currentContent: Json | null = null;
  if (draftId) {
    const { data: d } = await supabase
      .from("drafts")
      .select("id, kind, job_item_id, draft_versions!drafts_current_version_fk(content)")
      .eq("id", draftId)
      .eq("job_id", jobId)
      .maybeSingle();
    if (!d) return fail("Draft not found.");
    if (d.kind !== kind) return fail("That prompt is for a different type of draft.");
    itemId = d.job_item_id;
    currentContent = (d.draft_versions as { content: Json } | null)?.content ?? null;
  }

  const [{ data: item }, { data: audit }] = await Promise.all([
    itemId
      ? supabase
          .from("job_items")
          .select("title, marketplace, source_data")
          .eq("id", itemId)
          .eq("job_id", jobId)
          .maybeSingle()
      : supabase
          .from("job_items")
          .select("title, marketplace, source_data")
          .eq("job_id", jobId)
          .eq("kind", kind === "listing" ? "listing" : "location")
          .order("created_at")
          .limit(1)
          .maybeSingle(),
    supabase
      .from("audits")
      .select("audit_findings(message, field)")
      .eq("job_id", jobId)
      .eq("status", "finished")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);

  const data = buildJobData({
    kind,
    jobTitle: job.title,
    jobType: jobTypeLabel(job.offer),
    businessName: job.client_accounts?.companies?.name ?? null,
    item: item ?? null,
    findings: (audit?.audit_findings ?? []).map((f) => (f.field ? `${f.field}: ${f.message}` : f.message)),
    currentDraft: currentContent,
    notes: str(formData.get("notes")).slice(0, 2000),
    review:
      kind === "review_reply"
        ? { firstName: optStr(formData.get("reviewer_first_name")), text: str(formData.get("review_text")) }
        : undefined,
  });
  if (kind === "review_reply" && !str(formData.get("review_text")).trim()) return fail("Paste the review to reply to.");
  const messages = renderMessages(prompt.latest, data);

  if (!draftId) {
    const { data: created, error } = await supabase
      .from("drafts")
      .insert({
        org_id: org.id,
        brand_id: job.brand_id,
        job_id: jobId,
        kind,
        title: optStr(formData.get("draft_title")) ?? `${prompt.title} (AI)`,
        job_item_id: kind === "listing" ? itemId : null,
      })
      .select("id")
      .single();
    if (error || !created) return fail(error?.message ?? "Could not create the draft.");
    draftId = created.id;
  }

  const brandName = (await supabase.from("brands").select("name").eq("id", job.brand_id).maybeSingle()).data?.name;
  const outcome = await requestAiDraft(route, kind, messages, {
    enqueue: async (target, input) => {
      const { data: taskId, error } = await supabase.rpc("ai_enqueue", {
        p_draft: draftId!,
        p_prompt_version: prompt.latest!.id,
        p_target: target,
        p_input: input as unknown as Json,
      });
      return error || !taskId
        ? { error: error?.message ?? "Could not queue the AI draft." }
        : { taskId: taskId as string };
    },
    cloud: gateway,
    completeCloud: async (taskId, r) => {
      const { data: versionId, error } = await createSvcWorkerClient().rpc("ai_cloud_complete", {
        p_task: taskId,
        p_model: r.model,
        p_status: r.status,
        p_content: (r.content ?? null) as Json,
        p_questions: r.questions,
        p_error: r.error ?? "",
        p_latency_ms: r.latencyMs,
        p_input_tokens: r.inputTokens,
        p_output_tokens: r.outputTokens,
      });
      return error ? { error: error.message } : { versionId: (versionId as string | null) ?? null };
    },
    runChecks: async (versionId) => {
      await runChecksForVersion(versionId, { brandName });
    },
    // A refused request shouldn't leave an empty draft behind (Jack's review of PR #8).
    discardDraft: createdHere
      ? async () => {
          await supabase.rpc("ai_discard_empty_draft", { p_draft: draftId! });
        }
      : undefined,
  });

  revalidatePath(`/${org.slug}`, "layout");
  if (outcome.kind === "error") return fail(outcome.message);
  if (outcome.kind === "queued") return ok("Queued. Waiting for your local AI…", draftId!);
  return ok("Cloud AI wrote a draft. Checks ran.", draftId!);
}

export async function cancelAiTask(_prev: ActionState, formData: FormData): Promise<ActionState> {
  await requireAppUser();
  const org = await getOrgBySlug(str(formData.get("org")));
  if (!(await hasPerm(org.id, "drafts.write"))) return fail("Your role can't change drafts.");
  const taskId = idOf(formData, "task_id");
  if (!taskId) return fail("Bad task id.");
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("ai_cancel_task", { p_task: taskId });
  if (error) return fail(error.message);
  revalidatePath(`/${org.slug}`, "layout");
  return ok("Cancelled.");
}
