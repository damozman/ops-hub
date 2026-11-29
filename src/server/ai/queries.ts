import "server-only";
import { createSupabaseServerClient } from "@/server/db/server-client";

// Reads for the AI screens, through the user's own client (RLS decides what is visible).

export const WORKER_FRESH_MS = 90_000;

export async function aiSettings(orgId: string) {
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase
    .from("settings")
    .select("key, value")
    .eq("org_id", orgId)
    .in("key", ["use_local_ai", "cloud_ai_fallback"]);
  const get = (k: string, d: boolean) => {
    const v = data?.find((r) => r.key === k)?.value;
    return typeof v === "boolean" ? v : d;
  };
  return { useLocalAi: get("use_local_ai", true), cloudFallback: get("cloud_ai_fallback", false) };
}

export async function listWorkers(orgId: string) {
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase
    .from("ai_workers")
    .select("id, name, token_id, last_heartbeat_at, models, worker_version, created_at")
    .eq("org_id", orgId)
    .order("created_at");
  return data ?? [];
}

/** Token rows (owner/admin only by RLS; never the hash). */
export async function listWorkerTokens(orgId: string) {
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase
    .from("api_tokens")
    .select("id, name, expires_at, revoked_at, last_used_at, created_at")
    .eq("org_id", orgId)
    .eq("kind", "service:worker")
    .order("created_at", { ascending: false });
  return data ?? [];
}

export function isFresh(ts: string | null | undefined, now = Date.now()) {
  return !!ts && now - new Date(ts).getTime() < WORKER_FRESH_MS;
}

export async function workerConnected(orgId: string) {
  return (await listWorkers(orgId)).some((w) => isFresh(w.last_heartbeat_at));
}

/** Saved prompts with their newest (active) version. */
export async function listPrompts() {
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase
    .from("prompt_templates")
    .select("id, key, draft_kind, title, description, prompt_versions(id, version, system_prompt, user_prompt)")
    .order("title");
  return (data ?? []).map((t) => {
    const latest = [...(t.prompt_versions ?? [])].sort((a, b) => b.version - a.version)[0] ?? null;
    return { id: t.id, key: t.key, draft_kind: t.draft_kind, title: t.title, description: t.description, latest };
  });
}

export async function aiTasksForJob(jobId: string) {
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase
    .from("ai_tasks")
    .select(
      "id, draft_id, target, status, error, created_at, finished_at, attempts, result_version_id, drafts(title, kind), prompt_versions(version, prompt_templates(title))",
    )
    .eq("job_id", jobId)
    .order("created_at", { ascending: false })
    .limit(20);
  return data ?? [];
}

export async function aiRunsByIds(ids: string[]) {
  if (ids.length === 0) return [];
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase
    .from("ai_runs")
    .select("id, provider, model, questions, latency_ms, created_at, prompt_versions(version, prompt_templates(title))")
    .in("id", ids);
  return data ?? [];
}
