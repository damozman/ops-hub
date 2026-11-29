import { notFound } from "next/navigation";
import { jobsContext } from "@/server/jobs/context";
import { checkSummaries, getGates, getJob, getJobDetail, twoPersonRuleOn } from "@/server/jobs/queries";
import { Badge } from "@/components/ui/card";
import { StepHeader } from "@/components/jobs/step-header";
import { jobTypeLabel, stepLabel, stepOf } from "@/lib/job-steps";
import { NotAllowed } from "../../not-allowed";
import { JobsNav } from "../jobs-nav";
import { DeliverStep, DraftStep, IntakeStep, ReviewStep, type StepProps } from "./steps";
import { JobDetails } from "./details";
import { aiSettings, aiTasksForJob, listPrompts, workerConnected } from "@/server/ai/queries";
import { listPostables } from "@/server/gbp/queries";
import { createSupabaseServerClient } from "@/server/db/server-client";
import Link from "next/link";

// One job, four steps (docs/SLIM_PLAN.md, Slice 1): the current step's work and one next-step button.
// The database stages, gates and every other move are under Details.
export default async function JobPage({ params }: PageProps<"/[org]/jobs/[id]">) {
  const { org: slug, id } = await params;
  const ctx = await jobsContext(slug);
  if (!ctx.canRead) return <NotAllowed what="jobs" />;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const job = await getJob(ctx.org.id, id);
  if (!job) notFound();
  const [gates, detail, twoPerson] = await Promise.all([getGates(id), getJobDetail(id), twoPersonRuleOn(ctx.org.id)]);
  const checks = await checkSummaries(detail.drafts.map((d) => d.current_version_id).filter((v): v is string => !!v));
  const [prompts, tasks, connected, settings] = await Promise.all([
    listPrompts(),
    aiTasksForJob(id),
    workerConnected(ctx.org.id),
    aiSettings(ctx.org.id),
  ]);
  const ai = {
    prompts,
    tasks,
    workerConnected: connected,
    useLocalAi: settings.useLocalAi,
    cloudFallback: settings.cloudFallback,
    localOnly: job.client_accounts?.ai_policy === "local_only",
  };
  const supabase = await createSupabaseServerClient();
  const [postables, { data: recheckChildren }, { data: parent }] = await Promise.all([
    job.offer === "B" ? listPostables(id) : Promise.resolve([]),
    supabase.from("jobs").select("id, title, stage").eq("parent_job_id", id).order("created_at", { ascending: false }),
    job.parent_job_id
      ? supabase.from("jobs").select("id, title").eq("id", job.parent_job_id).maybeSingle()
      : Promise.resolve({ data: null }),
  ]);
  const gbp = { postables, recheckChildren: recheckChildren ?? [] };
  const props: StepProps = { ctx, job, detail, gates, checks, twoPerson, slug, ai, gbp };
  const step = stepOf(job.stage);

  return (
    <div className="space-y-4">
      <JobsNav slug={slug} current="jobs" />
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-xl font-semibold" data-testid="job-title">
            {job.title}
          </h1>
          <Badge data-testid="job-type">{jobTypeLabel(job.offer)}</Badge>
          <Badge data-testid="job-step">{stepLabel(job.stage)}</Badge>
        </div>
        <p className="text-sm text-muted-foreground">
          {job.client_accounts?.companies?.name}
          {parent && (
            <>
              {" · "}
              <span data-testid="recheck-of">
                Monthly re-check of{" "}
                <Link href={`/${slug}/jobs/${parent.id}`} className="underline">
                  {parent.title}
                </Link>
              </span>
            </>
          )}
        </p>
      </div>
      <StepHeader stage={job.stage} />
      {step === "intake" && <IntakeStep {...props} />}
      {step === "draft" && <DraftStep {...props} />}
      {step === "review" && <ReviewStep {...props} />}
      {step === "deliver" && <DeliverStep {...props} />}
      <JobDetails {...props} />
    </div>
  );
}
