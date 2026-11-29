import "server-only";
import { createSupabaseServerClient } from "@/server/db/server-client";
import { requireAppUser } from "@/server/auth/session";
import { getOrgBySlug, hasPerm } from "@/server/permissions";
import { asListingSource, type ExportItem } from "@/lib/listings";

// Data for the listing downloads, read with the signed-in user's client (RLS decides what is visible).

export async function listingJob(slug: string, jobId: string) {
  await requireAppUser();
  const org = await getOrgBySlug(slug);
  if (!(await hasPerm(org.id, "jobs.read")) || !/^[0-9a-f-]{36}$/.test(jobId)) return null;
  const supabase = await createSupabaseServerClient();
  const { data: job } = await supabase
    .from("jobs")
    .select("id, org_id, offer")
    .eq("id", jobId)
    .eq("org_id", org.id)
    .maybeSingle();
  return job && job.offer === "A" ? { org, job, supabase } : null;
}

/** Listings whose in-scope listing draft is approved (or delivered), with that approved content. */
export async function approvedExportItems(
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>,
  jobId: string,
) {
  const [{ data: items }, { data: drafts }] = await Promise.all([
    supabase
      .from("job_items")
      .select("id, title, external_ref, source_data")
      .eq("job_id", jobId)
      .eq("kind", "listing")
      .order("created_at"),
    supabase
      .from("drafts")
      .select("id, job_item_id, status, draft_versions!drafts_current_version_fk(content)")
      .eq("job_id", jobId)
      .eq("kind", "listing")
      .eq("in_scope", true)
      .in("status", ["approved", "delivered"]),
  ]);
  const out: ExportItem[] = [];
  let pending = 0;
  for (const i of items ?? []) {
    const d = (drafts ?? []).find((x) => x.job_item_id === i.id);
    const c = (d?.draft_versions as { content: Record<string, unknown> } | null)?.content;
    if (!d || !c) {
      pending++;
      continue;
    }
    out.push({
      source: asListingSource(i.source_data, i.title, i.external_ref),
      approved: {
        title: typeof c.title === "string" ? c.title : undefined,
        bullets: Array.isArray(c.bullets)
          ? (c.bullets as unknown[]).filter((b): b is string => typeof b === "string")
          : undefined,
        description: typeof c.description === "string" ? c.description : undefined,
      },
    });
  }
  return { items: out, pending };
}
