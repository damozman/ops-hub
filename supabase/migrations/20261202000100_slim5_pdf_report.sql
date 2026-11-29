-- Slim 5: one-click branded PDF report (docs/SLIM_PLAN.md, Slice 5).
-- The report is built in code from the job's structured data (no AI narrative), stored as a PDF in the private
-- org-job-files bucket (PDFs were allowed there in Slice 3), linked through job_files like other job files, and recorded
-- as a deliverables row of kind 'report_pdf'. Creating a report doesn't deliver the job and sends nothing.

alter table public.job_files drop constraint job_files_purpose_check;
alter table public.job_files add constraint job_files_purpose_check
  check (purpose in ('audit_screenshot', 'spot_check', 'listing_import', 'report_pdf'));

-- Report files follow the job's brand and can't be deleted by users, like the other job files.
drop policy files_select on public.files;
create policy files_select on public.files for select to authenticated
  using (org_id in (select public.auth_org_ids()) and public.has_perm(org_id, 'crm.read')
         and (sensitivity <> 'client_confidential' or public.has_perm(org_id, 'crm.write'))
         and (kind <> 'contact_import' or uploaded_by = auth.uid() or public.can_brand(org_id, null))
         and (kind not in ('audit_screenshot', 'spot_check', 'listing_import', 'report_pdf')
              or exists (select 1 from public.job_files jf where jf.file_id = files.id
                         and public.has_perm(jf.org_id, 'jobs.read') and public.can_brand(jf.org_id, jf.brand_id))));

drop policy files_delete on public.files;
create policy files_delete on public.files for delete to authenticated
  using (public.has_perm(org_id, 'crm.write')
         and kind not in ('audit_screenshot', 'spot_check', 'listing_import', 'report_pdf')
         and (kind <> 'contact_import' or uploaded_by = auth.uid() or public.can_brand(org_id, null)));

-- The server records the report deliverable (with its file) after checking jobs.write; users still can't set file_id.
grant select, insert on public.deliverables to service_role;
create policy deliverables_service_insert on public.deliverables for insert to service_role with check (true);
create policy deliverables_service_select on public.deliverables for select to service_role using (true);

-- A report deliverable must point at a report file attached to the same job.
create or replace function public.deliverable_report_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.kind = 'report_pdf' and (new.file_id is null or not exists (
       select 1 from public.job_files jf where jf.file_id = new.file_id and jf.job_id = new.job_id
         and jf.purpose = 'report_pdf')) then
    raise exception 'A report deliverable needs a report file attached to the same job.' using errcode = '23503';
  end if;
  return new;
end;
$$;
create trigger deliverables_report_guard before insert or update of kind, file_id, job_id on public.deliverables
  for each row execute function public.deliverable_report_guard();
revoke execute on function public.deliverable_report_guard() from public, anon, authenticated, service_role, svc_drafts, svc_worker;
