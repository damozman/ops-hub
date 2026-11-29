import { expect, test, type Page } from "@playwright/test";
import { spawn, type ChildProcess } from "node:child_process";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { signInFresh, sql } from "./helpers";

// Slim 2 acceptance: "Draft with AI" through the real worker script (worker/index.mjs) and a fake Ollama on
// 127.0.0.1, so no model is needed. All data invented.
const ORG = "mosley-dev";

test.describe.configure({ mode: "serial" });

type Seen = { path: string; body: string };

/** A stand-in for Ollama: /api/tags and the OpenAI-compatible chat endpoint. Records what it was sent. */
function fakeOllama(seen: Seen[]): Promise<Server> {
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      seen.push({ path: req.url ?? "", body });
      res.setHeader("content-type", "application/json");
      if (req.url === "/api/tags") {
        res.end(JSON.stringify({ models: [{ name: "e2e-model:1b" }, { name: "gemma4:31b-cloud" }] }));
      } else if (req.url === "/v1/chat/completions") {
        const content = JSON.stringify({
          body: "Family-run dog grooming in Fort Worth (fictional), with walk-ins welcome. Call 817-555-0100 to book.",
          questions: ["What are your Saturday hours?"],
        });
        res.end(
          JSON.stringify({
            model: "e2e-model:1b",
            choices: [{ message: { role: "assistant", content } }],
            usage: { prompt_tokens: 321, completion_tokens: 45 },
          }),
        );
      } else {
        res.statusCode = 404;
        res.end("{}");
      }
    });
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server)));
}

async function tick(page: Page, key: string) {
  await page.getByTestId(`check-${key}`).getByRole("button", { name: "Mark done" }).click();
  await expect(page.getByTestId(`check-${key}`).getByRole("button", { name: "Undo" })).toBeVisible();
}

test("Draft with AI: local worker writes an AI draft that runs through the checks", async ({ page, baseURL }) => {
  test.setTimeout(240_000);
  const seen: Seen[] = [];
  const ollama = await fakeOllama(seen);
  const procs: ChildProcess[] = [];
  try {
    await signInFresh(page, "owner@example.test");

    // 1. Worker token, shown once.
    await page.goto(`/${ORG}/settings/ai`);
    await page.getByLabel("Worker name").fill("E2E PC");
    await page.getByRole("button", { name: "Create worker token" }).click();
    const token = (await page.getByTestId("new-worker-token").textContent())!.trim();
    expect(token).toMatch(/^ohw_/);
    expect(sql(`select count(*) from api_tokens where token_hash = '${token}'`)).toBe("0");

    // 2. The real worker script against the fake Ollama.
    const port = (ollama.address() as AddressInfo).port;
    const proc: ChildProcess = spawn(process.execPath, ["worker/index.mjs"], {
      env: {
        ...process.env,
        OPS_HUB_URL: baseURL!,
        OPS_WORKER_TOKEN: token,
        OLLAMA_URL: `http://127.0.0.1:${port}`,
        OLLAMA_MODEL: "e2e-model:1b",
        POLL_MS: "500",
      },
      stdio: "pipe",
    });
    procs.push(proc);
    let log = "";
    proc.stdout?.on("data", (d: Buffer) => (log += d.toString()));
    proc.stderr?.on("data", (d: Buffer) => (log += d.toString()));
    await expect.poll(() => log, { timeout: 20_000 }).toContain("Connected. Waiting for tasks");

    await page.reload();
    await expect(page.getByTestId("worker-connected")).toHaveText("connected");
    await expect(page.getByTestId("worker-status")).toContainText("e2e-model:1b");
    await expect(page.getByTestId("worker-status")).not.toContainText("cloud");
    await page.getByRole("button", { name: "Test connection" }).click();
    await expect(page.getByText(/Connected: “E2E PC” checked in/)).toBeVisible();

    // 3. Trinity Paws to the Draft step, then Draft with AI.
    // A fresh Google profile job for the fictional Trinity Paws client (the seed job may already be delivered).
    await page.goto(`/${ORG}/jobs`);
    await page
      .getByLabel("Client account")
      .selectOption({ label: "Trinity Paws Grooming (fictional) (369 Agentic Systems)" });
    await page.getByLabel("Title", { exact: true }).fill(`Trinity Paws AI test ${Date.now()}`);
    await page.getByLabel("Job type").selectOption("B");
    await page.getByRole("button", { name: "Create job" }).click();
    await page.waitForURL(/\/jobs\/[0-9a-f-]{36}$/);
    const jobId = page.url().split("/").pop()!;
    for (const key of ["client_contact_set", "goal_known", "materials_ready", "sensitivity_noted"])
      await tick(page, key);
    await page.getByTestId("next-step").getByRole("button", { name: "Continue to draft" }).click();
    await expect(page.getByTestId("job-step")).toHaveText("Draft");
    await expect(page.getByTestId("ai-availability")).toHaveText("Local AI is connected.");

    const ai = page.getByTestId("ai-card");
    await ai.getByLabel("Prompt").selectOption({ label: "Google profile description" });
    await ai
      .getByLabel("Notes for the AI (optional)")
      .fill("Mention walk-ins. Owner cell 817-555-0142, owner@trinity.example.test");
    await ai.getByRole("button", { name: "Draft with AI" }).click();
    await expect(ai.getByText("Queued. Waiting for your local AI…")).toBeVisible();

    // The page refreshes itself until the worker is done.
    await expect(ai.getByTestId("ai-task").first()).toHaveAttribute("data-status", "done", { timeout: 60_000 });

    // 4. What reached the model: this job's data, delimited, with personal data stripped.
    const chat = seen.find((s) => s.path === "/v1/chat/completions")!;
    expect(chat).toBeTruthy();
    const req = JSON.parse(chat.body);
    expect(req.model).toBe("e2e-model:1b");
    expect(req.response_format.type).toBe("json_schema");
    const userMsg: string = req.messages[1].content;
    expect(userMsg).toContain("<job_data>");
    expect(userMsg).toContain("Trinity Paws");
    expect(userMsg).toContain("Mention walk-ins");
    expect(userMsg).not.toContain("817-555-0142");
    expect(userMsg).not.toContain("owner@trinity.example.test");
    expect(userMsg).not.toContain("Bluebonnet"); // another job's data never goes in
    expect(req.messages[0].content).toContain("Never invent");

    // 5. The AI draft: written by AI, questions shown, and the checks ran (the phone number is a yellow).
    await ai.getByTestId("ai-task").first().getByRole("link").click();
    await page.waitForURL(/\/drafts\/[0-9a-f-]{36}$/);
    await expect(page.getByTestId("ai-written-by")).toContainText("local · e2e-model:1b · prompt v1");
    await expect(page.getByTestId("ai-questions")).toContainText("What are your Saturday hours?");
    await expect(page.getByTestId("check-warning").first()).toHaveAttribute("data-color", "yellow");
    await expect(page.getByTestId("versions")).toContainText("AI");
    const draftId = page.url().split("/").pop()!;
    expect(
      sql(`select author_kind || ':' || (author_id is null)::text || ':' || (ai_run_id is not null)::text
           from draft_versions where draft_id = '${draftId}'`),
    ).toBe("ai:true:true");
    expect(
      sql(
        `select count(*) from check_runs cr join draft_versions v on v.id = cr.draft_version_id where v.draft_id = '${draftId}'`,
      ),
    ).toBe("1");
    expect(
      sql(`select provider || ':' || model || ':' || input_tokens from ai_runs order by created_at desc limit 1`),
    ).toBe("ollama_worker:e2e-model:1b:321");

    // 6. Worker stopped and not seen for 90 s: the button fails clearly and nothing is created.
    for (const p of procs) p.kill();
    sql(`update ai_workers set last_heartbeat_at = now() - interval '5 minutes'`);
    const draftsBefore = sql(`select count(*) from drafts where job_id = '${jobId}'`);
    await page.goto(`/${ORG}/jobs/${jobId}`);
    await expect(page.getByTestId("ai-availability")).toContainText("Local AI is not connected");
    await ai.getByRole("button", { name: "Draft with AI" }).click();
    await expect(ai.getByText(/not connected\. Cloud fallback is off, so nothing was changed/)).toBeVisible();
    expect(sql(`select count(*) from drafts where job_id = '${jobId}'`)).toBe(draftsBefore);

    // 7. Revoke the token.
    await page.goto(`/${ORG}/settings/ai`);
    await page.getByTestId("worker-tokens").getByRole("button", { name: "Revoke" }).first().click();
    await expect(page.getByTestId("worker-tokens")).toContainText("revoked");
    await expect(page.getByTestId("worker-connected")).toHaveText("revoked");
  } finally {
    for (const p of procs) p.kill();
    ollama.close();
  }
});

test("worker routes refuse a missing or unknown token", async ({ request }) => {
  const none = await request.post("/api/worker/claim");
  expect(none.status()).toBe(401);
  const bad = await request.post("/api/worker/claim", {
    headers: { authorization: `Bearer ohw_${"x".repeat(43)}` },
  });
  expect(bad.status()).toBe(401);
  expect((await bad.json()).error).toMatch(/not valid/);
});
