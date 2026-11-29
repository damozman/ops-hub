import { describe, expect, it } from "vitest";
import { compareScores, scoreGbp, severityFor, type GbpProfileInput } from "@/server/gbp/score";

// Fixtures are fictional. Expected numbers are worked out by hand from the rubric in src/server/gbp/score.ts.
const asOf = new Date(Date.UTC(2026, 10, 30)); // 2026-11-30

const blank: GbpProfileInput = {
  position: 0,
  name: null,
  primary_category: null,
  secondary_categories: null,
  hours_status: "unknown",
  services: null,
  description: null,
  photo_count: null,
  newest_photo_on: null,
  last_post_on: null,
  posts_never: false,
  qa_status: "unknown",
  attributes: null,
  review_count: null,
  review_rating: null,
  reviews_90d: null,
  reply_rate_pct: null,
};

const perfect: GbpProfileInput = {
  ...blank,
  name: "Perfect Pets (fictional)",
  primary_category: "Pet groomer",
  secondary_categories: ["Pet supply store"],
  hours_status: "complete",
  services: ["a", "b", "c", "d", "e"],
  description: "x".repeat(400),
  photo_count: 40,
  newest_photo_on: "2026-11-20",
  last_post_on: "2026-11-27",
  qa_status: "present",
  attributes: ["a", "b", "c", "d", "e"],
  review_count: 300,
  review_rating: 4.9,
  reviews_90d: 40,
  reply_rate_pct: 95,
};

// The seeded Trinity Paws client profile, with the seed's relative dates pinned.
const trinity: GbpProfileInput = {
  ...blank,
  name: "Trinity Paws Grooming (fictional)",
  primary_category: "Pet groomer",
  secondary_categories: [],
  hours_status: "partial",
  services: ["Dog grooming", "Nail trims"],
  description: "", // checked: the profile has no description
  photo_count: 6,
  newest_photo_on: "2025-10-26", // 400 days before asOf
  posts_never: true,
  qa_status: "none",
  attributes: ["Wheelchair accessible entrance"],
  review_count: 23,
  review_rating: 4.6,
  reviews_90d: 2,
  reply_rate_pct: 10,
};
const competitors: GbpProfileInput[] = [
  { ...perfect, position: 1, review_count: 212, reviews_90d: 31, reply_rate_pct: 90, photo_count: 84 },
  { ...perfect, position: 2, review_count: 96, reviews_90d: 12, reply_rate_pct: 60, photo_count: 37 },
  { ...blank, position: 3, review_count: 18, reviews_90d: 3, reply_rate_pct: 0, photo_count: 12, services: ["Mobile"] },
];
const citations = [
  { directory: "google", status: "match" },
  { directory: "apple", status: "missing" },
  { directory: "bing", status: "match" },
  { directory: "yelp", status: "mismatch" },
  { directory: "facebook", status: "match" },
  { directory: "bbb", status: "unknown" },
] as const;

const byArea = (s: ReturnType<typeof scoreGbp>) => Object.fromEntries(s.areas.map((a) => [a.key, a.points]));

describe("Google profile score (gbp-manual-v1)", () => {
  it("the weights add up to 100", () => {
    const s = scoreGbp({
      client: perfect,
      competitors: [],
      citations: [{ directory: "google", status: "match" }],
      asOf,
    });
    expect(s.areas.reduce((n, a) => n + a.max, 0)).toBe(100);
    expect(s.score).toBe(100);
    expect(s.areas.every((a) => a.color === "green")).toBe(true);
    expect(s.fixes).toEqual([]);
    expect(s.rubric).toBe("gbp-manual-v1");
  });

  it("scores the Trinity Paws fixture exactly", () => {
    const s = scoreGbp({ client: trinity, competitors, citations: [...citations], asOf });
    expect(byArea(s)).toEqual({
      categories: 6, // primary set, no secondaries
      hours: 5, // partial
      services: 4, // 2 listed
      description: 0, // none
      photos: 2, // 6 photos (2), newest 400 days old (0)
      posts: 0, // never posted
      qa: 0, // none
      attributes: 3, // 1 attribute
      nap: 7, // 3 of 5 checked directories match: round(12 * 3 / 5)
      reviews: 4, // rating 4.6 (4); 23 vs median 96 (0); 2 vs median 12 (0); 10% replies (0)
    });
    expect(s.score).toBe(31);
    expect(Object.fromEntries(s.areas.map((a) => [a.key, a.color]))).toMatchObject({
      categories: "yellow",
      hours: "yellow",
      description: "red",
      photos: "red",
      nap: "yellow",
      reviews: "red",
    });
  });

  it("orders the fix list by points lost, red first on ties, and links drafts", () => {
    const s = scoreGbp({ client: trinity, competitors, citations: [...citations], asOf });
    // 12 description, 8 posts, then the 6-point reds by key (photos.old, qa.none), then hours (5).
    expect(s.fixes.slice(0, 5).map((f) => f.key)).toEqual([
      "description.missing",
      "posts.never",
      "photos.old",
      "qa.none",
      "hours.partial",
    ]);
    expect(s.fixes[0]).toMatchObject({ color: "red", lost: 12, draftKind: "gbp_description" });
    expect(s.fixes.find((f) => f.key === "posts.never")?.draftKind).toBe("gbp_post");
    expect(s.fixes.find((f) => f.key === "reviews.replies")).toMatchObject({
      draftKind: "review_reply",
      message: "You reply to 10% of reviews; competitors reply to about 60%.",
    });
    expect(s.fixes.find((f) => f.key === "nap.mismatch_yelp")?.color).toBe("red");
    expect(s.fixes.find((f) => f.key === "nap.missing_apple")?.color).toBe("yellow");
    expect(s.fixes.find((f) => f.key === "reviews.volume")?.message).toBe("23 reviews; competitors have about 96.");
  });

  it("never guesses: unchecked answers score 0 and say so", () => {
    const s = scoreGbp({ client: blank, competitors: [], citations: [], asOf });
    expect(s.score).toBe(0);
    expect(s.findings.filter((f) => f.message.includes("not checked")).length).toBeGreaterThanOrEqual(10);
    expect(s.findings.every((f) => f.color !== "green")).toBe(true);
    // Nothing checked is "not checked" (yellow), not "bad" (red).
    expect(s.areas.every((a) => a.color === "yellow")).toBe(true);
    expect(s.findings.every((f) => f.color === "yellow")).toBe(true);
  });

  it("tells 'not checked' apart from 'checked, there is none' (Jack's review of PR #9)", () => {
    const unchecked = scoreGbp({ client: { ...perfect, description: null }, competitors: [], citations: [], asOf });
    const none = scoreGbp({ client: { ...perfect, description: "" }, competitors: [], citations: [], asOf });
    expect(byArea(unchecked).description).toBe(0);
    expect(byArea(none).description).toBe(0);
    expect(unchecked.findings.find((f) => f.area === "description")).toMatchObject({
      key: "description.unchecked",
      color: "yellow",
      message: "Description not checked.",
    });
    expect(unchecked.areas.find((a) => a.key === "description")?.color).toBe("yellow");
    expect(none.findings.find((f) => f.area === "description")).toMatchObject({
      key: "description.missing",
      color: "red",
      message: "No business description.",
    });
    expect(none.areas.find((a) => a.key === "description")?.color).toBe("red");
  });

  it("an area with a real problem stays red even when part of it wasn't checked", () => {
    // Photos: 0 photos (red) and the newest photo date not checked.
    const s = scoreGbp({
      client: { ...perfect, photo_count: 0, newest_photo_on: null },
      competitors: [],
      citations: [],
      asOf,
    });
    expect(s.areas.find((a) => a.key === "photos")?.color).toBe("red");
  });

  it("description length: 750 is the limit, under 250 is short", () => {
    const at = (n: number) =>
      byArea(scoreGbp({ client: { ...perfect, description: "x".repeat(n) }, competitors: [], citations: [], asOf }))
        .description;
    expect([at(250), at(750), at(751), at(249)]).toEqual([12, 12, 6, 6]);
  });

  it("post and photo recency bands", () => {
    const posts = (d: string) =>
      byArea(scoreGbp({ client: { ...perfect, last_post_on: d }, competitors: [], citations: [], asOf })).posts;
    expect([
      posts("2026-11-23"),
      posts("2026-11-22"),
      posts("2026-10-31"),
      posts("2026-09-01"),
      posts("2026-08-01"),
    ]).toEqual([8, 6, 6, 3, 0]);
    const photos = (d: string) =>
      byArea(scoreGbp({ client: { ...perfect, newest_photo_on: d }, competitors: [], citations: [], asOf })).photos;
    expect([photos("2026-10-31"), photos("2026-06-03"), photos("2026-01-01")]).toEqual([12, 9, 6]);
  });

  it("without competitors, review volume and pace use fixed bands", () => {
    const r = (count: number, ninety: number) =>
      byArea(
        scoreGbp({
          client: { ...perfect, review_count: count, reviews_90d: ninety },
          competitors: [],
          citations: [],
          asOf,
        }),
      ).reviews;
    expect([r(50, 5), r(10, 1), r(9, 0)]).toEqual([16, 12, 8]);
  });

  it("maps colors to audit finding severities", () => {
    expect([severityFor("red"), severityFor("yellow"), severityFor("green")]).toEqual(["major", "minor", "info"]);
  });
});

describe("monthly comparison", () => {
  it("shows the score change and which areas improved or slipped", () => {
    const before = scoreGbp({ client: trinity, competitors, citations: [...citations], asOf });
    const after = scoreGbp({
      client: {
        ...trinity,
        description: "y".repeat(500),
        posts_never: false,
        last_post_on: "2026-11-25",
        qa_status: "unknown",
      },
      competitors,
      citations: [...citations],
      asOf,
    });
    const c = compareScores(before, after);
    expect(c.delta).toBe(after.score - before.score);
    expect(c.delta).toBe(20); // description +12, posts +8, Q&A 0 -> 0
    const t = Object.fromEntries(c.areas.map((a) => [a.key, a.trend]));
    expect(t).toMatchObject({ description: "improved", posts: "improved", qa: "unchanged", hours: "unchanged" });
    const slipped = compareScores(after, before);
    expect(slipped.areas.find((a) => a.key === "description")?.trend).toBe("slipped");
  });
});
