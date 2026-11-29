# Ops Hub — Slim Plan (solo version)

Written 2026-11-28 (America/Chicago). For Chris Mosley (GitHub `damozman`) and for Claude to build from.

This plan is the new working brief for Ops Hub. Phases 0–2 are already merged (PRs #1–#5) on `damozman/ops-hub`. The original `docs/BUILD_PLAN.md` in the repo is still the foundation (schema, security, gates). This file does not replace those rules. It changes _what we build next_ and _how the app should feel_: a simple tool Chris can run alone, with high-end output, separate from First Pass Data and 369 Agentic Systems. Later it may become a feature or add-on for either business. Until then, treat Ops Hub as its own product.

All hour figures below are **estimates**.

> **Decisions recorded while building Slice 1** are at the end of this file. Where a session prompt says
> `/workspace/agency-app/SLIM_PLAN.md`, use this file (`docs/SLIM_PLAN.md`).

---

## How to use this file

**Chris:** read “What this app is now,” “What we keep,” the walkthrough, and the slice summaries. You do not need the Claude prompts.

**Claude:** work **one slice at a time**, on a branch from up-to-date `main`, one pull request per slice, in the order below. Start each session with the shared rules in §Claude rules, then the ready-to-paste prompt for that slice. Read this file and the named repo files before writing code. Write migrations, RLS, and tests first. Do not start the next slice until Chris says the previous PR is merged. Never merge, force-push `main`, or skip CI. Jack (Grok Bot) reviews in chat when Chris asks; Chris merges.

If a requirement here conflicts with a security rule in “What we keep” or in `docs/BUILD_PLAN.md` §5, the security rule wins. Stop and flag it.

---

## What this app is now

Ops Hub is the place Chris runs client work: take in a job, do a careful audit, write drafts, review them himself, and hand the client a clean report. First customers are expected to be **Google Business Profile** clients. Those jobs must be doable start to finish, by hand (no Google API yet), accurately, and with obvious value.

The app today is thorough but busy. It was built for a two-person agency and still looks like it: nine job stages, a gate bar with G1–G6 codes, a two-person approval rule that is on by default, a raw JSON “scope” box, Offer A/B labels, and a dashboard that still says jobs arrive later. Chris is mostly solo. The partner may not be available to double-check. The simplify pass fixes the experience without throwing away the controls underneath.

Job types the UI should talk about (plain language):

- **Google profile job** — audit a Google Business Profile, draft a description, posts, and review replies, deliver a report. (Stored as offer `B`.)
- **Listing file job** — import a CSV, score rows, fix what can be proved, export a clean file, deliver a report. (Stored as offer `A`.)

Keep the existing seed brands (First Pass Data and 369 Agentic Systems) and the offer `A|B` column so we do not do a messy rename. Just do not lead the UI with those names.

---

## What we keep (non-negotiable)

These stay, even when they are out of sight:

- **Nothing goes out without Chris's approval.** No email, text, Google post, review reply, listing file, or report is treated as sent or delivered unless a human with approve permission has approved the exact content. In solo mode Chris may approve his own drafts; that approval is still required and is logged.
- **Separate from `aafes-pim-pipeline`.** Do not import from it, share its database, or change its roadmap. No AAFES or PIM templates, files, or data enter this app. The import guard stays.
- **No guessed fields.** If a fact is missing, it becomes a question for the customer. Never invent a spec, hour, category, phone number, or other client fact.
- **No ranking or placement promises.** Not in drafts, not in the report, not in the UI. AI-search results are labelled a **spot check**, not a ranking.
- **Never modify Cal.com.** Booking stays a stored link only. The app does not call Cal.com.
- **Invented seed and test data only.** Never ask Chris to paste real client lists, profile data, or documents into a chat or the repo.
- **No tracking cookies or analytics** on this app.
- **Stage changes still go through `transition_job()`.** The nine database stages and the append-only `job_stage_events` / `audit_log` stay. We only change how they are _shown_.
- **Checks still run on every draft version**, whoever wrote it (Chris or AI). Red (blocker) findings still block moving forward unless an owner/admin records an override with a reason.
- Every new table still gets RLS, explicit grants (nothing for `anon`), policies, an `audit_row` trigger, and pgTAP allow/deny tests per role. Then `npm run db:types`.

---

## Slices at a glance

Build in this order. Each slice is one PR.

| #   | Slice                        | Estimate    | What Chris gets                                                                                          |
| --- | ---------------------------- | ----------- | -------------------------------------------------------------------------------------------------------- |
| 1   | Simplify the app             | 8–12 hours  | Four steps, one next button, solo approval, a short self-review list, quieter home screen                |
| 2   | Simple AI drafting           | 10–14 hours | A “Draft with AI” button, local Ollama on Chris's PC first, a few saved prompts                          |
| 3   | Manual Google profile audit  | 10–14 hours | A structured audit vs 3 competitors, a score, a fix list, drafts to copy into Google, a monthly re-check |
| 4   | CSV import → score → export  | 8–12 hours  | Listing CSVs only (no marketplace APIs), scores, customer questions for missing specs, a safe export     |
| 5   | One-click branded PDF report | 6–8 hours   | Before/after, score, findings, what was done, next steps — for Google profile and CSV jobs               |

**Total estimate: 42–60 hours.** Do not start slice 2 until slice 1 is merged, and so on. Stop adding features after these five until a paying client is waiting on something else.

Open PR #6 (`fix-dashboard-copy`) only updates the stale dashboard sentence. Slice 1 replaces the dashboard. Do not branch from PR #6; this plan supersedes it.

---

## How to run a Google profile client in Ops Hub

A one-page walkthrough for Chris. This is the path slice 3 (and 1, 2, and 5) should make easy. Until those PRs land, the same work can be done with today's manual audit and draft screens, just with more clicking.

**1. Intake.** Create a Google profile job for the client (company + contact). Add the Google profile URL. Tick the short intake list: you know who they are, what they want, and you have what you need to start (the live profile, and screenshots if you have them). Then click **Continue to draft**.

**2. Audit.** On the job, fill in the profile checklist from what you can see in Google: primary and secondary categories, hours, services, description, photo count and how recent they are, last post date, Q&A, and attributes. Enter the same fields for their top 3 competitors (also by hand). Check name, address, and phone on the main directories (Google, Apple Maps, Bing, Yelp, Facebook, and any other relevant one) and mark each as a match, a mismatch, or missing. Upload screenshots as evidence. The app scores the profile 0–100, colors each finding green / yellow / red, and gives you a prioritized fix list. Optionally, run a **spot check** in AI search (ChatGPT, Gemini, or similar): paste the query and the answer, tick whether the business was mentioned, and upload a screenshot. This is a snapshot, not a ranking, and you will never promise placement.

**3. Drafts.** Use **Draft with AI** (or write them yourself) for a new profile description, a couple of posts, and replies to recent reviews. Edit anything that is off. The checks will flag missing required text, over-long copy, and any ranking or medical-style claims. Red items must be fixed. Yellow items you can dismiss with a short reason.

**4. Self-review.** Open Review. Because you are working solo, you can approve your own work. Before you do, tick the short list: everything matches what the client or the public profile actually shows; you did not guess any facts; there are no ranking or guaranteed-results promises. Then click **Approve and continue to deliver**.

**5. Deliver the PDF.** Generate the branded report (score, findings, before/after drafts, what you will copy into Google, and next steps). Send or hand the PDF to the client yourself. As you copy each approved description, post, or reply into Google, mark it done on the job. Then mark the job delivered.

**6. Monthly re-check.** Next month, click **Start monthly re-check**. That opens a new job already filled with last month's scores and answers. You update the same checklist, the app shows what improved or slipped, and you deliver a fresh report. Same approval rules as the first job.

That is the whole loop. The technical stage names, gate codes, and activity log are still there if you open **Details**, but you should not need them for everyday work.

---

## Slice 1 — Simplify pass

**Estimate:** 8–12 hours.
**Branch:** `slim-1-simplify`
**PR title:** `Slim 1: Simple four-step job flow and solo-friendly review`

### Goal

Make the app easy to run alone, without removing the controls. Chris should see four steps, one next-step button, and a calm home screen.

### Four steps (UI) vs stages (database)

Do **not** collapse or rename the database stages. Keep `intake → audit → drafts → review → approved → delivered → upkeep → closed/cancelled` and gates G1–G6 inside `transition_job` / `evaluate_gate` (see `docs/adr/0001-stage-gates.md`). Show this four-step path instead:

| What Chris sees | Database stages underneath       | Next-step button                                                                             |
| --------------- | -------------------------------- | -------------------------------------------------------------------------------------------- |
| **Intake**      | `intake`                         | **Continue to draft** → `transition_job` to `audit` (G1)                                     |
| **Draft**       | `audit` and `drafts`             | **Send to review** → `audit`→`drafts` (G2) then `drafts`→`review` (G3), in one server action |
| **Review**      | `review` and `approved`          | **Approve and continue to deliver** → record approvals, then `review`→`approved` (G4)        |
| **Deliver**     | `delivered` (and later `upkeep`) | **Mark delivered** → `approved`→`delivered` (G5)                                             |

If a combined move fails on the second transition, leave the job in the stage it reached (still inside the same visible step) and show the blockers in plain language. Do not invent a new state machine.

Put the current `StageGateBar` (G1–G6 codes, every possible move) behind a **Details** disclosure, along with stage history, the events list, offer/brand jargon, job flags, and the raw JSON scope editor. The default job page is the current step's work plus the one primary button. “Send back,” “Cancel job,” and owner override of G6 stay in Details.

### Solo approval and self-review

`two_person_rule` already exists as an org setting (`public.settings`, toggled in `app/(app)/[org]/settings/org/org-form.tsx`, enforced in `evaluate_gate` G4 and `approve_subject`). Today it defaults to **on** (`org_default_settings()` inserts `'true'`, and `setting_bool(..., 'two_person_rule', true)` uses `true` if the row is missing).

- Change the default for **new** orgs to **off**.
- Migrate **existing** orgs (including the seed org `mosley-dev`) to `false`.
- Change every `setting_bool(..., 'two_person_rule', true)` fallback to `false`.
- Keep the setting in org settings, with plain help text: “When this is on, someone other than the writer must approve a draft. Leave this off if you work alone.”
- When it is off, Chris can approve drafts he wrote. Still log the approval (`approvals.approver_id`, role, time, content hash).
- When it is on, today's two-person behavior stays, including the existing tests.

Add a short **self-review checklist** that must be ticked before delivery (G5 already requires every `delivery_checklists` item). Extend the default items created by `job_create_checklists()` in `supabase/migrations/20261126020200_phase2_jobs_functions.sql` for **new** jobs. Existing jobs keep their current items. Use plain labels, for example:

- “I have a backup or screenshots of the live profile or listing.”
- “The approved files or copy are ready to hand over.”
- “I have notified the client, or I am about to.”
- “Everything matches what the client provided or what I saw on their public profile. I did not guess any facts.”
- “There are no ranking, placement, or guaranteed-results promises.”

G5 also requires every outbox item for the job to be `sent` or `cancelled`. Leave that rule (jobs with no outbox items already pass it). Do not require Chris to create outbox items for a Google profile job he will paste into Google by hand.

### Checks: green / yellow / red

On the draft page (`app/(app)/[org]/jobs/[id]/drafts/[draftId]/page.tsx`) and in the Review step, show check results as a simple list:

- **Red** = blocker. Must be fixed, or overridden by someone with `checks.override` plus a written reason (`override_check_result` already does this). Red still blocks G3.
- **Yellow** = warning. Does not block, but must be dismissed with a short logged reason before approval. Today warnings are only acknowledged in bulk via `approve_subject(..., p_ack_warnings)`. Extend this so each yellow result can be dismissed (store `override_by`, `override_reason`, `override_at` on `check_results`, same columns as blockers). `approve_subject` may treat “all current warnings dismissed or acknowledged” as sufficient; do not allow a silent approve when yellows remain.
- **Green** = passed / info. No action.

Use those color words in the UI, not only `blocker` / `warning`.

### Home screen and navigation

Replace `app/(app)/[org]/dashboard/page.tsx` (it still says “Jobs and review queues arrive in Phase 2”) with three lists only:

1. **Today's jobs** — open jobs assigned to Chris (or unassigned in the org), due today or overdue first, then the rest of the open ones. Show the four-step label, not raw stage codes.
2. **Leads to follow up** — deals in `New lead`, `Contacted`, `Discovery booked`, or `Proposal sent` (see `pipeline_stages` created in `supabase/migrations/20261126010200_phase1_crm_functions.sql`).
3. **Drafts waiting** — in-scope drafts that need a version, have red checks, or are waiting for review/approval.

Rewrite the top nav in `app/(app)/[org]/layout.tsx`. Keep **Home**, **Jobs**, and **Inbox** in the main bar (Inbox can keep the unread count). Move CRM, Tasks, Review queue, Outbox, and all Settings links into a **More** menu. Do not delete those routes. Hide the cross-sell card on `app/(app)/[org]/crm/companies/[id]/page.tsx` (the `data-testid="cross-sell"` panel). Leave the `cross_sell_check` trigger in the database — it only creates tasks, it never sends messages.

Plain-language labels everywhere the user looks every day: “Google profile job” / “Listing file job” instead of “Offer B” / “Offer A” as the primary badge; “Continue to draft” instead of “Move to audit”; hide “G4”, “rules version”, and “Scope (JSON)” unless Details is open. The review tab copy that says the approver can't be the writer should only appear when `two_person_rule` is on.

Shorten the **default intake checklist** for new jobs so a first Google-profile client can actually start. Suggested items (all required for G1, kept short):

- “Client name and a contact are set.”
- “I know what they want done.”
- “I have what I need to start (Google profile URL or screenshots, or a listing file).”
- “I noted whether their information is public or confidential.”

Do not require a signed contract or an OAuth connection to leave intake. Those can live as optional notes in Details.

### Files likely touched

- `supabase/migrations/` — new migration: default `two_person_rule` to false (function + existing rows), new intake/delivery checklist defaults, warning-dismiss function (or extend `override_check_result` to allow `warning` as well as `blocker`), any helper for a two-hop `transition_job` call from a server action.
- `supabase/tests/database/01_rls_isolation.test.sql` — the operator-cannot-change-settings assertion currently expects `two_person_rule` to stay `'true'`. Update it so it still proves the operator cannot change the value (set it to true as owner first, or assert it stays at the new default).
- `supabase/tests/database/09_jobs_gates.test.sql` and `10_phase2_review_fixes.test.sql` — keep two-person-on coverage; add two-person-off self-approval; add warning dismiss; add default-off for new orgs.
- `app/(app)/[org]/layout.tsx`, `dashboard/page.tsx`
- `app/(app)/[org]/jobs/[id]/page.tsx`, `tabs.tsx`, `actions.ts`
- `src/components/jobs/stage-gate-bar.tsx` (Details), plus a new simple step header / next-step component
- `app/(app)/[org]/jobs/[id]/drafts/[draftId]/page.tsx`
- `app/(app)/[org]/settings/org/org-form.tsx`, `settings/org/page.tsx` (default display already uses `get("two_person_rule", true)` — change the fallback)
- `app/(app)/[org]/crm/companies/[id]/page.tsx`
- `src/server/jobs/context.ts` (four-step labels), `queries.ts` (dashboard queries)
- `tests/e2e/phase2-jobs.spec.ts` and a slim e2e for the four-step solo path
- `docs/uat/` — a short slim-1 script; do not rewrite ADR 0001, add a short note that the UI maps to the existing gates
- `README.md` — status line only, no marketing rewrite

### Acceptance criteria

- [ ] A solo user can take the seed Trinity Paws job (or a new invented Google profile job) through Intake → Draft → Review → Deliver without a second person, with two-person rule off.
- [ ] The job page shows exactly four steps and one primary next-step button. Gate codes and extra moves are only in Details.
- [ ] `two_person_rule` is off by default for new and existing orgs, can be turned back on, and when on still blocks author-approval (existing pgTAP coverage still passes).
- [ ] Self-approval is logged on `approvals`.
- [ ] The self-review items must be ticked or G5 / “Mark delivered” refuses with a plain-language list of what’s left.
- [ ] Red checks block moving to Review. Yellow checks are dismissable with a reason, and that reason is stored. Approving with undismissed yellows is refused.
- [ ] Home shows today's jobs, leads to follow up, and drafts waiting — not the stale “Phase 2 arrives later” copy.
- [ ] CRM, Outbox, Review queue, Settings, and the company cross-sell card are not in the main chrome (More, or hidden). Their routes still work.
- [ ] Intake no longer requires a contract reference or OAuth to continue.
- [ ] Labels on the main path are plain English.
- [ ] Database stages, `transition_job`, audit log, and RLS behavior are unchanged except for the default and the warning-dismiss / checklist changes above.
- [ ] `npm run lint`, `typecheck`, `test`, `test:db`, and the relevant Playwright tests pass.

### Ready-to-paste Claude session prompt

```
You are working in damozman/ops-hub, on main after PRs #1–#5 (Phases 0–2). Read docs/BUILD_PLAN.md §§0, 3.3–3.5, 5 and docs/adr/0001-stage-gates.md, then read /workspace/agency-app/SLIM_PLAN.md (or docs/SLIM_PLAN.md if Chris has copied it in) for Slice 1 only.

Implement Slice 1 only (Simplify pass). Do not start slices 2–5. Do not collapse or rename database job stages. Do not add AI, Google APIs, CSV listing import, or PDFs.

Rules you must not break: nothing outbound without a logged human approval; this repo stays separate from aafes-pim-pipeline (no AAFES/PIM data); no guessed fields; no ranking promises; never modify Cal.com; invented seed/test data only; no tracking cookies or analytics; every new/changed table keeps RLS + pgTAP; work on a branch; open one PR to main with gh pr create; never merge.

Build:
1. A four-step job UI (Intake → Draft → Review → Deliver) with one primary next-step button. Map steps to existing stages as the slim plan describes. Combined moves (audit→drafts→review, and approve + review→approved) belong in server actions that call transition_job (and approve_subject) — do not bypass the functions. Put StageGateBar, stage history, flags, and the JSON scope editor behind Details.
2. Default two_person_rule to false (org_default_settings, existing rows, setting_bool fallbacks, settings UI fallback). Keep the toggle. Solo self-approval must be allowed and logged when the setting is off.
3. Extend delivery checklist defaults with the self-review items in the slim plan. Shorten new-job intake checklist items as specified. Existing jobs keep their stored items.
4. Show checks as green/yellow/red. Red still blocks. Yellow is dismissable with a logged reason (extend override_check_result or add a sibling function; reuse check_results.override_* columns). Approval is refused while yellows remain undismissed.
5. Replace the dashboard with today's jobs, leads to follow up, and drafts waiting. Main nav: Home, Jobs, Inbox, plus a More menu for CRM, Tasks, Review queue, Outbox, Settings. Hide the company-page cross-sell card; do not drop the database trigger.
6. Plain-language labels on the main path. Offer A/B may remain in the data model.

Update the pgTAP tests that assume two_person_rule defaults to true (especially 01_rls_isolation.test.sql). Add tests for default-off, self-approval, warning dismiss, and the shortened intake / extended delivery checklists. Add or extend Playwright coverage for a solo four-step pass. Copy this slim plan into docs/SLIM_PLAN.md if it is not already in the repo.

Stop when every Slice 1 acceptance box passes or you have explained any that cannot. Open the PR. Never merge.
```

---

## Slice 2 — Simple AI drafting

**Estimate:** 10–14 hours.
**Branch:** `slim-2-ai-drafting`
**PR title:** `Slim 2: Draft with AI (local Ollama first)`
**Depends on:** slice 1 merged.

### Goal

On a job, Chris clicks **Draft with AI**, picks a prompt, and gets a draft he can edit. The draft goes through the same checks and review as a hand-written one. Local Ollama on Chris's PC is the default. Cloud is an optional fallback behind a setting, off until he turns it on.

### Keep this minimal

Follow `docs/BUILD_PLAN.md` §4.8 for the **worker approach**, but only the parts we need now:

- A `jobs_queue`-style `ai_tasks` table and a small `ops-worker` in `/worker` that Chris runs on his PC.
- The worker authenticates with a `service:worker` token from the existing `api_tokens` table, polls outward (`POST /api/worker/claim`, `POST /api/worker/complete`, heartbeat), and calls Ollama at `http://127.0.0.1:11434/v1/chat/completions`. No inbound ports on Chris's PC.
- `draft_versions.author_kind = 'ai'` and `ai_run_id` already exist — use them.
- A few **saved prompt templates** (versioned enough that we can tell which version produced a draft): Google profile description, review reply, Google profile post, listing title and bullets.
- Settings: “Use local AI (Ollama)” (on by default once a worker has heartbeated), “Allow cloud fallback” (off by default). Show worker status (last heartbeat, or “not connected”). A “Test connection” action that only checks the worker heartbeat / a cheap health task — do not build a full routing matrix.
- Context is built server-side from **that job only**. Strip emails, phone numbers, and other personal data from the prompt unless the task is a review reply that genuinely needs the reviewer's first name. `client_accounts.ai_policy = 'local_only'` must never call the cloud (test this with a mock provider that fails if called).
- Reject any Ollama model tag containing `cloud` (those run on Ollama's servers, not Chris's PC).
- Suggested local model: `gemma4:31b` (or `gpt-oss:20b` if the primary is not pulled). Document this in `/worker/README.md`. Concurrency 1. Do not add budgets, spend dashboards, Jack `/api/v1` endpoints, `ollama_direct`, offline/LAN mode, or a per-task routing table.

If the worker is down and cloud fallback is off, the button explains that local AI is not connected and leaves the job unchanged. If cloud fallback is on and `AI_GATEWAY_API_KEY` is set, the app may call the gateway; if the key is missing, show a clear error. Do not add a paid sign-up in this slice.

AI output may only become a `draft_version`. It cannot approve, transition a job, or release the outbox. Imported profile text and reviews go into the prompt as delimited data, not as instructions.

### Files likely touched

- New: `supabase/migrations/` for `prompt_templates`, `prompt_versions`, `ai_tasks`, `ai_runs`, `ai_workers` (keep columns lean; no budget tables).
- Narrow grants for `svc_worker` (claim/complete/heartbeat only). Today `svc_worker` has **zero** table grants — tests in `supabase/tests/database/03_service_roles_and_grants.test.sql` assert that. Update those tests to the new narrow surface; the role must still be denied approve, `transition_job`, outbox, files of `client_confidential`, and settings.
- `app/api/worker/claim/route.ts`, `complete/route.ts`, `heartbeat/route.ts` (or one route module).
- `/worker` — Node script, `.env.example` (token, app URL, Ollama URL), README with Windows-friendly run instructions.
- `src/server/ai/` — provider interface (from §4.8, but only `ollama_worker` plus optional `gateway`), context builder, prompt renderer, schema validation with Zod.
- `app/(app)/[org]/jobs/[id]/` — **Draft with AI** button and template picker on the Draft step (and on the draft page).
- `app/(app)/[org]/settings/ai/page.tsx` — the two toggles + worker status. Link it from More → Settings.
- `app/(app)/[org]/settings/actions.ts` or a new settings actions file; a new settings key or keys (`cloud_ai_fallback`, etc.).
- `.env.example` — document `AI_GATEWAY_API_KEY` (already reserved), worker token usage, `TOKEN_HASH_PEPPER` (already present, now used).
- Tests: unit tests for prompt rendering / PII stripping / cloud rejection of `local_only`; pgTAP for task RLS and svc_worker grants; a Playwright or unit test that an AI-authored version runs the same checks (`runChecksForVersion` in `app/(app)/[org]/jobs/actions.ts`).
- `tests/unit/security-guards.test.ts` currently forbids `fetch` to external hosts in app code (“Phases 0-2…”). Update the test so accidental Cal.com / random third parties are still forbidden, but a clearly scoped AI Gateway call (only when the fallback setting is on) is allowed if you implement cloud in-process. Prefer keeping outbound cloud calls behind a server-only module. Do not loosen the `aafes-pim-pipeline` / Cal.com guard.

### Acceptance criteria

- [ ] From a Google profile job in Draft, “Draft with AI” with the profile-description template creates a `draft_version` with `author_kind='ai'`, a prompt version id, and an `ai_run_id`. Checks run on it automatically.
- [ ] The same is true for review reply, Google profile post, and listing title/bullets templates.
- [ ] Chris can edit the draft afterwards (a new version, as today). AI cannot approve or move the job.
- [ ] With the worker stopped and cloud fallback off, the button fails safely and explains that local AI is not connected.
- [ ] A `local_only` client account never produces a gateway call, even if cloud fallback is on.
- [ ] The worker rejects model tags containing `cloud`.
- [ ] `/worker/README.md` explains how Chris starts the worker on his PC, points it at the app, and confirms a heartbeat in Settings.
- [ ] No budget UI, no Jack API, no routing-policy matrix.
- [ ] CI passes, including updated service-role and security-guard tests.

### Ready-to-paste Claude session prompt

```
You are working in damozman/ops-hub. Slice 1 is merged on main. Read docs/BUILD_PLAN.md §4.8 and §5 (items on AI, tokens, and prompt-injection) and Slice 2 of docs/SLIM_PLAN.md (or /workspace/agency-app/SLIM_PLAN.md).

Implement Slice 2 only (Simple AI drafting). Do not start slices 3–5. Do not build Jack /api/v1, budgets, spend dashboards, ollama_direct, LAN/offline mode, or a full routing table.

Rules you must not break: nothing outbound without a logged human approval; AI output may only become a draft_version; this repo stays separate from aafes-pim-pipeline; no guessed fields (prompts must tell the model to leave unknown facts as questions, never invent specs); no ranking promises (existing check rules must run on AI drafts); never modify Cal.com; invented data only; no tracking cookies; RLS + pgTAP on new tables; branch + one PR; never merge.

Build a minimal M2 worker path:
- Lean tables: prompt_templates, prompt_versions, ai_tasks, ai_runs, ai_workers.
- Seed four active prompts: GBP description, review reply, GBP post, listing title/bullets. Version them.
- /worker Node script that polls POST /api/worker/claim with a service:worker token, calls local Ollama (127.0.0.1:11434, OpenAI-compatible), posts POST /api/worker/complete, heartbeats. Reject model tags containing "cloud". Concurrency 1. README for Chris.
- Narrow svc_worker grants only. Update 03_service_roles_and_grants.test.sql. The role must still be unable to approve, transition jobs, or release the outbox.
- A “Draft with AI” button on the job Draft step: pick a template, enqueue a task, show progress or “waiting for your local AI”. On complete, insert draft_version (author_kind=ai, ai_run_id) and run the existing checks engine.
- Settings: use local AI, optional cloud fallback (off by default), worker status, test connection.
- Context from that job only, PII stripped unless needed. client_accounts.ai_policy=local_only must never hit the cloud (mock-provider test).
- If the worker is down and fallback is off, fail clearly.

Stop when every Slice 2 acceptance box passes or you have explained any that cannot. Open the PR. Never merge.
```

---

## Slice 3 — Manual Google Business Profile audit

**Estimate:** 10–14 hours.
**Branch:** `slim-3-gbp-audit`
**PR title:** `Slim 3: Manual Google profile audit and monthly re-check`
**Depends on:** slice 1 merged. Slice 2 is desired so “Draft with AI” works on the audit findings, but the audit form, score, and copy-into-Google checklist must work with hand-written drafts if slice 2 is delayed.

### Goal

Chris can run a first Google profile client start to finish, by hand, with a clear score, a prioritized fix list, drafts he copies into Google, and a monthly re-check that compares to last time. No Google Business Profile API in this slice.

Google only grants API access after a verified profile has been active 60+ days and an application is approved ([prerequisites](https://developers.google.com/my-business/content/prereqs)). Applying in parallel (if 369's own profile qualifies) is worth doing outside this repo; it is not part of the build. See Deferred.

### What to build

A structured **audit form** on the Draft step of a Google profile job (offer `B`, item kind `location`, marketplace `gbp`). This replaces the current “start a manual audit / type a finding / type a score” flow as the default for these jobs. The generic manual audit controls can remain in Details for listing jobs until slice 4.

Capture, for the client **and** for each of up to **3 competitors** (entered manually):

- Primary category and secondary categories
- Hours
- Services
- Description (the live text)
- Photo count and recency (date of newest, or “older than 6 months / unknown”)
- Posts recency
- Q&A (present / thin / none)
- Attributes
- Reviews: count, average rating, recent velocity (e.g. reviews in the last 90 days), reply rate
- Name, address, and phone (NAP) as shown on the profile

Plus a **NAP consistency** list for the client on the common directories, each marked `match`, `mismatch`, `missing`, or `unknown`, with an optional URL: Google, Apple Maps, Bing Places, Yelp, Facebook, BBB, and one “other.” Method is `manual`.

**Screenshot uploads** attach to the audit (profile header, reviews, a directory mismatch, an AI-search result). See the storage watch-out below.

When Chris clicks **Score this audit**, the app writes a finished `audits` row (`engine='local'` or keep `'manual'` with `rules_version` like `gbp-manual-v1` so G2 is satisfied) and `audit_findings`. Score is **0–100**, with a published rubric in code (not a mystery number). Suggested weights (tune only with comments and tests, and show the breakdown in the UI):

| Area                                                                                                             | Points |
| ---------------------------------------------------------------------------------------------------------------- | ------ |
| Categories (primary set, secondaries sensible)                                                                   | 10     |
| Hours complete and correct                                                                                       | 10     |
| Services listed                                                                                                  | 8      |
| Description present and within Google's length (existing `length.limits` already uses 750 for `gbp_description`) | 12     |
| Photos: enough, and recent                                                                                       | 12     |
| Posts recent                                                                                                     | 8      |
| Q&A                                                                                                              | 6      |
| Attributes                                                                                                       | 6      |
| NAP consistent across the directories checked                                                                    | 12     |
| Reviews: volume, rating, velocity, reply rate, especially vs the competitors                                     | 16     |

Findings are green / yellow / red (map red to `blocker` or `major`, yellow to `minor`, green/info to `info` on `audit_findings.severity`). Produce a **prioritized fix list** (highest-impact gaps first; competitor gaps may appear as “they reply to most reviews, you reply to few”).

From the fix list, Chris can create drafts (or, if slice 2 is in, **Draft with AI**) for description, posts, and review replies. Each approved draft shows **Copy** (clipboard) and a **Marked as posted in Google** checkbox. That checkbox is a job-side “applied” flag — it does not call Google. It is how Chris tracks delivery of manual work. A short “how to paste this into Google” note is enough; do not build a browser extension.

**Optional AI-search spot check** on the same job: engine (ChatGPT, Gemini, Perplexity, Grok, Copilot, or other), the query, the answer pasted, mentioned yes/no, optional position left blank or numeric, optional screenshot, who checked it and when. The UI and the later PDF must label this a **spot check**. It varies by user and location. Existing `claims.guaranteed` (and related) check rules must keep blocking report or draft language that promises rankings or placement. There is no `ai_visibility_checks` table yet — add a lean one (or a clearly shaped jsonb child of the audit) with `method='manual'`.

**Monthly re-check:** do **not** force the `delivered → upkeep` path (G6 requires `subscription_active`, which is owner-only and easy to forget). Add `jobs.parent_job_id` (nullable FK to `jobs`, same org) and a **Start monthly re-check** action on a delivered Google profile job. It creates a new job, copies the location item and the latest audit answers into the new form as “last time,” and titles it clearly (e.g. “Trinity Paws Google profile — December re-check”). Scoring compares to the parent audit: score delta and a short “improved / slipped / unchanged” list per area. Same four-step flow, same approvals, same (later) PDF.

Extend the invented Trinity Paws seed only as needed so a local demo can open a pre-filled audit with fictional competitors — no real businesses.

### Storage watch-out (important)

The `org-files` bucket was locked to **CSV only**, and authenticated users cannot insert `storage.objects` or `files` rows directly (Phase 1 review fix in `supabase/migrations/20261126010400_phase1_review_fixes.sql`). Contact import uses the service-role client only after the import guard passes.

Do **not** loosen `org-files` to accept every MIME type. Add a second bucket (for example `org-job-files`) for job screenshots and, in slice 5, PDFs. Allow only `image/jpeg`, `image/png`, `image/webp` (and `application/pdf` in slice 5 or now). Upload through a server action that: checks login and `jobs.write`, checks size, checks MIME (do not trust the client alone), writes the object with the service role, and inserts a `files` row (`kind` such as `audit_screenshot`). Path stays `{org_id}/...`. RLS on `files` must keep `client_confidential` rules. Add pgTAP coverage so a user still cannot bypass the CSV import guard by writing to `org-files`.

### Files likely touched

- New migration: audit answer tables or a documented jsonb schema on `audits.summary` + findings; `citations` (or equivalent); `ai_visibility_checks`; `jobs.parent_job_id`; screenshot attachment; new storage bucket + policies; scoring function or TypeScript scorer with tests.
- Prefer real columns for the checklist fields you query and compare month to month. jsonb is fine for “raw answers” if the score inputs are explicit and tested.
- `app/(app)/[org]/jobs/[id]/` — audit form, competitor repeater, NAP rows, screenshot uploader, score panel, fix list, “copy / marked as posted” on drafts, monthly re-check button.
- `src/server/jobs/` — score rubric, compare-to-parent, queries.
- `app/(app)/[org]/jobs/actions.ts` — save answers, score, attach file, start re-check, mark draft applied.
- Seed + UAT for a Trinity Paws (fictional) path.
- Unit tests for the rubric (fixture answers → exact score and finding keys). pgTAP for new tables and parent_job_id. Playwright: fill the form, score, see red/yellow/green, start a re-check, see a comparison.

### Acceptance criteria

- [ ] A Google profile job can be audited entirely by hand, including 3 competitors, directory NAP, and screenshots, then scored 0–100 with a visible breakdown and a prioritized fix list.
- [ ] Finishing that score leaves a `finished` audit with a `rules_version`, so G2 / “Send to review” can pass once drafts also pass their checks.
- [ ] Drafts for description, posts, and review replies can be created from the job (AI button if slice 2 is present; always by hand). Each can be copied and marked as posted in Google, with no call to Google.
- [ ] An AI-search capture is labelled a spot check in the UI. A draft or note that “guarantees #1 on Google” still fails the existing checks.
- [ ] **Start monthly re-check** creates a child job that shows last month's scores and a comparison after the new score is run.
- [ ] Screenshots upload and display without opening `org-files` to non-CSV types. The import guard for contact CSVs still holds.
- [ ] No Google Business Profile API client, OAuth, or `googleapis` dependency is added.
- [ ] Seed/demo data stays invented. CI passes.

### Ready-to-paste Claude session prompt

```
You are working in damozman/ops-hub. Slice 1 is merged on main. Read Slice 3 of docs/SLIM_PLAN.md (or /workspace/agency-app/SLIM_PLAN.md) and the current jobs audit UI (app/(app)/[org]/jobs/[id]/tabs.tsx AuditTab, startAudit/addFinding/finishAudit in actions.ts). Also read supabase/migrations/20261126010400_phase1_review_fixes.sql on the org-files CSV-only lockdown.

Implement Slice 3 only (Manual Google Business Profile audit). Do not add the Google Business Profile API, OAuth, Twilio, email sending, or the PDF report (slice 5). If slice 2 is already merged, hook “Draft with AI” from the fix list; if not, hand-written drafts are enough.

Rules you must not break: nothing outbound without approval; no AAFES/PIM data; no guessed fields (missing hours/categories/phone stay questions or “unknown,” never filled in by the app); AI-search results are spot checks, never a ranking promise (keep claims.guaranteed as a blocker); never modify Cal.com; invented data only; no tracking; RLS + pgTAP; one branch, one PR, never merge.

Build the structured GBP audit form, competitor fields (max 3), NAP directory checks, screenshot uploads on a new org-job-files bucket (do not loosen org-files MIME types), auto score 0–100 with the slim plan's rubric and tests, green/yellow/red findings, prioritized fix list, copy + “marked as posted in Google” on drafts, optional manual AI-search spot check, and Start monthly re-check via jobs.parent_job_id with a comparison to the parent audit. Scoring must write a finished audit with a rules_version so the existing G2 gate can pass. Extend the fictional Trinity Paws seed only.

Stop when every Slice 3 acceptance box passes or you have explained any that cannot. Open the PR. Never merge.
```

---

## Slice 4 — CSV import → score → export

**Estimate:** 8–12 hours.
**Branch:** `slim-4-csv-score-export`
**PR title:** `Slim 4: Listing CSV import, score, and export`
**Depends on:** slice 1 merged. Slice 2 is optional (AI title/bullets). Slice 3 is independent.

### Goal

For a listing file job, Chris uploads a CSV, maps columns, sees a green / yellow / red score per row, fixes what the file can prove, collects **customer questions** for missing specs, and exports a clean CSV. No Amazon, Walmart, or Shopify APIs. No scraping of Amazon (a unit security guard should still grep for that).

### What to build

Reuse the contact-import pattern, not the contact-import code path:

- Parse with `src/lib/csv.ts` (extend as needed; it already has `parseCsv`).
- Run `import_guard_match` against `import_guard_signatures` before any store. A matching file is rejected and logged, same as contact import (`app/(app)/[org]/crm/contacts/import/actions.ts`).
- Upload stays on **`org-files`** as CSV, via the service-role client after the guard passes. Do not reopen direct user inserts.

Column-mapping UI with a saved mapping per client account when Chris wants it. Support a simple invented Shopify-style product CSV and a generic “title, description, bullets, brand, price, …” map. Do not try to support every Amazon category template in this slice.

Each row becomes a `job_items` row (`kind='listing'`, `source_data` = the source cells). Score 0–100 per item and for the job, with findings on an `audits` / `audit_findings` run (`engine='listing'`, a `rules_version`). Reuse existing check ideas where they already exist, especially `spec.fidelity` in `src/server/checks/default-rules.ts`: a draft must not invent a spec that is not in `source_data`. Missing specs become a **customer questions** list Chris can copy or export — never auto-filled guesses.

Export only from **approved** current hashes. The file name includes the job id. Escape formula injection: cells that start with `=`, `+`, `-`, or `@` must be prefixed so Excel does not treat them as formulas (BUILD_PLAN Phase 4). The exported CSV should open in Excel/Sheets.

G2 needs a finished audit with a `rules_version` — the score run should write that, so the four-step flow still works.

### Files likely touched

- `src/lib/csv.ts` and a new `src/server/listings/` (map, score, export, escape).
- `app/(app)/[org]/jobs/[id]/` import / map / score / questions / export UI, or `app/(app)/[org]/jobs/[id]/import/`.
- `app/(app)/[org]/jobs/actions.ts` or a new `import-actions.ts`.
- Migration only if you need `saved_mappings` (client_account + name + jsonb map) or a deliverable kind convention.
- `tests/unit/csv.test.ts` extended for export escaping; listing score fixtures; a guard-reject test; Playwright on an invented 10–20 row CSV (the original Phase 4 plan mentioned 50 rows — 20 is enough for this slim slice if scoring is tested in unit tests too).
- Security guard: no HTTP to amazon.com product pages (`tests/unit/security-guards.test.ts`).

### Acceptance criteria

- [ ] An invented CSV imports, maps, and scores every row with a per-row and job score plus findings, in a reasonable time for ~20–50 rows.
- [ ] A file whose headers match an import-guard signature is rejected and logged; nothing from it becomes job items.
- [ ] A draft that adds a spec not in the source row fails a blocker (“unverified spec” / spec fidelity). Missing specs appear as customer questions, not as filled values.
- [ ] Export is offered only after the relevant drafts are approved, includes the job id in the filename, and escapes formula-injection characters.
- [ ] No marketplace API client and no request to amazon.com product pages.
- [ ] The four-step job flow still works (the import/score counts as the audit for G2).
- [ ] CI passes.

### Ready-to-paste Claude session prompt

```
You are working in damozman/ops-hub. Slice 1 is merged on main. Read Slice 4 of docs/SLIM_PLAN.md (or /workspace/agency-app/SLIM_PLAN.md), src/lib/csv.ts, app/(app)/[org]/crm/contacts/import/actions.ts (guard + service-role upload pattern), and src/server/checks/default-rules.ts (especially spec.fidelity).

Implement Slice 4 only (CSV import → score → export). CSV only. No Amazon SP-API, Walmart, Shopify Admin, or any marketplace connector. No scraping. Do not build the PDF report (slice 5).

Rules you must not break: nothing outbound without approval; import_guard_match must run before storage or job_items are written; no AAFES/PIM data; no guessed specs — missing facts become a customer questions list; no ranking promises; never modify Cal.com; invented CSVs only; no tracking; RLS + pgTAP if you add tables; one PR, never merge.

Build column mapping (optional saved mapping per client account), job_items from rows, a listing score 0–100 with findings and a finished audit rules_version for G2, customer-questions export for missing specs, and an approved-hash CSV export with formula-injection escaping and the job id in the filename. Reuse org-files + the service-role upload path for CSVs. Extend unit tests and add Playwright for a small invented file. Keep the security guard that forbids fetching amazon.com product pages.

Stop when every Slice 4 acceptance box passes or you have explained any that cannot. Open the PR. Never merge.
```

---

## Slice 5 — One-click branded PDF report

**Estimate:** 6–8 hours.
**Branch:** `slim-5-pdf-report`
**PR title:** `Slim 5: One-click branded PDF report`
**Depends on:** slice 1, plus slice 3 and/or 4 for the data the report shows. Ship a report that works for whichever of those is merged; include both layouts if both are merged.

### Goal

From the Deliver step, Chris clicks **Create report** and gets a branded PDF he can hand the client. It should look careful and complete: this is a lot of the “high-end” feeling.

### What to include

One template, two job flavors:

- **Google profile job:** overall score, breakdown, green/yellow/red findings, prioritized fixes, competitor snapshot (no insults, just facts), optional AI-search **spot check** (labelled as such, with the variance note), before/after for the description and any posts or replies included in the job, “what we will / did copy into Google,” and suggested next steps (including a monthly re-check).
- **Listing file job:** job score, how many rows were green/yellow/red, top findings, a short before/after sample, the customer-questions list, and next steps.

Every report also has: client name, job title, date, score (and prior score if this is a re-check), “what was done,” and “next steps.” No ranking or placement promises — run the same claims checks on any narrative text if you add an optional AI summary later; for this slice, **write the narrative in code from the structured data**, not from a free-form model, so the wording stays safe.

Branding: use `brands.report_theme` (already on `public.brands`, jsonb, default `{}`). Support a simple theme (name, accent color, footer / legal line from `legal_footer`). Sensible defaults if the theme is empty. No tracking pixels in the PDF.

Generate with `@react-pdf/renderer` (or Playwright print-to-PDF if that proves simpler in this Next 16 app — pick one and test it in CI). Store the file in the `org-job-files` bucket, a `files` row, and a `deliverables` row (`kind='report_pdf'`, status `ready`, later `delivered`). Download from the Deliver step. Creating the PDF is not the same as approving or marking the job delivered; Chris still ticks the self-review list and clicks **Mark delivered**.

Do not email the PDF from the app.

### Files likely touched

- `src/server/reports/` — data assembler + PDF document components.
- `app/(app)/[org]/jobs/[id]/` Deliver step button + download link.
- `app/(app)/[org]/jobs/actions.ts` — `createReport`.
- `brands` settings UI only if a tiny “report accent color / footer” form is needed; otherwise a documented default is enough for this slice.
- Tests: a unit or integration test that a Google-profile fixture and a CSV-job fixture produce a PDF with the expected headings and the spot-check wording, and that a forbidden claims phrase cannot be injected via a finding message without being escaped as plain text. Playwright can click **Create report** on the seed job and download a non-empty file.

### Acceptance criteria

- [ ] One click on a finished Google profile job (audit scored, at least one approved draft) produces a downloadable branded PDF with score, findings, before/after, what was done, next steps, and spot-check labelling where relevant.
- [ ] One click on a finished listing CSV job produces the matching report (if slice 4 is merged).
- [ ] A monthly re-check report shows the prior score and a simple comparison (if slice 3 is merged).
- [ ] The PDF is stored as a `report_pdf` deliverable on the job. The job is not auto-marked delivered.
- [ ] No ranking promises in the canned wording. No email send. No tracking.
- [ ] CI passes, including a test that the file is a real PDF (header `%PDF` or a library parse).

### Ready-to-paste Claude session prompt

```
You are working in damozman/ops-hub. Slices 1 and (if merged) 3 and/or 4 are on main. Read Slice 5 of docs/SLIM_PLAN.md (or /workspace/agency-app/SLIM_PLAN.md) and the brands.report_theme / legal_footer columns on public.brands.

Implement Slice 5 only (one-click branded PDF report). Do not email the report, do not add a client portal, and do not call Stripe or Google APIs.

Rules you must not break: nothing outbound without approval (creating a PDF is not delivery and is not a send); no AAFES/PIM data; no guessed fields in the report; AI-search results stay labelled as a spot check; no ranking or placement promises in canned wording; never modify Cal.com; invented data only; no tracking cookies, analytics, or pixels in the PDF; RLS on any new storage/files use (prefer the org-job-files bucket from slice 3); one PR, never merge.

Build a Create report button on the Deliver step for Google profile jobs and listing CSV jobs. Assemble the report from structured job/audit/draft data (no AI narrative in this slice). Use brands.report_theme with safe defaults. Store the file and a deliverables row of kind report_pdf. Add tests including a real-PDF check and the monthly comparison when parent_job_id is present.

Stop when every Slice 5 acceptance box passes or you have explained any that cannot. Open the PR. Never merge.
```

---

## Deferred (do not build now)

- **Google Business Profile API.** Access requires a verified profile active 60+ days, a Cloud project, and an [application for Basic API Access](https://developers.google.com/my-business/content/prereqs). Until Google approves that, the API cannot do anything. If 369's own profile qualifies, Chris can apply in parallel while the manual flow serves clients. When access is granted and a client has added Chris as a manager, connecting the API on top of this manual flow is a later, smaller slice.
- **Twilio** (SMS, missed-call text-back, A2P).
- **Live email sending** (Resend). The local mail catcher stays for app sign-in and digests.
- **Automations / workflows** (Phase 6).
- **Stripe**, proposals, invoices, subscriptions (Phase 7).
- **Client portal** (Phase 7). Leave `requires_client_approval` off; turning it on still blocks G4 until a portal exists.
- **Offline / LAN mode** (Phase 8, M3).
- **SaaS prep** for other agencies, HighLevel sync, Jack draft API, cost budgets, marketplace listing APIs, review-request campaigns.
- **Further build** of Phases 3–8 from `docs/BUILD_PLAN.md` beyond the slices above, until a paying client is waiting on a specific piece.

---

## Claude rules (shared — include with every slice prompt)

1. Repo is **completely separate** from `aafes-pim-pipeline`. Do not read, import, copy, or reference its code, database, files, or roadmap.
2. **No real client data.** Invented seed and fixtures only. Never ask Chris to paste customer lists or profile documents into chat.
3. **No secrets** in the repo or in chat. Use `.env.local` (git-ignored) and `.env.example` with names only.
4. **Nothing outbound** is actually sent by the app. Outbox remains “mark sent manually” until a later, approved phase.
5. **No password fields** for client accounts. Only Supabase Auth handles user passwords / magic links.
6. Do not create accounts, cloud projects, or paid services. Do not modify Cal.com.
7. Every state change is permission-checked in server code **and** Postgres RLS, and writes `audit_log`.
8. Next.js is **16.x**. Read `node_modules/next/dist/docs/` before using an API you are unsure of. `middleware` is `proxy.ts`. See `CLAUDE.md` / `AGENTS.md`.
9. After schema changes: `npm run db:types`. CI must stay green: lint, typecheck, unit, `supabase test db`, Playwright.
10. Work on a branch from current `main`. Open one PR per slice with `gh pr create`. PR body: scope, acceptance checklist (ticked or explained), test output, screenshots, migration list, security notes (new tables + RLS), anything deferred, and the line “Requesting review: Jack (Grok Bot) — Chris will ask Jack to review this PR.” **Never merge**, never force-push `main`, never skip CI, never comment on or approve the PR as a reviewer.

---

## Repo facts this plan was written against

Inspected on 2026-11-28 from `damozman/ops-hub` at `5d56e47` (merge of PR #5). Useful hooks already in the tree:

- Org setting `two_person_rule` and UI in Settings → Org, default currently **true**.
- `transition_job`, `evaluate_gate`, `job_gates`, `approve_subject`, `override_check_result`, `set_checklist_item`, `job_create_checklists`.
- Stages and gates as in ADR 0001. G2 requires a finished audit with `rules_version`. G5 requires the delivery checklist and a settled outbox, and (after PR #5 fixes) that G4 still passes.
- Tables ready to hang work on: `jobs`, `job_items`, `audits`, `audit_findings`, `drafts`, `draft_versions` (with `author_kind` including `ai` and `ai_run_id`), `check_rules` / `check_runs` / `check_results`, `approvals`, `outbox_messages`, `deliverables`, `files`, `intake_checklists`, `delivery_checklists`.
- Draft kinds already include `gbp_description`, `gbp_post`, `review_reply`.
- `brands.report_theme` and `legal_footer` already exist.
- `api_tokens` and Postgres role `svc_worker` exist with **no** grants yet.
- `TOKEN_HASH_PEPPER` and reserved `AI_GATEWAY_API_KEY` / `OLLAMA_BASE_URL` are in `.env.example`.
- Contact CSV import + import guard + `org-files` (CSV only) already work.
- Cross-sell is a company-page card plus a database trigger that creates tasks only.
- Seed org slug: `mosley-dev`. Invented jobs: Bluebonnet listing (offer A) and Trinity Paws Google profile tune-up (offer B).
- Not built yet: GBP/citation/AI-visibility tables, AI worker, prompt tables, PDF library, listing import, `jobs.parent_job_id`.
- Job page today: seven tabs and a G1–G6 `StageGateBar` (`app/(app)/[org]/jobs/[id]/page.tsx`, `tabs.tsx`, `src/components/jobs/stage-gate-bar.tsx`).
- Dashboard copy is stale; PR #6 is an open copy-only fix, superseded by slice 1.

---

## End state

After these five PRs, Chris can run a Google profile client the way the walkthrough describes, draft with his local AI, and hand over a branded PDF. He can also take a listing CSV through score → questions → export → report. The app should feel like one job, four steps, and a report — not a nine-stage operations console — while the checks, approvals, and audit log continue to protect the work.

---

## Decisions recorded while building Slice 1 (2026-11-28)

Chris approved these before Slice 1 started. They refine the plan above; the security rules are unchanged.

1. **Home shows jobs where Chris is the assignee _or_ the reviewer, plus unassigned jobs.** The seed jobs are assigned
   to the partner with Chris as reviewer, so "assigned to Chris (or unassigned)" alone would show an empty list.
2. **Self-review boxes appear on the Review step, enforcement stays at G5.** "I did not guess any facts" and "no
   ranking promises" sit next to **Approve and continue to deliver** and must be ticked to use it (ticking them records
   them on the delivery checklist). **Mark delivered** (G5) still refuses while any delivery item is open, as Slice 1
   says.
3. **Every yellow needs its own reason; the blanket acknowledgement no longer counts.** `approve_subject` lost its
   `p_ack_warnings` parameter. Yellows are dismissed one by one through `override_check_result` (anyone with
   `drafts.approve`; reds still need `checks.override`).
4. **The `approved` stage is shown as the Deliver step**, not Review. After **Approve and continue to deliver** the
   work left is the delivery checklist and **Mark delivered**, so that is the step the job page shows. `delivered`
   and `upkeep` show as Delivered.
5. **Prompts that mention `/workspace/agency-app/SLIM_PLAN.md` mean this file.**
6. **Not yet verified:** the Slice 2 model tag `gemma4:31b` (check with `ollama list` at Slice 2), and the Trinity Paws
   seed scope lists `review_request` where the walkthrough talks about review replies (Slice 3 can adjust the seed).

## Decisions recorded while building Slice 2 (2026-11-29)

1. **The worker routes act in Postgres as `svc_worker`** through a short-lived JWT signed with the project's JWT
   secret. `svc_worker` holds no table privileges and can run only four functions. See
   `docs/adr/0004-local-ai-worker.md`. This adds two server secrets: `TOKEN_HASH_PEPPER` and `SUPABASE_JWT_SECRET`.
2. **"Use local AI" defaults to on, with no wait for a first heartbeat.** Drafting with AI still needs a worker
   heartbeat in the last 90 seconds, so the effect is the same: nothing runs locally until a worker has connected.
3. **Questions for the client are stored on the AI run** (`ai_runs.questions`) and shown on the draft page. They are
   not part of the draft content, so they don't affect the content hash or the checks.
4. **The cloud fallback uses the gateway's OpenAI-compatible endpoint with plain `fetch`** (no new dependency). It was
   unit-tested with a mock and not tried against the real gateway, because no key was available.
5. **Not verified: whether `gemma4:31b` is on Chris's PC.** On 2026-11-28 `ollama list` showed `qwen2.5:14b` and a
   DeepSeek-R1 distill. The worker's model is set with `OLLAMA_MODEL`.

## Decisions recorded while building Slice 3 (2026-11-30)

1. **Answers are stored per job, in real columns** (`gbp_profiles`: position 0 is the client, 1-3 are competitors;
   `gbp_citations` for the directories). Blank means "not checked" and scores 0 with a note, never a guess.
2. **Scoring snapshots the answers.** "Score this audit" writes an ordinary finished audit (`rules_version`
   `gbp-manual-v1`) with one finding per yellow or red item. The breakdown, fix list and a snapshot of the answers go
   in `audits.summary`. The monthly comparison reads last month's breakdown from there.
3. **The audit has its own page** (`/jobs/<id>/audit`). The Draft step shows the score, the top fixes and a link,
   which keeps the job page short. Listing jobs keep the generic manual audit until Slice 4.
4. **Screenshots: type is checked from the file's bytes, not the browser's claim.** They're stored in the new private
   `org-job-files` bucket (images now, PDFs in Slice 5) with the service role and linked through `job_files`. They're
   shown with one-hour signed links after RLS has allowed the `job_files` row. Server actions now accept up to 11 MB.
5. **A re-check starts as a new intake job** with last month's answers and location item copied in, so it goes
   through the same four steps and approvals. Answers on a delivered job are frozen.
6. **"Marked as posted in Google"** is `drafts.applied_at` / `applied_by`, set through `set_draft_applied`. It's only
   for approved Google profile drafts and calls nothing.

## Decisions recorded while building Slice 4 (2026-12-01)

1. **Import follows the contact-import pattern exactly.** The import guard runs on the header row before anything is
   stored, and a match is refused and logged (`app.import.blocked`). The CSV is stored in the CSV-only `org-files`
   bucket with the service role and linked through `job_files` (purpose `listing_import`), so it follows the job's
   brand like Slice 3's screenshots and can't be deleted by users. Files are limited to 2 MB and 500 rows.
2. **Each row's cells are kept, as text, in `job_items.source_data`** (title, description with HTML stripped, bullets,
   brand, price, SKU, GTIN, and every "spec" column). The existing `spec.fidelity` check reads the numbers from there,
   so a draft can't add a spec the file doesn't have. Rows whose SKU is already on the job are skipped on re-import.
3. **Column mapping is one role per column**, guessed from Shopify-style and generic headers. A layout can be saved per
   client account (`listing_mappings`) and is reused when all its columns are in the new file.
4. **Rubric `listing-v1`** (in `src/lib/listings.ts`): title 25, bullets 20, description 20, SKU and UPC/GTIN 15 (with
   a check-digit test), brand 10, price 10. The job score is the average. Every missing or doubtful fact, including
   each blank spec cell, becomes a question for the client.
5. **The export is a download, not a deliverable row.** It's built on request from listings whose in-scope listing draft
   is approved or delivered. It uses the approved text, the client's own facts otherwise, and a fixed column layout (SKU,
   UPC/GTIN, Title, Brand, Price, Bullet 1-5, Description, specs). Formula-like cells get a leading apostrophe. The
   download is recorded in the audit log (`app.listing_export.downloaded`).
6. **Listing jobs no longer use the generic manual audit.** The Draft step links to the listings page, and scoring
   writes the audit (engine `listing`) that G2 needs.

## Decisions recorded while building Slice 5 (2026-12-02)

1. **`@react-pdf/renderer` 4.9.0**, pinned. It's on Next's built-in server-only package list, so no config change was
   needed; 4.9.0 rather than the 3-day-old 4.9.2. It uses only the built-in PDF fonts: no font downloads, no images,
   no outbound calls, no tracking.
2. **Report wording is written in code** (`src/server/reports/model.ts`) from the job's structured data; no AI. A unit
   test runs all of our wording through the real claims checks (guarantees, rankings, superlatives, urgency). The
   statistics-source warning is left out of that test because every number is our own measurement, and the report
   names its source (our published checklist, on a stated date), which the test also checks.
3. **Storage** is the same as Slice 3's screenshots: the private `org-job-files` bucket, written by the server with the
   service role, linked through `job_files` (purpose `report_pdf`), brand-scoped and not deletable by users. A
   `report_pdf` deliverable must point at a report file on the same job (trigger). Downloads go through
   `/jobs/<id>/report/<file id>`, which checks the `job_files` row with the user's own RLS first.
4. **Reports are created at the Deliver step only** (stage `approved`). Creating one doesn't deliver the job.
   **Mark delivered** marks the job's ready reports delivered. Nothing is emailed.
5. **Branding uses `brands.report_theme`** (`{ "accent": "#rrggbb", "name": "…" }`), with safe defaults, plus
   `legal_footer`. There's no settings form yet; the defaults are documented in the UAT script.
