import { expect, test, type Page } from "@playwright/test";
import { signInFresh, sql } from "./helpers";

// Slim 1 acceptance: one person takes the seed Trinity Paws Google profile job through
// Intake -> Draft -> Review -> Deliver with the two-person rule off (the default). All data is invented.
const ORG = "mosley-dev";
const TRINITY_JOB = "81000000-0000-4000-8000-000000000002";

test.describe.configure({ mode: "serial" });

async function next(page: Page, button: string, step: string) {
  await page.getByTestId("next-step").getByRole("button", { name: button }).click();
  await expect(page.getByTestId("job-step")).toHaveText(step);
}

async function tick(page: Page, key: string) {
  await page.getByTestId(`check-${key}`).getByRole("button", { name: "Mark done" }).click();
  await expect(page.getByTestId(`check-${key}`).getByRole("button", { name: "Undo" })).toBeVisible();
}

test("Home shows the three lists and a quiet main menu", async ({ page }) => {
  await signInFresh(page, "owner@example.test");
  await expect(page.getByRole("heading", { name: "Home" })).toBeVisible();
  await expect(page.getByTestId("home-jobs")).toContainText("Trinity Paws Google profile tune-up");
  await expect(page.getByTestId("home-jobs")).toContainText("Intake");
  await expect(page.getByTestId("home-leads")).toBeVisible();
  await expect(page.getByTestId("home-drafts")).toBeVisible();
  await expect(page.getByText("arrive in Phase 2")).toHaveCount(0);

  const main = page.getByRole("navigation", { name: "Main" });
  for (const name of ["Home", "Jobs", "Inbox"]) await expect(main.getByRole("link", { name })).toBeVisible();
  for (const name of ["CRM", "Tasks", "Review queue", "Outbox", "Org settings"])
    await expect(main.getByRole("link", { name, exact: true })).toBeHidden();
  await page.getByTestId("more-menu").locator("summary").click();
  await main.getByRole("link", { name: "Outbox" }).click();
  await expect(page).toHaveURL(/\/outbox$/);
});

test("solo four-step pass on the Trinity Paws Google profile job", async ({ page }) => {
  test.setTimeout(180_000);
  expect(
    sql(
      `select value::text from settings where key = 'two_person_rule' and org_id = '10000000-0000-4000-8000-000000000001'`,
    ),
  ).toBe("false");
  await signInFresh(page, "owner@example.test");
  await page.goto(`/${ORG}/jobs/${TRINITY_JOB}`);

  // Four steps, one primary button, plain labels; gate codes only under Details.
  await expect(page.getByTestId("job-type")).toHaveText("Google profile job");
  await expect(page.getByTestId("job-step")).toHaveText("Intake");
  await expect(page.getByTestId("job-steps").getByRole("listitem")).toHaveCount(4);
  await expect(page.getByTestId("next-step").getByRole("button")).toHaveCount(1);
  await expect(page.getByTestId("stage-gate-bar")).toBeHidden();
  await expect(page.getByText(/Offer B|G1|Scope \(JSON\)/).filter({ visible: true })).toHaveCount(0);

  // 1. Intake: the short list, no contract or OAuth.
  await expect(page.getByTestId("intake-checklist").getByRole("listitem")).toHaveCount(4);
  for (const key of ["client_contact_set", "goal_known", "materials_ready", "sensitivity_noted"]) await tick(page, key);
  await next(page, "Continue to draft", "Draft");

  // 2. Draft: audit, then a description with a red (ranking promise) and a yellow (phone number).
  // Since Slim 3 a Google profile job uses the structured audit; the seed has Trinity Paws' answers filled in.
  await page.getByRole("link", { name: "Fill in the audit" }).click();
  await page.getByRole("button", { name: "Score this audit" }).click();
  await expect(page.getByTestId("gbp-score-value")).toHaveText("31/100");
  await page.goto(`/${ORG}/jobs/${TRINITY_JOB}`);
  await expect(page.getByTestId("gbp-audit-score")).toHaveText("31/100");

  await page.getByLabel("Type", { exact: true }).selectOption("gbp_description");
  await page.getByLabel("Name", { exact: true }).fill("Profile description");
  await page.getByRole("button", { name: "Create draft" }).click();
  await page.waitForURL(/\/drafts\/[0-9a-f-]{36}$/);
  const draftUrl = page.url();
  await page.getByLabel("Text").fill("Guaranteed #1 on Google. Call 817-555-0100 for a fictional grooming slot.");
  await page.getByRole("button", { name: "Save version" }).click();
  await expect(page.getByText("New version saved. Checks ran.")).toBeVisible();
  await expect(page.getByTestId("check-blocker").first()).toHaveAttribute("data-color", "red");
  await expect(page.getByTestId("check-results")).toContainText("Red");

  // Red blocks Send to review, with the reason in plain words.
  await page.goto(`/${ORG}/jobs/${TRINITY_JOB}`);
  await page.getByTestId("next-step").getByRole("button", { name: "Send to review" }).click();
  await expect(page.getByTestId("next-step")).toContainText("Not ready yet");
  await expect(page.getByTestId("next-step")).toContainText("red checks");
  await expect(page.getByTestId("job-step")).toHaveText("Draft");

  // Fix the red; the yellow (phone number in the text) stays.
  await page.goto(draftUrl);
  await page.waitForLoadState("networkidle");
  await page
    .getByLabel("Text")
    .fill("Family-run dog grooming in Fort Worth (fictional). Call 817-555-0100 to book a slot.");
  await page.getByRole("button", { name: "Save version" }).click();
  await expect(page.getByText("New version saved. Checks ran.")).toBeVisible();
  await expect(page.getByTestId("check-warning").first()).toHaveAttribute("data-color", "yellow");
  await expect(page.getByTestId("check-blocker")).toHaveCount(0);
  await page.goto(`/${ORG}/jobs/${TRINITY_JOB}`);
  await next(page, "Send to review", "Review");

  // 3. Review: solo copy, self-review boxes, and an open yellow refuses approval.
  await expect(page.getByText("You can approve your own work")).toBeVisible();
  await expect(page.getByText("someone other than the writer")).toHaveCount(0);
  await expect(page.getByTestId("open-yellow")).toBeVisible();
  const selfReview = page.getByTestId("self-review");
  await selfReview.getByRole("checkbox", { name: /did not guess any facts/ }).check();
  await selfReview.getByRole("checkbox", { name: /no ranking/ }).check();
  await page.getByTestId("next-step").getByRole("button", { name: "Approve and continue to deliver" }).click();
  await expect(page.getByTestId("next-step")).toContainText("yellow check(s) without a reason");
  await expect(page.getByTestId("job-step")).toHaveText("Review");

  await page.goto(draftUrl);
  await page.waitForLoadState("networkidle");
  const yellow = page.getByTestId("check-warning").first();
  await yellow.getByLabel("Dismiss reason").fill("The phone number is the client's public booking line");
  await yellow.getByRole("button", { name: "Dismiss" }).click();
  await expect(yellow.getByTestId("check-dismissed")).toContainText("public booking line");

  await page.goto(`/${ORG}/jobs/${TRINITY_JOB}`);
  await selfReview.getByRole("checkbox", { name: /did not guess any facts/ }).check();
  await selfReview.getByRole("checkbox", { name: /no ranking/ }).check();
  await next(page, "Approve and continue to deliver", "Deliver");

  // The self-approval is logged with approver, role and content hash.
  expect(
    sql(`select a.approver_role || ':' || (a.approver_id = dv.author_id)::text || ':' || (a.content_hash = dv.content_hash)::text
         from approvals a join draft_versions dv on dv.id = a.subject_id
         where a.job_id = '${TRINITY_JOB}' and a.decision = 'approved' order by a.decided_at desc limit 1`),
  ).toBe("owner:true:true");
  expect(
    sql(`select (e ->> 'done')::text from delivery_checklists, jsonb_array_elements(items) e
              where job_id = '${TRINITY_JOB}' and e ->> 'key' = 'facts_verified'`),
  ).toBe("true");

  // 4. Deliver: Mark delivered lists what's left, then passes once the list is done.
  await expect(page.getByTestId("next-step-missing")).toContainText("I have a backup");
  await page.getByTestId("next-step").getByRole("button", { name: "Mark delivered" }).click();
  await expect(page.getByTestId("next-step")).toContainText("Not ready yet");
  for (const key of ["backup_taken", "deliverables_uploaded", "client_notified"]) await tick(page, key);
  await next(page, "Mark delivered", "Delivered");
  await expect(page.getByTestId("job-finished")).toBeVisible();
  expect(sql(`select stage from jobs where id = '${TRINITY_JOB}'`)).toBe("delivered");
});
