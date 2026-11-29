"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireAppUser } from "@/server/auth/session";
import { createSupabaseServerClient } from "@/server/db/server-client";
import { createSupabaseAdminClient } from "@/server/db/admin-client";
import { getOrgBySlug, hasPerm } from "@/server/permissions";
import { appAudit } from "@/server/audit";
import { fail, ok, str, type ActionState } from "@/server/crm/action-utils";
import { assembleReport } from "@/server/reports/assemble";
import { renderReportPdf } from "@/server/reports/pdf";
import { discardJobFile, storeJobPdf } from "@/server/gbp/files";

// "Create report" on the Deliver step (Slim 5). Builds the PDF from the job's structured data, stores it in the private
// org-job-files bucket and records a report_pdf deliverable. It doesn't deliver the job and sends nothing.

export async function createReport(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireAppUser();
  const org = await getOrgBySlug(str(formData.get("org")));
  if (!(await hasPerm(org.id, "jobs.write"))) return fail("Your role can't create reports.");
  const jobId = str(formData.get("job_id"));
  if (!z.uuid().safeParse(jobId).success) return fail("Bad job id.");
  const supabase = await createSupabaseServerClient();
  const built = await assembleReport(supabase, jobId);
  if ("error" in built) return fail(built.error);
  const { job, model } = built;
  if (job.org_id !== org.id) return fail("Job not found.");
  if (job.stage !== "approved") return fail("Create the report once the work is approved (the Deliver step).");

  let bytes: Buffer;
  try {
    bytes = await renderReportPdf(model);
  } catch {
    console.error("report render failed");
    return fail("Could not build the PDF. Nothing was saved.");
  }
  const stored = await storeJobPdf({
    orgId: org.id,
    brandId: job.brand_id,
    jobId: job.id,
    userId: session.userId,
    sensitivity: job.sensitivity === "client_confidential" ? "client_confidential" : "internal",
    caption: `${model.title}, ${model.date}`,
    bytes,
  });
  if ("error" in stored) return fail(stored.error);
  const { error } = await createSupabaseAdminClient().from("deliverables").insert({
    org_id: org.id,
    brand_id: job.brand_id,
    job_id: job.id,
    kind: "report_pdf",
    file_id: stored.fileId,
    status: "ready",
    created_by: session.userId,
  });
  if (error) {
    await discardJobFile(stored.fileId, stored.path);
    return fail("Could not record the report. Nothing was saved.");
  }
  await appAudit({
    orgId: org.id,
    action: "app.report.created",
    subjectType: "job",
    subjectId: job.id,
    after: { file_id: stored.fileId, kind: model.kind, score: model.score, bytes: bytes.length },
  });
  revalidatePath(`/${org.slug}`, "layout");
  return ok("Report created. Download it below and send it to the client yourself.");
}
