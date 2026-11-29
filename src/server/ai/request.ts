import type { ChatMessage } from "./context";
import type { CloudProvider } from "./gateway";
import { decideRoute, type RouteInput } from "./routing";
import { outputJsonSchema, parseAiOutput, type AiDraftKind } from "./templates";

// One "Draft with AI" request, after the draft exists and the prompt is rendered. Side effects come in through
// `deps`, so tests can prove that a local_only client never reaches the cloud provider.

export type AiTaskInput = {
  kind: AiDraftKind;
  messages: ChatMessage[];
  json_schema: Record<string, unknown>;
  options: { temperature: number };
};

export type CloudResult = {
  status: "ok" | "error" | "invalid";
  model: string;
  content: Record<string, unknown> | null;
  questions: string[];
  error: string | null;
  latencyMs: number;
  inputTokens?: number;
  outputTokens?: number;
};

export type AiDeps = {
  enqueue(target: "local" | "cloud", input: AiTaskInput): Promise<{ taskId: string } | { error: string }>;
  /** Null when no gateway is configured. */
  cloud: CloudProvider | null;
  completeCloud(taskId: string, result: CloudResult): Promise<{ versionId: string | null } | { error: string }>;
  runChecks(versionId: string): Promise<void>;
  /** Set when this request created the draft: removes it again if the AI task can't be queued. */
  discardDraft?: () => Promise<void>;
};

export type AiOutcome =
  | { kind: "queued"; taskId: string }
  | { kind: "written"; taskId: string; versionId: string }
  | { kind: "error"; message: string };

export function taskInput(kind: AiDraftKind, messages: ChatMessage[]): AiTaskInput {
  return { kind, messages, json_schema: outputJsonSchema(kind), options: { temperature: 0.4 } };
}

export async function requestAiDraft(
  route: Omit<RouteInput, "gatewayConfigured">,
  kind: AiDraftKind,
  messages: ChatMessage[],
  deps: AiDeps,
): Promise<AiOutcome> {
  const decided = decideRoute({ ...route, gatewayConfigured: deps.cloud !== null });
  if ("error" in decided) return { kind: "error", message: decided.error };
  const input = taskInput(kind, messages);

  const queued = await deps.enqueue(decided.target, input);
  if ("error" in queued) {
    await deps.discardDraft?.();
    return { kind: "error", message: queued.error };
  }
  if (decided.target === "local") return { kind: "queued", taskId: queued.taskId };

  // Cloud. Belt and braces: the route already refused local_only, and so does the database.
  if (route.aiPolicy === "local_only" || !deps.cloud)
    return { kind: "error", message: "Cloud AI is not allowed for this client." };
  const res = await deps.cloud({ messages, jsonSchema: input.json_schema, timeoutMs: 90_000 });
  const parsed = res.ok ? parseAiOutput(kind, res.text) : null;
  const result: CloudResult = {
    status: !res.ok ? "error" : parsed ? "ok" : "invalid",
    model: res.model,
    content: parsed?.content ?? null,
    questions: parsed?.questions ?? [],
    error: !res.ok ? res.error : parsed ? null : "The AI answer did not match the expected format.",
    latencyMs: res.latencyMs,
    inputTokens: res.ok ? res.inputTokens : undefined,
    outputTokens: res.ok ? res.outputTokens : undefined,
  };
  const done = await deps.completeCloud(queued.taskId, result);
  if ("error" in done) return { kind: "error", message: done.error };
  if (!done.versionId) return { kind: "error", message: result.error ?? "Cloud AI could not write a draft." };
  await deps.runChecks(done.versionId);
  return { kind: "written", taskId: queued.taskId, versionId: done.versionId };
}
