import { NextResponse, type NextRequest } from "next/server";
import { listingJob } from "@/server/listings/downloads";
import { toCsv } from "@/lib/listings";

type Summary = { items?: { row: number; sku: string; title: string; questions: string[] }[] };

/** Questions for the client from the latest listing score: every missing fact, never a guess. */
export async function GET(_req: NextRequest, ctx: RouteContext<"/[org]/jobs/[id]/listings/questions">) {
  const { org: slug, id } = await ctx.params;
  const found = await listingJob(slug, id);
  if (!found) return new NextResponse("Not found.", { status: 404 });
  const { data: audit } = await found.supabase
    .from("audits")
    .select("summary")
    .eq("job_id", id)
    .eq("engine", "listing")
    .eq("status", "finished")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const items = (audit?.summary as Summary | null)?.items ?? [];
  if (items.length === 0) return new NextResponse("Score the listings first.", { status: 409 });
  const rows = [["Row", "SKU", "Product", "Question"]].concat(
    items.flatMap((i) => i.questions.map((q) => [i.row ? String(i.row) : "", i.sku, i.title, q])),
  );
  return new NextResponse("﻿" + toCsv(rows), {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="customer-questions-${id}.csv"`,
      "cache-control": "no-store",
    },
  });
}
