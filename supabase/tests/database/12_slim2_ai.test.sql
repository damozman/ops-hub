begin;
\ir _helpers.psql
select plan(78);

-- Slim 2: Draft with AI. Tables, RLS per role, svc_worker's narrow surface, local_only never cloud.
-- All data invented. Worker tokens here are fixed test hashes, not real tokens.
create function tests.job_a() returns uuid language sql immutable as $$ select '81000000-0000-4000-8000-000000000001'::uuid $$;
create function tests.job_b() returns uuid language sql immutable as $$ select '81000000-0000-4000-8000-000000000002'::uuid $$;
create function tests.acct_a() returns uuid language sql immutable as $$ select '80000000-0000-4000-8000-000000000001'::uuid $$;
create function tests.d_b() returns uuid language sql immutable as $$ select '87000000-0000-4000-8000-000000000001'::uuid $$;
create function tests.d_b2() returns uuid language sql immutable as $$ select '87000000-0000-4000-8000-000000000002'::uuid $$;
create function tests.d_a() returns uuid language sql immutable as $$ select '87000000-0000-4000-8000-000000000003'::uuid $$;
create function tests.h1() returns text language sql immutable as $$ select repeat('a', 64) $$;
create function tests.h2() returns text language sql immutable as $$ select repeat('b', 64) $$;
create function tests.pv(p_key text) returns uuid language sql stable security definer set search_path = public as $$
  select v.id from public.prompt_versions v join public.prompt_templates t on t.id = v.template_id
  where t.key = p_key order by v.version desc limit 1 $$;
create function tests.input() returns jsonb language sql immutable as $$
  select '{"messages": [{"role": "system", "content": "s"}, {"role": "user", "content": "u"}]}'::jsonb $$;
create function tests.task(p_draft uuid) returns uuid language sql stable security definer set search_path = public as $$
  select id from public.ai_tasks where draft_id = p_draft
  order by (status in ('queued', 'claimed')) desc, (status = 'done') desc, created_at desc limit 1 $$;
grant execute on all functions in schema tests to authenticated, anon, service_role;
-- Test-only (rolled back): let svc_worker call pgTAP and the helpers so failures can be asserted as that role.
grant usage on schema extensions, tests to svc_worker;
grant execute on all functions in schema extensions, tests to svc_worker;

-- Drafts to work on: two on Trinity Paws (369, Google profile), one on Bluebonnet (FPD).
insert into drafts (id, org_id, job_id, kind, title) values
  (tests.d_b(), tests.org_main(), tests.job_b(), 'gbp_description', 'Profile description'),
  (tests.d_b2(), tests.org_main(), tests.job_b(), 'gbp_post', 'Spring post'),
  (tests.d_a(), tests.org_main(), tests.job_a(), 'listing', 'Wildflower listing');

-- ===========================================================================
-- Prompts: seeded, versioned, read-only
-- ===========================================================================
select is((select array_agg(key order by key) from prompt_templates),
  array['gbp_description', 'gbp_post', 'listing_copy', 'review_reply'], 'prompts: the four templates are seeded');
select is((select count(*) from prompt_versions where version = 1), 4::bigint, 'prompts: each has version 1');
select tests.act_as(tests.u_viewer());
select is((select count(*) from prompt_templates), 4::bigint, 'prompts: a member (viewer) can read them');
select throws_ok($$ update prompt_versions set system_prompt = 'x' $$, '42501', null, 'prompts: members cannot edit a version');
select tests.act_as_role('anon');
select throws_ok($$ select count(*) from prompt_templates $$, '42501', null, 'prompts: anon cannot read them');
select tests.reset_role();
select throws_ok($$ update prompt_versions set system_prompt = 'x' $$, '42501', null, 'prompts: versions are append-only even for the owner role');

-- ===========================================================================
-- Worker tokens
-- ===========================================================================
select tests.act_as(tests.u_partner());
select throws_ok($$ select public.ai_create_worker_token(tests.org_main(), 'Partner PC', tests.h1()) $$, '42501', null,
  'tokens: an operator cannot create a worker token');
select tests.act_as(tests.u_owner());
select throws_ok($$ select public.ai_create_worker_token(tests.org_main(), 'Chris PC', 'not-a-hash') $$, '22023', null,
  'tokens: only a hex hash is accepted');
select lives_ok($$ select public.ai_create_worker_token(tests.org_main(), 'Chris PC', tests.h1()) $$, 'tokens: the owner creates one');
select public.ai_create_worker_token(tests.org_main(), 'Spare PC', tests.h2());
select throws_ok($$ select token_hash from api_tokens $$, '42501', null, 'tokens: the owner still cannot read the hash');
select tests.reset_role();
select is((select kind || ':' || (expires_at <= now() + interval '90 days')::text from api_tokens where token_hash = tests.h1()),
  'service:worker:true', 'tokens: kind service:worker, expires within 90 days');

-- ===========================================================================
-- svc_worker: four functions, nothing else
-- ===========================================================================
select tests.act_as_role('svc_worker');
select throws_ok($$ select public.worker_heartbeat(repeat('c', 64), '{}', 'test') $$, '42501', null, 'worker: an unknown token is refused');
select lives_ok($$ select public.worker_heartbeat(tests.h1(), array['gemma4:31b', 'gemma4:31b-cloud', 'qwen2.5:14b'], '0.1.0') $$,
  'worker: heartbeat with a valid token');
select throws_ok($$ select count(*) from public.ai_tasks $$, '42501', null, 'worker: cannot read ai_tasks directly');
select throws_ok($$ select count(*) from public.drafts $$, '42501', null, 'worker: cannot read drafts');
select throws_ok($$ select count(*) from public.api_tokens $$, '42501', null, 'worker: cannot read api_tokens');
select throws_ok($$ insert into public.draft_versions (org_id, draft_id, content) values (tests.org_main(), tests.d_b(), '{"body": "x"}') $$,
  '42501', null, 'worker: cannot insert draft versions directly');
select throws_ok($$ select public.approve_subject('draft_version', gen_random_uuid(), 'approved') $$, '42501', null, 'worker: cannot approve');
select throws_ok($$ select public.transition_job(tests.job_b(), 'audit') $$, '42501', null, 'worker: cannot move jobs');
select throws_ok($$ select public.release_outbox(gen_random_uuid()) $$, '42501', null, 'worker: cannot release the outbox');
select throws_ok($$ select public.ai_enqueue(tests.d_b(), tests.pv('gbp_description'), 'local', tests.input()) $$, '42501', null,
  'worker: cannot queue tasks');
select tests.reset_role();
select is((select models from ai_workers w join api_tokens t on t.id = w.token_id where t.token_hash = tests.h1()),
  array['gemma4:31b', 'qwen2.5:14b'], 'worker: cloud model tags are dropped from the reported list');
select ok((select last_heartbeat_at > now() - interval '1 minute' from ai_workers w join api_tokens t on t.id = w.token_id
           where t.token_hash = tests.h1()), 'worker: the heartbeat is recorded');
select is(
  (select array_agg(p.proname::text order by p.proname) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and has_function_privilege('svc_worker', p.oid, 'execute')
      and p.proname !~ '^(canonical_|is_api_role|outbox_content_hash)'),
  array['ai_cloud_complete', 'worker_claim', 'worker_complete', 'worker_heartbeat'],
  'worker: svc_worker can execute exactly the four worker functions');

-- ===========================================================================
-- Queueing (signed-in users)
-- ===========================================================================
select tests.act_as(tests.u_viewer());
select throws_ok($$ select public.ai_enqueue(tests.d_b(), tests.pv('gbp_description'), 'local', tests.input()) $$, '42501', null,
  'queue: a viewer cannot ask for an AI draft');
select tests.act_as(tests.u_partner());
select throws_like($$ select public.ai_enqueue(tests.d_b(), tests.pv('gbp_post'), 'local', tests.input()) $$,
  '%writes a gbp_post draft, not a gbp_description%', 'queue: the prompt must match the draft type');
select throws_ok($$ select public.ai_enqueue(tests.d_b(), tests.pv('gbp_description'), 'local', '{}') $$, '22023', null,
  'queue: the input needs messages');
select lives_ok($$ select public.ai_enqueue(tests.d_b(), tests.pv('gbp_description'), 'local', tests.input()) $$,
  'queue: an operator queues a local AI draft');
select throws_ok($$ select public.ai_enqueue(tests.d_b(), tests.pv('gbp_description'), 'local', tests.input()) $$, '23505', null,
  'queue: one live task per draft');
select tests.reset_role();
select is((select status || ':' || target || ':' || requested_by::text from ai_tasks where id = tests.task(tests.d_b())),
  'queued:local:' || tests.u_partner()::text, 'queue: waiting for the local worker, with who asked');

-- RLS on tasks: brand and membership.
select tests.act_as(tests.u_brandlimited());
select is((select count(*) from ai_tasks where draft_id = tests.d_b()), 1::bigint, 'rls: a 369-only member sees the 369 task');
select tests.act_as(tests.u_outsider());
select is((select count(*) from ai_tasks), 0::bigint, 'rls: an outsider sees no tasks');
select is((select count(*) from ai_workers), 0::bigint, 'rls: an outsider sees no workers');
select tests.act_as(tests.u_client());
select is((select count(*) from ai_tasks), 0::bigint, 'rls: the client role sees no tasks');
select tests.act_as(tests.u_viewer());
select throws_ok($$ update ai_tasks set status = 'done' $$, '42501', null, 'rls: members cannot write tasks directly');
select ok((select count(*) from ai_workers where org_id = tests.org_main()) >= 1, 'rls: a member can see worker status');
select tests.reset_role();

-- ===========================================================================
-- Claim and complete
-- ===========================================================================
select tests.act_as_role('svc_worker');
select is((public.worker_claim(tests.h1()) ->> 'id')::uuid, tests.task(tests.d_b()), 'worker: claims the queued task');
select is(public.worker_claim(tests.h1()), null::jsonb, 'worker: nothing else to claim');
select throws_like($$ select public.worker_complete(tests.h1(), tests.task(tests.d_b()), 'gemma4:31b-cloud', 'ok', '{"body": "x"}', '[]', null, 10, 1, 1) $$,
  '%cloud model tags are not allowed%', 'worker: a cloud model tag is refused');
select throws_like($$ select public.worker_complete(tests.h2(), tests.task(tests.d_b()), 'gemma4:31b', 'ok', '{"body": "x"}', '[]', null, 10, 1, 1) $$,
  '%no longer assigned to this worker%', 'worker: another worker cannot complete it');
select lives_ok($$ select public.worker_complete(tests.h1(), tests.task(tests.d_b()), 'gemma4:31b', 'ok',
                   '{"body": "Family-run dog grooming in Fort Worth (fictional)."}', '["What are your Saturday hours?"]', null, 1200, 300, 80) $$,
  'worker: completes with a draft');
select tests.reset_role();
select is((select author_kind || ':' || coalesce(author_id::text, 'none') || ':' || (ai_run_id is not null)::text
           from draft_versions where draft_id = tests.d_b()), 'ai:none:true', 'result: an AI version with its run and no human author');
select is((select r.provider || ':' || r.model || ':' || r.status || ':' || (r.prompt_version_id = tests.pv('gbp_description'))::text || ':' || (r.questions ->> 0)
           from ai_runs r join draft_versions v on v.ai_run_id = r.id where v.draft_id = tests.d_b()),
  'ollama_worker:gemma4:31b:ok:true:What are your Saturday hours?', 'result: the run records provider, model, prompt version and questions');
select is((select status || ':' || (result_version_id = (select current_version_id from drafts where id = tests.d_b()))::text
           from ai_tasks where id = tests.task(tests.d_b())), 'done:true', 'result: the task is done and points at the current version');
select ok(exists (select 1 from audit_log where subject_type = 'ai_runs' and actor_kind = 'service'),
  'result: the run is in audit_log as a service actor');
select is((select count(*) from events where type = 'ai.draft_written' and subject_id = tests.d_b()), 1::bigint, 'result: emits ai.draft_written');
select throws_ok($$ update ai_runs set status = 'error' $$, '42501', null, 'result: runs are append-only');

-- A user cannot pass their own writing off as AI.
select tests.act_as(tests.u_partner());
select throws_ok($$ insert into draft_versions (org_id, draft_id, content, author_kind, ai_run_id)
                    values (tests.org_main(), tests.d_b(), '{"body": "Mine."}', 'ai', null) $$, '42501', null,
  'authorship: a signed-in user cannot set author_kind (the column is not granted)');
select tests.reset_role();

-- Invalid output: one retry, then failed.
select tests.act_as(tests.u_partner());
select public.ai_enqueue(tests.d_b2(), tests.pv('gbp_post'), 'local', tests.input());
select tests.act_as_role('svc_worker');
select public.worker_claim(tests.h1());
select public.worker_complete(tests.h1(), tests.task(tests.d_b2()), 'gemma4:31b', 'invalid', null, '[]', 'not JSON', 50, null, null);
select tests.reset_role();
select is((select status || ':' || attempts from ai_tasks where id = tests.task(tests.d_b2())), 'queued:1', 'retry: bad output goes back to the queue once');
select tests.act_as_role('svc_worker');
select public.worker_claim(tests.h1());
select public.worker_complete(tests.h1(), tests.task(tests.d_b2()), 'gemma4:31b', 'invalid', null, '[]', 'not JSON', 50, null, null);
select tests.reset_role();
select is((select status from ai_tasks where id = tests.task(tests.d_b2())), 'failed', 'retry: a second bad answer fails the task');
select is((select count(*) from ai_runs where task_id = tests.task(tests.d_b2())), 2::bigint, 'retry: both attempts are recorded');

-- ===========================================================================
-- Local AI off, worker down, cancel
-- ===========================================================================
update settings set value = 'false' where org_id = tests.org_main() and key = 'use_local_ai';
select tests.act_as(tests.u_partner());
select throws_like($$ select public.ai_enqueue(tests.d_b2(), tests.pv('gbp_post'), 'local', tests.input()) $$, '%turned off%',
  'local off: queueing is refused');
select tests.reset_role();
update settings set value = 'true' where org_id = tests.org_main() and key = 'use_local_ai';
update ai_workers set last_heartbeat_at = now() - interval '5 minutes' where org_id = tests.org_main();
select tests.act_as(tests.u_partner());
select throws_like($$ select public.ai_enqueue(tests.d_b2(), tests.pv('gbp_post'), 'local', tests.input()) $$, '%not connected%',
  'worker down: queueing local AI fails clearly');
select tests.reset_role();
update ai_workers set last_heartbeat_at = now() where org_id = tests.org_main();
select tests.act_as(tests.u_partner());
select public.ai_enqueue(tests.d_b2(), tests.pv('gbp_post'), 'local', tests.input());
select tests.act_as(tests.u_viewer());
select throws_ok($$ select public.ai_cancel_task(tests.task(tests.d_b2())) $$, '42501', null, 'cancel: a viewer cannot cancel');
select tests.act_as(tests.u_partner());
select lives_ok($$ select public.ai_cancel_task(tests.task(tests.d_b2())) $$, 'cancel: an operator cancels a waiting task');
select tests.reset_role();

-- Revoked token: refused.
update api_tokens set revoked_at = now() where token_hash = tests.h2();
select tests.act_as_role('svc_worker');
select throws_ok($$ select public.worker_heartbeat(tests.h2(), '{}', 'test') $$, '42501', null, 'tokens: a revoked token is refused');
select tests.reset_role();

-- ===========================================================================
-- Cloud fallback and local_only
-- ===========================================================================
select tests.act_as(tests.u_partner());
select throws_like($$ select public.ai_enqueue(tests.d_a(), tests.pv('listing_copy'), 'cloud', tests.input()) $$, '%Cloud fallback is off%',
  'cloud: refused while the fallback setting is off (the default)');
select tests.reset_role();
update settings set value = 'true' where org_id = tests.org_main() and key = 'cloud_ai_fallback';
update client_accounts set ai_policy = 'local_only' where id = tests.acct_a();
select tests.act_as(tests.u_partner());
select throws_like($$ select public.ai_enqueue(tests.d_a(), tests.pv('listing_copy'), 'cloud', tests.input()) $$, '%local only%',
  'cloud: never for a local_only client, even with the fallback on');
select tests.reset_role();
update client_accounts set ai_policy = 'default' where id = tests.acct_a();
select tests.act_as(tests.u_partner());
select lives_ok($$ select public.ai_enqueue(tests.d_a(), tests.pv('listing_copy'), 'cloud', tests.input()) $$,
  'cloud: allowed for a default client with the fallback on');
select throws_ok($$ select public.ai_cloud_complete(tests.task(tests.d_a()), 'some/model', 'ok', '{"title": "x"}', '[]', null, 1, 1, 1) $$,
  '42501', null, 'cloud: a signed-in user cannot record the cloud result');
-- A cloud call whose server request died leaves its task 'claimed'. Within 5 minutes it still blocks a second
-- request; after that, the next request fails it and goes ahead (Jack's review of PR #8).
select throws_ok($$ select public.ai_enqueue(tests.d_a(), tests.pv('listing_copy'), 'cloud', tests.input()) $$, '23505', null,
  'cloud: a recent cloud task still blocks a second one');
select tests.reset_role();
update ai_tasks set claimed_at = now() - interval '6 minutes' where id = tests.task(tests.d_a());
create temp table stuck on commit drop as select tests.task(tests.d_a()) as id;
select tests.act_as(tests.u_partner());
select lives_ok($$ select public.ai_enqueue(tests.d_a(), tests.pv('listing_copy'), 'cloud', tests.input()) $$,
  'cloud: a stuck cloud task no longer blocks the draft');
select tests.reset_role();
select is((select status || ':' || error from ai_tasks where id = (select id from stuck)), 'failed:Cloud AI did not finish.',
  'cloud: the stuck task is marked failed');
-- The policy changes to local_only after queueing: the result is still refused.
update client_accounts set ai_policy = 'local_only' where id = tests.acct_a();
select tests.act_as_role('svc_worker');
select throws_like($$ select public.ai_cloud_complete(tests.task(tests.d_a()), 'some/model', 'ok', '{"title": "x"}', '[]', null, 1, 1, 1) $$,
  '%local only%', 'cloud: a result for a local_only client is refused');
select tests.reset_role();
update client_accounts set ai_policy = 'default' where id = tests.acct_a();
select tests.act_as_role('svc_worker');
select throws_like($$ select public.worker_complete(tests.h1(), tests.task(tests.d_a()), 'gemma4:31b', 'ok', '{"title": "x"}', '[]', null, 1, 1, 1) $$,
  '%Unknown task%', 'cloud: the local worker cannot complete a cloud task');
select lives_ok($$ select public.ai_cloud_complete(tests.task(tests.d_a()), 'some/model', 'ok',
                   '{"title": "Texas Wildflower Soy Candle, 8 oz", "bullets": ["About 45 hours of burn time"]}', '[]', null, 900, 200, 60) $$,
  'cloud: the server records the gateway result');
select tests.reset_role();
select is((select r.provider || ':' || v.author_kind from ai_runs r join draft_versions v on v.ai_run_id = r.id where v.draft_id = tests.d_a()),
  'gateway:ai', 'cloud: an AI version from the gateway');

-- ===========================================================================
-- Signed-in users cannot reach the worker functions
-- ===========================================================================
select tests.act_as(tests.u_owner());
select throws_ok($$ select public.worker_claim(tests.h1()) $$, '42501', null, 'users: cannot call worker_claim');
select throws_ok($$ select public.worker_heartbeat(tests.h1(), '{}', 'x') $$, '42501', null, 'users: cannot call worker_heartbeat');
select tests.reset_role();

-- ===========================================================================
-- Removing the empty draft a refused request created (Jack's review of PR #8)
-- ===========================================================================
select tests.act_as(tests.u_partner());
insert into drafts (id, org_id, job_id, kind, title) values
  ('87000000-0000-4000-8000-000000000010', tests.org_main(), tests.job_b(), 'gbp_post', 'Empty AI draft'),
  ('87000000-0000-4000-8000-000000000011', tests.org_main(), tests.job_b(), 'gbp_post', 'Has content');
insert into draft_versions (org_id, draft_id, content) values (tests.org_main(), '87000000-0000-4000-8000-000000000011', '{"body": "Written."}');
select tests.act_as(tests.u_owner());
insert into drafts (id, org_id, job_id, kind, title) values
  ('87000000-0000-4000-8000-000000000012', tests.org_main(), tests.job_b(), 'gbp_post', 'Owner draft');
select tests.act_as(tests.u_viewer());
select throws_ok($$ select public.ai_discard_empty_draft('87000000-0000-4000-8000-000000000010') $$, '42501', null,
  'discard: a viewer cannot remove drafts');
select tests.act_as(tests.u_partner());
select throws_ok($$ select public.ai_discard_empty_draft('87000000-0000-4000-8000-000000000011') $$, '42501', null,
  'discard: a draft with content is kept');
select throws_ok($$ select public.ai_discard_empty_draft('87000000-0000-4000-8000-000000000012') $$, '42501', null,
  'discard: someone else''s draft is kept');
select throws_ok($$ select public.ai_discard_empty_draft(tests.d_b2()) $$, '42501', null,
  'discard: a draft with AI tasks is kept');
select throws_ok($$ delete from drafts where id = '87000000-0000-4000-8000-000000000010' $$, '42501', null,
  'discard: users still cannot delete drafts directly');
select lives_ok($$ select public.ai_discard_empty_draft('87000000-0000-4000-8000-000000000010') $$,
  'discard: the creator removes their new, empty draft');
select tests.reset_role();
select is((select count(*) from drafts where id = '87000000-0000-4000-8000-000000000010'), 0::bigint, 'discard: the draft is gone');
select ok(exists (select 1 from audit_log where subject_type = 'drafts' and action = 'delete'
                  and subject_id = '87000000-0000-4000-8000-000000000010'), 'discard: the removal is in audit_log');

-- Defaults for a new org.
insert into orgs (id, name, slug, created_by) values ('10000000-0000-4000-8000-0000000000ab', 'AI Org (fictional)', 'ai-org', tests.u_owner());
select is((select jsonb_object_agg(key, value) from settings where org_id = '10000000-0000-4000-8000-0000000000ab' and key in ('use_local_ai', 'cloud_ai_fallback')),
  '{"use_local_ai": true, "cloud_ai_fallback": false}'::jsonb, 'settings: new orgs use local AI with cloud fallback off');

select * from finish();
rollback;
