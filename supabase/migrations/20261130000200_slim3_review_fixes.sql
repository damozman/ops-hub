-- Slim 3 review fixes (Jack's review of PR #9).

-- #1 Screenshot files rows follow the job's brand. files has no brand of its own, so a job screenshot is visible only
-- through a job_files row the caller may read (jobs.read + the job's brand, checked here explicitly as well as by
-- job_files RLS). Screenshots can't be deleted through files: job_files.file_id cascades, so a delete would remove
-- evidence from a delivered job. If removal is needed later, add a server action (jobs.write, offer B, open stage).
drop policy files_select on public.files;
create policy files_select on public.files for select to authenticated
  using (org_id in (select public.auth_org_ids()) and public.has_perm(org_id, 'crm.read')
         and (sensitivity <> 'client_confidential' or public.has_perm(org_id, 'crm.write'))
         and (kind <> 'contact_import' or uploaded_by = auth.uid() or public.can_brand(org_id, null))
         and (kind not in ('audit_screenshot', 'spot_check')
              or exists (select 1 from public.job_files jf where jf.file_id = files.id
                         and public.has_perm(jf.org_id, 'jobs.read') and public.can_brand(jf.org_id, jf.brand_id))));

drop policy files_delete on public.files;
create policy files_delete on public.files for delete to authenticated
  using (public.has_perm(org_id, 'crm.write')
         and kind not in ('audit_screenshot', 'spot_check')
         and (kind <> 'contact_import' or uploaded_by = auth.uid() or public.can_brand(org_id, null)));

-- #2 Screenshots freeze with the rest of the audit once the job is delivered (the upload action checks too).
create trigger job_files_frozen before insert or update or delete on public.job_files
  for each row execute function public.gbp_answers_guard();
