import { describe, expect, it } from "vitest";
import {
  SPOT_CHECK_NOTE,
  clean,
  buildGbpReport,
  buildListingReport,
  reportText,
  themeFrom,
  type GbpReportInput,
  type ListingReportInput,
} from "@/server/reports/model";
import { SIDE_BY_SIDE_MAX, renderReportPdf } from "@/server/reports/pdf";
import { runChecks } from "@/server/checks/engine";
import { DEFAULT_RULE_SET } from "@/server/checks/default-rules";

// Slim 5: the client report. All data invented.
const theme = themeFrom({}, "369 Agentic Systems", "369 Agentic Systems (fictional), Fort Worth TX");

const gbp: GbpReportInput = {
  clientName: "Trinity Paws Grooming (fictional)",
  jobTitle: "Trinity Paws Google profile tune-up",
  date: "2026-12-02",
  theme,
  audit: {
    score: 35,
    areas: [
      { key: "description", label: "Description", points: 6, max: 12, color: "yellow" },
      { key: "photos", label: "Photos", points: 6, max: 12, color: "yellow" },
    ],
    fixes: [
      { key: "posts.never", color: "red", message: "No posts on the profile." },
      { key: "reviews.replies", color: "red", message: "You reply to 10% of reviews; competitors reply to about 60%." },
    ],
    snapshot: {
      client: { description: "" },
      competitors: [
        {
          name: "Hound & Bubbles Spa (fictional)",
          review_count: 212,
          review_rating: 4.8,
          reviews_90d: 31,
          photo_count: 84,
        },
      ],
    },
  },
  prior: { score: 25, areas: [{ key: "description", points: 0 }] },
  drafts: [
    {
      kind: "gbp_description",
      title: "Profile description",
      text: "Family-run dog grooming in Fort Worth (fictional).",
      postedAt: "2026-12-01T15:00:00Z",
    },
    { kind: "gbp_post", title: null, text: "Spring slots are open (fictional).", postedAt: null },
  ],
  spotChecks: [
    {
      engine: "chatgpt",
      query: "dog groomer near Fort Worth",
      mentioned: true,
      position: 3,
      checkedAt: "2026-12-01T10:00:00Z",
    },
  ],
};

const listing: ListingReportInput = {
  clientName: "Bluebonnet Candle Co. (fictional)",
  jobTitle: "Bluebonnet catalog",
  date: "2026-12-02",
  theme: themeFrom({ accent: "#7a1f5c", name: "First Pass Data" }, "First Pass Data", null),
  summary: {
    score: 40,
    counts: { green: 0, yellow: 1, red: 1 },
    items: [
      { title: "Texas Wildflower Soy Candle 8 oz", sku: "BB-001", score: 65, color: "yellow", questions: [] },
      {
        title: "Pecan Pie Tin",
        sku: "BB-104",
        score: 10,
        color: "red",
        questions: ["What brand is Pecan Pie Tin sold under?"],
      },
    ],
  },
  topFindings: [{ message: "No bullet points.", count: 2 }],
  samples: [
    {
      title: "Texas Wildflower Soy Candle 8 oz",
      before: { title: "Texas Wildflower Soy Candle 8 oz", bullets: [] },
      after: { title: "Bluebonnet Texas Wildflower Soy Candle, 8 oz", bullets: ["About 45 hours of burn time"] },
    },
  ],
  exported: 1,
};

describe("theme", () => {
  it("defaults the accent and uses the brand name and legal footer", () => {
    expect(theme).toEqual({
      accent: "#1f4e79",
      brandName: "369 Agentic Systems",
      footer: "369 Agentic Systems (fictional), Fort Worth TX",
    });
  });
  it("accepts a #rrggbb accent and a name; ignores anything else", () => {
    expect(themeFrom({ accent: "#7A1F5C", name: " FPD " }, "First Pass Data", "  ")).toEqual({
      accent: "#7A1F5C",
      brandName: "FPD",
      footer: null,
    });
    expect(themeFrom({ accent: "red; background: url(x)" }, "B", null).accent).toBe("#1f4e79");
  });
});

describe("Google profile report", () => {
  const m = buildGbpReport(gbp);
  it("has the expected sections in order", () => {
    expect(m.sections.map((s) => s.heading)).toEqual([
      "Your profile score",
      "What we found",
      "Nearby competitors",
      "AI search spot check",
      "Before and after",
      "What we copy into Google",
      "Next steps",
    ]);
    expect(m.score).toBe(35);
    expect(m.priorScore).toBe(25);
  });
  it("labels the AI search capture as a spot check, not a ranking", () => {
    const s = m.sections.find((x) => x.heading === "AI search spot check")!;
    expect(s.note).toBe(SPOT_CHECK_NOTE);
    expect(SPOT_CHECK_NOTE).toMatch(/not a ranking/);
    expect(s.table!.rows[0]).toEqual(["ChatGPT", "dog groomer near Fort Worth", "Yes (listed 3)", "December 1, 2026"]);
  });
  it("shows the month-over-month change and before/after", () => {
    expect(reportText(m)).toContain("Last month it scored 25 out of 100, a change of +10 points.");
    const ba = m.sections.find((x) => x.heading === "Before and after")!.beforeAfter!;
    expect(ba[0]).toEqual({
      label: "Profile description",
      before: "(no description on the profile)",
      after: "Family-run dog grooming in Fort Worth (fictional).",
    });
    expect(m.sections.find((x) => x.heading === "What we copy into Google")!.bullets).toEqual([
      "Profile description: posted on December 1, 2026",
      "Profile post: approved, ready to post",
    ]);
  });
  it("leaves out competitors and the spot check when there are none", () => {
    const bare = buildGbpReport({
      ...gbp,
      prior: null,
      spotChecks: [],
      drafts: [],
      audit: { ...gbp.audit, snapshot: undefined },
    });
    expect(bare.sections.map((s) => s.heading)).toEqual(["Your profile score", "What we found", "Next steps"]);
  });
});

describe("listing report", () => {
  const m = buildListingReport(listing);
  it("has the score, counts, findings, before/after, questions and next steps", () => {
    expect(m.sections.map((s) => s.heading)).toEqual([
      "Your listings score",
      "What we found",
      "Before and after",
      "Questions for you",
      "What we did",
      "Next steps",
    ]);
    expect(m.sections[0].table!.rows).toEqual([
      ["Green (80 and up)", "0"],
      ["Yellow (50 to 79)", "1"],
      ["Red (under 50)", "1"],
    ]);
    expect(m.sections.find((s) => s.heading === "Questions for you")!.bullets).toEqual([
      "What brand is Pecan Pie Tin sold under? (BB-104)",
    ]);
    expect(m.sections[1].table!.rows[0]).toEqual(["Pecan Pie Tin", "BB-104", "10 (Red)"]);
  });
});

describe("safe wording", () => {
  const claims = (text: string) =>
    runChecks({ body: text }, { kind: "other", marketplace: "other" }, DEFAULT_RULE_SET)
      // honesty.statistics is left out on purpose: the report's numbers are Chris's own measurements, and the report
      // states their source (our published checklist, on a stated date). Asserted below.
      .filter((r) => /^(claims|honesty)\./.test(r.rule_key) && r.rule_key !== "honesty.statistics")
      .map((r) => `${r.rule_key}: ${r.message}`);
  it("the canned wording makes no ranking, placement or guarantee claims", () => {
    expect(claims(reportText(buildGbpReport(gbp)))).toEqual([]);
    expect(claims(reportText(buildListingReport(listing)))).toEqual([]);
  });
  it("every score sentence names its source and date", () => {
    expect(reportText(buildGbpReport(gbp))).toContain("on December 2, 2026, using our published checklist");
    expect(reportText(buildListingReport(listing))).toContain("on December 2, 2026, using our published checklist");
  });
  it("a finding message is carried as plain text, never interpreted", () => {
    const injected = "Guaranteed #1 ranking! <b>bold</b> {{x}} </Text>";
    const m = buildGbpReport({
      ...gbp,
      audit: { ...gbp.audit, fixes: [{ key: "x", color: "red", message: injected }] },
    });
    expect(m.sections.find((s) => s.heading === "What we found")!.bullets).toContain(`Red: ${injected}`);
  });
});

describe("PDF", () => {
  it("renders real PDFs for both job types", async () => {
    for (const m of [buildGbpReport(gbp), buildListingReport(listing)]) {
      const pdf = await renderReportPdf(m);
      expect(pdf.subarray(0, 5).toString("latin1")).toBe("%PDF-");
      expect(pdf.length).toBeGreaterThan(2000);
    }
  }, 30_000);
});

// Jack's review of PR #12.
describe("review fixes", () => {
  const baBefore = (m: ReturnType<typeof buildGbpReport>) =>
    m.sections.find((s) => s.heading === "Before and after")!.beforeAfter![0].before;

  it("B1: an unchecked description is '(not checked)', a checked-empty one is '(no description on the profile)'", () => {
    const withDesc = (description: string | null) =>
      buildGbpReport({ ...gbp, audit: { ...gbp.audit, snapshot: { ...gbp.audit.snapshot, client: { description } } } });
    expect(baBefore(withDesc(null))).toBe("(not checked)");
    expect(baBefore(withDesc(""))).toBe("(no description on the profile)");
    expect(baBefore(withDesc("Old text."))).toBe("Old text.");
    const noSnapshot = buildGbpReport({ ...gbp, audit: { ...gbp.audit, snapshot: undefined } });
    expect(baBefore(noSnapshot)).toBe("(not checked)");
  });

  it("B1: an area nobody checked reads 'Not checked'; a partly checked one says so", () => {
    const m = buildGbpReport({
      ...gbp,
      prior: null,
      audit: {
        ...gbp.audit,
        areas: [
          { key: "description", label: "Description", points: 0, max: 12, color: "yellow" },
          { key: "photos", label: "Photos", points: 6, max: 12, color: "yellow" },
        ],
        fixes: [
          { key: "description.unchecked", color: "yellow", message: "Description not checked." },
          { key: "photos.recency_unchecked", color: "yellow", message: "Date of the newest photo not checked." },
        ],
      },
    });
    expect(m.sections[0].table!.rows).toEqual([
      ["Description", "0 of 12", "Not checked"],
      ["Photos", "6 of 12", "Yellow (partly not checked)"],
    ]);
  });

  it("B1: the gap list says how many smaller items it leaves out", () => {
    const fixes = Array.from({ length: 15 }, (_, k) => ({ key: `x.k${k}`, color: "yellow", message: `Gap ${k}` }));
    const m = buildGbpReport({ ...gbp, audit: { ...gbp.audit, fixes } });
    const found = m.sections.find((s) => s.heading === "What we found")!;
    expect(found.bullets).toHaveLength(12);
    expect(found.note).toBe("3 smaller items are not listed here.");
  });

  it("B2: long before/after blocks break across pages instead of being cut off", async () => {
    const long = Array.from({ length: 10 }, (_, k) => `Bullet ${k} ${"x".repeat(490)}`);
    const m = buildListingReport({
      ...listing,
      samples: Array.from({ length: 3 }, (_, k) => ({
        title: `Long listing ${k}`,
        before: { title: `Long listing ${k}`, bullets: long },
        after: { title: `Long listing ${k}, new`, bullets: long },
      })),
    });
    const pdf = await renderReportPdf(m);
    expect(pdf.subarray(0, 5).toString("latin1")).toBe("%PDF-");
    // react-pdf clips a block that can't break across pages without any warning, so count pages instead. This text
    // needs well over 5 pages; the clipped layouts produced 3 to 4 (side by side or not breakable), the fix produces 8.
    const pages = (pdf.toString("latin1").match(/\/Type\s*\/Page(?![s\w])/g) ?? []).length;
    expect(pages).toBeGreaterThanOrEqual(6);
  }, 60_000);

  it("B2: short before/after pairs still sit side by side (under the stacking threshold)", () => {
    expect(SIDE_BY_SIDE_MAX).toBeGreaterThanOrEqual(750); // a whole Google description fits side by side
  });

  it("N1: client text is cleaned: controls and bidi overrides removed, undrawable characters become ?", () => {
    expect(clean("Paws\u202E\u0007 & Co\r\n— café €5 ✓ 🐶 漢\tend")).toBe("Paws & Co\n— café €5 ? ? ?\tend");
    const m = buildGbpReport({
      ...gbp,
      clientName: "Trinity 🐾 Paws",
      drafts: [{ ...gbp.drafts[0], text: "Hi 👋\u202Ethere" }],
    });
    expect(m.clientName).toBe("Trinity ? Paws");
    expect(m.sections.find((s) => s.heading === "Before and after")!.beforeAfter![0].after).toBe("Hi ?there");
  });

  it("N2: doesn't claim a questions file was sent", () => {
    const many = Array.from({ length: 35 }, (_, k) => `Question ${k}?`);
    const m = buildListingReport({
      ...listing,
      summary: { ...listing.summary, items: [{ ...listing.summary.items[1], questions: many }] },
    });
    expect(m.sections.find((s) => s.heading === "Questions for you")!.note).toBe(
      "5 more questions are in a separate questions file.",
    );
    expect(reportText(m)).not.toMatch(/sent with this report/);
  });

  it("N3: spot checks, competitors and drafts stop at 25 rows and say how many more", () => {
    const m = buildGbpReport({
      ...gbp,
      spotChecks: Array.from({ length: 30 }, () => gbp.spotChecks[0]),
      drafts: Array.from({ length: 27 }, () => gbp.drafts[1]),
      audit: {
        ...gbp.audit,
        snapshot: {
          ...gbp.audit.snapshot,
          competitors: Array.from({ length: 26 }, () => gbp.audit.snapshot!.competitors![0]),
        },
      },
    });
    const sec = (h: string) => m.sections.find((s) => s.heading === h)!;
    expect(sec("AI search spot check").table!.rows).toHaveLength(25);
    expect(sec("AI search spot check").paragraphs).toEqual(["5 more spot checks not shown."]);
    expect(sec("Nearby competitors").table!.rows).toHaveLength(25);
    expect(sec("Nearby competitors").paragraphs).toContain("1 more competitors not shown.");
    expect(sec("Before and after").beforeAfter).toHaveLength(25);
    expect(sec("What we copy into Google").bullets).toHaveLength(25);
    expect(sec("Before and after").paragraphs).toEqual(["2 more drafts not shown."]);
  });
});
