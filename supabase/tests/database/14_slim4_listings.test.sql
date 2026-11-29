begin;
\ir _helpers.psql
select plan(18);

-- Slim 4: listing CSV import. Saved column mappings per client account (RLS by brand), imported CSV files scoped to
-- their job's brand and never deletable by users, and listing items written by operators. All data invented.
create function tests.job_a() returns uuid language sql immutable as $$ select '81000000-0000-4000-8000-000000000001'::uuid $$;
create function tests.acct_a() returns uuid language sql immutable as $$ select '80000000-0000-4000-8000-000000000001'::uuid $$;
create function tests.acct_b() returns uuid language sql immutable as $$ select '80000000-0000-4000-8000-000000000002'::uuid $$;
grant execute on all functions in schema tests to authenticated, anon, service_role;

-- ===========================================================================
-- Saved column mappings
-- ===========================================================================
select tests.act_as(tests.u_viewer());
select throws_ok($$ insert into listing_mappings (org_id, brand_id, client_account_id, name, mapping)
                    values (tests.org_main(), tests.brand_fpd(), tests.acct_a(), 'Shopify export', '{"title": "Title"}') $$,
  '42501', null, 'mappings: a viewer cannot save one');
select tests.act_as(tests.u_partner());
select lives_ok($$ insert into listing_mappings (org_id, brand_id, client_account_id, name, mapping)
                    values (tests.org_main(), tests.brand_369(), tests.acct_a(), 'Shopify export', '{"title": "Title", "specs": ["Wax"]}') $$,
  'mappings: an operator saves one for a client account');
select tests.reset_role();
select is((select brand_id from listing_mappings where name = 'Shopify export'), tests.brand_fpd(),
  'mappings: the brand follows the client account, whatever was sent');
select ok(exists (select 1 from audit_log where subject_type = 'listing_mappings' and action = 'insert'), 'mappings: in audit_log');
select tests.act_as(tests.u_partner());
select throws_ok($$ insert into listing_mappings (org_id, brand_id, client_account_id, name, mapping)
                    values (tests.org_main(), tests.brand_fpd(), tests.acct_a(), 'Shopify export', '{}') $$,
  '23505', null, 'mappings: one name per client account');
select throws_ok($$ insert into listing_mappings (org_id, brand_id, client_account_id, name, mapping)
                    values (tests.org_main(), tests.brand_fpd(), tests.acct_a(), 'Bad', '[]') $$,
  '23514', null, 'mappings: the mapping is an object');
select tests.act_as(tests.u_viewer());
select is((select count(*) from listing_mappings), 1::bigint, 'mappings: a viewer can read them');
select tests.act_as(tests.u_brandlimited());
select is((select count(*) from listing_mappings), 0::bigint, 'mappings: a 369-only member cannot see an FPD client''s mapping');
select throws_ok($$ insert into listing_mappings (org_id, brand_id, client_account_id, name, mapping)
                    values (tests.org_main(), tests.brand_fpd(), tests.acct_a(), 'Mine', '{}') $$,
  '42501', null, 'mappings: a 369-only member cannot save one for an FPD client');
select tests.act_as(tests.u_outsider());
select is((select count(*) from listing_mappings), 0::bigint, 'mappings: an outsider sees none');
select tests.act_as(tests.u_client());
select is((select count(*) from listing_mappings), 0::bigint, 'mappings: the client role sees none');
select tests.reset_role();

-- ===========================================================================
-- Imported listing CSVs: written by the server, scoped to the job's brand, not deletable by users
-- ===========================================================================
insert into files (id, org_id, bucket, path, mime, kind) values
  ('8a000000-0000-4000-8000-000000000001', tests.org_main(), 'org-files', tests.org_main()::text || '/listings/a.csv', 'text/csv', 'listing_import');
select tests.act_as_role('service_role');
select lives_ok($$ insert into job_files (org_id, brand_id, job_id, file_id, purpose)
                   values (tests.org_main(), tests.brand_fpd(), tests.job_a(), '8a000000-0000-4000-8000-000000000001', 'listing_import') $$,
  'files: the server links an imported CSV to the listing job');
select tests.act_as(tests.u_partner());
select is((select count(*) from files where id = '8a000000-0000-4000-8000-000000000001'), 1::bigint,
  'files: an operator on the job''s brand sees the imported CSV');
delete from files where id = '8a000000-0000-4000-8000-000000000001';
select tests.act_as(tests.u_brandlimited());
select is((select count(*) from files where id = '8a000000-0000-4000-8000-000000000001'), 0::bigint,
  'files: a 369-only member cannot see the FPD job''s imported CSV');
select tests.reset_role();
select is((select count(*) from files where id = '8a000000-0000-4000-8000-000000000001'), 1::bigint,
  'files: users cannot delete an imported CSV');
select is((select array_to_string(allowed_mime_types, ',') from storage.buckets where id = 'org-files'), 'text/csv',
  'storage: org-files is still CSV only');

-- ===========================================================================
-- Listing items from rows
-- ===========================================================================
select tests.act_as(tests.u_partner());
select lives_ok($$ insert into job_items (org_id, brand_id, job_id, kind, marketplace, external_ref, title, source_data)
                   values (tests.org_main(), tests.brand_fpd(), tests.job_a(), 'listing', 'shopify', 'BB-900', 'Imported candle',
                           '{"title": "Imported candle", "bullets": [], "specs": {"Wax": "soy"}, "row": 2}') $$,
  'items: an operator adds imported rows as listing items');
select tests.act_as(tests.u_viewer());
select throws_ok($$ insert into job_items (org_id, brand_id, job_id, kind, marketplace, title)
                    values (tests.org_main(), tests.brand_fpd(), tests.job_a(), 'listing', 'shopify', 'x') $$,
  '42501', null, 'items: a viewer cannot import');
select tests.reset_role();

select * from finish();
rollback;
