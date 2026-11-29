import type { NextRequest } from "next/server";
import { workerDbError, workerRoute } from "@/server/ai/worker-api";

/** Hands the worker the next waiting task for its org, or { task: null }. */
export async function POST(request: NextRequest) {
  return workerRoute(request, async ({ tokenHash, db }) => {
    const { data, error } = await db.rpc("worker_claim", { p_token_hash: tokenHash });
    const e = workerDbError(error);
    if (e) throw e;
    return { task: data ?? null };
  });
}
