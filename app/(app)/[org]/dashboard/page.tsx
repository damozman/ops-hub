import Link from "next/link";
import { requireAppUser } from "@/server/auth/session";
import { getOrgBySlug, hasPerm } from "@/server/permissions";
import { getActiveBrand } from "@/server/brands/active-brand";
import { homeDrafts, homeJobs, homeLeads } from "@/server/jobs/queries";
import { draftKindLabel } from "@/server/jobs/context";
import { money, when } from "@/server/crm/context";
import { ALL_BRANDS } from "@/lib/brand-selection";
import { AGENCY_TIME_ZONE } from "@/lib/time";
import { jobTypeLabel, stepLabel } from "@/lib/job-steps";
import { Badge, Card, CardDescription, CardTitle } from "@/components/ui/card";

/** End of today in the agency's time zone, as an ISO date (YYYY-MM-DD). */
function todayLocal(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: AGENCY_TIME_ZONE }).format(new Date());
}

const DRAFT_NEEDS: Record<string, string> = {
  draft: "Needs a version",
  checks_failed: "Red checks to fix",
  changes_requested: "Changes requested",
  ready_for_review: "Waiting for review",
};

export default async function Home({ params }: PageProps<"/[org]/dashboard">) {
  const session = await requireAppUser();
  const { org: slug } = await params;
  const org = await getOrgBySlug(slug);
  const [{ active }, canReadJobs, canReadCrm] = await Promise.all([
    getActiveBrand(org.id),
    hasPerm(org.id, "jobs.read"),
    hasPerm(org.id, "crm.read"),
  ]);
  const brand = active && active !== ALL_BRANDS ? active : null;
  const [jobs, drafts, leads] = await Promise.all([
    canReadJobs ? homeJobs(org.id, session.userId, brand) : Promise.resolve([]),
    canReadJobs ? homeDrafts(org.id, brand) : Promise.resolve([]),
    canReadCrm ? homeLeads(org.id, brand) : Promise.resolve([]),
  ]);

  const today = todayLocal();
  const dueDay = (ts: string | null) =>
    ts ? new Intl.DateTimeFormat("en-CA", { timeZone: AGENCY_TIME_ZONE }).format(new Date(ts)) : null;
  const urgent = jobs.filter((j) => {
    const d = dueDay(j.due_at);
    return d !== null && d <= today;
  });
  const rest = jobs.filter((j) => !urgent.includes(j));

  return (
    <div className="space-y-6">
      <h1 className="text-xl font-semibold">Home</h1>

      {canReadJobs && (
        <Card>
          <CardTitle>Today&apos;s jobs</CardTitle>
          <CardDescription className="mb-3 mt-1">
            Open jobs assigned to you, waiting on your review, or unassigned. Due today or overdue first.
          </CardDescription>
          <ul className="divide-y divide-border text-sm" data-testid="home-jobs">
            {jobs.length === 0 && <li className="py-2 text-muted-foreground">Nothing open. Nice.</li>}
            {[...urgent, ...rest].map((j) => {
              const d = dueDay(j.due_at);
              const overdue = d !== null && d < today;
              return (
                <li key={j.id} className="flex flex-wrap items-center gap-2 py-2" data-testid="home-job">
                  <Link href={`/${slug}/jobs/${j.id}`} className="font-medium underline">
                    {j.title}
                  </Link>
                  <Badge>{stepLabel(j.stage)}</Badge>
                  <span className="text-xs text-muted-foreground">
                    {jobTypeLabel(j.offer)} · {j.client_accounts?.companies?.name}
                  </span>
                  {d && (
                    <span
                      className={
                        overdue
                          ? "ml-auto text-xs font-medium text-destructive"
                          : d === today
                            ? "ml-auto text-xs font-medium text-amber-700 dark:text-amber-300"
                            : "ml-auto text-xs text-muted-foreground"
                      }
                    >
                      {overdue ? "Overdue · " : d === today ? "Due today · " : "Due "}
                      {when(j.due_at)}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        </Card>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        {canReadCrm && (
          <Card>
            <CardTitle>Leads to follow up</CardTitle>
            <CardDescription className="mb-3 mt-1">
              Open deals in New lead, Contacted, Discovery booked or Proposal sent. Longest untouched first.
            </CardDescription>
            <ul className="divide-y divide-border text-sm" data-testid="home-leads">
              {leads.length === 0 && <li className="py-2 text-muted-foreground">No leads waiting.</li>}
              {leads.map((l) => (
                <li key={l.id} className="flex flex-wrap items-center gap-2 py-2" data-testid="home-lead">
                  <Link href={`/${slug}/crm/deals`} className="font-medium underline">
                    {l.title}
                  </Link>
                  <Badge>{l.pipeline_stages?.name}</Badge>
                  <span className="text-xs text-muted-foreground">
                    {l.companies?.name}
                    {l.value_cents ? ` · ${money(l.value_cents)}` : ""}
                  </span>
                </li>
              ))}
            </ul>
          </Card>
        )}

        {canReadJobs && (
          <Card>
            <CardTitle>Drafts waiting</CardTitle>
            <CardDescription className="mb-3 mt-1">
              Drafts that need writing, have red checks, or wait for review.
            </CardDescription>
            <ul className="divide-y divide-border text-sm" data-testid="home-drafts">
              {drafts.length === 0 && <li className="py-2 text-muted-foreground">No drafts waiting.</li>}
              {drafts.map((d) => (
                <li key={d.id} className="flex flex-wrap items-center gap-2 py-2" data-testid="home-draft">
                  <Link href={`/${slug}/jobs/${d.job_id}/drafts/${d.id}`} className="font-medium underline">
                    {d.title || draftKindLabel(d.kind)}
                  </Link>
                  <Badge>{d.current_version_id ? (DRAFT_NEEDS[d.status] ?? d.status) : "Needs a version"}</Badge>
                  <span className="text-xs text-muted-foreground">{d.jobs?.title}</span>
                </li>
              ))}
            </ul>
          </Card>
        )}
      </div>
    </div>
  );
}
