import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { createSupabaseAdminClient } from "@/server/db/admin-client";

// Job screenshots live in the private org-job-files bucket. Signed-in users never write to storage directly: this
// module checks the file's real type (its first bytes, not the browser's claim) and size, then stores it with the
// service role. The caller must already have checked login and jobs.write on the job.

export const JOB_FILES_BUCKET = "org-job-files";
export const MAX_SCREENSHOT_BYTES = 10 * 1024 * 1024;

const SIGNATURES: { mime: string; ext: string; test: (b: Uint8Array) => boolean }[] = [
  { mime: "image/png", ext: "png", test: (b) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 },
  { mime: "image/jpeg", ext: "jpg", test: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  {
    mime: "image/webp",
    ext: "webp",
    test: (b) =>
      b[0] === 0x52 &&
      b[1] === 0x49 &&
      b[2] === 0x46 &&
      b[3] === 0x46 &&
      b[8] === 0x57 &&
      b[9] === 0x45 &&
      b[10] === 0x42 &&
      b[11] === 0x50,
  },
];

/** The image type from the file's first bytes, or null when it isn't a PNG, JPEG or WebP. */
export function sniffImage(bytes: Uint8Array): { mime: string; ext: string } | null {
  if (bytes.length < 12) return null;
  const hit = SIGNATURES.find((s) => s.test(bytes));
  return hit ? { mime: hit.mime, ext: hit.ext } : null;
}

export type StoredFile = { fileId: string; path: string };

export async function storeJobScreenshot(opts: {
  orgId: string;
  brandId: string;
  jobId: string;
  userId: string;
  sensitivity: "internal" | "client_confidential";
  purpose: "audit_screenshot" | "spot_check";
  caption: string | null;
  file: File;
}): Promise<StoredFile | { error: string }> {
  if (opts.file.size === 0) return { error: "That file is empty." };
  if (opts.file.size > MAX_SCREENSHOT_BYTES) return { error: "Screenshots can be up to 10 MB." };
  const bytes = new Uint8Array(await opts.file.arrayBuffer());
  const kind = sniffImage(bytes);
  if (!kind) return { error: "Upload a PNG, JPEG or WebP image." };

  const admin = createSupabaseAdminClient();
  const path = `${opts.orgId}/jobs/${opts.jobId}/${randomUUID()}.${kind.ext}`;
  const up = await admin.storage.from(JOB_FILES_BUCKET).upload(path, bytes, { contentType: kind.mime, upsert: false });
  if (up.error) return { error: "Could not store the screenshot." };

  const { data: fileRow, error: fileErr } = await admin
    .from("files")
    .insert({
      org_id: opts.orgId,
      bucket: JOB_FILES_BUCKET,
      path,
      mime: kind.mime,
      size: bytes.length,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      kind: opts.purpose,
      sensitivity: opts.sensitivity,
      uploaded_by: opts.userId,
      created_by: opts.userId,
    })
    .select("id")
    .single();
  if (fileErr || !fileRow) {
    await admin.storage.from(JOB_FILES_BUCKET).remove([path]);
    return { error: "Could not record the screenshot." };
  }
  const { error: linkErr } = await admin.from("job_files").insert({
    org_id: opts.orgId,
    brand_id: opts.brandId,
    job_id: opts.jobId,
    file_id: fileRow.id,
    purpose: opts.purpose,
    caption: opts.caption,
    created_by: opts.userId,
  });
  if (linkErr) return { error: "Could not attach the screenshot to the job." };
  return { fileId: fileRow.id, path };
}

/** Short-lived links for files the caller already proved they can see (through job_files and RLS). */
export async function signedUrls(paths: string[], seconds = 3600): Promise<Record<string, string>> {
  if (paths.length === 0) return {};
  const { data } = await createSupabaseAdminClient().storage.from(JOB_FILES_BUCKET).createSignedUrls(paths, seconds);
  return Object.fromEntries(
    (data ?? []).filter((d) => d.signedUrl && d.path).map((d) => [d.path!, d.signedUrl as string]),
  );
}

/** Stores a generated report PDF for a job (the caller checked jobs.write). Returns the files row id and path. */
export async function storeJobPdf(opts: {
  orgId: string;
  brandId: string;
  jobId: string;
  userId: string;
  sensitivity: "internal" | "client_confidential";
  caption: string;
  bytes: Uint8Array;
}): Promise<StoredFile | { error: string }> {
  const b = opts.bytes;
  if (b.length < 5 || String.fromCharCode(b[0], b[1], b[2], b[3], b[4]) !== "%PDF-")
    return { error: "The report isn't a PDF." };
  if (b.length > MAX_SCREENSHOT_BYTES) return { error: "The report is larger than 10 MB." };
  const admin = createSupabaseAdminClient();
  const path = `${opts.orgId}/jobs/${opts.jobId}/reports/${randomUUID()}.pdf`;
  const up = await admin.storage
    .from(JOB_FILES_BUCKET)
    .upload(path, b, { contentType: "application/pdf", upsert: false });
  if (up.error) return { error: "Could not store the report." };
  const { data: fileRow } = await admin
    .from("files")
    .insert({
      org_id: opts.orgId,
      bucket: JOB_FILES_BUCKET,
      path,
      mime: "application/pdf",
      size: b.length,
      sha256: createHash("sha256").update(b).digest("hex"),
      kind: "report_pdf",
      sensitivity: opts.sensitivity,
      uploaded_by: opts.userId,
      created_by: opts.userId,
    })
    .select("id")
    .single();
  if (!fileRow) {
    await admin.storage.from(JOB_FILES_BUCKET).remove([path]);
    return { error: "Could not record the report." };
  }
  const { error } = await admin.from("job_files").insert({
    org_id: opts.orgId,
    brand_id: opts.brandId,
    job_id: opts.jobId,
    file_id: fileRow.id,
    purpose: "report_pdf",
    caption: opts.caption.slice(0, 200),
    created_by: opts.userId,
  });
  if (error) {
    await discardJobFile(fileRow.id, path);
    return { error: "Could not attach the report to the job." };
  }
  return { fileId: fileRow.id, path };
}

/** Removes a file the server just stored (storage object and files row; its job_files link cascades). */
export async function discardJobFile(fileId: string, path: string) {
  const admin = createSupabaseAdminClient();
  await admin.from("files").delete().eq("id", fileId);
  await admin.storage.from(JOB_FILES_BUCKET).remove([path]);
}
