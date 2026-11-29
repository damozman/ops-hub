// Pure helpers for the Ops Hub local AI worker (unit-tested in tests/unit/worker.test.ts).

/** Ollama "-cloud" tags run on Ollama's servers, not this PC. The worker never uses them. */
export function isCloudModel(tag) {
  return typeof tag === "string" && tag.toLowerCase().includes("cloud");
}

/** Ollama has no login, so the worker only talks to it on this machine. */
export function isLoopbackUrl(url) {
  try {
    const host = new URL(url).hostname;
    return host === "127.0.0.1" || host === "localhost" || host === "[::1]" || host === "::1";
  } catch {
    return false;
  }
}

/** Reads and checks the worker's settings. Returns { config } or { error }. */
export function loadConfig(env) {
  const appUrl = (env.OPS_HUB_URL ?? "").replace(/\/$/, "");
  const token = env.OPS_WORKER_TOKEN ?? "";
  const ollamaUrl = (env.OLLAMA_URL ?? "http://127.0.0.1:11434").replace(/\/$/, "");
  const model = env.OLLAMA_MODEL ?? "gemma4:31b";
  const pollMs = Number(env.POLL_MS ?? 3000);
  if (!/^https?:\/\/.+/.test(appUrl))
    return { error: "Set OPS_HUB_URL to the app's address, e.g. http://127.0.0.1:3000" };
  if (!/^ohw_[A-Za-z0-9_-]{20,100}$/.test(token))
    return { error: "Set OPS_WORKER_TOKEN to the token from Settings → AI in Ops Hub (it starts with ohw_)." };
  if (!isLoopbackUrl(ollamaUrl))
    return { error: "OLLAMA_URL must point at this PC (127.0.0.1 or localhost). Ollama has no login of its own." };
  if (!model || isCloudModel(model))
    return { error: `OLLAMA_MODEL "${model}" is a cloud tag (runs on Ollama's servers). Pick a local model.` };
  if (!Number.isFinite(pollMs) || pollMs < 250) return { error: "POLL_MS must be at least 250." };
  return { config: { appUrl, token, ollamaUrl, model, pollMs } };
}

/** The OpenAI-compatible request Ollama answers at /v1/chat/completions, with structured JSON output. */
export function buildChatRequest(task, model) {
  const input = task.input ?? {};
  return {
    model,
    messages: input.messages ?? [],
    temperature: input.options?.temperature ?? 0.4,
    stream: false,
    response_format: { type: "json_schema", json_schema: { name: "draft", schema: input.json_schema ?? {} } },
  };
}

/** Picks the text and token counts out of Ollama's answer. */
export function parseChatResponse(body) {
  const text = body?.choices?.[0]?.message?.content;
  if (typeof text !== "string" || !text.trim()) return { error: "Ollama returned no text." };
  return {
    text,
    model: typeof body.model === "string" ? body.model : undefined,
    inputTokens: body.usage?.prompt_tokens,
    outputTokens: body.usage?.completion_tokens,
  };
}

/** Model names Ollama reports from /api/tags, without cloud tags. */
export function localModels(tagsBody) {
  return (tagsBody?.models ?? []).map((m) => m?.name).filter((n) => typeof n === "string" && !isCloudModel(n));
}
