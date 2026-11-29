import type { NextRequest } from "next/server";
import { int, str, workerDbError, workerRoute } from "@/server/ai/worker-api";
import { isAiDraftKind, parseAiOutput } from "@/server/ai/templates";
import { runChecksForVersion } from "@/server/checks/run";

/**
 * The worker returns the model's raw answer. The server checks its shape; the database writes it as an AI draft
 * version (and checks that it fits the draft's type). The checks engine then runs on it like any other version.
 */
export async function POST(request: NextRequest) {
  return workerRoute(request, async ({ tokenHash, db, body }) => {
    const taskId = str(body.task_id, 36);
    const kind = str(body.kind, 40);
    if (!/^[0-9a-f-]{36}$/.test(taskId) || !isAiDraftKind(kind)) return { error: "Bad task id or kind." };
    const workerError = str(body.error, 2000);
    const raw = str(body.output, 100_000);
    const parsed = workerError ? null : parseAiOutput(kind, raw);
    const status = workerError ? "error" : parsed ? "ok" : "invalid";

    const { data: versionId, error } = await db.rpc("worker_complete", {
      p_token_hash: tokenHash,
      p_task: taskId,
      p_model: str(body.model),
      p_status: status,
      p_content: parsed?.content ?? null,
      p_questions: parsed?.questions ?? [],
      p_error: workerError || (parsed ? "" : "The AI answer did not match the expected format."),
      p_latency_ms: int(body.latency_ms) ?? undefined,
      p_input_tokens: int(body.input_tokens) ?? undefined,
      p_output_tokens: int(body.output_tokens) ?? undefined,
    });
    const e = workerDbError(error);
    if (e) throw e;
    if (versionId) await runChecksForVersion(versionId as string);
    return { ok: true, status, version_id: versionId ?? null };
  });
}
