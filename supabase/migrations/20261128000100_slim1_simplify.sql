-- Slim 1: simple four-step flow and solo-friendly review (docs/SLIM_PLAN.md, Slice 1).
-- Database stages, gates G1-G6, transition_job and the audit log are unchanged. This migration only:
--   1. turns the two-person rule off by default (new orgs, existing orgs, and every fallback),
--   2. shortens the intake checklist and adds self-review items to the delivery checklist (new jobs only),
--   3. lets each yellow (warning) check result be dismissed with a logged reason, and refuses approval
--      while any yellow on the version is still open. A blanket "I read the warnings" no longer counts.

-- ===========================================================================
-- 1. Two-person rule: off unless an org turns it on
-- ===========================================================================
create or replace function public.org_default_settings()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.settings (org_id, key, value, created_by) values
    (new.id, 'two_person_rule', 'false'::jsonb, new.created_by),
    (new.id, 'operator_can_approve', 'true'::jsonb, new.created_by),
    (new.id, 'operator_can_release', 'false'::jsonb, new.created_by)
  on conflict (org_id, key) do nothing;
  return new;
end;
$$;

-- Existing orgs (including the seed org) move to the new default. The settings audit trigger logs it.
update public.settings set value = 'false'::jsonb where key = 'two_person_rule' and value <> 'false'::jsonb;

-- The one place the setting is read. A missing row means off.
create or replace function public.two_person_rule_on(p_org uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.setting_bool(p_org, 'two_person_rule', false);
$$;

-- ===========================================================================
-- 2. Default checklists for new jobs. Existing jobs keep the items they were created with.
-- ===========================================================================
create or replace function public.job_create_checklists()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.intake_checklists (org_id, brand_id, job_id, items, created_by)
  select new.org_id, new.brand_id, new.id,
         jsonb_agg(jsonb_build_object('key', k, 'label', l, 'done', false, 'done_by', null, 'done_at', null, 'evidence', null) order by o),
         new.created_by
  from (values
    (1, 'client_contact_set', 'Client name and a contact are set.'),
    (2, 'goal_known', 'I know what they want done.'),
    (3, 'materials_ready', 'I have what I need to start (Google profile URL or screenshots, or a listing file).'),
    (4, 'sensitivity_noted', 'I noted whether their information is public or confidential.')
  ) as d(o, k, l);

  -- Keys of the first three items are unchanged from Phase 2; the last two are the self-review.
  insert into public.delivery_checklists (org_id, brand_id, job_id, items, created_by)
  select new.org_id, new.brand_id, new.id,
         jsonb_agg(jsonb_build_object('key', k, 'label', l, 'done', false, 'done_by', null, 'done_at', null, 'evidence', null) order by o),
         new.created_by
  from (values
    (1, 'backup_taken', 'I have a backup or screenshots of the live profile or listing.'),
    (2, 'deliverables_uploaded', 'The approved files or copy are ready to hand over.'),
    (3, 'client_notified', 'I have notified the client, or I am about to.'),
    (4, 'facts_verified', 'Everything matches what the client provided or what I saw on their public profile. I did not guess any facts.'),
    (5, 'no_ranking_promises', 'There are no ranking, placement, or guaranteed-results promises.')
  ) as d(o, k, l);
  return null;
end;
$$;

-- ===========================================================================
-- 3. Yellow checks: dismissed one by one, with a reason
-- ===========================================================================
-- Red (blocker): needs checks.override (owner/admin) and a reason, as before.
-- Yellow (warning): anyone who can approve drafts (or override checks) dismisses it with a reason.
-- Both are stored in check_results.override_by / override_reason / override_at and in audit_log.
create or replace function public.override_check_result(p_result uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  r record;
begin
  select x.id, x.org_id, x.brand_id, x.severity, x.override_by, x.check_run_id, cr.draft_version_id, dv.draft_id
    into r
  from public.check_results x
  join public.check_runs cr on cr.id = x.check_run_id
  join public.draft_versions dv on dv.id = cr.draft_version_id
  where x.id = p_result;
  if not found or not public.can_brand(r.org_id, r.brand_id) then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  if r.severity = 'blocker' and not public.has_perm(r.org_id, 'checks.override') then
    raise exception 'Not allowed: overriding a red check needs the checks.override permission.' using errcode = '42501';
  end if;
  if r.severity = 'warning' and not (public.has_perm(r.org_id, 'drafts.approve') or public.has_perm(r.org_id, 'checks.override')) then
    raise exception 'Not allowed: dismissing a yellow check needs the drafts.approve permission.' using errcode = '42501';
  end if;
  if r.severity not in ('blocker', 'warning') then
    raise exception 'Green checks need no action.' using errcode = '22023';
  end if;
  if length(trim(coalesce(p_reason, ''))) < 5 then
    raise exception 'Give a reason (at least 5 characters).' using errcode = '23514';
  end if;
  if r.override_by is not null then
    raise exception 'This result was already overridden or dismissed.' using errcode = '23505';
  end if;

  update public.check_results
  set override_by = auth.uid(), override_reason = left(trim(p_reason), 1000), override_at = now()
  where id = p_result;

  if r.severity = 'blocker' then
    if public.version_checks_ok(r.draft_version_id) then
      update public.drafts set status = 'ready_for_review'
      where id = r.draft_id and current_version_id = r.draft_version_id and status = 'checks_failed';
    end if;
    perform public.emit_event(r.org_id, 'checks.overridden', 'draft', r.draft_id,
      jsonb_build_object('result_id', p_result, 'reason', left(trim(p_reason), 1000)));
  else
    perform public.emit_event(r.org_id, 'checks.warning_dismissed', 'draft', r.draft_id,
      jsonb_build_object('result_id', p_result, 'reason', left(trim(p_reason), 1000)));
  end if;
end;
$$;

-- Yellow results on a version's latest check run that nobody has dismissed yet.
create or replace function public.version_open_warning_count(p_version uuid)
returns int
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((
    select count(*)::int from public.check_results x
    where x.check_run_id = (
      select r.id from public.check_runs r
      where r.draft_version_id = p_version
      order by r.created_at desc, r.id desc
      limit 1)
      and x.severity = 'warning' and x.override_by is null), 0);
$$;

-- ===========================================================================
-- evaluate_gate: unchanged except that the two-person rule now defaults to off.
-- ===========================================================================
create or replace function public.evaluate_gate(p_job uuid, p_gate text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  j record;
  v_blockers text[] := '{}';
  v_label text;
  r record;
  v_two_person boolean;
  v_count int;
  v_g4 jsonb;
begin
  select * into j from public.jobs where id = p_job;
  v_two_person := public.two_person_rule_on(j.org_id);

  case p_gate
    when 'G1' then
      v_label := 'Intake checklist complete';
      select coalesce(array_agg(e ->> 'label' order by i), '{}') into v_blockers
      from public.intake_checklists c, jsonb_array_elements(c.items) with ordinality as x(e, i)
      where c.job_id = p_job and not coalesce((e ->> 'done')::boolean, false);
      v_blockers := array(select 'Not done: ' || b from unnest(v_blockers) b);

    when 'G2' then
      v_label := 'Audit finished with a rules version';
      select status, rules_version into r from public.audits where job_id = p_job order by created_at desc, id desc limit 1;
      if not found then
        v_blockers := array['No audit has been run for this job.'];
      elsif r.status <> 'finished' then
        v_blockers := array[format('The latest audit is %s, not finished.', r.status)];
      elsif r.rules_version is null then
        v_blockers := array['The latest audit has no rules version.'];
      end if;

    when 'G3' then
      v_label := 'Every in-scope draft passes checks';
      select count(*) into v_count from public.drafts where job_id = p_job and in_scope and status <> 'superseded';
      if v_count = 0 then
        v_blockers := array['There are no in-scope drafts.'];
      end if;
      for r in
        select d.id, coalesce(d.title, d.kind) as name, d.current_version_id
        from public.drafts d where d.job_id = p_job and d.in_scope and d.status <> 'superseded' order by d.created_at, d.id
      loop
        if r.current_version_id is null then
          v_blockers := v_blockers || format('Draft "%s" has no content yet.', r.name);
        elsif not exists (select 1 from public.check_runs where draft_version_id = r.current_version_id) then
          v_blockers := v_blockers || format('Draft "%s": checks have not run on the current version.', r.name);
        elsif not public.version_checks_ok(r.current_version_id) then
          v_blockers := v_blockers || format('Draft "%s" has red checks to fix (or an owner override with a reason).', r.name);
        end if;
      end loop;

    when 'G4' then
      v_label := 'Human approval of every current draft';
      select count(*) into v_count from public.drafts where job_id = p_job and in_scope and status <> 'superseded';
      if v_count = 0 then
        v_blockers := array['There are no in-scope drafts.'];
      end if;
      for r in
        select d.id, coalesce(d.title, d.kind) as name, dv.id as version_id, dv.content_hash, dv.author_id,
               public.draft_last_human_editor(d.id) as last_editor,
               a.decision, a.approver_id as approver, a.content_hash as approved_hash
        from public.drafts d
        left join public.draft_versions dv on dv.id = d.current_version_id
        left join lateral (
          select x.decision, x.approver_id, x.content_hash from public.approvals x
          where x.subject_type = 'draft_version' and x.subject_id = dv.id and x.kind = 'internal' and not x.stale
          order by x.decided_at desc, x.id desc limit 1) a on true
        where d.job_id = p_job and d.in_scope and d.status <> 'superseded' order by d.created_at, d.id
      loop
        if r.version_id is null then
          v_blockers := v_blockers || format('Draft "%s" has no content yet.', r.name);
        elsif r.decision is null then
          v_blockers := v_blockers || format('Draft "%s" is waiting for approval.', r.name);
        elsif r.decision <> 'approved' then
          v_blockers := v_blockers || format('Draft "%s": the latest decision is %s.', r.name, replace(r.decision, '_', ' '));
        elsif r.approved_hash <> r.content_hash then
          v_blockers := v_blockers || format('Draft "%s": the approval does not match the current content.', r.name);
        elsif v_two_person and (r.approver = r.author_id or r.approver = r.last_editor) then
          v_blockers := v_blockers || format('Draft "%s": two-person rule, the approver also wrote it.', r.name);
        end if;
      end loop;
      if j.requires_client_approval and not exists (
           select 1 from public.approvals a
           where a.subject_type = 'bundle' and a.job_id = p_job and a.kind = 'client' and a.decision = 'approved'
             and not a.stale and a.content_hash = public.job_bundle_hash(p_job)) then
        v_blockers := v_blockers || 'Client approval of the bundle is required (the client portal arrives in Phase 7).'::text;
      end if;

    when 'G5' then
      v_label := 'Approvals still current, delivery checklist done and outbox settled';
      v_g4 := public.evaluate_gate(p_job, 'G4');
      v_blockers := array(select 'Approval: ' || b from jsonb_array_elements_text(v_g4 -> 'blockers') b);
      v_blockers := v_blockers || coalesce((
        select array_agg('Not done: ' || (e ->> 'label') order by i)
        from public.delivery_checklists c, jsonb_array_elements(c.items) with ordinality as x(e, i)
        where c.job_id = p_job and not coalesce((e ->> 'done')::boolean, false)), '{}');
      select count(*) into v_count from public.outbox_messages where job_id = p_job and status not in ('sent', 'cancelled');
      if v_count > 0 then
        v_blockers := v_blockers || format('%s outbox item(s) are not sent or cancelled.', v_count);
      end if;

    when 'G6' then
      v_label := 'Active subscription (or owner override)';
      if not j.subscription_active then
        v_blockers := array['No active subscription is recorded for this job.'];
      end if;

    else
      raise exception 'Unknown gate %.', p_gate using errcode = '22023';
  end case;

  return jsonb_build_object('gate', p_gate, 'label', v_label, 'passed', cardinality(v_blockers) = 0,
                            'blockers', to_jsonb(v_blockers));
end;
$$;

-- ===========================================================================
-- approve_subject: the two-person rule defaults to off, and every yellow on the version must be
-- dismissed with its own reason before approval. The p_ack_warnings parameter is gone: a single
-- "I read the warnings" box no longer counts. warnings_acknowledged records that the approved
-- version had yellows (each one dismissed with a reason in check_results).
-- ===========================================================================
drop function public.approve_subject(text, uuid, text, text, boolean);
create function public.approve_subject(p_subject_type text, p_subject_id uuid, p_decision text, p_comment text default null)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  r record;
  v_id uuid;
  v_comment text := nullif(trim(coalesce(p_comment, '')), '');
  v_two_person boolean;
  v_last_editor uuid;
  v_warnings int;
  v_open int;
begin
  if p_decision not in ('approved', 'rejected', 'changes_requested') then
    raise exception 'Unknown decision %.', p_decision using errcode = '22023';
  end if;
  if p_decision <> 'approved' and v_comment is null then
    raise exception 'Say what needs to change.' using errcode = '23514';
  end if;

  if p_subject_type = 'draft_version' then
    select dv.id, dv.org_id, dv.brand_id, dv.content_hash, dv.author_id, dv.draft_id, d.current_version_id, d.job_id,
           coalesce(d.title, d.kind) as name, j.stage
      into r
    from public.draft_versions dv
    join public.drafts d on d.id = dv.draft_id
    join public.jobs j on j.id = d.job_id
    where dv.id = p_subject_id
    for update of d;
    if not found or not public.can_brand(r.org_id, r.brand_id) or not public.has_perm(r.org_id, 'drafts.approve') then
      raise exception 'Not allowed: approving needs the drafts.approve permission.' using errcode = '42501';
    end if;
    if r.current_version_id is distinct from r.id then
      raise exception 'This is not the current version of the draft.' using errcode = '22023';
    end if;
    if r.stage <> 'review' then
      raise exception 'Drafts are approved while the job is in review (it is in %).', r.stage using errcode = '22023';
    end if;
    if not public.version_checks_ok(r.id) then
      raise exception 'This version has red checks. Fix them or get an override first.' using errcode = '22023';
    end if;
    v_two_person := public.two_person_rule_on(r.org_id);
    v_last_editor := public.draft_last_human_editor(r.draft_id);
    if p_decision = 'approved' and v_two_person and (auth.uid() = r.author_id or auth.uid() = v_last_editor) then
      raise exception 'Two-person rule: someone other than the author must approve this draft.' using errcode = '42501';
    end if;
    v_warnings := public.version_warning_count(r.id);
    v_open := public.version_open_warning_count(r.id);
    if p_decision = 'approved' and v_open > 0 then
      raise exception 'Draft "%" has % yellow check(s) without a reason. Dismiss each one with a reason before approving.',
        r.name, v_open using errcode = '23514';
    end if;

    insert into public.approvals (org_id, brand_id, job_id, subject_type, subject_id, content_hash, approver_id, approver_role,
                                  kind, decision, comment, warnings_acknowledged)
    values (r.org_id, r.brand_id, r.job_id, 'draft_version', r.id, r.content_hash, auth.uid(), public.auth_role(r.org_id),
            'internal', p_decision, v_comment, p_decision = 'approved' and v_warnings > 0)
    returning id into v_id;

    update public.drafts set status = case when p_decision = 'approved' then 'approved' else 'changes_requested' end
    where id = r.draft_id;

    if p_decision <> 'approved' and v_last_editor is not null and v_last_editor <> auth.uid() then
      insert into public.notifications (org_id, user_id, kind, subject_type, subject_id, payload)
      values (r.org_id, v_last_editor, 'changes_requested', 'job', r.job_id,
              jsonb_build_object('draft', r.name, 'comment', left(v_comment, 200)));
    end if;
    perform public.emit_event(r.org_id, 'approval.decided', 'draft', r.draft_id,
      jsonb_build_object('approval_id', v_id, 'version_id', r.id, 'decision', p_decision,
                         'warnings_acknowledged', p_decision = 'approved' and v_warnings > 0,
                         'self_approved', p_decision = 'approved' and (auth.uid() = r.author_id or auth.uid() = v_last_editor)));
    return v_id;

  elsif p_subject_type = 'outbox_message' then
    select o.* into r from public.outbox_messages o where o.id = p_subject_id for update;
    if not found or not public.can_brand(r.org_id, r.brand_id) or not public.has_perm(r.org_id, 'drafts.approve') then
      raise exception 'Not allowed: approving needs the drafts.approve permission.' using errcode = '42501';
    end if;
    if r.status <> 'pending_approval' then
      raise exception 'This outbox item is %, not waiting for approval.', r.status using errcode = '22023';
    end if;
    if r.content_hash <> public.outbox_content_hash(r.channel, r.recipient, r.subject, r.body, r.payload) then
      raise exception 'The outbox item''s hash does not match its content.' using errcode = '23514';
    end if;
    v_two_person := public.two_person_rule_on(r.org_id);
    if p_decision = 'approved' and v_two_person and (auth.uid() = r.created_by or auth.uid() = r.last_edited_by) then
      raise exception 'Two-person rule: someone other than the author must approve this message.' using errcode = '42501';
    end if;

    insert into public.approvals (org_id, brand_id, job_id, subject_type, subject_id, content_hash, approver_id, approver_role,
                                  kind, decision, comment)
    values (r.org_id, r.brand_id, r.job_id, 'outbox_message', r.id, r.content_hash, auth.uid(), public.auth_role(r.org_id),
            'internal', p_decision, v_comment)
    returning id into v_id;

    if p_decision = 'approved' then
      update public.outbox_messages set status = 'approved', approval_id = v_id where id = r.id;
    end if;
    perform public.emit_event(r.org_id, 'approval.decided', 'outbox_message', r.id,
      jsonb_build_object('approval_id', v_id, 'decision', p_decision));
    return v_id;

  elsif p_subject_type in ('bundle', 'deliverable') then
    raise exception 'Client and deliverable approvals arrive in a later phase.' using errcode = '0A000';
  else
    raise exception 'Unknown subject type %.', p_subject_type using errcode = '22023';
  end if;
end;
$$;

-- ===========================================================================
-- Function privileges (deny by default; see 06_function_privileges).
-- ===========================================================================
revoke execute on function public.two_person_rule_on(uuid), public.version_open_warning_count(uuid)
  from public, anon, authenticated, service_role;
revoke execute on function public.approve_subject(text, uuid, text, text) from public, anon, service_role;
grant execute on function public.approve_subject(text, uuid, text, text) to authenticated;
