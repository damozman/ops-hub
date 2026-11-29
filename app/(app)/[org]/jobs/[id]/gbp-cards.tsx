import Link from "next/link";
import type { listPostables } from "@/server/gbp/queries";
import type { AuditSummary } from "@/server/gbp/queries";
import { when } from "@/server/crm/context";
import { ActionForm } from "@/components/action-form";
import { CopyButton } from "@/components/copy-button";
import { Badge, Card, CardDescription, CardTitle } from "@/components/ui/card";
import { draftKindLabel } from "@/server/jobs/context";
import { setDraftApplied, startRecheck } from "../actions";
import { createReport } from "./report-actions";

const COLOR_CLASS = {
  green: "border-emerald-500/50 text-emerald-700 dark:text-emerald-300",
  yellow: "border-amber-500/60 text-amber-700 dark:text-amber-300",
  red: "border-destructive/50 text-destructive",
} as const;

/** Draft step, Google profile jobs: the audit's score and top fixes, with a link to the full audit form. */
export function GbpAuditSummaryCard({
  slug,
  jobId,
  audit,
}: {
  slug: string;
  jobId: string;
  audit: { score: number | null; finished_at: string | null; summary: unknown; rules_version: string | null } | null;
}) {
  const summary = (audit?.summary ?? null) as AuditSummary | null;
  const scored = !!summary?.areas;
  return (
    <Card data-testid="gbp-audit-card">
      <div className="flex flex-wrap items-center gap-3">
        <CardTitle>Google profile audit</CardTitle>
        {scored && audit?.score !== null && (
          <span className="text-xl font-semibold" data-testid="gbp-audit-score">
            {audit?.score}/100
          </span>
        )}
        <Link
          href={`/${slug}/jobs/${jobId}/audit`}
          className="ml-auto rounded-md border border-border px-3 py-1.5 text-sm font-medium hover:bg-muted"
        >
          {scored ? "Open the audit" : "Fill in the audit"}
        </Link>
      </div>
      <CardDescription className="mt-1">
        {scored
          ? `Scored ${when(audit?.finished_at)}. Biggest gains first:`
          : "Check the profile, up to 3 competitors and the main directories by hand, then score it. The score is needed before review."}
      </CardDescription>
      {scored && (
        <ul className="mt-3 space-y-1 text-sm">
          {summary!.fixes.slice(0, 5).map((f) => (
            <li key={f.key} className="flex items-center gap-2">
              <Badge className={COLOR_CLASS[f.color]}>{f.color === "red" ? "Red" : "Yellow"}</Badge>
              {f.message}
            </li>
          ))}
          {summary!.fixes.length === 0 && <li className="text-emerald-700 dark:text-emerald-300">Nothing to fix.</li>}
        </ul>
      )}
    </Card>
  );
}

/** Deliver step, Google profile jobs: copy each approved text into Google by hand and mark it posted. */
export function CopyIntoGoogleCard({
  slug,
  items,
  canWrite,
}: {
  slug: string;
  items: Awaited<ReturnType<typeof listPostables>>;
  canWrite: boolean;
}) {
  if (items.length === 0) return null;
  return (
    <Card data-testid="copy-into-google">
      <CardTitle>Copy into Google</CardTitle>
      <CardDescription className="mb-3 mt-1">
        Open the client&apos;s Google profile (Business Profile → Edit profile, Add update, or Reviews), paste each
        approved text, then tick it here. Ops Hub doesn&apos;t post anything itself.
      </CardDescription>
      <ul className="space-y-3">
        {items.map((d) => (
          <li key={d.id} className="rounded-md border border-border p-3 text-sm" data-testid="postable">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium">{d.title || draftKindLabel(d.kind)}</span>
              <Badge>{draftKindLabel(d.kind)}</Badge>
              {d.applied_at && (
                <Badge className={COLOR_CLASS.green} data-testid="posted-badge">
                  posted {when(d.applied_at)}
                </Badge>
              )}
              <span className="ml-auto flex items-center gap-2">
                <CopyButton text={d.body} />
                {canWrite && (
                  <ActionForm
                    action={setDraftApplied}
                    submitLabel={d.applied_at ? "Undo posted" : "Marked as posted in Google"}
                  >
                    <input type="hidden" name="org" value={slug} />
                    <input type="hidden" name="draft_id" value={d.id} />
                    <input type="hidden" name="applied" value={d.applied_at ? "false" : "true"} />
                  </ActionForm>
                )}
              </span>
            </div>
            <p className="mt-2 whitespace-pre-wrap text-muted-foreground">{d.body}</p>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** A delivered Google profile job can start next month's re-check. */
export function RecheckCard({
  slug,
  jobId,
  children,
  canWrite,
}: {
  slug: string;
  jobId: string;
  children: { id: string; title: string; stage: string }[];
  canWrite: boolean;
}) {
  const open = children.find((c) => !["closed", "cancelled"].includes(c.stage));
  return (
    <Card data-testid="recheck-card">
      <CardTitle>Monthly re-check</CardTitle>
      <CardDescription className="mb-3 mt-1">
        Next month, start a re-check: a new job with this month&apos;s answers filled in. You update them, score it, and
        see what improved or slipped.
      </CardDescription>
      {open ? (
        <Link href={`/${slug}/jobs/${open.id}`} className="text-sm underline">
          Open the re-check: {open.title}
        </Link>
      ) : (
        canWrite && (
          <ActionForm action={startRecheck} submitLabel="Start monthly re-check">
            <input type="hidden" name="org" value={slug} />
            <input type="hidden" name="job_id" value={jobId} />
          </ActionForm>
        )
      )}
    </Card>
  );
}

/** Draft step, listing jobs: the listing score and a link to import, score, questions and export. */
export function ListingSummaryCard({
  slug,
  jobId,
  audit,
  itemCount,
}: {
  slug: string;
  jobId: string;
  audit: { score: number | null; finished_at: string | null; summary: unknown; rules_version: string | null } | null;
  itemCount: number;
}) {
  const summary = (audit?.summary ?? null) as { counts?: { green: number; yellow: number; red: number } } | null;
  const scored = !!summary?.counts;
  return (
    <Card data-testid="listing-card">
      <div className="flex flex-wrap items-center gap-3">
        <CardTitle>Listings</CardTitle>
        {scored && (
          <span className="text-xl font-semibold" data-testid="listing-card-score">
            {audit?.score}/100
          </span>
        )}
        <Link
          href={`/${slug}/jobs/${jobId}/listings`}
          className="ml-auto rounded-md border border-border px-3 py-1.5 text-sm font-medium hover:bg-muted"
        >
          {itemCount === 0 ? "Import listings" : scored ? "Open listings" : "Score listings"}
        </Link>
      </div>
      <CardDescription className="mt-1">
        {scored
          ? `${itemCount} listings · ${summary!.counts!.green} green, ${summary!.counts!.yellow} yellow, ${summary!.counts!.red} red. Scored ${when(audit?.finished_at)}.`
          : itemCount === 0
            ? "Import the client's listing CSV, then score it. The score is needed before review."
            : `${itemCount} listings, not scored yet. The score is needed before review.`}
      </CardDescription>
    </Card>
  );
}

/** Deliver step: create the branded PDF report and download earlier ones. Creating it doesn't deliver the job. */
export function ReportCard({
  slug,
  jobId,
  stage,
  reports,
  canWrite,
}: {
  slug: string;
  jobId: string;
  stage: string;
  reports: { id: string; file_id: string | null; status: string; created_at: string }[];
  canWrite: boolean;
}) {
  return (
    <Card data-testid="report-card">
      <CardTitle>Client report</CardTitle>
      <CardDescription className="mb-3 mt-1">
        A branded PDF with the score, findings, before and after, what was done, and next steps. Built from the
        job&apos;s data, not written by AI. Creating it doesn&apos;t mark the job delivered or send anything: you send
        it yourself.
      </CardDescription>
      <ul className="mb-3 space-y-1 text-sm" data-testid="reports">
        {reports.map((r) =>
          r.file_id ? (
            <li key={r.id} className="flex items-center gap-2" data-testid="report">
              <a href={`/${slug}/jobs/${jobId}/report/${r.file_id}`} className="underline" download>
                Download PDF
              </a>
              <span className="text-xs text-muted-foreground">created {when(r.created_at)}</span>
              <Badge>{r.status}</Badge>
            </li>
          ) : null,
        )}
      </ul>
      {canWrite && stage === "approved" && (
        <ActionForm
          action={createReport}
          submitLabel={reports.length ? "Create a new report" : "Create report"}
          pendingLabel="Building the PDF…"
        >
          <input type="hidden" name="org" value={slug} />
          <input type="hidden" name="job_id" value={jobId} />
        </ActionForm>
      )}
    </Card>
  );
}
