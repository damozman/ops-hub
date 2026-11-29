import type { NextRequest } from "next/server";
import { str, workerDbError, workerRoute } from "@/server/ai/worker-api";

/** The worker checks in every 30 seconds with the models Ollama has (cloud tags are dropped by the database). */
export async function POST(request: NextRequest) {
  return workerRoute(request, async ({ tokenHash, db, body }) => {
    const models = Array.isArray(body.models) ? body.models.filter((m) => typeof m === "string").slice(0, 50) : [];
    const { data, error } = await db.rpc("worker_heartbeat", {
      p_token_hash: tokenHash,
      p_models: models as string[],
      p_version: str(body.version, 40),
    });
    const e = workerDbError(error);
    if (e) throw e;
    return data;
  });
}
