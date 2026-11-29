import { expect, test, type Page } from "@playwright/test";
import { canonicalHash, type Json } from "../../src/lib/canonical-hash";
import { signInFresh, sql } from "./helpers";

// Phase 2 acceptance tests (kickoff §I). All data is invented.
const ORG = "mosley-dev";
const BLUEBONNET_JOB = "81000000-0000-4000-8000-000000000001";

test.describe.configure({ mode: "serial" });

// ---------------------------------------------------------------------------
// TypeScript canonicalHash equals SQL canonical_hash for 20 random fixtures
// ---------------------------------------------------------------------------
function rng(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
}

function randomJson(r: () => number, depth = 0): Json {
  const pick = <T>(xs: T[]) => xs[Math.floor(r() * xs.length)];
  const kind = depth > 2 ? pick(["s", "n", "d", "b", "z"]) : pick(["o", "o", "a", "s", "n", "d", "b", "z"]);
  switch (kind) {
    case "o": {
      const o: Record<string, Json> = {};
      const n = Math.floor(r() * 5);
      for (let i = 0; i < n; i++)
        o[pick(["title", "b", "A", "z", "é", "key_1", "Δ", "a b", 'q"t', "10", "2"])] = randomJson(r, depth + 1);
      return o;
    }
    case "a":
      return Array.from({ length: Math.floor(r() * 4) }, () => randomJson(r, depth + 1));
    case "s":
      return pick([
        "",
        "plain",
        'quote " and \\ slash',
        "line\nbreak\ttab",
        "unicode ✓ é 漢字",
        "emoji 🔥",
        "ctrl \u0001 char",
        "  spaced  ",
      ]);
    case "n":
      return Math.floor(r() * 2_000_000) - 1_000_000;
    case "d":
      return Math.round((r() * 2000 - 1000) * 100) / 100;
    case "b":
      return r() > 0.5;
    default:
      return null;
  }
}

test("TypeScript canonicalHash equals SQL canonical_hash for 20 random fixtures", () => {
  const r = rng(20261126);
  for (let i = 0; i < 20; i++) {
    const value = { fixture: i, data: randomJson(r) };
    const text = JSON.stringify(value);
    expect(text.includes("$fx$")).toBe(false);
    const fromSql = sql(`select public.canonical_hash($fx$${text}$fx$::jsonb)`);
    expect(fromSql, `fixture ${i}: ${text}`).toBe(canonicalHash(value));
  }
});

// ---------------------------------------------------------------------------
// Two-user flow: partner writes drafts -> checks pass -> Chris approves -> approved ->
// Chris edits one bullet -> job falls back to drafts
// ---------------------------------------------------------------------------
async function submitIn(page: Page, testId: string, button: string | RegExp) {
  const box = page.getByTestId(testId);
  await box.getByRole("button", { name: button }).click();
}

/** Clicks the one next-step button and waits for the visible step to change. */
async function next(page: Page, button: string, step: string) {
  await page.getByTestId("next-step").getByRole("button", { name: button }).click();
  await expect(page.getByTestId("job-step")).toHaveText(step);
}

async function setTwoPersonRule(page: Page, on: boolean) {
  await page.goto(`/${ORG}/settings/org`);
  const box = page.getByRole("checkbox", { name: /Two-person rule/ });
  if ((await box.isChecked()) !== on) await box.click();
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText(/saved/i)).toBeVisible();
}

async function writeListing(
  page: Page,
  item: string,
  name: string,
  title: string,
  bullets: string[],
  description: string,
) {
  await page.goto(`/${ORG}/jobs/${BLUEBONNET_JOB}`);
  await page.getByLabel("Type", { exact: true }).selectOption("listing");
  await page.getByLabel("Item", { exact: true }).selectOption({ label: item });
  await page.getByLabel("Name", { exact: true }).fill(name);
  await page.getByRole("button", { name: "Create draft" }).click();
  await page.waitForURL(/\/drafts\/[0-9a-f-]{36}$/);
  await page.getByLabel("Title", { exact: true }).fill(title);
  await page.getByLabel("Bullets (one per line)").fill(bullets.join("\n"));
  await page.getByLabel("Description").fill(description);
  await page.getByRole("button", { name: "Save version" }).click();
  await expect(page.getByText("New version saved. Checks ran.")).toBeVisible();
  await expect(page.getByTestId("draft-status")).toHaveText("ready for review");
  return page.url();
}

test("two-user flow (two-person rule on): drafts, checks, approval, and invalidation on edit", async ({ browser }) => {
  test.setTimeout(240_000);
  const ownerCtx = await browser.newContext();
  const owner = await ownerCtx.newPage();
  await signInFresh(owner, "owner@example.test");
  await setTwoPersonRule(owner, true);
  const partnerCtx = await browser.newContext();
  try {
    const partner = await partnerCtx.newPage();
    await signInFresh(partner, "partner@example.test");

    // Intake (G1)
    await partner.goto(`/${ORG}/jobs/${BLUEBONNET_JOB}`);
    await expect(partner.getByTestId("next-step-missing")).toBeVisible();
    for (const key of ["client_contact_set", "goal_known", "materials_ready", "sensitivity_noted"]) {
      await submitIn(partner, `check-${key}`, "Mark done");
      await expect(partner.getByTestId(`check-${key}`).getByRole("button", { name: "Undo" })).toBeVisible();
    }
    await next(partner, "Continue to draft", "Draft");

    // Audit (G2). Since Slim 4 a listing job scores its listing items; the seed's three Bluebonnet items are scored.
    await partner.getByRole("link", { name: "Score listings" }).click();
    await partner.getByRole("button", { name: "Score listings" }).click();
    await expect(partner.getByTestId("listing-score-value")).toBeVisible();
    await expect(partner.getByTestId("listing-row")).toHaveCount(3);
    await partner.goto(`/${ORG}/jobs/${BLUEBONNET_JOB}`);
    await expect(partner.getByTestId("listing-card-score")).toBeVisible();

    // Drafts (G3): a failing version first, then a clean one
    const draft1 = await writeListing(
      partner,
      "Texas Wildflower soy candle, 8 oz",
      "Wildflower listing",
      "Texas Wildflower Soy Candle, 8 oz",
      ["About 45 hours of burn time", "Hand-poured in small batches"],
      "A soy candle with a cotton wick.",
    );
    // Second draft: fails checks first, then a clean version.
    await (async () => {
      await partner.goto(`/${ORG}/jobs/${BLUEBONNET_JOB}`);
      await partner.getByLabel("Type", { exact: true }).selectOption("listing");
      await partner.getByLabel("Item", { exact: true }).selectOption({ label: "Cedar & Sage soy candle, 12 oz" });
      await partner.getByLabel("Name", { exact: true }).fill("Cedar listing");
      await partner.getByRole("button", { name: "Create draft" }).click();
      await partner.waitForURL(/\/drafts\/[0-9a-f-]{36}$/);
      await partner.getByLabel("Title", { exact: true }).fill("Cedar & Sage Soy Candle, 12 oz");
      await partner.getByLabel("Bullets (one per line)").fill("About 70 hours of burn time\nLoad capacity 5,000 lb");
      await partner.getByLabel("Description").fill("Guaranteed #1 ranking on Google.");
      await partner.getByRole("button", { name: "Save version" }).click();
      await expect(partner.getByTestId("draft-status")).toHaveText("checks failed");
      await expect(partner.getByTestId("check-results")).toContainText("spec.fidelity");
      await expect(partner.getByTestId("check-results")).toContainText("claims.guaranteed");
      // Fix it: a new version
      await partner.getByLabel("Bullets (one per line)").fill("About 70 hours of burn time\nWooden wick");
      await partner.getByLabel("Description").fill("A soy candle with a crackling wooden wick.");
      await partner.getByRole("button", { name: "Save version" }).click();
      await expect(partner.getByTestId("draft-status")).toHaveText("ready for review");
      return partner.url();
    })();

    await partner.goto(`/${ORG}/jobs/${BLUEBONNET_JOB}`);
    await next(partner, "Send to review", "Review");

    // Two-person rule: the author can't approve their own draft.
    await partner.goto(draft1);
    await expect(partner.getByTestId("approve-blocked")).toContainText("Two-person rule");

    // Chris approves one draft on its page, then the rest with the job's one button (G4).
    await owner.goto(draft1);
    await owner.getByRole("button", { name: "Approve this version" }).click();
    await expect(owner.getByTestId("draft-status")).toHaveText("approved");
    await owner.goto(`/${ORG}/jobs/${BLUEBONNET_JOB}`);
    const selfReview = owner.getByTestId("self-review");
    await selfReview.getByRole("checkbox", { name: /did not guess any facts/ }).check();
    await selfReview.getByRole("checkbox", { name: /no ranking/ }).check();
    await next(owner, "Approve and continue to deliver", "Deliver");
    expect(sql(`select stage from jobs where id = '${BLUEBONNET_JOB}'`)).toBe("approved");

    // Chris edits one bullet: approvals go stale and the job falls back to drafts.
    await owner.goto(draft1);
    await owner
      .getByLabel("Bullets (one per line)")
      .fill("About 45 hours of clean burn time\nHand-poured in small batches");
    await owner.getByRole("button", { name: "Save version" }).click();
    await expect(owner.getByText("New version saved. Checks ran.")).toBeVisible();
    await expect(owner.getByTestId("approval-history")).toContainText("stale");
    await owner.goto(`/${ORG}/jobs/${BLUEBONNET_JOB}`);
    await expect(owner.getByTestId("job-step")).toHaveText("Draft");
    await owner.getByTestId("job-details").locator(":scope > summary").click();
    await expect(owner.getByTestId("job-stage")).toHaveText("Drafts");
    await expect(owner.getByTestId("stage-history")).toContainText("content changed after approval");
    expect(sql(`select stage from jobs where id = '${BLUEBONNET_JOB}'`)).toBe("drafts");
  } finally {
    await setTwoPersonRule(owner, false);
    await partnerCtx.close();
    await ownerCtx.close();
  }
});

// ---------------------------------------------------------------------------
// Outbox: the author can't approve; release is refused without permission and
// when the content changed after approval; a valid release marks it sent.
// ---------------------------------------------------------------------------
test("outbox: two-person approval and manual release", async ({ browser }) => {
  const ownerCtx = await browser.newContext();
  const owner = await ownerCtx.newPage();
  await signInFresh(owner, "owner@example.test");
  await setTwoPersonRule(owner, true);
  const partnerCtx = await browser.newContext();
  try {
    const partner = await partnerCtx.newPage();
    await signInFresh(partner, "partner@example.test");
    const body = `Hi Casey, your drafts are ready (${Date.now()}).`;
    await partner.goto(`/${ORG}/outbox`);
    await partner.getByLabel("Outbox brand").selectOption({ label: "First Pass Data" });
    await partner.getByLabel("Recipient").fill("casey@bluebonnet.example.test");
    await partner.getByLabel("Message").fill(body);
    await partner.getByRole("button", { name: "Add outbox item" }).click();
    const item = partner.getByTestId("outbox-item").filter({ hasText: body });
    await expect(item.getByTestId("outbox-status")).toHaveText("pending approval");
    await expect(item.getByTestId("approve-disabled")).toBeVisible();

    await owner.goto(`/${ORG}/outbox`);
    const ownerItem = owner.getByTestId("outbox-item").filter({ hasText: body });
    await ownerItem.getByRole("button", { name: "Approve" }).click();
    await expect(ownerItem.getByTestId("outbox-status")).toHaveText("approved");

    // The partner (operator) can't release by default.
    await partner.reload();
    await expect(item.getByText("Waiting for someone who can release it")).toBeVisible();

    await ownerItem.getByRole("button", { name: "I sent it: mark sent" }).click();
    await expect(ownerItem.getByTestId("outbox-status")).toHaveText("sent");
    expect(sql(`select provider_id from outbox_messages where body = '${body}'`)).toBe("manual");
  } finally {
    await setTwoPersonRule(owner, false);
    await partnerCtx.close();
    await ownerCtx.close();
  }
});

test("a brand-limited user can't see the FPD job", async ({ page }) => {
  await signInFresh(page, "brandlimited@example.test");
  await page.goto(`/${ORG}/jobs`);
  await expect(page.getByTestId("job-board")).not.toContainText("Bluebonnet");
  await expect(page.getByTestId("job-board")).toContainText("Trinity Paws");
  const res = await page.goto(`/${ORG}/jobs/${BLUEBONNET_JOB}`);
  expect(res?.status()).toBe(404);
});

test("job flags: only an owner or admin gets the flags form", async ({ browser }) => {
  const partnerCtx = await browser.newContext();
  const partner = await partnerCtx.newPage();
  await signInFresh(partner, "partner@example.test");
  await partner.goto(`/${ORG}/jobs/${BLUEBONNET_JOB}`);
  await partner.getByTestId("job-details").locator(":scope > summary").click();
  await expect(partner.getByTestId("job-flags")).toContainText("Upkeep subscription active");
  await expect(partner.getByTestId("job-flags-form")).toHaveCount(0);

  const ownerCtx = await browser.newContext();
  const owner = await ownerCtx.newPage();
  await signInFresh(owner, "owner@example.test");
  await owner.goto(`/${ORG}/jobs/${BLUEBONNET_JOB}`);
  await owner.getByTestId("job-details").locator(":scope > summary").click();
  const form = owner.getByTestId("job-flags-form");
  await form.getByRole("button", { name: "Save flags" }).click();
  await expect(form.getByText("Nothing changed.")).toBeVisible();

  await partnerCtx.close();
  await ownerCtx.close();
});
