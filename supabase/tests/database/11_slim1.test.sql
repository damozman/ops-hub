begin;
\ir _helpers.psql
select plan(37);

-- Slim 1 (docs/SLIM_PLAN.md, Slice 1): two-person rule off by default, solo self-approval (logged),
-- yellow checks dismissed one by one with a reason, shorter intake and self-review delivery checklists.
-- All data invented. Trinity Paws (job_b) is the seed Google profile job.
create function tests.job_b() returns uuid language sql immutable as $$ select '81000000-0000-4000-8000-000000000002'::uuid $$;
create function tests.d_solo() returns uuid language sql immutable as $$ select '86000000-0000-4000-8000-000000000001'::uuid $$;
grant execute on all functions in schema tests to authenticated, anon, service_role;

create function tests.new_version(p_draft uuid, p_content jsonb) returns uuid language plpgsql as $$
declare v uuid;
begin
  insert into public.draft_versions (org_id, draft_id, content) values (tests.org_main(), p_draft, p_content) returning id into v;
  return v;
end $$;
grant execute on function tests.new_version(uuid, jsonb) to authenticated;

-- ===========================================================================
-- Two-person rule defaults to off
-- ===========================================================================
select is((select value from settings where org_id = tests.org_main() and key = 'two_person_rule'), 'false'::jsonb,
  'default: the seed org has the two-person rule off');
insert into orgs (id, name, slug, created_by) values
  ('10000000-0000-4000-8000-0000000000aa', 'Fresh Org (fictional)', 'fresh-org', tests.u_owner());
select is((select value from settings where org_id = '10000000-0000-4000-8000-0000000000aa' and key = 'two_person_rule'), 'false'::jsonb,
  'default: a new org starts with the two-person rule off');
select ok(not public.two_person_rule_on('10000000-0000-4000-8000-0000000000ff'), 'default: a missing setting row means off');
select ok(not exists (
  select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.prokind = 'f' and pg_get_functiondef(p.oid) ilike '%''two_person_rule'', true)%'),
  'default: no function falls back to the two-person rule being on');

-- The owner can still turn it on; an operator cannot change it (see also 01_rls_isolation).
select tests.act_as(tests.u_partner());
update settings set value = 'true' where org_id = tests.org_main() and key = 'two_person_rule';
select tests.reset_role();
select is((select value from settings where org_id = tests.org_main() and key = 'two_person_rule'), 'false'::jsonb,
  'setting: an operator cannot turn the rule on');
select tests.act_as(tests.u_owner());
update settings set value = 'true' where org_id = tests.org_main() and key = 'two_person_rule';
select tests.reset_role();
select is((select value from settings where org_id = tests.org_main() and key = 'two_person_rule'), 'true'::jsonb,
  'setting: the owner can turn the rule on');
select tests.act_as(tests.u_owner());
update settings set value = 'false' where org_id = tests.org_main() and key = 'two_person_rule';
select tests.reset_role();

-- ===========================================================================
-- Default checklists for new jobs
-- ===========================================================================
select is((select array_agg(e ->> 'key' order by i) from intake_checklists, jsonb_array_elements(items) with ordinality x(e, i)
           where job_id = tests.job_b()),
  array['client_contact_set', 'goal_known', 'materials_ready', 'sensitivity_noted'],
  'checklists: intake is the four short items (no contract or OAuth)');
select is((select array_agg(e ->> 'key' order by i) from delivery_checklists, jsonb_array_elements(items) with ordinality x(e, i)
           where job_id = tests.job_b()),
  array['backup_taken', 'deliverables_uploaded', 'client_notified', 'facts_verified', 'no_ranking_promises'],
  'checklists: delivery adds the two self-review items');
select ok((select bool_and(not (e ->> 'done')::boolean) from delivery_checklists, jsonb_array_elements(items) e where job_id = tests.job_b()),
  'checklists: every item starts open');

-- ===========================================================================
-- Solo path on Trinity Paws: the owner does every step alone
-- ===========================================================================
select tests.act_as(tests.u_owner());
select public.set_checklist_item(tests.job_b(), 'intake', k, true)
  from unnest(array['client_contact_set', 'goal_known', 'materials_ready', 'sensitivity_noted']) k;
select lives_ok($$ select public.transition_job(tests.job_b(), 'audit') $$, 'solo: intake -> audit with the short checklist');
insert into audits (org_id, job_id, engine, score) values (tests.org_main(), tests.job_b(), 'manual', 55);
update audits set status = 'finished' where job_id = tests.job_b();
select lives_ok($$ select public.transition_job(tests.job_b(), 'drafts') $$, 'solo: audit -> drafts');
insert into drafts (id, org_id, job_id, kind, title) values (tests.d_solo(), tests.org_main(), tests.job_b(), 'gbp_description', 'Profile description');
create temp table sv on commit drop as
  select tests.new_version(tests.d_solo(), '{"body": "Family-run dog grooming in Fort Worth (fictional)."}') as v1;
grant select on sv to authenticated, service_role;

-- The checks engine records a red, a yellow and a green.
select tests.act_as_role('service_role');
create temp table runs on commit drop as
  select public.record_check_run((select v1 from sv), 'r-slim',
    '[{"rule_key": "claims.guaranteed", "severity": "blocker", "message": "Ranking promise"},
      {"rule_key": "claims.all_caps", "severity": "warning", "message": "ALL CAPS"},
      {"rule_key": "info.note", "severity": "info", "message": "FYI"}]') as r1;
select tests.reset_role();
grant select on runs to authenticated;
create function tests.result(p_severity text) returns uuid language sql stable as $$
  select id from public.check_results where check_run_id = (select r1 from runs) and severity = p_severity $$;
grant execute on function tests.result(text) to authenticated;

-- Red still blocks moving to review.
select tests.act_as(tests.u_owner());
select throws_like($$ select public.transition_job(tests.job_b(), 'review') $$, 'Gate G3 failed%red%', 'red: blocks drafts -> review (G3)');

-- Yellow: who may dismiss, and how.
select tests.act_as(tests.u_viewer());
select throws_ok($$ select public.override_check_result(tests.result('warning'), 'Looks fine to me') $$, '42501', null,
  'yellow: a viewer cannot dismiss');
select tests.act_as(tests.u_partner());
select throws_ok($$ select public.override_check_result(tests.result('blocker'), 'Client said it is fine') $$, '42501', null,
  'red: an operator still cannot override');
select tests.act_as(tests.u_owner());
select throws_ok($$ select public.override_check_result(tests.result('warning'), 'ok') $$, '23514', null,
  'yellow: dismissing needs a reason of at least 5 characters');
select throws_ok($$ select public.override_check_result(tests.result('info'), 'Nothing to do here') $$, '22023', null,
  'green: info results cannot be dismissed');
select tests.act_as(tests.u_partner());
select lives_ok($$ select public.override_check_result(tests.result('warning'), 'Business name is styled in caps') $$,
  'yellow: an operator who can approve dismisses with a reason');
select throws_ok($$ select public.override_check_result(tests.result('warning'), 'Again, still fine') $$, '23505', null,
  'yellow: a dismissal cannot be repeated');
select tests.reset_role();
select is((select override_by::text || ':' || override_reason from check_results where id = tests.result('warning')),
  tests.u_partner()::text || ':Business name is styled in caps', 'yellow: who and why are stored on the result');
select ok(exists (select 1 from audit_log where subject_type = 'check_results' and subject_id = tests.result('warning')
                  and after ->> 'override_reason' = 'Business name is styled in caps'), 'yellow: the dismissal is in audit_log');
select is((select count(*) from events where type = 'checks.warning_dismissed'), 1::bigint, 'yellow: emits checks.warning_dismissed');
select is(public.version_open_warning_count((select v1 from sv)), 0, 'yellow: no open yellows remain');

-- The red needs a real fix: a new version with no findings.
select tests.act_as(tests.u_owner());
create temp table sv2 on commit drop as
  select tests.new_version(tests.d_solo(), '{"body": "Family-run dog grooming in Fort Worth (fictional). Walk-ins welcome."}') as v2;
grant select on sv2 to authenticated, service_role;
select tests.act_as_role('service_role');
create temp table runs2 on commit drop as
  select public.record_check_run((select v2 from sv2), 'r-slim',
    '[{"rule_key": "claims.all_caps", "severity": "warning", "message": "ALL CAPS"}]') as r2;
select tests.reset_role();
grant select on runs2 to authenticated;
select tests.act_as(tests.u_owner());
select lives_ok($$ select public.transition_job(tests.job_b(), 'review') $$, 'solo: drafts -> review once red is fixed');

-- Self-approval: refused while a yellow on the new version is open, then allowed and logged.
select throws_like($$ select public.approve_subject('draft_version', (select v2 from sv2), 'approved') $$,
  '%Profile description%1 yellow check(s) without a reason%', 'approve: refused while a yellow is open');
select public.override_check_result((select id from check_results where check_run_id = (select r2 from runs2)), 'Business name is styled in caps');
select lives_ok($$ select public.approve_subject('draft_version', (select v2 from sv2), 'approved') $$,
  'solo: with the two-person rule off, the author approves their own draft');
select tests.reset_role();
select is((select approver_id::text || ':' || approver_role || ':' || (content_hash = (select content_hash from draft_versions where id = (select v2 from sv2)))::text
           from approvals where subject_id = (select v2 from sv2) and decision = 'approved'),
  tests.u_owner()::text || ':owner:true', 'solo: the self-approval is logged with approver, role and content hash');
select is((select warnings_acknowledged from approvals where subject_id = (select v2 from sv2) and decision = 'approved'), true,
  'solo: the approval records that the version had (dismissed) yellows');
select is((select (payload ->> 'self_approved')::boolean from events where type = 'approval.decided' and subject_id = tests.d_solo()
           order by at desc limit 1), true, 'solo: the approval event is marked self_approved');
select tests.act_as(tests.u_owner());
select lives_ok($$ select public.transition_job(tests.job_b(), 'approved') $$, 'solo: G4 passes with a self-approval');

-- Deliver: G5 names the open self-review items.
select throws_like($$ select public.transition_job(tests.job_b(), 'delivered') $$,
  'Gate G5 failed%Not done: Everything matches%Not done: There are no ranking%', 'deliver: G5 names the open self-review items');
select public.set_checklist_item(tests.job_b(), 'delivery', k, true)
  from unnest(array['backup_taken', 'deliverables_uploaded', 'client_notified', 'facts_verified']) k;
select throws_like($$ select public.transition_job(tests.job_b(), 'delivered') $$, '%Not done: There are no ranking%',
  'deliver: every self-review item is required');
select public.set_checklist_item(tests.job_b(), 'delivery', 'no_ranking_promises', true);
select lives_ok($$ select public.transition_job(tests.job_b(), 'delivered') $$, 'solo: delivered with no outbox items and the list done');
select tests.reset_role();
select is((select stage from jobs where id = tests.job_b()), 'delivered', 'solo: the job is delivered');

-- ===========================================================================
-- With the rule turned back on, the author is refused (more in 09 and 10)
-- ===========================================================================
update settings set value = 'true' where org_id = tests.org_main() and key = 'two_person_rule';
update jobs set stage = 'review' where id = '81000000-0000-4000-8000-000000000001';
select tests.act_as(tests.u_owner());
insert into drafts (id, org_id, job_id, kind, title) values ('86000000-0000-4000-8000-000000000002', tests.org_main(), '81000000-0000-4000-8000-000000000001', 'other', 'Note');
create temp table sv3 on commit drop as select tests.new_version('86000000-0000-4000-8000-000000000002', '{"body": "Summary."}') as v3;
grant select on sv3 to authenticated, service_role;
select tests.act_as_role('service_role');
select public.record_check_run((select v3 from sv3), 'r-slim', '[]');
select tests.act_as(tests.u_owner());
select throws_like($$ select public.approve_subject('draft_version', (select v3 from sv3), 'approved') $$, 'Two-person rule%',
  'rule on: the author cannot approve their own draft');
select tests.act_as(tests.u_reviewer());
select lives_ok($$ select public.approve_subject('draft_version', (select v3 from sv3), 'approved') $$, 'rule on: another person can');
select tests.reset_role();

-- Privileges of the new helpers.
select ok(not has_function_privilege('authenticated', 'public.two_person_rule_on(uuid)', 'execute')
          and not has_function_privilege('authenticated', 'public.version_open_warning_count(uuid)', 'execute'),
  'privileges: the new helpers are internal');
select ok(has_function_privilege('authenticated', 'public.approve_subject(text, uuid, text, text)', 'execute')
          and not has_function_privilege('anon', 'public.approve_subject(text, uuid, text, text)', 'execute'),
  'privileges: approve_subject is callable by signed-in users only');

select * from finish();
rollback;
