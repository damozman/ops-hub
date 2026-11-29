import Link from "next/link";
import type { JobsContext } from "@/server/jobs/context";
import { DRAFT_KINDS, draftKindLabel } from "@/server/jobs/context";
import type { CheckSummary, ChecklistItem, getJob, getJobDetail } from "@/server/jobs/queries";
import type { GateInfo } from "@/components/jobs/stage-gate-bar";
import { when } from "@/server/crm/context";
import { ActionForm } from "@/components/action-form";
import { Badge, Card, CardDescription, CardTitle } from "@/components/ui/card";
import { Input, Label, Select } from "@/components/ui/input";
import {
  addFinding,
  approveAndContinue,
  continueToDraft,
  createDraft,
  finishAudit,
  markDelivered,
  sendToReview,
  setChecklistItem,
  setDraftScope,
  startAudit,
} from "../actions";
import { OutboxList } from "../../outbox/outbox-list";
import { AiDraftCard, type AiPanelData } from "./ai-panel";
import { CopyIntoGoogleCard, GbpAuditSummaryCard, RecheckCard } from "./gbp-cards";
import type { listPostables } from "@/server/gbp/queries";

export type StepProps = {
  ctx: JobsContext;
  job: NonNullable<Awaited<ReturnType<typeof getJob>>>;
  detail: Awaited<ReturnType<typeof getJobDetail>>;
  gates: GateInfo | null;
  checks: Record<string, CheckSummary>;
  twoPerson: boolean;
  slug: string;
  ai: AiPanelData;
  gbp: {
    postables: Awaited<ReturnType<typeof listPostables>>;
    recheckChildren: { id: string; title: string; stage: string }[];
  };
};

type Action = Parameters<typeof ActionForm>[0]["action"];

export const personName = (ctx: JobsContext, id: string | null | undefined) =>
  ctx.people.find((p) => p.id === id)?.name ?? "Someone";

const gateBlockers = (gates: GateInfo | null, ...codes: string[]) =>
  codes.flatMap((c) => gates?.gates.find((g) => g.gate === c)?.blockers ?? []);

// ---------------------------------------------------------------------------
/** The one primary button for the current step, with what is still missing in plain words. */
function NextStep({
  title,
  help,
  blockers,
  action,
  label,
  allowed,
  slug,
  jobId,
  children,
}: {
  title: string;
  help: string;
  blockers: string[];
  action: Action;
  label: string;
  allowed: boolean;
  slug: string;
  jobId: string;
  children?: React.ReactNode;
}) {
  return (
    <Card className="border-primary/40" data-testid="next-step">
      <CardTitle>{title}</CardTitle>
      <CardDescription className="mt-1">{help}</CardDescription>
      {blockers.length > 0 && (
        <div className="mt-3 text-sm" data-testid="next-step-missing">
          <p className="font-medium">Still to do:</p>
          <ul className="mt-1 list-disc pl-5 text-amber-700 dark:text-amber-300">
            {blockers.map((b) => (
              <li key={b}>{b.replace(/^Not done: /, "")}</li>
            ))}
          </ul>
        </div>
      )}
      {allowed ? (
        <ActionForm action={action} submitLabel={label} pendingLabel="Working…" className="mt-4 space-y-3">
          <input type="hidden" name="org" value={slug} />
          <input type="hidden" name="job_id" value={jobId} />
          {children}
        </ActionForm>
      ) : (
        <p className="mt-3 text-sm text-muted-foreground">Your role can&apos;t take this step.</p>
      )}
    </Card>
  );
}

// ---------------------------------------------------------------------------
export function Checklist({
  ctx,
  job,
  slug,
  list,
  items,
}: Pick<StepProps, "ctx" | "job" | "slug"> & { list: "intake" | "delivery"; items: ChecklistItem[] }) {
  return (
    <ul className="space-y-2" data-testid={`${list}-checklist`}>
      {items.map((i) => (
        <li key={i.key} className="rounded-md border border-border p-3 text-sm" data-testid={`check-${i.key}`}>
          <div className="flex flex-wrap items-center gap-2">
            <span aria-hidden>{i.done ? "☑" : "☐"}</span>
            <span className={i.done ? "font-medium" : ""}>{i.label}</span>
            {i.done && (
              <span className="text-xs text-muted-foreground">
                {personName(ctx, i.done_by)} · {when(i.done_at)}
                {i.evidence ? ` · ${i.evidence}` : ""}
              </span>
            )}
          </div>
          {ctx.canWrite && !["closed", "cancelled"].includes(job.stage) && (
            <ActionForm
              action={setChecklistItem}
              submitLabel={i.done ? "Undo" : "Mark done"}
              className="mt-2 flex flex-wrap items-center gap-2"
            >
              <input type="hidden" name="org" value={slug} />
              <input type="hidden" name="job_id" value={job.id} />
              <input type="hidden" name="list" value={list} />
              <input type="hidden" name="key" value={i.key} />
              <input type="hidden" name="done" value={i.done ? "false" : "true"} />
              {!i.done && (
                <Input
                  name="evidence"
                  placeholder="Note (optional)"
                  aria-label={`Note for ${i.label}`}
                  className="max-w-sm"
                />
              )}
            </ActionForm>
          )}
        </li>
      ))}
    </ul>
  );
}

// ---------------------------------------------------------------------------
// Step 1: Intake
// ---------------------------------------------------------------------------
export function IntakeStep(props: StepProps) {
  const { ctx, job, detail, gates, slug } = props;
  return (
    <div className="space-y-4">
      <Card>
        <CardTitle>Intake</CardTitle>
        <CardDescription className="mb-3 mt-1">Tick each item when it&apos;s true for this client.</CardDescription>
        <Checklist ctx={ctx} job={job} slug={slug} list="intake" items={detail.intake} />
      </Card>
      <NextStep
        title="Next: start drafting"
        help="When the intake list is done, move on to the audit and drafts."
        blockers={gateBlockers(gates, "G1")}
        action={continueToDraft}
        label="Continue to draft"
        allowed={!!gates?.can_transition}
        slug={slug}
        jobId={job.id}
      />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Step 2: Draft (audit + drafts)
// ---------------------------------------------------------------------------
const DRAFT_STATE: Record<string, string> = {
  draft: "Not checked yet",
  checks_failed: "Red checks",
  ready_for_review: "Ready for review",
  changes_requested: "Changes requested",
  approved: "Approved",
  delivered: "Delivered",
  superseded: "Replaced",
};

/** Red / yellow / green summary for a draft's current version. */
export function CheckDots({ summary, hasVersion }: { summary: CheckSummary | undefined; hasVersion: boolean }) {
  if (!hasVersion) return <span className="text-xs text-muted-foreground">Not written yet</span>;
  if (!summary?.ran) return <span className="text-xs text-muted-foreground">Checks not run</span>;
  return (
    <span className="flex items-center gap-1 text-xs" data-testid="check-summary">
      {summary.red > 0 && <Badge className="border-destructive/50 text-destructive">{summary.red} red</Badge>}
      {summary.yellow > 0 && (
        <Badge className="border-amber-500/60 text-amber-700 dark:text-amber-300">{summary.yellow} yellow</Badge>
      )}
      {summary.red === 0 && summary.yellow === 0 && (
        <Badge className="border-emerald-500/50 text-emerald-700 dark:text-emerald-300">green</Badge>
      )}
    </span>
  );
}

function AuditCard({ ctx, job, detail, slug }: StepProps) {
  const latest = detail.audits[0];
  const running = latest?.status === "running" ? latest : undefined;
  return (
    <Card data-testid="audit-card">
      <CardTitle>Audit</CardTitle>
      <CardDescription className="mb-3 mt-1">
        Note what you found, give a score if you have one, then finish the audit.
      </CardDescription>
      {latest && (
        <div data-testid={`audit-${latest.status}`}>
          <p className="text-sm">
            {latest.status === "finished" ? "Finished" : "In progress"}
            {latest.score !== null ? ` · score ${latest.score}/100` : ""} · started {when(latest.created_at)}
          </p>
          <ul className="mt-2 space-y-1 text-sm">
            {latest.audit_findings.length === 0 && <li className="text-muted-foreground">No findings yet.</li>}
            {latest.audit_findings.map((f) => (
              <li key={f.id}>
                <Badge>{f.severity}</Badge> {f.field ? <span className="font-mono text-xs">{f.field}</span> : null}{" "}
                {f.message}
                {f.job_item_id && (
                  <span className="text-xs text-muted-foreground">
                    {" "}
                    · {detail.items.find((i) => i.id === f.job_item_id)?.title}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      {ctx.canWrite && !running && (
        <ActionForm
          action={startAudit}
          submitLabel={latest ? "Start a new audit" : "Start the audit"}
          className="mt-3 flex items-center gap-2"
        >
          <input type="hidden" name="org" value={slug} />
          <input type="hidden" name="job_id" value={job.id} />
        </ActionForm>
      )}
      {ctx.canWrite && running && (
        <div className="mt-4 grid gap-4 md:grid-cols-2">
          <ActionForm action={addFinding} submitLabel="Add finding" resetOnOk className="space-y-2">
            <input type="hidden" name="org" value={slug} />
            <input type="hidden" name="audit_id" value={running.id} />
            <div className="grid grid-cols-2 gap-2">
              <Select name="severity" aria-label="How serious" defaultValue="major">
                <option value="blocker">Must fix</option>
                <option value="major">Important</option>
                <option value="minor">Minor</option>
                <option value="info">Note</option>
              </Select>
              <Input name="field" placeholder="Where (e.g. hours)" aria-label="Where" />
            </div>
            <Select name="job_item_id" aria-label="Item">
              <option value="">Whole job</option>
              {detail.items.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.title}
                </option>
              ))}
            </Select>
            <Input name="message" placeholder="What's wrong and why" aria-label="Finding" required />
          </ActionForm>
          <ActionForm action={finishAudit} submitLabel="Finish audit" className="space-y-2">
            <input type="hidden" name="org" value={slug} />
            <input type="hidden" name="audit_id" value={running.id} />
            <input type="hidden" name="rules_version" value="manual-v1" />
            <Input
              name="score"
              type="number"
              min={0}
              max={100}
              placeholder="Score 0-100 (optional)"
              aria-label="Score"
            />
          </ActionForm>
        </div>
      )}
    </Card>
  );
}

async function setDraftScopeForm(formData: FormData) {
  "use server";
  await setDraftScope({ status: "idle" }, formData);
}

function DraftList({ ctx, job, detail, checks, slug }: StepProps) {
  const editable = ctx.canWriteDrafts && !["delivered", "upkeep", "closed", "cancelled"].includes(job.stage);
  return (
    <Card>
      <CardTitle>Drafts</CardTitle>
      <CardDescription className="mb-3 mt-1">
        Open a draft to write or edit it. Checks run on every save: red must be fixed, yellow needs a short reason.
      </CardDescription>
      <ul className="divide-y divide-border text-sm" data-testid="drafts">
        {detail.drafts.length === 0 && <li className="py-2 text-muted-foreground">No drafts yet.</li>}
        {detail.drafts
          .filter((d) => d.status !== "superseded")
          .map((d) => (
            <li key={d.id} className="flex flex-wrap items-center gap-2 py-2" data-testid="draft-row">
              <Link href={`/${slug}/jobs/${job.id}/drafts/${d.id}`} className="font-medium underline">
                {d.title || draftKindLabel(d.kind)}
              </Link>
              <Badge>{draftKindLabel(d.kind)}</Badge>
              <span className="text-xs text-muted-foreground" data-testid="draft-status">
                {DRAFT_STATE[d.status] ?? d.status}
              </span>
              <CheckDots
                summary={d.current_version_id ? checks[d.current_version_id] : undefined}
                hasVersion={!!d.current_version_id}
              />
              {!d.in_scope && <Badge>left out</Badge>}
              {editable && (
                <form action={setDraftScopeForm} className="ml-auto">
                  <input type="hidden" name="org" value={slug} />
                  <input type="hidden" name="draft_id" value={d.id} />
                  <input type="hidden" name="in_scope" value={d.in_scope ? "false" : "true"} />
                  <button className="text-xs text-muted-foreground underline">
                    {d.in_scope ? "Leave out of this job" : "Include in this job"}
                  </button>
                </form>
              )}
            </li>
          ))}
      </ul>
      {editable && (
        <ActionForm action={createDraft} submitLabel="Create draft" className="mt-4 grid gap-3 sm:grid-cols-3">
          <input type="hidden" name="org" value={slug} />
          <input type="hidden" name="job_id" value={job.id} />
          <div className="space-y-1">
            <Label htmlFor="kind">Type</Label>
            <Select id="kind" name="kind" defaultValue={job.offer === "A" ? "listing" : "gbp_description"}>
              {DRAFT_KINDS.map((k) => (
                <option key={k.value} value={k.value}>
                  {k.label}
                </option>
              ))}
            </Select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="job_item_id">Item</Label>
            <Select id="job_item_id" name="job_item_id">
              <option value="">No item</option>
              {detail.items.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.title}
                </option>
              ))}
            </Select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="draft_title">Name</Label>
            <Input id="draft_title" name="draft_title" placeholder="e.g. Profile description" maxLength={200} />
          </div>
        </ActionForm>
      )}
    </Card>
  );
}

export function DraftStep(props: StepProps) {
  const { ctx, job, detail, gates, slug, ai } = props;
  return (
    <div className="space-y-4">
      {job.offer === "B" ? (
        <GbpAuditSummaryCard
          slug={slug}
          jobId={job.id}
          audit={detail.audits.find((a) => a.status === "finished") ?? null}
        />
      ) : (
        <AuditCard {...props} />
      )}
      <AiDraftCard
        ai={ai}
        slug={slug}
        jobId={job.id}
        offer={job.offer}
        items={detail.items.map((i) => ({ id: i.id, title: i.title, kind: i.kind }))}
        canWrite={ctx.canWriteDrafts}
      />
      <DraftList {...props} />
      <NextStep
        title="Next: review"
        help="When the audit is finished and every draft is green or yellow, send the job to review."
        blockers={gateBlockers(gates, ...(job.stage === "audit" ? ["G2", "G3"] : ["G3"]))}
        action={sendToReview}
        label="Send to review"
        allowed={!!gates?.can_transition}
        slug={slug}
        jobId={job.id}
      />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Step 3: Review (self-review + approval)
// ---------------------------------------------------------------------------
const SELF_REVIEW_KEYS = ["facts_verified", "no_ranking_promises"];

export function ReviewStep(props: StepProps) {
  const { ctx, job, detail, checks, twoPerson, gates, slug } = props;
  const inScope = detail.drafts.filter((d) => d.in_scope && d.status !== "superseded");
  const selfReview = detail.delivery.filter((i) => SELF_REVIEW_KEYS.includes(i.key));
  const openYellow = inScope.reduce(
    (n, d) => n + (d.current_version_id ? (checks[d.current_version_id]?.yellow ?? 0) : 0),
    0,
  );
  return (
    <div className="space-y-4">
      <Card>
        <CardTitle>Review</CardTitle>
        <CardDescription className="mb-3 mt-1">
          {twoPerson
            ? "The two-person rule is on: someone other than the writer must approve each draft."
            : "Read each draft once more. You can approve your own work; the approval is logged."}
        </CardDescription>
        <ul className="divide-y divide-border text-sm" data-testid="review-drafts">
          {inScope.map((d) => (
            <li key={d.id} className="flex flex-wrap items-center gap-2 py-2">
              <Link href={`/${slug}/jobs/${job.id}/drafts/${d.id}`} className="font-medium underline">
                {d.title || draftKindLabel(d.kind)}
              </Link>
              <span className="text-xs text-muted-foreground" data-testid="draft-status">
                {DRAFT_STATE[d.status] ?? d.status}
              </span>
              <CheckDots
                summary={d.current_version_id ? checks[d.current_version_id] : undefined}
                hasVersion={!!d.current_version_id}
              />
            </li>
          ))}
        </ul>
        {openYellow > 0 && (
          <p className="mt-3 text-sm text-amber-700 dark:text-amber-300" data-testid="open-yellow">
            {openYellow} yellow check(s) still need a reason. Open the draft and dismiss each one before approving.
          </p>
        )}
      </Card>
      <NextStep
        title="Next: approve"
        help="Approving records you, your role, the time and the exact content you approved."
        blockers={[]}
        action={approveAndContinue}
        label="Approve and continue to deliver"
        allowed={ctx.canApprove && !!gates?.can_transition}
        slug={slug}
        jobId={job.id}
      >
        {selfReview.length > 0 && (
          <fieldset className="space-y-2 text-sm" data-testid="self-review">
            <legend className="mb-1 font-medium">Self-review</legend>
            {selfReview.map((i) => (
              <label key={i.key} className="flex items-start gap-2">
                <input type="checkbox" name={i.key} defaultChecked={i.done} required className="mt-1" />
                <span>{i.label}</span>
              </label>
            ))}
          </fieldset>
        )}
      </NextStep>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Step 4: Deliver
// ---------------------------------------------------------------------------
export function DeliverStep(props: StepProps) {
  const { ctx, job, detail, gates, slug } = props;
  const finished = ["delivered", "upkeep", "closed", "cancelled"].includes(job.stage);
  const deliveredAt = detail.stageEvents.find((e) => e.to_stage === "delivered")?.at;
  return (
    <div className="space-y-4">
      {finished && (
        <Card data-testid="job-finished">
          <CardTitle>
            {job.stage === "cancelled" ? "Cancelled" : job.stage === "closed" ? "Closed" : "Delivered"}
          </CardTitle>
          <CardDescription className="mt-1">
            {deliveredAt ? `Delivered ${when(deliveredAt)}. ` : ""}
            Upkeep, closing and the full history are under Details.
          </CardDescription>
        </Card>
      )}
      <Card>
        <CardTitle>Delivery checklist</CardTitle>
        <CardDescription className="mb-3 mt-1">
          Copy or hand over the approved work yourself; the app doesn&apos;t send anything.
        </CardDescription>
        <Checklist ctx={ctx} job={job} slug={slug} list="delivery" items={detail.delivery} />
      </Card>
      {job.offer === "B" && <CopyIntoGoogleCard slug={slug} items={props.gbp.postables} canWrite={ctx.canWrite} />}
      {job.offer === "B" && ["delivered", "upkeep", "closed"].includes(job.stage) && (
        <RecheckCard slug={slug} jobId={job.id} canWrite={ctx.canWrite}>
          {props.gbp.recheckChildren}
        </RecheckCard>
      )}
      {detail.outbox.length > 0 && (
        <Card>
          <CardTitle className="mb-3">Outbox items for this job</CardTitle>
          <OutboxList ctx={ctx} slug={slug} items={detail.outbox.map((o) => ({ ...o, jobs: null, brands: null }))} />
        </Card>
      )}
      {job.stage === "approved" && (
        <NextStep
          title="Next: mark delivered"
          help="When everything is handed over and the list is done, mark the job delivered."
          blockers={gateBlockers(gates, "G5")}
          action={markDelivered}
          label="Mark delivered"
          allowed={!!gates?.can_transition}
          slug={slug}
          jobId={job.id}
        />
      )}
    </div>
  );
}
