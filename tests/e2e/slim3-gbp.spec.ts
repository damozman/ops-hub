import { expect, test, type Page } from "@playwright/test";
import { signInFresh, sql } from "./helpers";

// Slim 3 acceptance: a Google profile job audited entirely by hand, scored with a visible breakdown and fix list,
// copy marked as posted in Google (no call to Google), and a monthly re-check compared with last month.
// All data invented.
const ORG = "mosley-dev";
const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);

test.describe.configure({ mode: "serial" });

async function tick(page: Page, key: string) {
  await page.getByTestId(`check-${key}`).getByRole("button", { name: "Mark done" }).click();
  await expect(page.getByTestId(`check-${key}`).getByRole("button", { name: "Undo" })).toBeVisible();
}

async function toDraftStep(page: Page) {
  for (const key of ["client_contact_set", "goal_known", "materials_ready", "sensitivity_noted"]) await tick(page, key);
  await page.getByTestId("next-step").getByRole("button", { name: "Continue to draft" }).click();
  await expect(page.getByTestId("job-step")).toHaveText("Draft");
}

test("manual Google profile audit, posted copy, and a monthly re-check", async ({ page }) => {
  test.setTimeout(240_000);
  await signInFresh(page, "owner@example.test");

  // A fresh Google profile job for the fictional Trinity Paws client.
  await page.goto(`/${ORG}/jobs`);
  await page
    .getByLabel("Client account")
    .selectOption({ label: "Trinity Paws Grooming (fictional) (369 Agentic Systems)" });
  const title = `Trinity Paws profile audit ${Date.now()}`;
  await page.getByLabel("Title", { exact: true }).fill(title);
  await page.getByLabel("Job type").selectOption("B");
  await page.getByRole("button", { name: "Create job" }).click();
  await page.waitForURL(/\/jobs\/[0-9a-f-]{36}$/);
  const jobId = page.url().split("/").pop()!;
  await toDraftStep(page);

  // Send to review needs the score (G2).
  await page.getByTestId("next-step").getByRole("button", { name: "Send to review" }).click();
  await expect(page.getByTestId("next-step")).toContainText("No audit has been run");

  // 1. The client's profile, by hand.
  await page.getByRole("link", { name: "Fill in the audit" }).click();
  await page.waitForURL(/\/audit$/);
  const client = page.getByTestId("profile-form-0");
  await client.getByLabel("Business name on Google").fill("Trinity Paws Grooming (fictional)");
  await client.getByLabel("Primary category").fill("Pet groomer");
  await client.getByLabel("Secondary categories").fill("none");
  await client.getByLabel("Hours", { exact: true }).selectOption("partial");
  await client.getByLabel("Services").fill("Dog grooming, Nail trims");
  await client.getByLabel("No description on the profile").check(); // checked: there is none
  await client.getByLabel("Photos").fill("6");
  await client.getByLabel("Never posted").check();
  await client.getByLabel("Questions & answers").selectOption("none");
  await client.getByLabel("Reviews", { exact: true }).fill("23");
  await client.getByLabel("Average rating").fill("4.6");
  await client.getByLabel("Reviews, last 90 days").fill("2");
  await client.getByLabel("Reply rate %").fill("10");
  await client.getByRole("button", { name: "Save client profile" }).click();
  await expect(client.getByText("Client profile saved.")).toBeVisible();

  // 2. One competitor.
  const comp = page.getByTestId("competitor-1");
  await comp.getByLabel("Business name on Google").fill("Hound & Bubbles Spa (fictional)");
  await comp.getByLabel("Reviews", { exact: true }).fill("212");
  await comp.getByLabel("Reviews, last 90 days").fill("31");
  await comp.getByLabel("Reply rate %").fill("90");
  await comp.getByRole("button", { name: "Save competitor 1" }).click();
  await expect(comp.getByText("Competitor 1 saved.")).toBeVisible();

  // 3. Directories.
  const dirs = page.getByTestId("citations-form");
  await dirs.getByLabel("Google status").selectOption("match");
  await dirs.getByLabel("Yelp status").selectOption("mismatch");
  await dirs.getByLabel("Yelp note").fill("Old phone number");
  await dirs.getByLabel("Apple Maps status").selectOption("missing");
  await dirs.getByRole("button", { name: "Save directories" }).click();
  await expect(dirs.getByText("Directories saved.")).toBeVisible();

  // 4. Screenshots: a real PNG is stored; a text file named .png is refused (type is read from the bytes).
  await page
    .getByLabel("Screenshot file")
    .setInputFiles({ name: "fake.png", mimeType: "image/png", buffer: Buffer.from("not an image at all") });
  await page.getByRole("button", { name: "Upload screenshot" }).click();
  await expect(page.getByText("Upload a PNG, JPEG or WebP image.")).toBeVisible();
  await page
    .getByLabel("Screenshot file")
    .setInputFiles({ name: "profile.png", mimeType: "image/png", buffer: PNG_1X1 });
  await page.getByLabel("Caption").fill("Profile header");
  await page.getByRole("button", { name: "Upload screenshot" }).click();
  await expect(page.getByTestId("screenshot")).toHaveCount(1);
  await expect(page.getByTestId("screenshot").locator("img")).toHaveAttribute(
    "src",
    /\/storage\/v1\/object\/sign\/org-job-files\//,
  );
  expect(
    sql(
      `select bucket || ':' || mime || ':' || kind from files f join job_files jf on jf.file_id = f.id where jf.job_id = '${jobId}'`,
    ),
  ).toBe("org-job-files:image/png:audit_screenshot");

  // 5. An AI-search spot check, labelled as such.
  const spots = page.getByTestId("spot-checks");
  await spots.getByLabel("Question asked").fill("dog groomer near Fort Worth");
  await spots.getByLabel("Answer (paste)").fill("Here are some groomers (fictional answer).");
  await spots.getByLabel("Mentioned", { exact: true }).check();
  await spots.getByRole("button", { name: "Save spot check" }).click();
  await expect(spots.getByTestId("spot-check")).toContainText("Spot check");
  await expect(spots).toContainText("never a ranking");

  // 6. Score: 0-100 with a breakdown, colors and a fix list. Same answers as the seed's Trinity Paws, but only one
  //    competitor and three directories, so: categories 6, hours 5, services 4, photos 2, attributes 0 (not checked),
  //    NAP round(12 * 1/3) = 4, reviews 4 (rating) + 0 + 0 + 0 = 4 -> 25.
  await page.getByRole("button", { name: "Score this audit" }).click();
  await expect(page.getByTestId("gbp-score-value")).toHaveText("25/100");
  await expect(page.getByTestId("gbp-breakdown").locator("tbody tr")).toHaveCount(10);
  await expect(page.getByTestId("area-description")).toContainText("Red");
  await expect(page.getByTestId("area-hours")).toContainText("Yellow");
  await expect(page.getByTestId("gbp-fix").first()).toContainText("No business description");
  await expect(page.getByTestId("gbp-fixes")).toContainText("competitors reply to about 90%");
  expect(
    sql(`select rules_version || ':' || score from audits where job_id = '${jobId}' and status = 'finished'`),
  ).toBe("gbp-manual-v1:25");

  // 7. A draft from the fix list, written by hand, then (below the API) approved, so it can be copied into Google.
  await page
    .getByTestId("gbp-fix")
    .filter({ hasText: "No posts" })
    .getByRole("button", { name: "Write a draft" })
    .click();
  await page.waitForURL(/\/drafts\/[0-9a-f-]{36}$/);
  const draftId = page.url().split("/").pop()!;
  await page.waitForLoadState("networkidle");
  await page
    .getByLabel("Text")
    .fill("Spring grooming slots are open at Trinity Paws (fictional). Walk-ins welcome on Saturdays.");
  await page.getByRole("button", { name: "Save version" }).click();
  await expect(page.getByText("New version saved. Checks ran.")).toBeVisible();
  sql(`update drafts set status = 'approved' where id = '${draftId}'`);
  sql(`update jobs set stage = 'delivered' where id = '${jobId}'`);

  // 8. Deliver: copy into Google and mark it posted. Nothing is sent anywhere.
  await page.goto(`/${ORG}/jobs/${jobId}`);
  const postable = page.getByTestId("postable");
  await expect(postable).toContainText("Spring grooming slots");
  await expect(postable.getByRole("button", { name: "Copy" })).toBeVisible();
  await postable.getByRole("button", { name: "Marked as posted in Google" }).click();
  await expect(postable.getByTestId("posted-badge")).toBeVisible();
  expect(sql(`select count(*) from outbox_messages where job_id = '${jobId}'`)).toBe("0");

  // 9. Monthly re-check: last month's answers filled in, then a comparison after scoring.
  await page.getByTestId("recheck-card").getByRole("button", { name: "Start monthly re-check" }).click();
  await page.waitForURL((u) => !u.pathname.endsWith(jobId));
  await expect(page.getByTestId("recheck-of")).toContainText(title);
  await expect(page.getByTestId("job-title")).toContainText("re-check");
  await toDraftStep(page);
  await page.getByRole("link", { name: "Fill in the audit" }).click();
  const client2 = page.getByTestId("profile-form-0");
  await expect(client2.getByLabel("Photos")).toHaveValue("6");
  await expect(client2).toContainText("Last month: 6");
  await client2
    .getByLabel("Description (as shown on the profile)")
    .fill(
      "Trinity Paws Grooming (fictional) is a family-run dog groomer in Fort Worth. We offer full grooms, baths, nail trims and de-shedding for dogs of every size, with calm handling for nervous pups. Book online or walk in on Saturdays.",
    );
  await client2.getByLabel("Photos").fill("25");
  await client2.getByRole("button", { name: "Save client profile" }).click();
  await expect(client2.getByText("Client profile saved.")).toBeVisible();
  await page.getByRole("button", { name: "Score this audit" }).click();
  // Description 6 (under 250 characters) and photos +4 (25 photos, still no recent photo): 25 + 6 + 4 = 35.
  await expect(page.getByTestId("gbp-score-value")).toHaveText("35/100");
  await expect(page.getByTestId("gbp-delta")).toHaveText("+10 since last month (25/100)");
  await expect(page.getByTestId("trend-description")).toContainText("0 → 6 · improved");
  await expect(page.getByTestId("trend-photos")).toContainText("2 → 6 · improved");
  await expect(page.getByTestId("trend-hours")).toContainText("unchanged");
});
