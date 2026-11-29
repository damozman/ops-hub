import { expect, test, type Page } from "@playwright/test";
import { signInFresh, sql } from "./helpers";

// Slim 4 acceptance: an invented listing CSV is imported, mapped, scored per row, turned into customer questions and
// exported from approved drafts with formula-injection escaping. A file matching the import guard is refused. CSV only.
const ORG = "mosley-dev";

// 12 invented rows in a Shopify-style layout. Row "BB-103" has a formula-like title, row "BB-104" a bad UPC and a blank
// spec, and one image-only row (no title, no SKU) is skipped.
const header =
  "Handle,Title,Body (HTML),Vendor,Tags,Variant SKU,Variant Price,Variant Barcode,Image Src,Wax,Burn Time (hours),Size (oz)";
const rows = [
  'wildflower,Bluebonnet Texas Wildflower Soy Candle 8 oz,"<p>Hand-poured soy candle with a cotton wick, made in small batches in Fort Worth (fictional). Clean burn, wildflower scent.</p>",Bluebonnet,home,BB-101,18.00,036000291452,,soy,45,8',
  "cedar,Bluebonnet Cedar & Sage Soy Candle 12 oz,<p>Woodsy scent.</p>,Bluebonnet,home,BB-102,24.00,036000291452,,soy,70,12",
  'hyper,"=HYPERLINK(""http://example.test"")",,Bluebonnet,,BB-103,9.00,,,soy,20,4',
  "pecan,Pecan Pie Tin,,,,BB-104,abc,036000291453,,soy,,4",
  ",,,,,,,,https://example.test/img.png,,,",
  ...Array.from(
    { length: 8 },
    (_, i) =>
      `extra-${i},Bluebonnet Sampler Candle No. ${i + 1} Gift Set,<p>Short.</p>,Bluebonnet,,BB-2${i}0,12.00,,,soy,30,6`,
  ),
];
const CSV = [header, ...rows].join("\n");
const GUARD_CSV = "VENDOR_ITEM_NO,EXCH_DEPT,MFR_PART,UPC_CODE,RETAIL_PRICE\nX1,10,MP-1,036000291452,9.99\n";

test.describe.configure({ mode: "serial" });

async function tick(page: Page, key: string) {
  await page.getByTestId(`check-${key}`).getByRole("button", { name: "Mark done" }).click();
  await expect(page.getByTestId(`check-${key}`).getByRole("button", { name: "Undo" })).toBeVisible();
}

async function upload(page: Page, name: string, body: string) {
  await page
    .getByLabel("Listing CSV (up to 2 MB, 500 rows)")
    .setInputFiles({ name, mimeType: "text/csv", buffer: Buffer.from(body) });
  await page.getByRole("button", { name: "Upload and preview" }).click();
}

test("listing CSV: import, score, questions, approved export", async ({ page }) => {
  test.setTimeout(240_000);
  await signInFresh(page, "owner@example.test");

  // A fresh listing file job for the fictional Bluebonnet client.
  await page.goto(`/${ORG}/jobs`);
  await page
    .getByLabel("Client account")
    .selectOption({ label: "Bluebonnet Candle Co. (fictional) (First Pass Data)" });
  await page.getByLabel("Title", { exact: true }).fill(`Bluebonnet catalog ${Date.now()}`);
  await page.getByLabel("Job type").selectOption("A");
  await page.getByRole("button", { name: "Create job" }).click();
  await page.waitForURL(/\/jobs\/[0-9a-f-]{36}$/);
  const jobId = page.url().split("/").pop()!;
  for (const key of ["client_contact_set", "goal_known", "materials_ready", "sensitivity_noted"]) await tick(page, key);
  await page.getByTestId("next-step").getByRole("button", { name: "Continue to draft" }).click();
  await expect(page.getByTestId("listing-card")).toContainText("Import the client's listing CSV");
  await page.getByRole("link", { name: "Import listings" }).click();
  await page.waitForURL(/\/listings$/);

  // 1. A file matching the import-guard template is refused, logged, and never stored.
  const filesBefore = sql(`select count(*) from files where kind = 'listing_import'`);
  await upload(page, "vendor.csv", GUARD_CSV);
  await expect(page.getByTestId("listing-import-blocked")).toContainText("protected template");
  expect(sql(`select count(*) from files where kind = 'listing_import'`)).toBe(filesBefore);
  expect(sql(`select count(*) from audit_log where action = 'app.import.blocked' and subject_id = '${jobId}'`)).toBe(
    "1",
  );
  expect(sql(`select count(*) from job_items where job_id = '${jobId}'`)).toBe("0");

  // 2. The invented file: columns guessed, layout saved for the client, 12 rows imported (the image row is skipped).
  await upload(page, "bluebonnet.csv", CSV);
  const map = page.getByTestId("listing-mapping");
  await expect(map).toContainText("13 data rows");
  await expect(map.getByLabel("Column Variant SKU")).toHaveValue("sku");
  await expect(map.getByLabel("Column Body (HTML)")).toHaveValue("description");
  await expect(map.getByLabel("Column Wax")).toHaveValue("spec");
  await expect(map.getByLabel("Column Handle")).toHaveValue("");
  await map.getByLabel("Sold on").selectOption("shopify");
  await map.getByLabel("Remember this layout for the client as (optional)").fill("Shopify export");
  await map.getByRole("button", { name: "Import listings" }).click();
  await expect(map.getByText(/Imported 12 listings\. Column layout saved as "Shopify export"\./)).toBeVisible();
  expect(
    sql(`select count(*) from job_items where job_id = '${jobId}' and kind = 'listing' and marketplace = 'shopify'`),
  ).toBe("12");
  expect(
    sql(
      `select source_data -> 'specs' ->> 'Burn Time (hours)' from job_items where job_id = '${jobId}' and external_ref = 'BB-101'`,
    ),
  ).toBe("45");

  // 3. Score: per row and for the job, with colors.
  await page.reload();
  await page.getByRole("button", { name: "Score listings" }).click();
  await expect(page.getByTestId("listing-score-value")).toHaveText(/\d+\/100/);
  await expect(page.getByTestId("listing-row")).toHaveCount(12);
  await expect(page.getByTestId("listing-row").filter({ hasText: "BB-101" })).toContainText("Yellow");
  await expect(page.getByTestId("listing-row").filter({ hasText: "BB-104" })).toContainText("Red");
  expect(
    sql(`select rules_version || ':' || engine from audits where job_id = '${jobId}' and status = 'finished'`),
  ).toBe("listing-v1:listing");

  // 4. Missing facts become questions (never guesses), downloadable as a CSV named with the job id.
  const qs = page.getByTestId("listing-questions");
  await expect(qs).toContainText('Please confirm the UPC/GTIN for Pecan Pie Tin: "036000291453" doesn\'t check out.');
  await expect(qs).toContainText("What is the Burn Time (hours) of Pecan Pie Tin?");
  await expect(qs).toContainText("What brand is Pecan Pie Tin sold under?");
  const [qDownload] = await Promise.all([
    page.waitForEvent("download"),
    qs.getByRole("link", { name: "Download questions (CSV)" }).click(),
  ]);
  expect(qDownload.suggestedFilename()).toBe(`customer-questions-${jobId}.csv`);
  // Content through the same URL (reading Playwright's temp download file can be locked on Windows).
  expect(await (await page.request.get(`/${ORG}/jobs/${jobId}/listings/questions`)).text()).toContain(
    "BB-104,Pecan Pie Tin,What brand is Pecan Pie Tin sold under?",
  );

  // 5. Nothing approved yet: no export.
  await expect(page.getByTestId("export-waiting")).toBeVisible();
  expect((await page.request.get(`/${ORG}/jobs/${jobId}/listings/export`)).status()).toBe(409);

  // 6. A draft for BB-101 that adds a spec the file doesn't have fails spec fidelity (red); the fixed one passes.
  await page
    .getByTestId("listing-row")
    .filter({ hasText: "BB-101" })
    .getByRole("button", { name: "Write a draft" })
    .click();
  await page.waitForURL(/\/drafts\/[0-9a-f-]{36}$/);
  const draftId = page.url().split("/").pop()!;
  await page.waitForLoadState("networkidle");
  await page.getByLabel("Title", { exact: true }).fill("Bluebonnet Texas Wildflower Soy Candle, 8 oz, 60 Hour Burn");
  await page.getByLabel("Bullets (one per line)").fill("Hand-poured soy wax\nCotton wick\nAbout 60 hours of burn time");
  await page.getByLabel("Description").fill("A hand-poured soy candle with a wildflower scent (fictional).");
  await page.getByRole("button", { name: "Save version" }).click();
  await expect(page.getByText("New version saved. Checks ran.")).toBeVisible();
  await expect(page.getByTestId("check-results")).toContainText("Unverified spec");
  await page.getByLabel("Title", { exact: true }).fill("Bluebonnet Texas Wildflower Soy Candle, 8 oz, 45 Hour Burn");
  await page.getByLabel("Bullets (one per line)").fill("Hand-poured soy wax\nCotton wick\nAbout 45 hours of burn time");
  await page.getByRole("button", { name: "Save version" }).click();
  await expect(page.getByText("New version saved. Checks ran.")).toBeVisible();
  await expect(page.getByTestId("check-blocker")).toHaveCount(0);
  // Approval itself is covered by the Slim 1 and Phase 2 tests; here it is set below the API to reach the export.
  sql(`update drafts set status = 'approved' where id = '${draftId}'`);

  // 7. Export: only the approved listing, approved text over the file's, formula cells escaped, job id in the name.
  await page.goto(`/${ORG}/jobs/${jobId}/listings`);
  await expect(page.getByTestId("listing-export")).toContainText("1 approved, 11 not approved yet and left out");
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("export-link").click()]);
  expect(download.suggestedFilename()).toBe(`listing-export-${jobId}.csv`);
  // Content through the same URL (reading Playwright's temp download file can be locked on Windows).
  const csv = (await (await page.request.get(`/${ORG}/jobs/${jobId}/listings/export`)).text()).replace(/^﻿/, "");
  const lines = csv.trim().split("\r\n");
  expect(lines[0]).toBe(
    "SKU,UPC/GTIN,Title,Brand,Price,Bullet 1,Bullet 2,Bullet 3,Bullet 4,Bullet 5,Description,Wax,Burn Time (hours),Size (oz)",
  );
  expect(lines).toHaveLength(2);
  expect(lines[1]).toContain(
    'BB-101,036000291452,"Bluebonnet Texas Wildflower Soy Candle, 8 oz, 45 Hour Burn",Bluebonnet,18.00',
  );

  // Formula escaping on a real export: approve BB-103's draft too (its title in the file is a formula).
  const item103 = sql(`select id from job_items where job_id = '${jobId}' and external_ref = 'BB-103'`);
  sql(`insert into drafts (id, org_id, job_id, job_item_id, kind, title, status)
       values (gen_random_uuid(), '10000000-0000-4000-8000-000000000001', '${jobId}', '${item103}', 'listing', 'BB-103', 'draft')`);
  const d103 = sql(`select id from drafts where job_item_id = '${item103}'`);
  sql(`insert into draft_versions (org_id, draft_id, content, author_id)
       values ('10000000-0000-4000-8000-000000000001', '${d103}', '{"bullets": ["Soy wax"]}', '30000000-0000-4000-8000-000000000001')`);
  sql(`update drafts set status = 'approved' where id = '${d103}'`);
  const res = await page.request.get(`/${ORG}/jobs/${jobId}/listings/export`);
  const body = await res.text();
  expect(body).toContain(`BB-103,,"'=HYPERLINK(""http://example.test"")",Bluebonnet,9.00,Soy wax`);
  expect(body).not.toMatch(/(^|,)=HYPERLINK/m);

  // 8. Importing the same file again uses the saved layout and skips SKUs already on the job.
  await upload(page, "bluebonnet.csv", CSV);
  await expect(page.getByTestId("listing-mapping")).toContainText('Using your saved column layout "Shopify export"');
  await page.getByTestId("listing-mapping").getByRole("button", { name: "Import listings" }).click();
  await expect(page.getByText(/Imported 0 listings\. Skipped 12 already on this job/)).toBeVisible();
});
