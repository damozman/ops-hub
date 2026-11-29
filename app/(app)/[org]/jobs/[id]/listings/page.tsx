import Link from "next/link";
import { notFound } from "next/navigation";
import { jobsContext } from "@/server/jobs/context";
import { getJob } from "@/server/jobs/queries";
import { createSupabaseServerClient } from "@/server/db/server-client";
import { approvedExportItems } from "@/server/listings/downloads";
import { when } from "@/server/crm/context";
import { LISTING_RUBRIC } from "@/lib/listings";
import { ActionForm } from "@/components/action-form";
import { Badge, Card, CardDescription, CardTitle } from "@/components/ui/card";
import { NotAllowed } from "../../../not-allowed";
import { createDraft } from "../../actions";
import { scoreListings } from "./actions";
import { ListingImportFlow } from "./import-flow";

const COLOR_CLASS = {
  green: "border-emerald-500/50 text-emerald-700 dark:text-emerald-300",
  yellow: "border-amber-500/60 text-amber-700 dark:text-amber-300",
  red: "border-destructive/50 text-destructive",
} as const;
const COLOR_WORD = { green: "Green", yellow: "Yellow", red: "Red" } as const;

type Summary = {
  score: number;
  rubric: string;
  counts: { green: number; yellow: number; red: number };
  items: {
    item_id: string;
    title: string;
    sku: string;
    row: number;
    score: number;
    color: "green" | "yellow" | "red";
    questions: string[];
  }[];
};

export default async function ListingsPage({ params }: PageProps<"/[org]/jobs/[id]/listings">) {
  const { org: slug, id } = await params;
  const ctx = await jobsContext(slug);
  if (!ctx.canRead) return <NotAllowed what="jobs" />;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const job = await getJob(ctx.org.id, id);
  if (!job || job.offer !== "A") notFound();
  const supabase = await createSupabaseServerClient();
  const [{ data: items }, { data: audit }, { data: drafts }, exportable] = await Promise.all([
    supabase
      .from("job_items")
      .select("id, title, external_ref, marketplace")
      .eq("job_id", id)
      .eq("kind", "listing")
      .order("created_at"),
    supabase
      .from("audits")
      .select("score, summary, finished_at")
      .eq("job_id", id)
      .eq("engine", "listing")
      .eq("status", "finished")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabase
      .from("drafts")
      .select("id, job_item_id, status")
      .eq("job_id", id)
      .eq("kind", "listing")
      .neq("status", "superseded"),
    approvedExportItems(supabase, id),
  ]);
  const summary = (audit?.summary ?? null) as Summary | null;
  const editable = ctx.canWrite && ["intake", "audit", "drafts"].includes(job.stage);
  const canDraft = ctx.canWriteDrafts && ["audit", "drafts"].includes(job.stage);
  const questions = summary?.items.flatMap((i) => i.questions.map((q) => ({ q, item: i }))) ?? [];
  const draftFor = (itemId: string) => drafts?.find((d) => d.job_item_id === itemId);

  return (
    <div className="space-y-6">
      <Link href={`/${slug}/jobs/${job.id}`} className="text-sm text-muted-foreground underline">
        ← {job.title}
      </Link>
      <div>
        <h1 className="text-xl font-semibold">Listings</h1>
        <p className="text-sm text-muted-foreground">
          Import the client&apos;s listing CSV, score each row, fix what the file can prove, and send the client
          questions for anything missing. No marketplace connection: CSV in, CSV out.
        </p>
      </div>

      {editable && (
        <Card>
          <CardTitle className="mb-3">Import a CSV</CardTitle>
          <ListingImportFlow orgSlug={slug} jobId={job.id} />
        </Card>
      )}

      <Card data-testid="listing-score">
        <div className="flex flex-wrap items-center gap-3">
          <CardTitle>Score</CardTitle>
          {summary ? (
            <>
              <span className="text-2xl font-semibold" data-testid="listing-score-value">
                {summary.score}/100
              </span>
              <span className="text-sm" data-testid="listing-counts">
                {summary.counts.green} green · {summary.counts.yellow} yellow · {summary.counts.red} red
              </span>
            </>
          ) : (
            <span className="text-sm text-muted-foreground">Not scored yet.</span>
          )}
          {editable && (items?.length ?? 0) > 0 && (
            <ActionForm action={scoreListings} submitLabel="Score listings" pendingLabel="Scoring…" className="ml-auto">
              <input type="hidden" name="org" value={slug} />
              <input type="hidden" name="job_id" value={job.id} />
            </ActionForm>
          )}
        </div>
        <CardDescription className="mt-1">
          {summary
            ? `Scored ${when(audit?.finished_at)} with rubric ${summary.rubric}. Title 25, bullets 20, description 20, SKU and UPC/GTIN 15, brand 10, price 10.`
            : `Rubric ${LISTING_RUBRIC}: title 25, bullets 20, description 20, SKU and UPC/GTIN 15, brand 10, price 10. Score after importing.`}
        </CardDescription>
        <table className="mt-4 w-full text-sm" data-testid="listing-items">
          <thead className="text-left text-xs text-muted-foreground">
            <tr>
              <th className="py-1 font-normal">Row</th>
              <th className="py-1 font-normal">SKU</th>
              <th className="py-1 font-normal">Listing</th>
              <th className="py-1 font-normal">Score</th>
              <th className="py-1 font-normal">Questions</th>
              <th className="py-1 font-normal">Draft</th>
            </tr>
          </thead>
          <tbody>
            {(items ?? []).length === 0 && (
              <tr>
                <td colSpan={6} className="py-2 text-muted-foreground">
                  No listings yet.
                </td>
              </tr>
            )}
            {(items ?? []).map((i) => {
              const s = summary?.items.find((x) => x.item_id === i.id);
              const d = draftFor(i.id);
              return (
                <tr key={i.id} className="border-t border-border" data-testid="listing-row">
                  <td className="py-1.5 text-xs text-muted-foreground">{s?.row || ""}</td>
                  <td className="py-1.5 font-mono text-xs">{i.external_ref}</td>
                  <td className="py-1.5">{i.title}</td>
                  <td className="py-1.5">
                    {s && (
                      <span className="flex items-center gap-1">
                        <span className="font-mono">{s.score}</span>
                        <Badge className={COLOR_CLASS[s.color]}>{COLOR_WORD[s.color]}</Badge>
                      </span>
                    )}
                  </td>
                  <td className="py-1.5 text-xs">{s ? s.questions.length : ""}</td>
                  <td className="py-1.5">
                    {d ? (
                      <Link href={`/${slug}/jobs/${job.id}/drafts/${d.id}`} className="text-xs underline">
                        {d.status.replace(/_/g, " ")}
                      </Link>
                    ) : (
                      canDraft && (
                        <ActionForm action={createDraft} submitLabel="Write a draft">
                          <input type="hidden" name="org" value={slug} />
                          <input type="hidden" name="job_id" value={job.id} />
                          <input type="hidden" name="kind" value="listing" />
                          <input type="hidden" name="job_item_id" value={i.id} />
                          <input type="hidden" name="draft_title" value={i.title.slice(0, 200)} />
                        </ActionForm>
                      )
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Card>

      <Card data-testid="listing-questions">
        <div className="flex flex-wrap items-center gap-3">
          <CardTitle>Questions for the client</CardTitle>
          {questions.length > 0 && (
            <a href={`/${slug}/jobs/${job.id}/listings/questions`} className="ml-auto text-sm underline" download>
              Download questions (CSV)
            </a>
          )}
        </div>
        <CardDescription className="mb-3 mt-1">
          Anything the file doesn&apos;t say becomes a question. Nothing is guessed or filled in for the client.
        </CardDescription>
        <ul className="list-disc space-y-1 pl-5 text-sm">
          {questions.length === 0 && (
            <li className="list-none pl-0 text-muted-foreground">{summary ? "None." : "Score the listings first."}</li>
          )}
          {questions.slice(0, 50).map(({ q, item }, n) => (
            <li key={n}>
              {q} <span className="text-xs text-muted-foreground">({item.sku || `row ${item.row}`})</span>
            </li>
          ))}
          {questions.length > 50 && (
            <li className="list-none pl-0 text-muted-foreground">…and {questions.length - 50} more in the CSV.</li>
          )}
        </ul>
      </Card>

      <Card data-testid="listing-export">
        <CardTitle>Export</CardTitle>
        <CardDescription className="mb-3 mt-1">
          A clean CSV of the listings whose draft is approved: approved text where approved, the client&apos;s own facts
          for everything else. Cells that a spreadsheet could run as a formula are escaped.
        </CardDescription>
        {exportable.items.length > 0 ? (
          <p className="text-sm">
            <a
              href={`/${slug}/jobs/${job.id}/listings/export`}
              className="font-medium underline"
              download
              data-testid="export-link"
            >
              Download listing-export-{job.id}.csv
            </a>{" "}
            <span className="text-muted-foreground">
              ({exportable.items.length} approved
              {exportable.pending ? `, ${exportable.pending} not approved yet and left out` : ""})
            </span>
          </p>
        ) : (
          <p className="text-sm text-muted-foreground" data-testid="export-waiting">
            Approve at least one listing draft to export.
          </p>
        )}
      </Card>
    </div>
  );
}
