-- Slim 4: listing CSV import -> score -> export (docs/SLIM_PLAN.md, Slice 4). CSV only: no marketplace APIs, no
-- scraping. The import reuses the contact-import pattern: the import guard runs on the header row before anything is
-- stored, the file goes to the CSV-only org-files bucket with the service role, and each row becomes a job_items row
-- (kind 'listing', the row's cells as source_data). Scoring writes an audit with engine 'listing' so G2 still applies.

-- ===========================================================================
-- Saved column mappings, per client account ("remember this layout for Bluebonnet").
-- ===========================================================================
create table public.listing_mappings (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  brand_id uuid not null,
  client_account_id uuid not null,
  name text not null check (length(trim(name)) between 1 and 80),
  mapping jsonb not null check (jsonb_typeof(mapping) = 'object'),
  created_at timestamptz not null default now(),
  updated_at timestamptz,
  created_by uuid,
  unique (client_account_id, name),
  foreign key (org_id, brand_id) references public.brands (org_id, id) on delete cascade,
  foreign key (org_id, client_account_id) references public.client_accounts (org_id, id) on delete cascade
);
create index listing_mappings_account_idx on public.listing_mappings (client_account_id);

-- The mapping's brand is always its client account's brand.
create or replace function public.listing_mapping_fill_brand()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_org uuid;
  v_brand uuid;
begin
  select org_id, brand_id into v_org, v_brand from public.client_accounts where id = new.client_account_id;
  if v_org is null or v_org <> new.org_id then
    raise exception 'Client account not found in this org.' using errcode = '23503';
  end if;
  new.brand_id := v_brand;
  return new;
end;
$$;
create trigger listing_mappings_fill_brand before insert or update on public.listing_mappings
  for each row execute function public.listing_mapping_fill_brand();
create trigger listing_mappings_set_updated_at before update on public.listing_mappings
  for each row execute function public.set_updated_at();
create trigger listing_mappings_set_created_by before insert on public.listing_mappings
  for each row execute function public.set_created_by();
create trigger listing_mappings_audit after insert or update or delete on public.listing_mappings
  for each row execute function public.audit_row();

revoke all on public.listing_mappings from anon, authenticated, service_role, svc_drafts, svc_worker;
alter table public.listing_mappings enable row level security;
grant select, delete on public.listing_mappings to authenticated;
grant insert (id, org_id, brand_id, client_account_id, name, mapping), update (name, mapping)
  on public.listing_mappings to authenticated;
create policy listing_mappings_select on public.listing_mappings for select to authenticated
  using (org_id in (select public.auth_org_ids()) and public.has_perm(org_id, 'jobs.read')
         and public.can_brand(org_id, brand_id));
create policy listing_mappings_insert on public.listing_mappings for insert to authenticated
  with check (public.has_perm(org_id, 'jobs.write') and public.can_brand(org_id, brand_id));
create policy listing_mappings_update on public.listing_mappings for update to authenticated
  using (public.has_perm(org_id, 'jobs.write') and public.can_brand(org_id, brand_id))
  with check (public.has_perm(org_id, 'jobs.write') and public.can_brand(org_id, brand_id));
create policy listing_mappings_delete on public.listing_mappings for delete to authenticated
  using (public.has_perm(org_id, 'jobs.write') and public.can_brand(org_id, brand_id));

-- ===========================================================================
-- Imported listing CSVs are job files too: brand-scoped through job_files like screenshots, never deletable by users.
-- ===========================================================================
alter table public.job_files drop constraint job_files_purpose_check;
alter table public.job_files add constraint job_files_purpose_check
  check (purpose in ('audit_screenshot', 'spot_check', 'listing_import'));

drop policy files_select on public.files;
create policy files_select on public.files for select to authenticated
  using (org_id in (select public.auth_org_ids()) and public.has_perm(org_id, 'crm.read')
         and (sensitivity <> 'client_confidential' or public.has_perm(org_id, 'crm.write'))
         and (kind <> 'contact_import' or uploaded_by = auth.uid() or public.can_brand(org_id, null))
         and (kind not in ('audit_screenshot', 'spot_check', 'listing_import')
              or exists (select 1 from public.job_files jf where jf.file_id = files.id
                         and public.has_perm(jf.org_id, 'jobs.read') and public.can_brand(jf.org_id, jf.brand_id))));

drop policy files_delete on public.files;
create policy files_delete on public.files for delete to authenticated
  using (public.has_perm(org_id, 'crm.write')
         and kind not in ('audit_screenshot', 'spot_check', 'listing_import')
         and (kind <> 'contact_import' or uploaded_by = auth.uid() or public.can_brand(org_id, null)));

-- Imported rows are listing items; nothing else changes about job_items (RLS, brand-follows-job and audit already apply).

revoke execute on function public.listing_mapping_fill_brand() from public, anon, authenticated, service_role, svc_drafts, svc_worker;
