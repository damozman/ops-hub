// Google profile audit score, 0-100 (docs/SLIM_PLAN.md, Slice 3). A published rubric, not a mystery number:
// every point is explained in the breakdown, and unknown answers score 0 with a "not checked" note, never a guess.
// Change weights only with a new RUBRIC_VERSION and updated tests (tests/unit/gbp-score.test.ts).

export const RUBRIC_VERSION = "gbp-manual-v1";

export type GbpProfileInput = {
  position: number;
  name: string | null;
  primary_category: string | null;
  secondary_categories: string[] | null;
  hours_status: "complete" | "partial" | "missing" | "unknown";
  services: string[] | null;
  description: string | null;
  photo_count: number | null;
  newest_photo_on: string | null;
  last_post_on: string | null;
  posts_never: boolean;
  qa_status: "present" | "thin" | "none" | "unknown";
  attributes: string[] | null;
  review_count: number | null;
  review_rating: number | null;
  reviews_90d: number | null;
  reply_rate_pct: number | null;
};

export type CitationInput = {
  directory: "google" | "apple" | "bing" | "yelp" | "facebook" | "bbb" | "other";
  status: "match" | "mismatch" | "missing" | "unknown";
  other_name?: string | null;
};

export const AREAS = [
  { key: "categories", label: "Categories", max: 10 },
  { key: "hours", label: "Hours", max: 10 },
  { key: "services", label: "Services", max: 8 },
  { key: "description", label: "Description", max: 12 },
  { key: "photos", label: "Photos", max: 12 },
  { key: "posts", label: "Posts", max: 8 },
  { key: "qa", label: "Questions & answers", max: 6 },
  { key: "attributes", label: "Attributes", max: 6 },
  { key: "nap", label: "Name, address and phone on directories", max: 12 },
  { key: "reviews", label: "Reviews", max: 16 },
] as const;

export type AreaKey = (typeof AREAS)[number]["key"];
export type Color = "green" | "yellow" | "red";
export type DraftKind = "gbp_description" | "gbp_post" | "review_reply";

export type Finding = {
  key: string;
  area: AreaKey;
  color: Color;
  message: string;
  /** Points this finding costs; the fix list is ordered by it. */
  lost: number;
  draftKind?: DraftKind;
};

export type AreaResult = { key: AreaKey; label: string; max: number; points: number; color: Color };

export type GbpScore = {
  rubric: typeof RUBRIC_VERSION;
  score: number;
  areas: AreaResult[];
  findings: Finding[];
  fixes: Finding[];
};

export const DIRECTORY_LABELS: Record<CitationInput["directory"], string> = {
  google: "Google",
  apple: "Apple Maps",
  bing: "Bing Places",
  yelp: "Yelp",
  facebook: "Facebook",
  bbb: "BBB",
  other: "Other directory",
};

const DAY = 86_400_000;
function daysAgo(date: string | null, asOf: Date): number | null {
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const then = Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10));
  const now = Date.UTC(asOf.getUTCFullYear(), asOf.getUTCMonth(), asOf.getUTCDate());
  return Math.max(0, Math.round((now - then) / DAY));
}

function median(values: (number | null | undefined)[]): number | null {
  const v = values.filter((x): x is number => typeof x === "number").sort((a, b) => a - b);
  if (v.length === 0) return null;
  const mid = Math.floor(v.length / 2);
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
}

const colorFor = (points: number, max: number): Color =>
  points / max >= 0.8 ? "green" : points / max >= 0.4 ? "yellow" : "red";

export function scoreGbp(input: {
  client: GbpProfileInput;
  competitors: GbpProfileInput[];
  citations: CitationInput[];
  asOf: Date;
}): GbpScore {
  const { client: c, competitors, citations, asOf } = input;
  const comps = competitors.filter((x) => x.position > 0).slice(0, 3);
  const points: Record<AreaKey, number> = {
    categories: 0,
    hours: 0,
    services: 0,
    description: 0,
    photos: 0,
    posts: 0,
    qa: 0,
    attributes: 0,
    nap: 0,
    reviews: 0,
  };
  const findings: Finding[] = [];
  const note = (area: AreaKey, code: string, color: Color, lost: number, message: string, draftKind?: DraftKind) =>
    findings.push({ key: `${area}.${code}`, area, color, lost, message, draftKind });

  // Categories (10): a primary category (6) and sensible secondaries (4).
  if (c.primary_category?.trim()) points.categories += 6;
  else note("categories", "primary_unchecked", "yellow", 6, "Primary category not checked.");
  const secs = c.secondary_categories;
  if (secs === null) note("categories", "secondary_unchecked", "yellow", 4, "Secondary categories not checked.");
  else if (secs.length === 0) {
    const compSecs = comps.filter((x) => (x.secondary_categories?.length ?? 0) > 0).length;
    note(
      "categories",
      "no_secondary",
      "yellow",
      4,
      `No secondary categories.${compSecs ? ` ${compSecs} of ${comps.length} competitors use them.` : ""}`,
    );
  } else if (secs.length <= 9) points.categories += 4;
  else {
    points.categories += 2;
    note("categories", "too_many_secondary", "yellow", 2, "More than 9 secondary categories; Google allows 9.");
  }

  // Hours (10).
  if (c.hours_status === "complete") points.hours = 10;
  else if (c.hours_status === "partial") {
    points.hours = 5;
    note("hours", "partial", "yellow", 5, "Hours are incomplete (for example, no holiday or special hours).");
  } else if (c.hours_status === "missing") note("hours", "missing", "red", 10, "No opening hours on the profile.");
  else note("hours", "unchecked", "yellow", 10, "Hours not checked.");

  // Services (8).
  const svc = c.services;
  const compSvc = median(comps.map((x) => x.services?.length));
  const svcVs = compSvc !== null ? ` Competitors list about ${Math.round(compSvc)}.` : "";
  if (svc === null) note("services", "unchecked", "yellow", 8, "Services not checked.");
  else if (svc.length === 0) note("services", "none", "red", 8, `No services listed.${svcVs}`);
  else if (svc.length < 5) {
    points.services = 4;
    note("services", "few", "yellow", 4, `Only ${svc.length} service${svc.length === 1 ? "" : "s"} listed.${svcVs}`);
  } else points.services = 8;

  // Description (12): present and within Google's 750 characters.
  // null = not checked; "" = checked, and the profile has none.
  const desc = c.description?.trim() ?? "";
  if (c.description === null)
    note("description", "unchecked", "yellow", 12, "Description not checked.", "gbp_description");
  else if (!desc) note("description", "missing", "red", 12, "No business description.", "gbp_description");
  else if (desc.length > 750) {
    points.description = 6;
    note(
      "description",
      "too_long",
      "yellow",
      6,
      `Description is ${desc.length} characters; Google shows 750.`,
      "gbp_description",
    );
  } else if (desc.length < 250) {
    points.description = 6;
    note("description", "short", "yellow", 6, `Description is short (${desc.length} characters).`, "gbp_description");
  } else points.description = 12;

  // Photos (12): enough (6) and recent (6).
  const compPhotos = median(comps.map((x) => x.photo_count));
  if (c.photo_count === null) note("photos", "count_unchecked", "yellow", 6, "Photo count not checked.");
  else {
    const p = c.photo_count >= 20 ? 6 : c.photo_count >= 10 ? 4 : c.photo_count >= 1 ? 2 : 0;
    points.photos += p;
    if (p < 6)
      note(
        "photos",
        "few",
        p === 0 ? "red" : "yellow",
        6 - p,
        `${c.photo_count} photo${c.photo_count === 1 ? "" : "s"}.${compPhotos !== null ? ` Competitors have about ${Math.round(compPhotos)}.` : ""}`,
      );
  }
  const photoAge = daysAgo(c.newest_photo_on, asOf);
  if (photoAge === null) note("photos", "recency_unchecked", "yellow", 6, "Date of the newest photo not checked.");
  else if (photoAge <= 30) points.photos += 6;
  else if (photoAge <= 180) {
    points.photos += 3;
    note("photos", "not_recent", "yellow", 3, `Newest photo is ${photoAge} days old.`);
  } else note("photos", "old", "red", 6, `Newest photo is ${photoAge} days old.`);

  // Posts (8).
  const postAge = daysAgo(c.last_post_on, asOf);
  if (c.posts_never) note("posts", "never", "red", 8, "No posts on the profile.", "gbp_post");
  else if (postAge === null) note("posts", "unchecked", "yellow", 8, "Date of the last post not checked.", "gbp_post");
  else if (postAge <= 7) points.posts = 8;
  else if (postAge <= 30) {
    points.posts = 6;
    note("posts", "recent_ish", "yellow", 2, `Last post was ${postAge} days ago.`, "gbp_post");
  } else if (postAge <= 90) {
    points.posts = 3;
    note("posts", "stale", "yellow", 5, `Last post was ${postAge} days ago.`, "gbp_post");
  } else note("posts", "old", "red", 8, `Last post was ${postAge} days ago.`, "gbp_post");

  // Questions & answers (6).
  if (c.qa_status === "present") points.qa = 6;
  else if (c.qa_status === "thin") {
    points.qa = 3;
    note("qa", "thin", "yellow", 3, "Only a few questions and answers.");
  } else if (c.qa_status === "none") note("qa", "none", "red", 6, "No questions and answers.");
  else note("qa", "unchecked", "yellow", 6, "Questions and answers not checked.");

  // Attributes (6).
  const attrs = c.attributes;
  if (attrs === null) note("attributes", "unchecked", "yellow", 6, "Attributes not checked.");
  else if (attrs.length === 0) note("attributes", "none", "red", 6, "No attributes set.");
  else if (attrs.length < 5) {
    points.attributes = 3;
    note("attributes", "few", "yellow", 3, `Only ${attrs.length} attribute${attrs.length === 1 ? "" : "s"} set.`);
  } else points.attributes = 6;

  // Name, address and phone (12): share of checked directories that match.
  const checked = citations.filter((x) => x.status !== "unknown");
  const dirName = (x: CitationInput) =>
    x.directory === "other" && x.other_name ? x.other_name : DIRECTORY_LABELS[x.directory];
  if (checked.length === 0) note("nap", "unchecked", "yellow", 12, "Directories not checked.");
  else {
    points.nap = Math.round((12 * checked.filter((x) => x.status === "match").length) / checked.length);
    const each = 12 / checked.length;
    for (const x of checked) {
      if (x.status === "mismatch")
        note("nap", `mismatch_${x.directory}`, "red", each, `Name, address or phone doesn't match on ${dirName(x)}.`);
      if (x.status === "missing") note("nap", `missing_${x.directory}`, "yellow", each, `Not listed on ${dirName(x)}.`);
    }
  }

  // Reviews (16): rating, volume and recent reviews (against competitors when known), and reply rate. 4 each.
  if (c.review_rating === null) note("reviews", "rating_unchecked", "yellow", 4, "Average rating not checked.");
  else {
    const r = c.review_rating >= 4.5 ? 4 : c.review_rating >= 4 ? 3 : c.review_rating >= 3.5 ? 2 : 0;
    points.reviews += r;
    if (r < 4) note("reviews", "rating", r === 0 ? "red" : "yellow", 4 - r, `Average rating is ${c.review_rating}.`);
  }
  const compCount = median(comps.map((x) => x.review_count));
  if (c.review_count === null) note("reviews", "count_unchecked", "yellow", 4, "Number of reviews not checked.");
  else {
    const v =
      compCount !== null
        ? c.review_count >= compCount
          ? 4
          : c.review_count >= compCount / 2
            ? 2
            : 0
        : c.review_count >= 50
          ? 4
          : c.review_count >= 10
            ? 2
            : 0;
    points.reviews += v;
    if (v < 4)
      note(
        "reviews",
        "volume",
        v === 0 ? "red" : "yellow",
        4 - v,
        `${c.review_count} reviews${compCount !== null ? `; competitors have about ${Math.round(compCount)}` : ""}.`,
      );
  }
  const compVel = median(comps.map((x) => x.reviews_90d));
  if (c.reviews_90d === null)
    note("reviews", "velocity_unchecked", "yellow", 4, "Reviews in the last 90 days not checked.");
  else {
    const v =
      compVel !== null
        ? c.reviews_90d >= compVel
          ? 4
          : c.reviews_90d >= compVel / 2
            ? 2
            : 0
        : c.reviews_90d >= 5
          ? 4
          : c.reviews_90d >= 1
            ? 2
            : 0;
    points.reviews += v;
    if (v < 4)
      note(
        "reviews",
        "velocity",
        v === 0 ? "red" : "yellow",
        4 - v,
        `${c.reviews_90d} new reviews in the last 90 days${compVel !== null ? `; competitors got about ${Math.round(compVel)}` : ""}.`,
      );
  }
  const compReply = median(comps.map((x) => x.reply_rate_pct));
  if (c.reply_rate_pct === null)
    note("reviews", "reply_unchecked", "yellow", 4, "Review reply rate not checked.", "review_reply");
  else {
    const v = c.reply_rate_pct >= 80 ? 4 : c.reply_rate_pct >= 50 ? 2 : 0;
    points.reviews += v;
    if (v < 4)
      note(
        "reviews",
        "replies",
        v === 0 ? "red" : "yellow",
        4 - v,
        `You reply to ${c.reply_rate_pct}% of reviews${compReply !== null ? `; competitors reply to about ${Math.round(compReply)}%` : ""}.`,
        "review_reply",
      );
  }

  // An area that only lost points because nothing was checked is yellow ("not checked"), not red.
  const areaColor = (key: AreaKey, pts: number, max: number): Color => {
    const color = colorFor(pts, max);
    const inArea = findings.filter((f) => f.area === key);
    return color === "red" && inArea.length > 0 && inArea.every((f) => f.key.endsWith("unchecked")) ? "yellow" : color;
  };
  const areas: AreaResult[] = AREAS.map((a) => ({
    key: a.key,
    label: a.label,
    max: a.max,
    points: points[a.key],
    color: areaColor(a.key, points[a.key], a.max),
  }));
  const score = areas.reduce((n, a) => n + a.points, 0);
  const rank = { red: 0, yellow: 1, green: 2 };
  const fixes = findings
    .filter((f) => f.color !== "green")
    .slice()
    .sort((a, b) => b.lost - a.lost || rank[a.color] - rank[b.color] || a.key.localeCompare(b.key));
  return { rubric: RUBRIC_VERSION, score, areas, findings, fixes };
}

export type AreaChange = {
  key: AreaKey;
  label: string;
  before: number;
  after: number;
  trend: "improved" | "slipped" | "unchanged";
};

/** Compares this month's breakdown with last month's (the parent job's latest finished audit). */
export function compareScores(
  before: { score: number; areas: { key: string; points: number }[] },
  after: GbpScore,
): { delta: number; areas: AreaChange[] } {
  return {
    delta: after.score - before.score,
    areas: after.areas.map((a) => {
      const prev = before.areas.find((b) => b.key === a.key)?.points ?? 0;
      return {
        key: a.key,
        label: a.label,
        before: prev,
        after: a.points,
        trend: a.points > prev ? "improved" : a.points < prev ? "slipped" : "unchanged",
      };
    }),
  };
}

/** audit_findings.severity for a color: red -> major, yellow -> minor, green -> info. */
export function severityFor(color: Color): "major" | "minor" | "info" {
  return color === "red" ? "major" : color === "yellow" ? "minor" : "info";
}
