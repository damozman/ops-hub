import "server-only";
import { createSupabaseServerClient } from "@/server/db/server-client";
import { getParentAudit, listPostables, type AuditSummary } from "@/server/gbp/queries";
import { approvedExportItems } from "@/server/listings/downloads";
import { AGENCY_TIME_ZONE } from "@/lib/time";
import { LISTING_FINDING_LABELS } from "@/lib/listings";
import { buildGbpReport, buildListingReport, themeFrom, type ReportModel } from "./model";

// Gathers one job's structured data (through the user's own client, so RLS applies) and builds the report model.

type Db = Awaited<ReturnType<typeof createSupabaseServerClient>>;

const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: AGENCY_TIME_ZONE }).format(new Date());

export async function assembleReport(
  supabase: Db,
  jobId: string,
): Promise<
  | {
      model: ReportModel;
      job: { id: string; org_id: string; brand_id: string; offer: string; stage: string; sensitivity: string };
    }
  | { error: string }
> {
  const { data: job } = await supabase
    .from("jobs")
    .select(
      "id, org_id, brand_id, offer, stage, title, parent_job_id, client_accounts(data_sensitivity, companies(name)), brands(name, legal_footer, report_theme)",
    )
    .eq("id", jobId)
    .maybeSingle();
  if (!job) return { error: "Job not found." };
  const theme = themeFrom(
    job.brands?.report_theme ?? {},
    job.brands?.name ?? "Ops Hub",
    job.brands?.legal_footer ?? null,
  );
  const base = {
    clientName: job.client_accounts?.companies?.name ?? "Client",
    jobTitle: job.title,
    date: today(),
    theme,
  };
  const info = {
    id: job.id,
    org_id: job.org_id,
    brand_id: job.brand_id,
    offer: job.offer,
    stage: job.stage,
    sensitivity: job.client_accounts?.data_sensitivity ?? "public_only",
  };

  const latestAudit = async (engine: "manual" | "listing") =>
    (
      await supabase
        .from("audits")
        .select("id, score, summary")
        .eq("job_id", jobId)
        .eq("engine", engine)
        .eq("status", "finished")
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle()
    ).data;

  if (job.offer === "B") {
    const audit = await latestAudit("manual");
    const summary = audit?.summary as unknown as AuditSummary | null;
    if (!summary?.areas) return { error: "Score the Google profile audit first." };
    const [parent, drafts, { data: spots }] = await Promise.all([
      getParentAudit(job.parent_job_id),
      listPostables(jobId),
      supabase
        .from("ai_visibility_checks")
        .select("engine, query, mentioned, position, checked_at")
        .eq("job_id", jobId)
        .order("checked_at"),
    ]);
    const prior = parent?.audit?.summary?.areas
      ? { score: parent.audit.summary.score, areas: parent.audit.summary.areas }
      : null;
    return {
      job: info,
      model: buildGbpReport({
        ...base,
        audit: summary,
        prior,
        drafts: drafts.map((d) => ({ kind: d.kind, title: d.title, text: d.body, postedAt: d.applied_at })),
        spotChecks: (spots ?? []).map((s) => ({
          engine: s.engine,
          query: s.query,
          mentioned: s.mentioned,
          position: s.position,
          checkedAt: s.checked_at,
        })),
      }),
    };
  }

  const audit = await latestAudit("listing");
  const summary = audit?.summary as unknown as {
    score: number;
    counts: { green: number; yellow: number; red: number };
    items: { title: string; sku: string; score: number; color: string; questions: string[] }[];
  } | null;
  if (!audit || !summary?.counts) return { error: "Score the listings first." };
  const [{ data: findings }, exportable] = await Promise.all([
    supabase.from("audit_findings").select("rule_key, message").eq("audit_id", audit.id),
    approvedExportItems(supabase, jobId),
  ]);
  // Count findings by type, with a generic label (each finding's own message names one listing's details).
  const grouped = new Map<string, { message: string; count: number }>();
  for (const f of findings ?? []) {
    const key = f.rule_key ?? f.message;
    const g = grouped.get(key);
    if (g) g.count++;
    else grouped.set(key, { message: LISTING_FINDING_LABELS[key] ?? f.message, count: 1 });
  }
  return {
    job: info,
    model: buildListingReport({
      ...base,
      summary,
      topFindings: [...grouped.values()].sort((a, b) => b.count - a.count),
      samples: exportable.items.slice(0, 3).map((e) => ({
        title: e.source.title || e.source.sku,
        before: { title: e.source.title, bullets: e.source.bullets },
        after: { title: e.approved?.title ?? e.source.title, bullets: e.approved?.bullets ?? e.source.bullets },
      })),
      exported: exportable.items.length,
    }),
  };
}
