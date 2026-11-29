import "server-only";
import type { ChatMessage } from "./context";

// The only outbound AI call in the app: the optional cloud fallback through the AI Gateway's OpenAI-compatible
// chat endpoint. Used only when Settings → AI → cloud fallback is on, the client is not local_only, and the
// gateway key and model are set (see routing.ts and ai_enqueue).

export type GatewayConfig = { apiKey: string; model: string; baseUrl: string };

export type ProviderResult =
  | { ok: true; text: string; model: string; latencyMs: number; inputTokens?: number; outputTokens?: number }
  | { ok: false; error: string; model: string; latencyMs: number };

export type CloudProvider = (req: {
  messages: ChatMessage[];
  jsonSchema: Record<string, unknown>;
  timeoutMs: number;
}) => Promise<ProviderResult>;

export function gatewayProvider(cfg: GatewayConfig, fetchImpl: typeof fetch = fetch): CloudProvider {
  return async ({ messages, jsonSchema, timeoutMs }) => {
    const started = Date.now();
    try {
      const res = await fetchImpl(`${cfg.baseUrl.replace(/\/$/, "")}/chat/completions`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${cfg.apiKey}` },
        body: JSON.stringify({
          model: cfg.model,
          messages,
          temperature: 0.4,
          response_format: { type: "json_schema", json_schema: { name: "draft", schema: jsonSchema } },
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      const latencyMs = Date.now() - started;
      if (!res.ok) return { ok: false, error: `Cloud AI answered ${res.status}.`, model: cfg.model, latencyMs };
      const body = (await res.json()) as {
        model?: string;
        choices?: { message?: { content?: string } }[];
        usage?: { prompt_tokens?: number; completion_tokens?: number };
      };
      const text = body.choices?.[0]?.message?.content;
      if (!text) return { ok: false, error: "Cloud AI returned no text.", model: cfg.model, latencyMs };
      return {
        ok: true,
        text,
        model: body.model ?? cfg.model,
        latencyMs,
        inputTokens: body.usage?.prompt_tokens,
        outputTokens: body.usage?.completion_tokens,
      };
    } catch (e) {
      const timedOut = e instanceof Error && e.name === "TimeoutError";
      return {
        ok: false,
        error: timedOut ? "Cloud AI timed out." : "Could not reach cloud AI.",
        model: cfg.model,
        latencyMs: Date.now() - started,
      };
    }
  };
}
