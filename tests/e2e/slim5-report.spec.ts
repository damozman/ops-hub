import { expect, test, type Page } from "@playwright/test";
import { signInFresh, sql } from "./helpers";

// Slim 5 acceptance: one click on the Deliver step builds a branded PDF report for a Google profile job and a listing
// job, stores it as a report_pdf deliverable, and doesn't deliver the job. All data invented. Reaching the Deliver step
// is shortened below the API (approval is covered by the Slim 1 and Phase 2 tests).
const ORG = "mosley-dev";

test.describe.configure({ mode: "serial" });

async function newJob(page: Page, account: string, offer: "A" | "B", title: string) {
  await page.goto(`/${ORG}/jobs`);
  await page.getByLabel("Client account").selectOption({ label: account });
  await page.getByLabel("Title", { exact: true }).fill(title);
  await page.getByLabel("Job type").selectOption(offer);
  await page.getByRole("button", { name: "Create job" }).click();
  await page.waitForURL(/\/jobs\/[0-9a-f-]{36}$/);
  const id = page.url().split("/").pop()!;
  sql(`update jobs set stage = 'audit' where id = '${id}'`);
  return id;
}

async function createReport(page: Page, jobId: string) {
  sql(`update jobs set stage = 'approved' where id = '${jobId}'`);
  await page.goto(`/${ORG}/jobs/${jobId}`);
  const card = page.getByTestId("report-card");
  await card.getByRole("button", { name: "Create report" }).click();
  await expect(card.getByText(/Report created/)).toBeVisible({ timeout: 30_000 });
  await expect(card.getByTestId("report")).toHaveCount(1);
  const href = (await card.getByTestId("report").getByRole("link", { name: "Download PDF" }).getAttribute("href"))!;
  const res = await page.request.get(href);
  expect(res.status()).toBe(200);
  expect(res.headers()["content-type"]).toBe("application/pdf");
  expect(res.headers()["content-disposition"]).toBe(`attachment; filename="report-${jobId}.pdf"`);
  const body = await res.body();
  expect(body.subarray(0, 5).toString("latin1")).toBe("%PDF-");
  expect(sql(`select kind || ':' || status from deliverables where job_id = '${jobId}' and kind = 'report_pdf'`)).toBe(
    "report_pdf:ready",
  );
  expect(
    sql(
      `select f.bucket || ':' || f.mime from deliverables d join files f on f.id = d.file_id where d.job_id = '${jobId}' and d.kind = 'report_pdf'`,
    ),
  ).toBe("org-job-files:application/pdf");
  expect(sql(`select stage from jobs where id = '${jobId}'`)).toBe("approved");
  return href;
}

test("one-click branded PDF reports for Google profile and listing jobs", async ({ page, browser }) => {
  test.setTimeout(240_000);
  await signInFresh(page, "owner@example.test");

  // Google profile job: audit by hand and score, then the report.
  const gbpJob = await newJob(
    page,
    "Trinity Paws Grooming (fictional) (369 Agentic Systems)",
    "B",
    `Trinity Paws report ${Date.now()}`,
  );
  await page.goto(`/${ORG}/jobs/${gbpJob}/audit`);
  const client = page.getByTestId("profile-form-0");
  await client.getByLabel("Business name on Google").fill("Trinity Paws Grooming (fictional)");
  await client.getByLabel("Primary category").fill("Pet groomer");
  await client.getByLabel("Reviews", { exact: true }).fill("23");
  await client.getByRole("button", { name: "Save client profile" }).click();
  await expect(client.getByText("Client profile saved.")).toBeVisible();
  await page.getByRole("button", { name: "Score this audit" }).click();
  await expect(page.getByTestId("gbp-score-value")).toHaveText(/\d+\/100/);
  // Before the Deliver step there is no Create button.
  await page.goto(`/${ORG}/jobs/${gbpJob}`);
  await expect(page.getByTestId("report-card")).toHaveCount(0);
  await createReport(page, gbpJob);

  // Listing job: import, score, then the report.
  const listingJob = await newJob(
    page,
    "Bluebonnet Candle Co. (fictional) (First Pass Data)",
    "A",
    `Bluebonnet report ${Date.now()}`,
  );
  await page.goto(`/${ORG}/jobs/${listingJob}/listings`);
  await page.getByLabel("Listing CSV (up to 2 MB, 500 rows)").setInputFiles({
    name: "small.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(
      "Title,Variant SKU,Vendor,Variant Price,Variant Barcode,Wax\nBluebonnet Wildflower Soy Candle 8 oz,BB-1,Bluebonnet,18.00,036000291452,soy\nPecan Pie Tin,BB-2,,abc,,\n",
    ),
  });
  await page.getByRole("button", { name: "Upload and preview" }).click();
  await page.getByTestId("listing-mapping").getByRole("button", { name: "Import listings" }).click();
  await expect(page.getByText(/Imported 2 listings/)).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: "Score listings" }).click();
  await expect(page.getByTestId("listing-score-value")).toHaveText(/\d+\/100/);
  const listingHref = await createReport(page, listingJob);

  // A 369-only member can't download the First Pass Data job's report.
  const ctx = await browser.newContext();
  const limited = await ctx.newPage();
  await signInFresh(limited, "brandlimited@example.test");
  expect((await limited.request.get(listingHref)).status()).toBe(404);
  await ctx.close();
});
