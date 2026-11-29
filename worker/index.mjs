#!/usr/bin/env node
// Ops Hub local AI worker. Runs on Chris's PC next to Ollama. It only makes outgoing requests:
//   - to Ops Hub (/api/worker/heartbeat, /claim, /complete) with its service:worker token
//   - to Ollama on this machine (127.0.0.1:11434)
// One task at a time. No inbound ports. See worker/README.md.
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildChatRequest, isCloudModel, loadConfig, localModels, parseChatResponse } from "./lib.mjs";

const VERSION = "0.1.0";
const here = dirname(fileURLToPath(import.meta.url));
if (existsSync(join(here, ".env"))) process.loadEnvFile(join(here, ".env"));

const loaded = loadConfig(process.env);
if (loaded.error) {
  console.error(`[worker] ${loaded.error}`);
  process.exit(1);
}
const cfg = loaded.config;
const log = (msg) => console.log(`[worker ${new Date().toLocaleTimeString()}] ${msg}`);
let stopping = false;
process.on("SIGINT", () => {
  stopping = true;
  log("Stopping after the current task…");
});
process.on("SIGTERM", () => (stopping = true));

class FatalError extends Error {}

async function app(path, body) {
  const res = await fetch(`${cfg.appUrl}/api/worker/${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${cfg.token}` },
    body: JSON.stringify(body ?? {}),
    signal: AbortSignal.timeout(30_000),
  });
  const json = await res.json().catch(() => ({}));
  if (res.status === 401)
    throw new FatalError(
      `Ops Hub refused the token: ${json.error ?? "unauthorized"}. Create a new one in Settings → AI.`,
    );
  if (res.status === 503) throw new FatalError(json.error ?? "Ops Hub isn't set up for local AI yet.");
  if (!res.ok) throw new Error(json.error ?? `Ops Hub answered ${res.status}`);
  return json;
}

async function ollamaModels() {
  const res = await fetch(`${cfg.ollamaUrl}/api/tags`, { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`Ollama answered ${res.status}`);
  return localModels(await res.json());
}

let models = [];
async function heartbeat() {
  try {
    models = await ollamaModels();
  } catch {
    log(`Can't reach Ollama at ${cfg.ollamaUrl}. Is it running?`);
    models = [];
  }
  const res = await app("heartbeat", { models, version: VERSION });
  if (res.local_ai_on === false) log("Local AI is turned off in Settings → AI; tasks will wait.");
}

async function runTask(task) {
  const kind = task.input?.kind;
  const started = Date.now();
  const done = (extra) =>
    app("complete", { task_id: task.id, kind, model: cfg.model, latency_ms: Date.now() - started, ...extra });
  if (isCloudModel(cfg.model)) return done({ error: "Cloud model tags are not allowed." });
  if (models.length && !models.includes(cfg.model))
    return done({ error: `The model ${cfg.model} isn't installed. Run: ollama pull ${cfg.model}` });
  // Keep checking in while the model writes, so a long draft doesn't make local AI look disconnected
  // (Ops Hub treats a worker as connected for 90 seconds after its last check-in).
  const beat = setInterval(() => app("heartbeat", { models, version: VERSION }).catch(() => {}), 30_000);
  let result;
  try {
    // 9 minutes: under worker_claim's 10-minute reclaim, so a slow task is never handed out twice.
    const res = await fetch(`${cfg.ollamaUrl}/v1/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(buildChatRequest(task, cfg.model)),
      signal: AbortSignal.timeout(9 * 60_000),
    });
    if (!res.ok) result = { error: `Ollama answered ${res.status}.` };
    else {
      const out = parseChatResponse(await res.json());
      result = out.error
        ? { error: out.error }
        : { output: out.text, input_tokens: out.inputTokens, output_tokens: out.outputTokens };
    }
  } catch (e) {
    result = { error: e?.name === "TimeoutError" ? "Ollama took longer than 9 minutes." : "Couldn't reach Ollama." };
  } finally {
    clearInterval(beat);
  }
  return done(result);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  log(`Ops Hub worker ${VERSION}: app ${cfg.appUrl}, Ollama ${cfg.ollamaUrl}, model ${cfg.model}`);
  await heartbeat();
  if (models.length && !models.includes(cfg.model))
    log(
      `Warning: ${cfg.model} isn't installed. Run "ollama pull ${cfg.model}" or set OLLAMA_MODEL to one of: ${models.join(", ")}`,
    );
  log("Connected. Waiting for tasks (Ctrl+C to stop).");
  let lastBeat = Date.now();
  let backoff = cfg.pollMs;
  while (!stopping) {
    try {
      if (Date.now() - lastBeat > 30_000) {
        await heartbeat();
        lastBeat = Date.now();
      }
      const { task } = await app("claim");
      if (task) {
        log(`Writing a draft (task ${task.id.slice(0, 8)})…`);
        const res = await runTask(task);
        log(res.status === "ok" ? "Draft sent back to Ops Hub." : `Task ended: ${res.status ?? "error"}.`);
        backoff = cfg.pollMs;
        continue;
      }
      backoff = cfg.pollMs;
    } catch (e) {
      if (e instanceof FatalError) {
        console.error(`[worker] ${e.message}`);
        process.exit(1);
      }
      log(`Problem talking to Ops Hub (${e.message}). Retrying…`);
      backoff = Math.min(backoff * 2, 60_000);
    }
    await sleep(backoff);
  }
  log("Stopped.");
}

main();
