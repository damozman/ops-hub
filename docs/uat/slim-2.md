# UAT: Slim 2 (Draft with AI, local Ollama first)

Run locally after `npx supabase db reset` and `npm run seed:emails`. All data is invented. You need Ollama running and
one local model (`ollama list`). Follow `worker/README.md` steps 2–4 first: they set `TOKEN_HASH_PEPPER` and
`SUPABASE_JWT_SECRET` and create a worker token.

## Connect the worker

1. Open **More → AI**.
   - Expect: **Use local AI** on, **Allow cloud fallback** off, four saved prompts at v1.
2. Create a worker token, put it in `worker\.env`, and run `node worker\index.mjs`.
   - Expect: the worker prints `Connected. Waiting for tasks`. In Settings → AI the worker shows **connected** with
     your models. **Test connection** says "Connected … checked in Ns ago".

## Draft with AI

3. Open the Trinity Paws job (or create a new Google profile job) and get it to the **Draft** step.
   - Expect: a **Draft with AI** card that says "Local AI is connected."
4. Pick **Google profile description**, add a note, and click **Draft with AI**.
   - Expect: "Queued. Waiting for your local AI…"; the task line changes to "AI is writing" and then "Draft written"
     without you reloading. The worker prints "Draft sent back to Ops Hub."
5. Open the new draft.
   - Expect: "This version was written by AI (local · <model> · prompt v1)", any questions for the client, and the
     usual red/yellow/green checks. **Versions** lists the version as "AI".
6. Click **Redraft with AI** with a note ("shorter, mention walk-ins").
   - Expect: a new AI version; checks run again.
7. Edit the text yourself and save.
   - Expect: a normal version by you. The AI can't approve anything; you approve as in Slim 1.

## When the worker is down

8. Stop the worker (Ctrl+C) and wait about 90 seconds. Click **Draft with AI** again.
   - Expect: "Your local AI is not connected. Cloud fallback is off, so nothing was changed." No new draft appears.
9. Untick **Use local AI** in Settings → AI.
   - Expect: the job's AI card says local AI is turned off. Tick it again.

## Local-only clients (optional, needs a gateway key)

10. With `AI_GATEWAY_API_KEY` and `AI_GATEWAY_MODEL` set and **Allow cloud fallback** ticked, set a client account's AI
    policy to **local only**, stop the worker, and try **Draft with AI** on that client's job.
    - Expect: refused: "This client's AI policy is local only, so cloud AI is never used." Nothing is sent.

## Tokens

11. In Settings → AI, **Revoke** the token.
    - Expect: the token and worker show **revoked**. The running worker stops with "Ops Hub refused the token".
