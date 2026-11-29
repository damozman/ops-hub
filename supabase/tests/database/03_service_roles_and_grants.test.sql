begin;
\ir _helpers.psql
select plan(12);

-- svc_drafts and svc_worker hold no table privileges. Since Slim 2, svc_worker reaches data only through four
-- SECURITY DEFINER functions (12_slim2_ai covers them).
select is(
  (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r', 'v', 'p')
      and (has_table_privilege('svc_drafts', c.oid, 'select,insert,update,delete')
        or has_table_privilege('svc_worker', c.oid, 'select,insert,update,delete'))),
  0::bigint, 'svc_drafts / svc_worker hold no privileges on any public table');

-- Test-only (rolled back): let the service roles call pgTAP so we can assert failures as them.
grant usage on schema extensions, tests to svc_drafts, svc_worker;
grant execute on all functions in schema extensions, tests to svc_drafts, svc_worker;

select tests.act_as_role('svc_drafts');
select throws_ok($$ select count(*) from public.orgs $$, '42501', null, 'svc_drafts cannot read orgs');
select throws_ok($$ select count(*) from public.audit_log $$, '42501', null, 'svc_drafts cannot read audit_log');
select tests.reset_role();
select tests.act_as_role('svc_worker');
select throws_ok($$ select count(*) from public.brands $$, '42501', null, 'svc_worker cannot read brands');
select tests.reset_role();

-- svc_worker: only the worker functions; never approve, move jobs, release the outbox or change settings.
select set_eq(
  $$ select p.proname::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.prosecdef and has_function_privilege('svc_worker', p.oid, 'execute') $$,
  array['worker_heartbeat', 'worker_claim', 'worker_complete', 'ai_cloud_complete'],
  'svc_worker can execute only the worker SECURITY DEFINER functions');
select ok(not has_function_privilege('svc_worker', 'public.approve_subject(text, uuid, text, text)', 'execute')
          and not has_function_privilege('svc_worker', 'public.transition_job(uuid, text, text, boolean)', 'execute')
          and not has_function_privilege('svc_worker', 'public.release_outbox(uuid)', 'execute')
          and not has_function_privilege('svc_worker', 'public.set_checklist_item(uuid, text, text, boolean, text)', 'execute'),
  'svc_worker cannot approve, transition jobs, release the outbox or tick checklists');
select is(
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prosecdef and has_function_privilege('svc_drafts', p.oid, 'execute')),
  0::bigint, 'svc_drafts can execute no SECURITY DEFINER function (Jack API is not built)');
select ok(not has_table_privilege('svc_worker', 'public.settings', 'select,insert,update,delete')
          and not has_table_privilege('svc_worker', 'public.files', 'select,insert,update,delete'),
  'svc_worker cannot touch settings or files');

-- anon has nothing
select is(
  (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r', 'v', 'p')
      and has_table_privilege('anon', c.oid, 'select,insert,update,delete')),
  0::bigint, 'anon holds no privileges on any public table');

-- RLS is on for every table, and every table has at least one policy
select is(
  (select count(*) from pg_tables t where t.schemaname = 'public' and not t.rowsecurity),
  0::bigint, 'every public table has RLS enabled');
select is(
  (select count(*) from pg_tables t
    where t.schemaname = 'public'
      and not exists (select 1 from pg_policies p where p.schemaname = 'public' and p.tablename = t.tablename)),
  0::bigint, 'every public table has at least one policy');

-- authenticated cannot read token hashes even as owner
select tests.act_as(tests.u_owner());
select throws_ok($$ select token_hash from public.api_tokens $$, '42501', null, 'owner cannot select api_tokens.token_hash');

select tests.reset_role();
select * from finish();
rollback;
