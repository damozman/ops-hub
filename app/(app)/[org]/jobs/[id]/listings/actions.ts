"use server";

import { createHash, randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireAppUser } from "@/server/auth/session";
import { createSupabaseServerClient } from "@/server/db/server-client";
import { createSupabaseAdminClient } from "@/server/db/admin-client";
import { getOrgBySlug, hasPerm } from "@/server/permissions";
import { appAudit } from "@/server/audit";
import { parseCsv } from "@/lib/csv";
import {
  LISTING_RUBRIC,
  asListingSource,
  guessListingMapping,
  headerProblem,
  jobListingScore,
  mappingFromRoles,
  rowsToListings,
  scoreListing,
  type ListingMapping,
} from "@/lib/listings";
import type { Json } from "@/types/db";

// Listing CSV import (Slim 4), following the contact-import pattern: the import guard runs on the header row BEFORE
// anything is stored; a match is refused and logged. Files go to the CSV-only org-files bucket with the service role.

const MAX_BYTES = 2 * 1024 * 1024;
const MAX_ROWS = 500;
const OPEN_STAGES = ["intake", "audit", "drafts"];
const MARKETPLACES = ["amazon", "walmart", "shopify", "openai_feed", "other"] as const;

export type ListingPreview =
  | { status: "idle" }
  | { status: "error"; message: string }
  | { status: "blocked"; message: string }
  | {
      status: "preview";
      fileId: string;
      headers: string[];
      mapping: ListingMapping;
      savedMapping: string | null;
      sample: string[][];
      rowCount: number;
    };
export type ListingResult = { status: "idle" | "ok" | "error"; message?: string };

async function listingCtx(formData: FormData) {
  const session = await requireAppUser();
  const org = await getOrgBySlug(String(formData.get("org") ?? ""));
  const allowed = await hasPerm(org.id, "jobs.write");
  const supabase = await createSupabaseServerClient();
  const jobId = String(formData.get("job_id") ?? "");
  const { data: job } = z.uuid().safeParse(jobId).success
    ? await supabase
        .from("jobs")
        .select("id, brand_id, offer, stage, client_account_id, client_accounts(data_sensitivity)")
        .eq("id", jobId)
        .eq("org_id", org.id)
        .maybeSingle()
    : { data: null };
  return { session, org, allowed, supabase, job };
}

type Db = Awaited<ReturnType<typeof createSupabaseServerClient>>;

async function guardMatch(supabase: Db, orgId: string, headers: string[]) {
  const { data, error } = await supabase.rpc("import_guard_match", { p_org: orgId, p_headers: headers });
  if (error) throw new Error(`import guard check failed (${error.code})`);
  return (data as string | null) ?? null;
}

/** Step 1: guard check, then store the file and show a preview with a suggested (or saved) mapping. */
export async function previewListingImport(_prev: ListingPreview, formData: FormData): Promise<ListingPreview> {
  const { session, org, allowed, supabase, job } = await listingCtx(formData);
  if (!allowed) return { status: "error", message: "Your role can't import listings." };
  if (!job || job.offer !== "A") return { status: "error", message: "Job not found." };
  if (!OPEN_STAGES.includes(job.stage)) return { status: "error", message: "Listings are imported before review." };
  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) return { status: "error", message: "Choose a CSV file." };
  if (file.size > MAX_BYTES) return { status: "error", message: "CSV files are limited to 2 MB." };
  if (!/\.csv$/i.test(file.name)) return { status: "error", message: "Only .csv files can be imported." };

  const bytes = Buffer.from(await file.arrayBuffer());
  let rows: string[][];
  let text: string;
  try {
    // Strict UTF-8: a file saved in another encoding would otherwise import garbled characters silently.
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return { status: "error", message: "Save the file as CSV UTF-8." };
  }
  try {
    rows = parseCsv(text, MAX_ROWS + 1);
  } catch {
    return { status: "error", message: `Listing imports are limited to ${MAX_ROWS} rows per file.` };
  }
  if (rows.length < 2) return { status: "error", message: "The CSV needs a header row and at least one data row." };
  const headers = rows[0].map((h) => h.trim());
  const problem = headerProblem(headers);
  if (problem) return { status: "error", message: problem };

  const matched = await guardMatch(supabase, org.id, headers);
  if (matched) {
    await appAudit({
      orgId: org.id,
      action: "app.import.blocked",
      subjectType: "job",
      subjectId: job.id,
      after: {
        template: matched,
        file_name: file.name.slice(0, 200),
        header_count: headers.length,
        by: session.userId,
        kind: "listing",
      },
    });
    return {
      status: "blocked",
      message: `Blocked: this file matches the protected template "${matched}". Client catalog files of that kind can't be imported into Ops Hub. The attempt was logged.`,
    };
  }

  const admin = createSupabaseAdminClient();
  const path = `${org.id}/listings/${randomUUID()}.csv`;
  const up = await admin.storage.from("org-files").upload(path, bytes, { contentType: "text/csv", upsert: false });
  if (up.error) return { status: "error", message: "Could not store the file. Nothing was imported." };
  const { data: fileRow } = await admin
    .from("files")
    .insert({
      org_id: org.id,
      bucket: "org-files",
      path,
      mime: "text/csv",
      size: bytes.length,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      kind: "listing_import",
      sensitivity: job.client_accounts?.data_sensitivity === "client_confidential" ? "client_confidential" : "internal",
      uploaded_by: session.userId,
      created_by: session.userId,
    })
    .select("id")
    .single();
  if (!fileRow) return { status: "error", message: "Could not record the file." };
  const { error: linkErr } = await admin.from("job_files").insert({
    org_id: org.id,
    brand_id: job.brand_id,
    job_id: job.id,
    file_id: fileRow.id,
    purpose: "listing_import",
    caption: file.name.slice(0, 200),
    created_by: session.userId,
  });
  if (linkErr) return { status: "error", message: "Could not attach the file to the job." };

  // A saved mapping for this client wins when its columns are all in the file.
  const { data: saved } = await supabase
    .from("listing_mappings")
    .select("name, mapping")
    .eq("client_account_id", job.client_account_id)
    .order("updated_at", { ascending: false, nullsFirst: false });
  const fits = (m: ListingMapping) =>
    [m.sku, m.gtin, m.title, m.brand, m.price, m.description, ...m.bullets, ...m.specs].every(
      (h) => !h || headers.includes(h),
    );
  const usable = (saved ?? []).find((s) => fits(s.mapping as unknown as ListingMapping));
  return {
    status: "preview",
    fileId: fileRow.id,
    headers,
    mapping: usable ? (usable.mapping as unknown as ListingMapping) : guessListingMapping(headers),
    savedMapping: usable?.name ?? null,
    sample: rows.slice(1, 6),
    rowCount: rows.length - 1,
  };
}

/** Step 2: rows become listing items (each row's cells kept as its source facts). SKUs already on the job are skipped. */
export async function runListingImport(_prev: ListingResult, formData: FormData): Promise<ListingResult> {
  const { org, allowed, supabase, job } = await listingCtx(formData);
  if (!allowed) return { status: "error", message: "Your role can't import listings." };
  if (!job || job.offer !== "A") return { status: "error", message: "Job not found." };
  if (!OPEN_STAGES.includes(job.stage)) return { status: "error", message: "Listings are imported before review." };
  const fileId = String(formData.get("file_id") ?? "");
  if (!z.uuid().safeParse(fileId).success) return { status: "error", message: "Upload the file again." };
  const marketplace = z.enum(MARKETPLACES).safeParse(String(formData.get("marketplace") ?? ""));
  if (!marketplace.success) return { status: "error", message: "Pick where the listings are sold." };

  const { data: f } = await supabase
    .from("files")
    .select("path, kind")
    .eq("id", fileId)
    .eq("org_id", org.id)
    .maybeSingle();
  const { data: link } = await supabase
    .from("job_files")
    .select("id")
    .eq("file_id", fileId)
    .eq("job_id", job.id)
    .maybeSingle();
  if (!f || f.kind !== "listing_import" || !link) return { status: "error", message: "Upload the file again." };
  const dl = await supabase.storage.from("org-files").download(f.path);
  if (dl.error || !dl.data) return { status: "error", message: "Could not read the stored file." };
  const rows = parseCsv(await dl.data.text(), MAX_ROWS + 1);
  const headers = rows[0].map((h) => h.trim());
  if (headerProblem(headers)) return { status: "error", message: "Upload the file again." };
  if (await guardMatch(supabase, org.id, headers))
    return { status: "error", message: "This file now matches a protected template and can't be imported." };

  const mapping = mappingFromRoles(
    headers,
    headers.map((_, i) => String(formData.get(`role_${i}`) ?? "")),
  );
  if (!mapping.title && !mapping.sku) return { status: "error", message: "Mark at least a Title or a SKU column." };
  const listings = rowsToListings(rows, mapping);
  if (listings.length === 0) return { status: "error", message: "No rows had a title or SKU." };

  const { data: existing } = await supabase
    .from("job_items")
    .select("external_ref")
    .eq("job_id", job.id)
    .eq("kind", "listing");
  const have = new Set((existing ?? []).map((e) => e.external_ref).filter(Boolean));
  const fresh = listings.filter((l) => !l.sku || !have.has(l.sku));
  if (fresh.length) {
    const { error } = await supabase.from("job_items").insert(
      fresh.map((l) => ({
        org_id: org.id,
        brand_id: job.brand_id,
        job_id: job.id,
        kind: "listing",
        marketplace: marketplace.data,
        external_ref: l.sku || null,
        title: (l.title || l.sku).slice(0, 300),
        source_data: { ...l, file_id: fileId } as unknown as { [key: string]: Json },
      })),
    );
    if (error) return { status: "error", message: "Import failed. Nothing was imported." };
  }

  const saveAs = String(formData.get("save_mapping_as") ?? "")
    .trim()
    .slice(0, 80);
  if (saveAs) {
    const { data: prev } = await supabase
      .from("listing_mappings")
      .select("id")
      .eq("client_account_id", job.client_account_id)
      .eq("name", saveAs)
      .maybeSingle();
    const { error } = prev
      ? await supabase
          .from("listing_mappings")
          .update({ mapping: mapping as unknown as { [key: string]: Json } })
          .eq("id", prev.id)
      : await supabase.from("listing_mappings").insert({
          org_id: org.id,
          brand_id: job.brand_id,
          client_account_id: job.client_account_id,
          name: saveAs,
          mapping: mapping as unknown as { [key: string]: Json },
        });
    if (error) return { status: "error", message: "Imported, but the column layout couldn't be saved." };
  }

  await appAudit({
    orgId: org.id,
    action: "app.listing_import.completed",
    subjectType: "files",
    subjectId: fileId,
    after: { job_id: job.id, imported: fresh.length, skipped_existing: listings.length - fresh.length },
  });
  revalidatePath(`/${org.slug}`, "layout");
  const skipped = listings.length - fresh.length;
  return {
    status: "ok",
    message: `Imported ${fresh.length} listing${fresh.length === 1 ? "" : "s"}.${skipped ? ` Skipped ${skipped} already on this job (same SKU).` : ""}${saveAs ? ` Column layout saved as "${saveAs}".` : ""}`,
  };
}

/** Scores every listing item (rubric listing-v1) and writes a finished audit (engine 'listing') with findings, for G2. */
export async function scoreListings(_prev: ListingResult, formData: FormData): Promise<ListingResult> {
  const { org, allowed, supabase, job } = await listingCtx(formData);
  if (!allowed) return { status: "error", message: "Your role can't run audits." };
  if (!job || job.offer !== "A") return { status: "error", message: "Job not found." };
  if (!OPEN_STAGES.includes(job.stage))
    return { status: "error", message: "The audit is frozen once the job moves to review." };
  const { data: items } = await supabase
    .from("job_items")
    .select("id, title, external_ref, source_data")
    .eq("job_id", job.id)
    .eq("kind", "listing")
    .order("created_at");
  if (!items?.length) return { status: "error", message: "Import some listings first." };

  const scored = items.map((i) => {
    const source = asListingSource(i.source_data, i.title, i.external_ref);
    return { item: i, source, result: scoreListing(source) };
  });
  const score = jobListingScore(scored.map((s) => s.result.score));
  const summary = {
    kind: "listing",
    rubric: LISTING_RUBRIC,
    score,
    as_of: new Date().toISOString().slice(0, 10),
    counts: {
      green: scored.filter((s) => s.result.color === "green").length,
      yellow: scored.filter((s) => s.result.color === "yellow").length,
      red: scored.filter((s) => s.result.color === "red").length,
    },
    items: scored.map((s) => ({
      item_id: s.item.id,
      title: s.source.title || s.item.title,
      sku: s.source.sku,
      row: s.source.row,
      score: s.result.score,
      color: s.result.color,
      parts: s.result.parts,
      questions: s.result.questions,
    })),
  };
  const { data: audit, error } = await supabase
    .from("audits")
    .insert({
      org_id: org.id,
      brand_id: job.brand_id,
      job_id: job.id,
      engine: "listing",
      rules_version: LISTING_RUBRIC,
      summary: summary as unknown as { [key: string]: Json },
    })
    .select("id")
    .single();
  if (error || !audit) return { status: "error", message: "Could not record the audit." };
  const findings = scored.flatMap((s) =>
    s.result.findings.map((f) => ({
      org_id: org.id,
      brand_id: job.brand_id,
      audit_id: audit.id,
      job_item_id: s.item.id,
      rule_key: f.key,
      severity: f.color === "red" ? "major" : "minor",
      field: f.area,
      message: f.message,
    })),
  );
  for (let i = 0; i < findings.length; i += 500) {
    const { error: fErr } = await supabase.from("audit_findings").insert(findings.slice(i, i + 500));
    if (fErr) return { status: "error", message: "Could not record the findings." };
  }
  const { error: finErr } = await supabase.from("audits").update({ status: "finished", score }).eq("id", audit.id);
  if (finErr) return { status: "error", message: "Could not finish the audit." };
  revalidatePath(`/${org.slug}`, "layout");
  return {
    status: "ok",
    message: `Scored ${items.length} listing${items.length === 1 ? "" : "s"}: ${score}/100 on average.`,
  };
}
