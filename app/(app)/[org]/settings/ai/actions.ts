"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireAppUser } from "@/server/auth/session";
import { createSupabaseServerClient } from "@/server/db/server-client";
import { getOrgBySlug, hasPerm } from "@/server/permissions";
import { fail, ok, str, type ActionState } from "@/server/crm/action-utils";
import { serverEnv } from "@/server/config/env";
import { hashWorkerToken, newWorkerToken } from "@/server/ai/tokens";
import { isFresh, listWorkers } from "@/server/ai/queries";

async function managed(formData: FormData) {
  await requireAppUser();
  const org = await getOrgBySlug(str(formData.get("org")));
  const allowed = await hasPerm(org.id, "settings.manage");
  return { org, allowed, supabase: await createSupabaseServerClient() };
}

export async function saveAiSettings(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { org, allowed, supabase } = await managed(formData);
  if (!allowed) return fail("Only an owner or admin can change AI settings.");
  const values = {
    use_local_ai: formData.get("use_local_ai") === "on",
    cloud_ai_fallback: formData.get("cloud_ai_fallback") === "on",
  };
  for (const [key, value] of Object.entries(values)) {
    const { error } = await supabase.from("settings").update({ value }).eq("org_id", org.id).eq("key", key);
    if (error) return fail("Could not save. Nothing was changed.");
  }
  revalidatePath(`/${org.slug}`, "layout");
  return ok("Saved.");
}

/** Creates a worker token. The token is returned once (in `id`) and stored only as a peppered hash. */
export async function createWorkerToken(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { org, allowed, supabase } = await managed(formData);
  if (!allowed) return fail("Only an owner or admin can create worker tokens.");
  const pepper = serverEnv().TOKEN_HASH_PEPPER;
  if (!pepper)
    return fail("Set TOKEN_HASH_PEPPER in .env.local first (any random 32+ characters), then restart the app.");
  const name = z
    .string()
    .trim()
    .min(1)
    .max(80)
    .safeParse(str(formData.get("name")));
  if (!name.success) return fail("Give the worker a name, like “Chris's PC”.");
  const token = newWorkerToken();
  const { error } = await supabase.rpc("ai_create_worker_token", {
    p_org: org.id,
    p_name: name.data,
    p_token_hash: hashWorkerToken(token, pepper),
  });
  if (error) return fail(error.message);
  revalidatePath(`/${org.slug}/settings/ai`);
  return ok("Token created. Copy it now: it won't be shown again.", token);
}

export async function revokeWorkerToken(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { org, allowed, supabase } = await managed(formData);
  if (!allowed) return fail("Only an owner or admin can revoke worker tokens.");
  const id = str(formData.get("token_id"));
  if (!z.uuid().safeParse(id).success) return fail("Bad token id.");
  const { error } = await supabase
    .from("api_tokens")
    .update({ revoked_at: new Date().toISOString() })
    .eq("id", id)
    .eq("org_id", org.id)
    .is("revoked_at", null);
  if (error) return fail("Could not revoke the token.");
  revalidatePath(`/${org.slug}/settings/ai`);
  return ok("Revoked. That worker can no longer connect.");
}

/** Checks the worker heartbeat only; it doesn't run a model. */
export async function testAiConnection(_prev: ActionState, formData: FormData): Promise<ActionState> {
  await requireAppUser();
  const org = await getOrgBySlug(str(formData.get("org")));
  if (!(await hasPerm(org.id, "jobs.read"))) return fail("Not allowed.");
  const workers = await listWorkers(org.id);
  const live = workers.filter((w) => isFresh(w.last_heartbeat_at));
  if (live.length === 0)
    return fail(
      workers.length === 0
        ? "No worker set up yet. Create a token below and start the worker on your PC."
        : "Not connected: no worker has checked in during the last 90 seconds. Is the worker running?",
    );
  const w = live[0];
  const secs = Math.round((Date.now() - new Date(w.last_heartbeat_at!).getTime()) / 1000);
  return ok(
    `Connected: “${w.name}” checked in ${secs}s ago${w.models.length ? `. Models: ${w.models.join(", ")}` : ". Ollama reported no models."}`,
  );
}
