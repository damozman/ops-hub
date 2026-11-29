begin;
\ir _helpers.psql
select plan(11);

-- Slim 5: report PDFs. The server stores the file and records a report_pdf deliverable; report files follow the job's
-- brand and can't be deleted by users; a report deliverable must point at a report file on the same job.
create function tests.job_a() returns uuid language sql immutable as $$ select '81000000-0000-4000-8000-000000000001'::uuid $$;
create function tests.job_b() returns uuid language sql immutable as $$ select '81000000-0000-4000-8000-000000000002'::uuid $$;
grant execute on all functions in schema tests to authenticated, anon, service_role;

insert into files (id, org_id, bucket, path, mime, kind) values
  ('8b000000-0000-4000-8000-000000000001', tests.org_main(), 'org-job-files', tests.org_main()::text || '/jobs/b/reports/r.pdf', 'application/pdf', 'report_pdf'),
  ('8b000000-0000-4000-8000-000000000002', tests.org_main(), 'org-job-files', tests.org_main()::text || '/jobs/a/reports/r.pdf', 'application/pdf', 'report_pdf');

-- Users can't create report deliverables or attach report files themselves.
select tests.act_as(tests.u_owner());
select throws_ok($$ insert into deliverables (org_id, brand_id, job_id, kind, file_id) values (tests.org_main(), tests.brand_369(), tests.job_b(), 'report_pdf', '8b000000-0000-4000-8000-000000000001') $$,
  '42501', null, 'deliverables: users cannot set file_id');
select throws_ok($$ insert into deliverables (org_id, brand_id, job_id, kind) values (tests.org_main(), tests.brand_369(), tests.job_b(), 'report_pdf') $$,
  '23503', null, 'deliverables: a report deliverable needs its report file');
select throws_ok($$ insert into job_files (org_id, brand_id, job_id, file_id, purpose) values (tests.org_main(), tests.brand_369(), tests.job_b(), '8b000000-0000-4000-8000-000000000001', 'report_pdf') $$,
  '42501', null, 'job_files: users cannot attach a report');
select tests.reset_role();

-- The server does both.
select tests.act_as_role('service_role');
select lives_ok($$ insert into job_files (org_id, brand_id, job_id, file_id, purpose) values
  (tests.org_main(), tests.brand_369(), tests.job_b(), '8b000000-0000-4000-8000-000000000001', 'report_pdf'),
  (tests.org_main(), tests.brand_fpd(), tests.job_a(), '8b000000-0000-4000-8000-000000000002', 'report_pdf') $$,
  'server: attaches report files to their jobs');
select lives_ok($$ insert into deliverables (org_id, brand_id, job_id, kind, file_id, status) values
  (tests.org_main(), tests.brand_369(), tests.job_b(), 'report_pdf', '8b000000-0000-4000-8000-000000000001', 'ready') $$,
  'server: records the report deliverable');
select throws_ok($$ insert into deliverables (org_id, brand_id, job_id, kind, file_id, status) values
  (tests.org_main(), tests.brand_369(), tests.job_b(), 'report_pdf', '8b000000-0000-4000-8000-000000000002', 'ready') $$,
  '23503', null, 'server: a report deliverable can''t point at another job''s report');
select tests.reset_role();

-- Brand scope and deletes.
select tests.act_as(tests.u_brandlimited());
select is((select count(*) from files where kind = 'report_pdf'), 1::bigint, 'files: a 369-only member sees only the 369 job''s report');
select is((select count(*) from deliverables where kind = 'report_pdf'), 1::bigint, 'deliverables: and its deliverable');
select tests.act_as(tests.u_partner());
delete from files where kind = 'report_pdf';
select tests.reset_role();
select is((select count(*) from files where kind = 'report_pdf'), 2::bigint, 'files: users cannot delete report files');
select is((select array_to_string(allowed_mime_types, ',') from storage.buckets where id = 'org-job-files'),
  'image/jpeg,image/png,image/webp,application/pdf', 'storage: org-job-files accepts PDFs');

-- Marking delivered: users may update the status (the app does this when the job is delivered).
select tests.act_as(tests.u_partner());
update deliverables set status = 'delivered' where kind = 'report_pdf';
select tests.reset_role();
select is((select status from deliverables where kind = 'report_pdf'), 'delivered', 'deliverables: an operator marks the report delivered');

select * from finish();
rollback;
