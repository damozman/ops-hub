"use client";

import { useActionState } from "react";
import { previewListingImport, runListingImport, type ListingPreview, type ListingResult } from "./actions";
import { COLUMN_ROLES, roleOf } from "@/lib/listings";
import { Button } from "@/components/ui/button";
import { Input, Label, Select } from "@/components/ui/input";
import { Alert } from "@/components/ui/card";

const MARKETPLACES = [
  ["amazon", "Amazon"],
  ["walmart", "Walmart"],
  ["shopify", "Shopify"],
  ["openai_feed", "OpenAI product feed"],
  ["other", "Other"],
] as const;

/** Upload a listing CSV (checked against the import guard first), then match columns and import. */
export function ListingImportFlow({ orgSlug, jobId }: { orgSlug: string; jobId: string }) {
  const [preview, previewAction, previewing] = useActionState<ListingPreview, FormData>(previewListingImport, {
    status: "idle",
  });
  const [result, importAction, importing] = useActionState<ListingResult, FormData>(runListingImport, {
    status: "idle",
  });

  return (
    <div className="space-y-5">
      <form action={previewAction} className="flex flex-wrap items-end gap-3">
        <input type="hidden" name="org" value={orgSlug} />
        <input type="hidden" name="job_id" value={jobId} />
        <div className="space-y-1">
          <Label htmlFor="listing-csv">Listing CSV (up to 2 MB, 500 rows)</Label>
          <Input id="listing-csv" name="file" type="file" accept=".csv,text/csv" required />
        </div>
        <Button type="submit" size="sm" disabled={previewing}>
          {previewing ? "Checking…" : "Upload and preview"}
        </Button>
      </form>
      {preview.status === "error" && <Alert tone="error">{preview.message}</Alert>}
      {preview.status === "blocked" && (
        <Alert tone="error" data-testid="listing-import-blocked">
          {preview.message}
        </Alert>
      )}

      {preview.status === "preview" && (
        <form action={importAction} className="space-y-3" key={preview.fileId} data-testid="listing-mapping">
          <input type="hidden" name="org" value={orgSlug} />
          <input type="hidden" name="job_id" value={jobId} />
          <input type="hidden" name="file_id" value={preview.fileId} />
          <p className="text-sm">
            {preview.rowCount} data rows.{" "}
            {preview.savedMapping
              ? `Using your saved column layout "${preview.savedMapping}".`
              : "Check what each column is. Specs are facts to keep; drafts may only use numbers that appear in them."}
          </p>
          <div className="flex flex-wrap items-end gap-3">
            <div className="space-y-1">
              <Label htmlFor="listing-marketplace">Sold on</Label>
              <Select id="listing-marketplace" name="marketplace" defaultValue="amazon">
                {MARKETPLACES.map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </Select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="save-mapping">Remember this layout for the client as (optional)</Label>
              <Input
                id="save-mapping"
                name="save_mapping_as"
                placeholder="e.g. Shopify export"
                maxLength={80}
                defaultValue={preview.savedMapping ?? ""}
              />
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="text-sm">
              <thead>
                <tr>
                  {preview.headers.map((h, i) => (
                    <th key={i} className="p-2 text-left align-bottom">
                      <div className="mb-1 font-medium">{h}</div>
                      <Select name={`role_${i}`} aria-label={`Column ${h}`} defaultValue={roleOf(preview.mapping, h)}>
                        {COLUMN_ROLES.map(([v, l]) => (
                          <option key={v} value={v}>
                            {l}
                          </option>
                        ))}
                      </Select>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {preview.sample.map((r, i) => (
                  <tr key={i} className="border-t border-border">
                    {preview.headers.map((_, j) => (
                      <td key={j} className="max-w-48 truncate p-2 text-muted-foreground">
                        {r[j]}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Button type="submit" size="sm" disabled={importing || result.status === "ok"}>
            {importing ? "Importing…" : "Import listings"}
          </Button>
          {result.status === "ok" && <Alert tone="success">{result.message}</Alert>}
          {result.status === "error" && <Alert tone="error">{result.message}</Alert>}
        </form>
      )}
    </div>
  );
}
