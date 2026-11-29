import { NextResponse, type NextRequest } from "next/server";
import { appAudit } from "@/server/audit";
import { approvedExportItems, listingJob } from "@/server/listings/downloads";
import { exportRows, toCsv } from "@/lib/listings";

/**
 * The clean listing CSV: only listings with an approved draft, approved text where approved and the client's own facts
 * otherwise. Formula-like cells are escaped. The file name carries the job id.
 */
export async function GET(_req: NextRequest, ctx: RouteContext<"/[org]/jobs/[id]/listings/export">) {
  const { org: slug, id } = await ctx.params;
  const found = await listingJob(slug, id);
  if (!found) return new NextResponse("Not found.", { status: 404 });
  const { items, pending } = await approvedExportItems(found.supabase, id);
  if (items.length === 0)
    return new NextResponse("Nothing to export yet: approve at least one listing draft first.", { status: 409 });
  await appAudit({
    orgId: found.org.id,
    action: "app.listing_export.downloaded",
    subjectType: "job",
    subjectId: id,
    after: { exported: items.length, not_yet_approved: pending },
  });
  return new NextResponse("﻿" + toCsv(exportRows(items)), {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="listing-export-${id}.csv"`,
      "cache-control": "no-store",
    },
  });
}
