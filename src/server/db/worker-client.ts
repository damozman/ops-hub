import "server-only";
import { createHmac } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/types/db";
import { serverEnv } from "@/server/config/env";

/**
 * A client that acts in Postgres as the restricted role `svc_worker` (BUILD_PLAN §5.4: service tokens map to
 * restricted roles). It mints a 60-second JWT with role=svc_worker, signed with the project's JWT secret, which only
 * the server holds. svc_worker has no table privileges: it can only run worker_heartbeat, worker_claim,
 * worker_complete and ai_cloud_complete.
 */
export function createSvcWorkerClient() {
  const env = serverEnv();
  if (!env.SUPABASE_JWT_SECRET) throw new AiConfigError("SUPABASE_JWT_SECRET is not set in .env.local.");
  const jwt = signJwt({ role: "svc_worker" }, env.SUPABASE_JWT_SECRET, 60);
  return createClient<Database>(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
    accessToken: async () => jwt,
  });
}

export class AiConfigError extends Error {}

/** HS256 JWT (the format Supabase's REST API accepts). Exported for tests. */
export function signJwt(claims: Record<string, unknown>, secret: string, ttlSeconds: number, now = Date.now()) {
  const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const iat = Math.floor(now / 1000);
  const head = b64({ alg: "HS256", typ: "JWT" });
  const body = b64({ ...claims, iat, exp: iat + ttlSeconds });
  const sig = createHmac("sha256", secret).update(`${head}.${body}`).digest("base64url");
  return `${head}.${body}.${sig}`;
}
