import { when } from "@/server/crm/context";
import { ActionForm } from "@/components/action-form";
import { Badge, Card, CardDescription, CardTitle } from "@/components/ui/card";
import { Input, Label, Select } from "@/components/ui/input";
import { StageGateBar } from "@/components/jobs/stage-gate-bar";
import { STAGE_LABELS } from "@/server/jobs/context";
import { addDeliverable, addJobItem, saveOutbox, setJobFlags, transitionJob, updateJob } from "../actions";
import { OutboxList } from "../../outbox/outbox-list";
import { personName, type StepProps } from "./steps";

const textarea =
  "flex min-h-20 w-full rounded-md border border-border bg-background px-3 py-2 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

/**
 * Everything the everyday path hides: the stage/gate bar with every possible move (send back, cancel,
 * upkeep and its owner override), job settings including the raw scope JSON, flags, items, outbox,
 * deliverables, stage history and events.
 */
export function JobDetails(props: StepProps) {
  const { gates, job, slug } = props;
  return (
    <details className="rounded-lg border border-border" data-testid="job-details">
      <summary className="cursor-pointer select-none px-4 py-3 text-sm font-medium">
        Details{" "}
        <span className="font-normal text-muted-foreground">(stages and gates, settings, items, outbox, history)</span>
      </summary>
      <div className="space-y-4 border-t border-border p-4">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          Database stage: <Badge data-testid="job-stage">{STAGE_LABELS[job.stage]}</Badge>
          <span className="text-muted-foreground">
            Offer {job.offer} · brand {job.brands?.name}
          </span>
        </div>
        {gates && <StageGateBar info={gates} slug={slug} jobId={job.id} action={transitionJob} />}
        <div className="grid gap-4 lg:grid-cols-2">
          <JobSettings {...props} />
          <JobItems {...props} />
          <OutboxAndDeliverables {...props} />
          <Activity {...props} />
        </div>
      </div>
    </details>
  );
}

function JobSettings({ ctx, job, slug }: StepProps) {
  const due = job.due_at ? new Date(job.due_at).toISOString().slice(0, 10) : "";
  return (
    <Card>
      <CardTitle className="mb-3">Job settings</CardTitle>
      {ctx.canWrite ? (
        <ActionForm action={updateJob} submitLabel="Save job" className="space-y-3">
          <input type="hidden" name="org" value={slug} />
          <input type="hidden" name="job_id" value={job.id} />
          <div className="space-y-1">
            <Label htmlFor="title">Title</Label>
            <Input id="title" name="title" defaultValue={job.title} required maxLength={200} />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor="assignee_user_id">Assignee</Label>
              <Select id="assignee_user_id" name="assignee_user_id" defaultValue={job.assignee_user_id ?? ""}>
                <option value="">Unassigned</option>
                {ctx.people.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </Select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="reviewer_user_id">Reviewer</Label>
              <Select id="reviewer_user_id" name="reviewer_user_id" defaultValue={job.reviewer_user_id ?? ""}>
                <option value="">None</option>
                {ctx.people.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </Select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="due_date">Due</Label>
              <Input id="due_date" name="due_date" type="date" defaultValue={due} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="contract_ref">Contract / proposal reference (optional)</Label>
              <Input id="contract_ref" name="contract_ref" defaultValue={job.contract_ref ?? ""} maxLength={200} />
            </div>
          </div>
          <div className="space-y-1">
            <Label htmlFor="scope">Scope (JSON)</Label>
            <textarea
              id="scope"
              name="scope"
              className={textarea}
              defaultValue={JSON.stringify(job.scope ?? {}, null, 2)}
            />
          </div>
        </ActionForm>
      ) : (
        <dl className="space-y-1 text-sm">
          <div>Assignee: {personName(ctx, job.assignee_user_id)}</div>
          <div>Reviewer: {personName(ctx, job.reviewer_user_id)}</div>
          <div>Due: {when(job.due_at)}</div>
        </dl>
      )}
      <JobFlags {...{ ctx, job, slug }} />
      <p className="mt-3 text-xs text-muted-foreground">
        Client data:{" "}
        {job.client_accounts?.data_sensitivity === "client_confidential" ? "client confidential" : "public only"}; AI
        policy: {job.client_accounts?.ai_policy === "local_only" ? "local only" : "default"}.
      </p>
    </Card>
  );
}

/** Upkeep subscription (owner) and client approval (owner or admin). set_job_flags checks the same rules. */
function JobFlags({ ctx, job, slug }: Pick<StepProps, "ctx" | "job" | "slug">) {
  const role = ctx.org.role;
  const canSub = role === "owner";
  const canClient = role === "owner" || role === "admin";
  const flags = (
    <ul className="space-y-1 text-sm" data-testid="job-flags">
      <li>
        Requires client approval: {job.requires_client_approval ? "yes (G4 blocks until the portal, Phase 7)" : "no"}
      </li>
      <li>Upkeep subscription active (G6): {job.subscription_active ? "yes" : "no"}</li>
    </ul>
  );
  if (!ctx.canWrite || !canClient)
    return (
      <div className="mt-4 border-t border-border pt-3">
        {flags}
        <p className="mt-1 text-xs text-muted-foreground">Only an owner or admin can change these.</p>
      </div>
    );
  return (
    <div className="mt-4 border-t border-border pt-3">
      <ActionForm action={setJobFlags} submitLabel="Save flags" testId="job-flags-form" className="space-y-2">
        <input type="hidden" name="org" value={slug} />
        <input type="hidden" name="job_id" value={job.id} />
        <input type="hidden" name="requires_client_approval_shown" value="1" />
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="requires_client_approval" defaultChecked={job.requires_client_approval} />{" "}
          Requires client approval (portal arrives in Phase 7; G4 will block until then)
        </label>
        {canSub ? (
          <>
            <input type="hidden" name="subscription_active_shown" value="1" />
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="subscription_active" defaultChecked={job.subscription_active} /> Upkeep
              subscription active (G6)
            </label>
          </>
        ) : (
          <p className="text-sm">
            Upkeep subscription active (G6): {job.subscription_active ? "yes" : "no"} (owner only)
          </p>
        )}
        <div className="space-y-1">
          <Label htmlFor="flags_reason">Reason for the change</Label>
          <Input id="flags_reason" name="reason" maxLength={500} />
        </div>
      </ActionForm>
    </div>
  );
}

function JobItems({ ctx, job, detail, slug }: StepProps) {
  return (
    <Card>
      <CardTitle className="mb-3">Items ({detail.items.length})</CardTitle>
      <ul className="space-y-2 text-sm" data-testid="job-items">
        {detail.items.map((i) => (
          <li key={i.id} className="rounded-md border border-border p-2">
            <div className="font-medium">
              {i.title} <Badge>{i.marketplace}</Badge> <Badge>{i.kind}</Badge>
            </div>
            {i.external_ref && <div className="text-xs text-muted-foreground">Ref {i.external_ref}</div>}
            <details className="mt-1 text-xs">
              <summary className="cursor-pointer text-muted-foreground">Source data</summary>
              <pre className="mt-1 overflow-x-auto whitespace-pre-wrap">{JSON.stringify(i.source_data, null, 2)}</pre>
            </details>
          </li>
        ))}
      </ul>
      {ctx.canWrite && (
        <ActionForm action={addJobItem} submitLabel="Add item" resetOnOk className="mt-4 space-y-2">
          <input type="hidden" name="org" value={slug} />
          <input type="hidden" name="job_id" value={job.id} />
          <div className="grid gap-2 sm:grid-cols-2">
            <Input name="title" placeholder="Item title" aria-label="Item title" required />
            <Input name="external_ref" placeholder="SKU / ASIN / location ref" aria-label="External reference" />
            <Select name="kind" aria-label="Kind" defaultValue={job.offer === "A" ? "listing" : "location"}>
              <option value="listing">Listing</option>
              <option value="location">Location</option>
              <option value="asset">Asset</option>
            </Select>
            <Select name="marketplace" aria-label="Marketplace" defaultValue={job.offer === "A" ? "amazon" : "gbp"}>
              {["amazon", "walmart", "shopify", "gbp", "openai_feed", "other"].map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </Select>
          </div>
          <textarea
            name="source_data"
            aria-label="Source data (JSON)"
            placeholder='Source data JSON, e.g. {"size_oz": 8}'
            className={textarea}
          />
        </ActionForm>
      )}
    </Card>
  );
}

function OutboxAndDeliverables({ ctx, job, detail, slug }: StepProps) {
  return (
    <Card>
      <CardTitle>Outbox and deliverables</CardTitle>
      <CardDescription className="mb-3 mt-1">
        Optional. Outbox items need approval and must be marked sent or cancelled before delivery.
      </CardDescription>
      <OutboxList ctx={ctx} slug={slug} items={detail.outbox.map((o) => ({ ...o, jobs: null, brands: null }))} />
      {ctx.canWrite && (
        <ActionForm action={saveOutbox} submitLabel="Add outbox item" resetOnOk className="mt-4 space-y-2">
          <input type="hidden" name="org" value={slug} />
          <input type="hidden" name="job_id" value={job.id} />
          <input type="hidden" name="brand_id" value={job.brand_id} />
          <div className="grid gap-2 sm:grid-cols-3">
            <Select name="channel" aria-label="Channel" defaultValue="manual">
              {["manual", "email", "sms", "gbp_post", "gbp_reply", "listing_push"].map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </Select>
            <Input name="recipient" placeholder="Recipient" aria-label="Recipient" />
            <Input name="subject" placeholder="Subject" aria-label="Subject" />
          </div>
          <textarea
            name="body"
            aria-label="Message"
            placeholder="Exact content to send or apply"
            className={textarea}
            required
          />
        </ActionForm>
      )}
      <ul className="mt-4 space-y-1 text-sm">
        {detail.deliverables.map((d) => (
          <li key={d.id}>
            {d.kind} <Badge>{d.status}</Badge>
          </li>
        ))}
      </ul>
      {ctx.canWrite && (
        <ActionForm
          action={addDeliverable}
          submitLabel="Add deliverable"
          resetOnOk
          className="mt-3 flex items-center gap-2"
        >
          <input type="hidden" name="org" value={slug} />
          <input type="hidden" name="job_id" value={job.id} />
          <Input name="kind" placeholder="e.g. Listing file" aria-label="Deliverable" className="max-w-xs" required />
        </ActionForm>
      )}
    </Card>
  );
}

function Activity({ ctx, detail }: StepProps) {
  return (
    <Card>
      <CardTitle className="mb-3">History</CardTitle>
      <ul className="space-y-2 text-sm" data-testid="stage-history">
        {detail.stageEvents.length === 0 && <li className="text-muted-foreground">No moves yet.</li>}
        {detail.stageEvents.map((e) => (
          <li key={e.id}>
            <span className="font-medium">
              {e.from_stage} → {e.to_stage}
            </span>{" "}
            <span className="text-xs text-muted-foreground">
              {e.actor_kind === "user" ? personName(ctx, e.actor_id) : e.actor_kind} · {when(e.at)}
            </span>
            {e.reason && <div className="text-xs">Reason: {e.reason.replace(/_/g, " ")}</div>}
          </li>
        ))}
      </ul>
      <details className="mt-3 text-xs">
        <summary className="cursor-pointer text-muted-foreground">Events ({detail.events.length})</summary>
        <ul className="mt-2 space-y-1">
          {detail.events.map((e) => (
            <li key={e.id}>
              <span className="font-mono">{e.type}</span> · {personName(ctx, e.actor_id)} · {when(e.at)}
            </li>
          ))}
        </ul>
      </details>
    </Card>
  );
}
