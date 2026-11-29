import { NextResponse, type NextRequest } from "next/server";
import { requireAppUser } from "@/server/auth/session";
import { createSupabaseServerClient } from "@/server/db/server-client";
import { createSupabaseAdminClient } from "@/server/db/admin-client";
import { getOrgBySlug, hasPerm } from "@/server/permissions";
import { JOB_FILES_BUCKET } from "@/server/gbp/files";

/**
 * Downloads a job's report PDF. The signed-in user's own client must see the job_files row (jobs.read + the job's
 * brand, RLS); only then does the server read the private file with the service role.
 */
export async function GET(_req: NextRequest, ctx: RouteContext<"/[org]/jobs/[id]/report/[fileId]">) {
  const { org: slug, id, fileId } = await ctx.params;
  await requireAppUser();
  const org = await getOrgBySlug(slug);
  const uuid = /^[0-9a-f-]{36}$/;
  if (!(await hasPerm(org.id, "jobs.read")) || !uuid.test(id) || !uuid.test(fileId))
    return new NextResponse("Not found.", { status: 404 });
  const supabase = await createSupabaseServerClient();
  const { data: link } = await supabase
    .from("job_files")
    .select("file_id, files(path, mime)")
    .eq("job_id", id)
    .eq("file_id", fileId)
    .eq("purpose", "report_pdf")
    .eq("org_id", org.id)
    .maybeSingle();
  if (!link?.files?.path) return new NextResponse("Not found.", { status: 404 });
  const { data: blob, error } = await createSupabaseAdminClient()
    .storage.from(JOB_FILES_BUCKET)
    .download(link.files.path);
  if (error || !blob) return new NextResponse("Could not read the report.", { status: 500 });
  return new NextResponse(blob, {
    headers: {
      "content-type": "application/pdf",
      "content-disposition": `attachment; filename="report-${id}.pdf"`,
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
    },
  });
}
