# ADR 0004: Local AI worker acts as a restricted Postgres role

Date: 2026-11-29 · Status: accepted · Slim 2

## Context

Slice 2 adds "Draft with AI". A worker on Chris's PC runs Ollama and must be able to fetch AI tasks and return drafts,
and nothing else. BUILD_PLAN §5.4 says service tokens map to restricted Postgres roles. Phase 0 created `svc_worker`
with no grants, and `audit_row` already treats a JWT whose `role` is `svc_worker` as a service actor.

## Decision

- **Tokens.** An owner/admin creates a worker token in Settings → AI. The server generates `ohw_` + 32 random bytes,
  shows it once, and stores only `HMAC-SHA256(TOKEN_HASH_PEPPER, token)` in `api_tokens` (kind `service:worker`, 90
  days, through `ai_create_worker_token`). Revoking sets `revoked_at`.
- **Routes act as `svc_worker`.** `/api/worker/{heartbeat,claim,complete}` hash the bearer token with the pepper and
  call the database with a 60-second JWT `{role: "svc_worker"}` signed with the project's JWT secret
  (`SUPABASE_JWT_SECRET`, server only). PostgREST switches into `svc_worker` (the migration grants it to
  `authenticator`).
- **`svc_worker` holds no table privileges.** It can execute four SECURITY DEFINER functions:
  - `worker_heartbeat`, `worker_claim` and `worker_complete`, each of which verifies the token hash itself;
  - `ai_cloud_complete`, used only by the app's own cloud-fallback path.

  It cannot approve, transition jobs, release the outbox, tick checklists, or read settings or files (pgTAP 03 and
  12).

- **AI output only becomes a draft version.** `ai_record_result` inserts a `draft_versions` row with
  `author_kind = 'ai'`, no human author, and `ai_run_id` (a new check constraint requires the run for AI versions).
  Signed-in users can't set `author_kind` (the column isn't granted to them). The checks engine runs on the version,
  and a human approves it as usual.
- **Local first; cloud only by opt-in.** `ai_enqueue` refuses `local` without a heartbeat in the last 90 seconds. It
  refuses `cloud` unless the `cloud_ai_fallback` setting is on and the client account isn't `local_only`, and
  `ai_cloud_complete` checks `local_only` again. The app makes the same decision first (`src/server/ai/routing.ts`),
  so nothing is created when the AI can't run.
- **Cloud tags are refused.** The worker refuses any model tag containing `cloud`, `worker_complete` refuses it, an
  `ai_runs` check constraint forbids it for `ollama_worker`, and heartbeats drop cloud tags from the model list.

## Consequences

- The server needs two more secrets, `TOKEN_HASH_PEPPER` and `SUPABASE_JWT_SECRET`. Without them the AI screens say
  what's missing and the routes answer 503.
- This relies on the project's legacy HS256 JWT secret. A hosted project that only has asymmetric signing keys would
  need a different way to reach `svc_worker`; revisit when we deploy.
- No budgets, routing table, Jack API, `ollama_direct` or LAN mode (out of scope for Slim 2).
