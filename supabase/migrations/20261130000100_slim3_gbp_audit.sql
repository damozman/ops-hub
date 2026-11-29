-- Slim 3: manual Google Business Profile audit and monthly re-check (docs/SLIM_PLAN.md, Slice 3).
-- No Google API. Chris types what he sees on the client's profile and up to 3 competitors, checks name/address/phone
-- on the main directories, attaches screenshots, and scores it. Scoring (TypeScript, src/server/gbp/score.ts) writes an
-- ordinary finished audit with rules_version 'gbp-manual-v1', so the existing G2 gate is unchanged.

-- ===========================================================================
-- Audit answers (per job). Real columns for everything the score uses and the monthly comparison reads.
-- ===========================================================================
create table public.gbp_profiles (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  brand_id uuid not null,
  job_id uuid not null references public.jobs (id) on delete cascade,
  position int not null check (position between 0 and 3),          -- 0 = the client, 1-3 = competitors
  name text check (length(name) <= 200),
  profile_url text check (length(profile_url) <= 500),
  primary_category text check (length(primary_category) <= 120),
  secondary_categories text[],                                      -- null = not checked
  hours_status text not null default 'unknown' check (hours_status in ('complete', 'partial', 'missing', 'unknown')),
  hours_text text check (length(hours_text) <= 1000),
  services text[],                                                  -- null = not checked, {} = none listed
  description text check (length(description) <= 5000),
  photo_count int check (photo_count >= 0),
  newest_photo_on date,
  last_post_on date,
  posts_never boolean not null default false,
  qa_status text not null default 'unknown' check (qa_status in ('present', 'thin', 'none', 'unknown')),
  attributes text[],
  review_count int check (review_count >= 0),
  review_rating numeric(2, 1) check (review_rating between 0 and 5),
  reviews_90d int check (reviews_90d >= 0),
  reply_rate_pct int check (reply_rate_pct between 0 and 100),
  nap_name text check (length(nap_name) <= 200),
  nap_address text check (length(nap_address) <= 300),
  nap_phone text check (length(nap_phone) <= 40),
  created_at timestamptz not null default now(),
  updated_at timestamptz,
  created_by uuid,
  unique (job_id, position),
  foreign key (org_id, brand_id) references public.brands (org_id, id) on delete cascade
);
comment on table public.gbp_profiles is 'Manual Google profile audit answers: position 0 is the client, 1-3 are competitors. Null means "not checked", never a guess.';

create table public.gbp_citations (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  brand_id uuid not null,
  job_id uuid not null references public.jobs (id) on delete cascade,
  directory text not null check (directory in ('google', 'apple', 'bing', 'yelp', 'facebook', 'bbb', 'other')),
  other_name text check (length(other_name) <= 80),
  status text not null default 'unknown' check (status in ('match', 'mismatch', 'missing', 'unknown')),
  url text check (length(url) <= 500),
  note text check (length(note) <= 500),
  method text not null default 'manual' check (method = 'manual'),
  created_at timestamptz not null default now(),
  updated_at timestamptz,
  created_by uuid,
  unique (job_id, directory),
  foreign key (org_id, brand_id) references public.brands (org_id, id) on delete cascade
);

-- AI-search spot checks: a snapshot of one answer, never a ranking.
create table public.ai_visibility_checks (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  brand_id uuid not null,
  job_id uuid not null references public.jobs (id) on delete cascade,
  engine text not null check (engine in ('chatgpt', 'gemini', 'perplexity', 'grok', 'copilot', 'other')),
  query text not null check (length(trim(query)) between 1 and 500),
  answer text check (length(answer) <= 10000),
  mentioned boolean not null,
  position int check (position >= 1),
  screenshot_file_id uuid references public.files (id) on delete set null,
  method text not null default 'manual' check (method = 'manual'),
  checked_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz,
  created_by uuid,
  foreign key (org_id, brand_id) references public.brands (org_id, id) on delete cascade
);
comment on table public.ai_visibility_checks is 'Manual AI-search spot checks. Results vary by user and place; shown and reported as a spot check, never a ranking.';

-- Screenshots and other files attached to a job (the files row holds bucket, path, type and size).
create table public.job_files (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  brand_id uuid not null,
  job_id uuid not null references public.jobs (id) on delete cascade,
  file_id uuid not null unique references public.files (id) on delete cascade,
  purpose text not null check (purpose in ('audit_screenshot', 'spot_check')),
  caption text check (length(caption) <= 200),
  created_at timestamptz not null default now(),
  updated_at timestamptz,
  created_by uuid,
  foreign key (org_id, brand_id) references public.brands (org_id, id) on delete cascade
);

create index gbp_profiles_job_idx on public.gbp_profiles (job_id);
create index gbp_citations_job_idx on public.gbp_citations (job_id);
create index ai_visibility_checks_job_idx on public.ai_visibility_checks (job_id);
create index job_files_job_idx on public.job_files (job_id);

-- Monthly re-check: a child job in the same org (composite FK), linked to last month's job.
alter table public.jobs add column parent_job_id uuid;
alter table public.jobs add constraint jobs_parent_same_org foreign key (org_id, parent_job_id) references public.jobs (org_id, id);
alter table public.jobs add constraint jobs_parent_not_self check (parent_job_id is distinct from id);
create index jobs_parent_idx on public.jobs (parent_job_id) where parent_job_id is not null;

-- "Marked as posted in Google": a job-side note that Chris copied the approved text into Google. It calls nothing.
alter table public.drafts add column applied_at timestamptz, add column applied_by uuid;

-- ===========================================================================
-- Triggers: brand follows the job, answers freeze with the job, updated_at / created_by / audit_log
-- ===========================================================================
do $$
declare
  t text;
begin
  foreach t in array array['gbp_profiles', 'gbp_citations', 'ai_visibility_checks', 'job_files'] loop
    execute format('create trigger %1$s_fill_brand before insert or update on public.%1$I
                      for each row execute function public.job_child_fill_brand(%2$L)', t, 'job');
    execute format('create trigger %1$s_set_updated_at before update on public.%1$I for each row execute function public.set_updated_at()', t);
    execute format('create trigger %1$s_set_created_by before insert on public.%1$I for each row execute function public.set_created_by()', t);
    execute format('create trigger %1$s_audit after insert or update or delete on public.%1$I for each row execute function public.audit_row()', t);
  end loop;
end;
$$;

-- Answers can't change once the job is delivered: the audit then belongs to that month.
-- Runs as the caller (not security definer), so is_api_role() sees the signed-in user; the server's own functions
-- (start_gbp_recheck) write as the definer and only ever write to open jobs.
create or replace function public.gbp_answers_guard()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_stage text;
begin
  select stage into v_stage from public.jobs where id = coalesce(new.job_id, old.job_id);
  if v_stage in ('delivered', 'upkeep', 'closed', 'cancelled') and public.is_api_role() then
    raise exception 'This job is %, so its audit answers are frozen.', v_stage using errcode = '42501';
  end if;
  return coalesce(new, old);
end;
$$;
do $$
declare
  t text;
begin
  foreach t in array array['gbp_profiles', 'gbp_citations', 'ai_visibility_checks'] loop
    execute format('create trigger %1$s_frozen before insert or update or delete on public.%1$I
                      for each row execute function public.gbp_answers_guard()', t);
  end loop;
end;
$$;

-- ===========================================================================
-- Grants and RLS: read = member + jobs.read + brand; write = jobs.write + the job is visible.
-- ===========================================================================
revoke all on public.gbp_profiles, public.gbp_citations, public.ai_visibility_checks, public.job_files
  from anon, authenticated, service_role, svc_drafts, svc_worker;
alter table public.gbp_profiles enable row level security;
alter table public.gbp_citations enable row level security;
alter table public.ai_visibility_checks enable row level security;
alter table public.job_files enable row level security;

do $$
declare
  t text;
begin
  foreach t in array array['gbp_profiles', 'gbp_citations', 'ai_visibility_checks', 'job_files'] loop
    execute format('grant select on public.%I to authenticated', t);
    execute format($p$create policy %1$s_select on public.%1$I for select to authenticated
      using (org_id in (select public.auth_org_ids()) and public.has_perm(org_id, 'jobs.read')
             and public.can_brand(org_id, brand_id))$p$, t);
  end loop;
  foreach t in array array['gbp_profiles', 'gbp_citations', 'ai_visibility_checks'] loop
    execute format($p$create policy %1$s_insert on public.%1$I for insert to authenticated
      with check (public.has_perm(org_id, 'jobs.write') and public.auth_sees_job(job_id))$p$, t);
    execute format($p$create policy %1$s_update on public.%1$I for update to authenticated
      using (public.has_perm(org_id, 'jobs.write') and public.can_brand(org_id, brand_id))
      with check (public.has_perm(org_id, 'jobs.write') and public.can_brand(org_id, brand_id))$p$, t);
    execute format($p$create policy %1$s_delete on public.%1$I for delete to authenticated
      using (public.has_perm(org_id, 'jobs.write') and public.can_brand(org_id, brand_id))$p$, t);
  end loop;
end;
$$;

grant insert (id, org_id, job_id, brand_id, position, name, profile_url, primary_category, secondary_categories,
              hours_status, hours_text, services, description, photo_count, newest_photo_on, last_post_on, posts_never,
              qa_status, attributes, review_count, review_rating, reviews_90d, reply_rate_pct, nap_name, nap_address,
              nap_phone),
  update (name, profile_url, primary_category, secondary_categories, hours_status, hours_text, services, description,
          photo_count, newest_photo_on, last_post_on, posts_never, qa_status, attributes, review_count, review_rating,
          reviews_90d, reply_rate_pct, nap_name, nap_address, nap_phone),
  delete
  on public.gbp_profiles to authenticated;
grant insert (id, org_id, job_id, brand_id, directory, other_name, status, url, note),
  update (other_name, status, url, note), delete
  on public.gbp_citations to authenticated;
grant insert (id, org_id, job_id, brand_id, engine, query, answer, mentioned, position, screenshot_file_id, checked_at),
  update (engine, query, answer, mentioned, position, screenshot_file_id, checked_at), delete
  on public.ai_visibility_checks to authenticated;

-- job_files rows (like files rows) are written only by the server's upload action, after it checked the file.
grant select, insert on public.job_files to service_role;
create policy job_files_service_insert on public.job_files for insert to service_role with check (true);
create policy job_files_service_select on public.job_files for select to service_role using (true);

-- The spot-check screenshot must be a file attached to the same job.
create or replace function public.ai_visibility_check_file_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.screenshot_file_id is not null and not exists (
       select 1 from public.job_files jf where jf.file_id = new.screenshot_file_id and jf.job_id = new.job_id) then
    raise exception 'The screenshot must be attached to this job.' using errcode = '23503';
  end if;
  return new;
end;
$$;
create trigger ai_visibility_checks_file before insert or update of screenshot_file_id on public.ai_visibility_checks
  for each row execute function public.ai_visibility_check_file_guard();

-- ===========================================================================
-- Storage: a second private bucket for job screenshots (and, in Slice 5, PDF reports).
-- org-files stays CSV-only. No storage policies for signed-in users: the server writes with the service role after
-- checking type and size, and hands out short-lived signed links after checking the job_files row with RLS.
-- ===========================================================================
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('org-job-files', 'org-job-files', false, 10485760, array['image/jpeg', 'image/png', 'image/webp', 'application/pdf'])
on conflict (id) do update set public = false, file_size_limit = 10485760,
  allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];

-- ===========================================================================
-- Functions for signed-in users
-- ===========================================================================
-- Mark an approved Google profile draft as copied into Google (or undo). Job-side only; nothing is sent.
create or replace function public.set_draft_applied(p_draft uuid, p_applied boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  d record;
begin
  select id, org_id, brand_id, kind, status into d from public.drafts where id = p_draft for update;
  if not found or not public.has_perm(d.org_id, 'jobs.write') or not public.can_brand(d.org_id, d.brand_id) then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  if d.kind not in ('gbp_description', 'gbp_post', 'review_reply') then
    raise exception 'Only Google profile drafts are marked as posted.' using errcode = '22023';
  end if;
  if p_applied and d.status not in ('approved', 'delivered') then
    raise exception 'Only an approved draft can be marked as posted in Google.' using errcode = '22023';
  end if;
  update public.drafts
  set applied_at = case when p_applied then now() end, applied_by = case when p_applied then auth.uid() end
  where id = p_draft;
  perform public.emit_event(d.org_id, case when p_applied then 'draft.applied' else 'draft.unapplied' end, 'draft', p_draft, '{}');
end;
$$;

-- Start next month's re-check of a delivered Google profile job: a new job with the same location item and last
-- month's answers filled in (Chris updates them), linked through parent_job_id.
create or replace function public.start_gbp_recheck(p_job uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  j record;
  v_new uuid;
  v_base text;
begin
  select * into j from public.jobs where id = p_job for update;
  if not found or not public.has_perm(j.org_id, 'jobs.write') or not public.can_brand(j.org_id, j.brand_id) then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  if j.offer <> 'B' then
    raise exception 'Monthly re-checks are for Google profile jobs.' using errcode = '22023';
  end if;
  if j.stage not in ('delivered', 'upkeep', 'closed') then
    raise exception 'Deliver this job before starting its re-check.' using errcode = '22023';
  end if;
  if not exists (select 1 from public.audits where job_id = p_job and status = 'finished') then
    raise exception 'This job has no finished audit to compare with.' using errcode = '22023';
  end if;
  if exists (select 1 from public.jobs where parent_job_id = p_job and stage not in ('closed', 'cancelled')) then
    raise exception 'A re-check of this job is already open.' using errcode = '23505';
  end if;

  v_base := regexp_replace(j.title, ' — [A-Za-z]+ [0-9]{4} re-check$', '');
  insert into public.jobs (org_id, brand_id, client_account_id, offer, title, assignee_user_id, reviewer_user_id,
                           due_at, scope, parent_job_id, created_by)
  values (j.org_id, j.brand_id, j.client_account_id, 'B',
          left(v_base, 150) || ' — ' || to_char(now() at time zone 'America/Chicago', 'FMMonth YYYY') || ' re-check',
          coalesce(auth.uid(), j.assignee_user_id), j.reviewer_user_id, now() + interval '14 days', j.scope, j.id,
          auth.uid())
  returning id into v_new;

  insert into public.job_items (org_id, brand_id, job_id, kind, marketplace, external_ref, title, source_data, created_by)
  select org_id, brand_id, v_new, kind, marketplace, external_ref, title, source_data, auth.uid()
  from public.job_items where job_id = p_job and kind = 'location';

  insert into public.gbp_profiles (org_id, brand_id, job_id, position, name, profile_url, primary_category,
    secondary_categories, hours_status, hours_text, services, description, photo_count, newest_photo_on, last_post_on,
    posts_never, qa_status, attributes, review_count, review_rating, reviews_90d, reply_rate_pct, nap_name, nap_address,
    nap_phone, created_by)
  select org_id, brand_id, v_new, position, name, profile_url, primary_category, secondary_categories, hours_status,
    hours_text, services, description, photo_count, newest_photo_on, last_post_on, posts_never, qa_status, attributes,
    review_count, review_rating, reviews_90d, reply_rate_pct, nap_name, nap_address, nap_phone, auth.uid()
  from public.gbp_profiles where job_id = p_job;

  insert into public.gbp_citations (org_id, brand_id, job_id, directory, other_name, status, url, note, created_by)
  select org_id, brand_id, v_new, directory, other_name, status, url, note, auth.uid()
  from public.gbp_citations where job_id = p_job;

  perform public.emit_event(j.org_id, 'job.recheck_started', 'job', v_new, jsonb_build_object('parent_job_id', p_job));
  return v_new;
end;
$$;

-- ===========================================================================
-- Function privileges (deny by default; see 06_function_privileges)
-- ===========================================================================
revoke execute on function public.gbp_answers_guard(), public.ai_visibility_check_file_guard()
  from public, anon, authenticated, service_role, svc_drafts, svc_worker;
revoke execute on function public.set_draft_applied(uuid, boolean), public.start_gbp_recheck(uuid)
  from public, anon, service_role, svc_drafts, svc_worker;
grant execute on function public.set_draft_applied(uuid, boolean), public.start_gbp_recheck(uuid) to authenticated;
