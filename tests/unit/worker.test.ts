import { describe, expect, it } from "vitest";
import {
  buildChatRequest,
  isCloudModel,
  isLoopbackUrl,
  loadConfig,
  localModels,
  parseChatResponse,
} from "../../worker/lib.mjs";

// The local AI worker (worker/). All values invented.
const token = `ohw_${"a".repeat(43)}`;
const env = { OPS_HUB_URL: "http://127.0.0.1:3000", OPS_WORKER_TOKEN: token };

describe("worker config", () => {
  it("defaults to local Ollama and gemma4:31b", () => {
    expect(loadConfig(env).config).toEqual({
      appUrl: "http://127.0.0.1:3000",
      token,
      ollamaUrl: "http://127.0.0.1:11434",
      model: "gemma4:31b",
      pollMs: 3000,
    });
  });
  it("rejects any model tag containing cloud", () => {
    for (const m of ["gemma4:cloud", "gemma4:31b-cloud", "gpt-oss:20b-cloud", "qwen3-vl:235b-CLOUD"]) {
      expect(isCloudModel(m)).toBe(true);
      expect(loadConfig({ ...env, OLLAMA_MODEL: m }).error).toMatch(/cloud tag/);
    }
    expect(isCloudModel("qwen2.5:14b")).toBe(false);
  });
  it("only talks to Ollama on this PC", () => {
    expect(isLoopbackUrl("http://localhost:11434")).toBe(true);
    expect(isLoopbackUrl("http://192.168.1.20:11434")).toBe(false);
    expect(loadConfig({ ...env, OLLAMA_URL: "http://192.168.1.20:11434" }).error).toMatch(/this PC/);
  });
  it("needs a real worker token and app address", () => {
    expect(loadConfig({ ...env, OPS_WORKER_TOKEN: "abc" }).error).toMatch(/OPS_WORKER_TOKEN/);
    expect(loadConfig({ ...env, OPS_HUB_URL: "" }).error).toMatch(/OPS_HUB_URL/);
  });
});

describe("Ollama request and response", () => {
  it("sends the task's messages and JSON schema to the OpenAI-compatible endpoint", () => {
    const task = {
      id: "t",
      input: {
        messages: [{ role: "user", content: "u" }],
        json_schema: { type: "object" },
        options: { temperature: 0.2 },
      },
    };
    expect(buildChatRequest(task, "qwen2.5:14b")).toEqual({
      model: "qwen2.5:14b",
      messages: [{ role: "user", content: "u" }],
      temperature: 0.2,
      stream: false,
      response_format: { type: "json_schema", json_schema: { name: "draft", schema: { type: "object" } } },
    });
  });
  it("reads the text and token counts", () => {
    expect(
      parseChatResponse({
        model: "m",
        choices: [{ message: { content: "{}" } }],
        usage: { prompt_tokens: 5, completion_tokens: 2 },
      }),
    ).toEqual({ text: "{}", model: "m", inputTokens: 5, outputTokens: 2 });
    expect(parseChatResponse({ choices: [] }).error).toBeTruthy();
  });
  it("lists local models without cloud tags", () => {
    expect(localModels({ models: [{ name: "qwen2.5:14b" }, { name: "gemma4:31b-cloud" }] })).toEqual(["qwen2.5:14b"]);
  });
});
