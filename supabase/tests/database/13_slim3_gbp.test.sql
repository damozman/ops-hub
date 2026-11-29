begin;
\ir _helpers.psql
select plan(54);

-- Slim 3: manual Google profile audit. RLS per role on the new tables, answers freeze after delivery,
-- the job-files bucket, "marked as posted in Google", and the monthly re-check. All data invented.
create function tests.job_a() returns uuid language sql immutable as $$ select '81000000-0000-4000-8000-000000000001'::uuid $$;
create function tests.job_b() returns uuid language sql immutable as $$ select '81000000-0000-4000-8000-000000000002'::uuid $$;
grant execute on all functions in schema tests to authenticated, anon, service_role;

-- ===========================================================================
-- Seed and reads
-- ===========================================================================
select is((select count(*) from gbp_profiles where job_id = tests.job_b()), 4::bigint, 'seed: Trinity Paws has the client and 3 competitors');
select is((select count(*) from gbp_citations where job_id = tests.job_b()), 6::bigint, 'seed: six directory checks');
select tests.act_as(tests.u_viewer());
select is((select count(*) from gbp_profiles where job_id = tests.job_b()), 4::bigint, 'read: a viewer can read the audit');
update gbp_profiles set photo_count = 99 where job_id = tests.job_b() and position = 0;
select tests.reset_role();
select is((select photo_count from gbp_profiles where job_id = tests.job_b() and position = 0), 6,
  'write: a viewer cannot edit answers (RLS filters the row out)');
select tests.act_as(tests.u_viewer());
select throws_ok($$ insert into gbp_citations (org_id, brand_id, job_id, directory, status) values (tests.org_main(), tests.brand_369(), tests.job_b(), 'other', 'match') $$,
  '42501', null, 'write: a viewer cannot add directory checks');
select tests.act_as(tests.u_brandlimited());
select is((select count(*) from gbp_profiles where job_id = tests.job_b()), 4::bigint, 'read: a 369-only member sees the 369 job''s audit');
select tests.act_as(tests.u_outsider());
select is((select count(*) from gbp_profiles), 0::bigint, 'read: an outsider sees nothing');
select is((select count(*) from gbp_citations), 0::bigint, 'read: an outsider sees no directory checks');
select tests.act_as(tests.u_client());
select is((select count(*) from gbp_profiles), 0::bigint, 'read: the client role sees nothing');

-- An FPD job's answers stay hidden from a 369-only member.
select tests.act_as(tests.u_owner());
insert into gbp_profiles (org_id, brand_id, job_id, position, name) values (tests.org_main(), tests.brand_fpd(), tests.job_a(), 0, 'Bluebonnet (fictional)');
select tests.act_as(tests.u_brandlimited());
select is((select count(*) from gbp_profiles where job_id = tests.job_a()), 0::bigint, 'read: a 369-only member cannot see an FPD job''s answers');

-- ===========================================================================
-- Writes by an operator, checks on values, brand follows the job
-- ===========================================================================
select tests.act_as(tests.u_partner());
select lives_ok($$ update gbp_profiles set photo_count = 15, description = 'Family-run grooming (fictional).' where job_id = tests.job_b() and position = 0 $$,
  'write: an operator updates the client profile');
select throws_ok($$ insert into gbp_profiles (org_id, brand_id, job_id, position, name) values (tests.org_main(), tests.brand_369(), tests.job_b(), 4, 'Too many') $$,
  '23514', null, 'checks: at most 3 competitors');
select throws_ok($$ update gbp_profiles set review_rating = 5.5 where job_id = tests.job_b() and position = 0 $$, '23514', null,
  'checks: rating is 0 to 5');
select throws_ok($$ update gbp_profiles set reply_rate_pct = 120 where job_id = tests.job_b() and position = 0 $$, '23514', null,
  'checks: reply rate is a percentage');
select throws_ok($$ update gbp_citations set status = 'probably' where job_id = tests.job_b() and directory = 'google' $$, '23514', null,
  'checks: directory status is match, mismatch, missing or unknown');
select throws_ok($$ insert into gbp_profiles (org_id, brand_id, job_id, position, name) values (tests.org_main(), tests.brand_fpd(), tests.job_b(), 3, 'x') $$,
  '23505', null, 'checks: one row per position');
select tests.reset_role();
select ok(exists (select 1 from audit_log where subject_type = 'gbp_profiles' and action = 'update' and actor_id = tests.u_partner()),
  'audit: answer changes are in audit_log');
select tests.act_as(tests.u_reviewer());
update gbp_profiles set photo_count = 1 where job_id = tests.job_b() and position = 0;
select tests.reset_role();
select is((select photo_count from gbp_profiles where job_id = tests.job_b() and position = 0), 15,
  'write: a reviewer (no jobs.write) cannot edit answers');

-- ===========================================================================
-- Answers freeze once the job is delivered
-- ===========================================================================
select tests.reset_role();
update jobs set stage = 'delivered' where id = tests.job_b();
select tests.act_as(tests.u_partner());
select throws_like($$ update gbp_profiles set photo_count = 20 where job_id = tests.job_b() and position = 0 $$, '%frozen%',
  'freeze: answers can''t change after delivery');
select throws_like($$ delete from gbp_citations where job_id = tests.job_b() and directory = 'bbb' $$, '%frozen%',
  'freeze: directory checks can''t be removed after delivery');
select tests.reset_role();
update jobs set stage = 'drafts' where id = tests.job_b();

-- ===========================================================================
-- Job files: written only by the server; the bucket accepts images and PDFs; org-files stays CSV-only
-- ===========================================================================
select is((select public::text || ':' || file_size_limit || ':' || array_to_string(allowed_mime_types, ',') from storage.buckets where id = 'org-job-files'),
  'false:10485760:image/jpeg,image/png,image/webp,application/pdf', 'storage: org-job-files is private, 10 MB, images and PDF only');
select is((select array_to_string(allowed_mime_types, ',') from storage.buckets where id = 'org-files'), 'text/csv',
  'storage: org-files is still CSV only (the contact import guard holds)');
select tests.act_as(tests.u_owner());
select throws_ok($$ insert into storage.objects (bucket_id, name, owner) values ('org-job-files', tests.org_main()::text || '/jobs/x.png', auth.uid()) $$,
  '42501', null, 'storage: a signed-in user cannot write to org-job-files directly');
select throws_ok($$ insert into storage.objects (bucket_id, name, owner) values ('org-files', tests.org_main()::text || '/x.csv', auth.uid()) $$,
  '42501', null, 'storage: nor to org-files (no bypass of the import guard)');
select throws_ok($$ insert into files (org_id, bucket, path, kind) values (tests.org_main(), 'org-job-files', tests.org_main()::text || '/jobs/x.png', 'audit_screenshot') $$,
  '42501', null, 'files: a signed-in user cannot insert files rows');
select throws_ok($$ insert into job_files (org_id, brand_id, job_id, file_id, purpose) values (tests.org_main(), tests.brand_369(), tests.job_b(), gen_random_uuid(), 'audit_screenshot') $$,
  '42501', null, 'job_files: a signed-in user cannot attach files');
select tests.reset_role();

-- The server (service role) stores a screenshot and links it to the job.
insert into files (id, org_id, bucket, path, mime, kind) values
  ('88000000-0000-4000-8000-000000000001', tests.org_main(), 'org-job-files', tests.org_main()::text || '/jobs/b.png', 'image/png', 'audit_screenshot'),
  ('88000000-0000-4000-8000-000000000002', tests.org_main(), 'org-job-files', tests.org_main()::text || '/jobs/a.png', 'image/png', 'audit_screenshot');
select tests.act_as_role('service_role');
select lives_ok($$ insert into job_files (org_id, brand_id, job_id, file_id, purpose) values
  (tests.org_main(), tests.brand_369(), tests.job_b(), '88000000-0000-4000-8000-000000000001', 'audit_screenshot'),
  (tests.org_main(), tests.brand_fpd(), tests.job_a(), '88000000-0000-4000-8000-000000000002', 'audit_screenshot') $$,
  'job_files: the service role attaches screenshots');
select tests.act_as(tests.u_brandlimited());
select is((select count(*) from job_files), 1::bigint, 'job_files: a 369-only member sees only the 369 job''s screenshot');

-- Jack's review of PR #9: the files rows behind screenshots follow the job's brand, and can't be deleted.
select is((select count(*) from files where id = '88000000-0000-4000-8000-000000000002'), 0::bigint,
  'files: a 369-only member cannot see the FPD job''s screenshot row');
select is((select count(*) from files where id = '88000000-0000-4000-8000-000000000001'), 1::bigint,
  'files: a 369-only member sees the 369 job''s screenshot row');
delete from files where id = '88000000-0000-4000-8000-000000000001';
select tests.act_as(tests.u_partner());
delete from files where id in ('88000000-0000-4000-8000-000000000001', '88000000-0000-4000-8000-000000000002');
select tests.reset_role();
select is((select count(*) from files where id in ('88000000-0000-4000-8000-000000000001', '88000000-0000-4000-8000-000000000002')),
  2::bigint, 'files: neither a 369-only member nor an operator can delete screenshot rows');

-- Screenshots freeze with the audit once the job is delivered, even for the server.
insert into files (id, org_id, bucket, path, mime, kind) values
  ('88000000-0000-4000-8000-000000000003', tests.org_main(), 'org-job-files', tests.org_main()::text || '/jobs/late.png', 'image/png', 'audit_screenshot');
update jobs set stage = 'delivered' where id = tests.job_b();
select tests.act_as_role('service_role');
select throws_like($$ insert into job_files (org_id, brand_id, job_id, file_id, purpose)
                      values (tests.org_main(), tests.brand_369(), tests.job_b(), '88000000-0000-4000-8000-000000000003', 'audit_screenshot') $$,
  '%frozen%', 'job_files: no screenshots are attached after delivery');
select tests.act_as(tests.u_brandlimited());
delete from files where id = '88000000-0000-4000-8000-000000000001';
select tests.act_as(tests.u_partner());
delete from files where id = '88000000-0000-4000-8000-000000000001';
select throws_ok($$ delete from job_files where file_id = '88000000-0000-4000-8000-000000000001' $$, '42501', null,
  'job_files: users can''t delete screenshot links (no delete grant)');
select tests.reset_role();
select is((select count(*) from job_files where file_id = '88000000-0000-4000-8000-000000000001'), 1::bigint,
  'files: a delivered job''s screenshot can''t be deleted (files or job_files)');
update jobs set stage = 'drafts' where id = tests.job_b();

-- ===========================================================================
-- AI-search spot checks
-- ===========================================================================
select tests.act_as(tests.u_partner());
select lives_ok($$ insert into ai_visibility_checks (org_id, brand_id, job_id, engine, query, mentioned, position, screenshot_file_id)
                   values (tests.org_main(), tests.brand_369(), tests.job_b(), 'chatgpt', 'dog groomer near Fort Worth', true, 3, '88000000-0000-4000-8000-000000000001') $$,
  'spot check: an operator records one with its screenshot');
select throws_ok($$ insert into ai_visibility_checks (org_id, brand_id, job_id, engine, query, mentioned, screenshot_file_id)
                   values (tests.org_main(), tests.brand_369(), tests.job_b(), 'gemini', 'groomer', false, '88000000-0000-4000-8000-000000000002') $$,
  '23503', null, 'spot check: the screenshot must belong to the same job');
select throws_ok($$ insert into ai_visibility_checks (org_id, brand_id, job_id, engine, query, mentioned, method)
                   values (tests.org_main(), tests.brand_369(), tests.job_b(), 'gemini', 'groomer', false, 'api') $$,
  '42501', null, 'spot check: method is manual (the column is not writable)');
select tests.reset_role();
select is((select method from ai_visibility_checks where job_id = tests.job_b()), 'manual', 'spot check: method is manual');

-- ===========================================================================
-- "Marked as posted in Google"
-- ===========================================================================
insert into drafts (id, org_id, job_id, kind, title) values
  ('89000000-0000-4000-8000-000000000001', tests.org_main(), tests.job_b(), 'gbp_description', 'Description'),
  ('89000000-0000-4000-8000-000000000002', tests.org_main(), tests.job_b(), 'email', 'Email');
select tests.act_as(tests.u_partner());
select throws_like($$ select public.set_draft_applied('89000000-0000-4000-8000-000000000001', true) $$, '%Only an approved draft%',
  'posted: only approved drafts');
select throws_like($$ select public.set_draft_applied('89000000-0000-4000-8000-000000000002', true) $$, '%Only Google profile drafts%',
  'posted: only Google profile drafts');
select throws_ok($$ update drafts set applied_at = now() where id = '89000000-0000-4000-8000-000000000001' $$, '42501', null,
  'posted: not writable directly');
select tests.reset_role();
update drafts set status = 'approved' where id = '89000000-0000-4000-8000-000000000001';
select tests.act_as(tests.u_viewer());
select throws_ok($$ select public.set_draft_applied('89000000-0000-4000-8000-000000000001', true) $$, '42501', null, 'posted: a viewer cannot');
select tests.act_as(tests.u_partner());
select lives_ok($$ select public.set_draft_applied('89000000-0000-4000-8000-000000000001', true) $$, 'posted: an operator marks it posted');
select tests.reset_role();
select is((select (applied_at is not null)::text || ':' || applied_by::text from drafts where id = '89000000-0000-4000-8000-000000000001'),
  'true:' || tests.u_partner()::text, 'posted: who and when are recorded');

-- ===========================================================================
-- Monthly re-check
-- ===========================================================================
select tests.act_as(tests.u_owner());
select throws_like($$ select public.start_gbp_recheck(tests.job_b()) $$, '%Deliver this job%', 'recheck: only after delivery');
select throws_like($$ select public.start_gbp_recheck(tests.job_a()) $$, '%Google profile jobs%', 'recheck: only Google profile jobs');
select throws_ok($$ insert into jobs (org_id, client_account_id, offer, title, parent_job_id) values (tests.org_main(), '80000000-0000-4000-8000-000000000002', 'B', 'x', tests.job_b()) $$,
  '42501', null, 'recheck: parent_job_id is not writable directly');
select tests.reset_role();
update jobs set stage = 'delivered' where id = tests.job_b();
select tests.act_as(tests.u_owner());
select throws_like($$ select public.start_gbp_recheck(tests.job_b()) $$, '%no finished audit%', 'recheck: needs a finished audit');
select tests.reset_role();
insert into audits (org_id, job_id, engine, rules_version, summary) values (tests.org_main(), tests.job_b(), 'manual', 'gbp-manual-v1', '{"score": 31}');
update audits set status = 'finished', score = 31 where job_id = tests.job_b();
select tests.act_as(tests.u_viewer());
select throws_ok($$ select public.start_gbp_recheck(tests.job_b()) $$, '42501', null, 'recheck: a viewer cannot');
select tests.act_as(tests.u_owner());
create temp table rc on commit drop as select public.start_gbp_recheck(tests.job_b()) as id;
grant select on rc to authenticated;
select tests.reset_role();
select is((select stage || ':' || offer || ':' || (parent_job_id = tests.job_b())::text || ':' || (title like '% re-check')::text from jobs where id = (select id from rc)),
  'intake:B:true:true', 'recheck: a new intake job linked to last month''s');
select is((select (select count(*) from gbp_profiles where job_id = (select id from rc)) || ':' ||
                  (select count(*) from gbp_citations where job_id = (select id from rc)) || ':' ||
                  (select count(*) from job_items where job_id = (select id from rc) and kind = 'location')),
  '4:6:1', 'recheck: answers and the location item are copied');
select is((select photo_count from gbp_profiles where job_id = (select id from rc) and position = 0), 15,
  'recheck: last month''s answers are the starting point');
select tests.act_as(tests.u_owner());
select throws_ok($$ select public.start_gbp_recheck(tests.job_b()) $$, '23505', null, 'recheck: one open re-check at a time');
select tests.reset_role();
select is((select count(*) from events where type = 'job.recheck_started'), 1::bigint, 'recheck: emits job.recheck_started');

select * from finish();
rollback;
