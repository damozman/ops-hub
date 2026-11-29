// The client report as plain data (docs/SLIM_PLAN.md, Slice 5). Every sentence is written here, in code, from the
// job's structured data: no AI narrative, no ranking or placement promises, no guessed facts. pdf.tsx only lays it out.
// Unit-tested in tests/unit/report.test.ts (including a pass of the canned wording through the claims checks).

export type Theme = { accent: string; brandName: string; footer: string | null };

const DEFAULT_ACCENT = "#1f4e79";

/** brands.report_theme ({ accent?: "#rrggbb", name?: string }) with safe defaults. */
export function themeFrom(reportTheme: unknown, brandName: string, legalFooter: string | null): Theme {
  const t = (reportTheme && typeof reportTheme === "object" ? reportTheme : {}) as Record<string, unknown>;
  const accent = typeof t.accent === "string" && /^#[0-9a-f]{6}$/i.test(t.accent) ? t.accent : DEFAULT_ACCENT;
  const name = typeof t.name === "string" && t.name.trim() ? t.name.trim().slice(0, 80) : brandName;
  const footer = clean(legalFooter).trim();
  return { accent, brandName: clean(name), footer: footer ? footer.slice(0, 300) : null };
}

// Characters the built-in PDF font (Helvetica, WinAnsi) can draw beyond printable ASCII and Latin-1.
const WIN_ANSI_EXTRA = new Set("€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ");

/**
 * Client-supplied text, made safe to print: control and bidirectional-override characters are removed (newlines and
 * tabs are kept), and anything the built-in font can't draw (emoji, CJK, arrows…) becomes "?" rather than junk.
 * No font is ever fetched.
 */
export function clean(text: string | null | undefined): string {
  const stripped = (text ?? "").replace(/[\u0000-\u0008\u000b-\u001f\u007f‪-‮⁦-⁩]/g, "");
  let out = "";
  for (const ch of stripped) {
    const c = ch.codePointAt(0)!;
    out +=
      c === 9 || c === 10 || (c >= 0x20 && c <= 0x7e) || (c >= 0xa0 && c <= 0xff) || WIN_ANSI_EXTRA.has(ch) ? ch : "?";
  }
  return out;
}

/** Long lists stop at `max` rows and say how many weren't shown. */
export const MAX_ROWS = 25;
function capped<T>(items: T[], max = MAX_ROWS, what = "items"): { shown: T[]; more: string | null } {
  return {
    shown: items.slice(0, max),
    more: items.length > max ? `${items.length - max} more ${what} not shown.` : null,
  };
}

export type Section = {
  heading: string;
  paragraphs?: string[];
  bullets?: string[];
  table?: { columns: string[]; rows: string[][] };
  beforeAfter?: { label: string; before: string; after: string }[];
  note?: string;
};

export type ReportModel = {
  kind: "gbp" | "listing";
  title: string;
  theme: Theme;
  clientName: string;
  jobTitle: string;
  date: string;
  score: number | null;
  priorScore: number | null;
  sections: Section[];
};

export const SPOT_CHECK_NOTE =
  "A spot check is one AI tool's answer to one question at one moment. Answers vary by person, place and day, so this is a snapshot, not a ranking and not a forecast.";

const COLOR_WORD: Record<string, string> = { green: "Green", yellow: "Yellow", red: "Red" };
const ENGINE: Record<string, string> = {
  chatgpt: "ChatGPT",
  gemini: "Gemini",
  perplexity: "Perplexity",
  grok: "Grok",
  copilot: "Copilot",
  other: "Other",
};
const KIND: Record<string, string> = {
  gbp_description: "Profile description",
  gbp_post: "Profile post",
  review_reply: "Review reply",
  listing: "Listing",
};

export function longDate(iso: string): string {
  const d = new Date(`${iso.slice(0, 10)}T12:00:00Z`);
  return new Intl.DateTimeFormat("en-US", { dateStyle: "long", timeZone: "UTC" }).format(d);
}

// ---------------------------------------------------------------------------
// Google profile report
// ---------------------------------------------------------------------------
export type GbpReportInput = {
  clientName: string;
  jobTitle: string;
  date: string;
  theme: Theme;
  audit: {
    score: number;
    areas: { key: string; label: string; points: number; max: number; color: string }[];
    fixes: { key: string; color: string; message: string }[];
    snapshot?: {
      client?: { description: string | null } | null;
      competitors?: {
        name: string | null;
        review_count: number | null;
        review_rating: number | null;
        reviews_90d: number | null;
        photo_count: number | null;
      }[];
    };
  };
  prior: { score: number; areas: { key: string; points: number }[] } | null;
  drafts: { kind: string; title: string | null; text: string; postedAt: string | null }[];
  spotChecks: { engine: string; query: string; mentioned: boolean; position: number | null; checkedAt: string }[];
};

const n = (v: number | null | undefined) => (v === null || v === undefined ? "not checked" : String(v));

export function buildGbpReport(i: GbpReportInput): ReportModel {
  const sections: Section[] = [];
  const delta = i.prior ? i.audit.score - i.prior.score : null;
  sections.push({
    heading: "Your profile score",
    paragraphs: [
      `Your Google Business Profile scored ${i.audit.score} out of 100 on ${longDate(i.date)}, using our published checklist of ten areas.`,
      ...(i.prior
        ? [`Last month it scored ${i.prior.score} out of 100, a change of ${delta! > 0 ? "+" : ""}${delta} points.`]
        : []),
    ],
    table: {
      columns: i.prior ? ["Area", "Points", "Status", "Last month"] : ["Area", "Points", "Status"],
      rows: i.audit.areas.map((a) => {
        // An area nobody checked is "Not checked", never a colour that reads as a result.
        const own = i.audit.fixes.filter((f) => f.key.startsWith(`${a.key}.`));
        const unchecked = own.length > 0 && own.every((f) => f.key.endsWith("unchecked"));
        const status =
          unchecked && a.points === 0
            ? "Not checked"
            : (COLOR_WORD[a.color] ?? a.color) +
              (own.some((f) => f.key.endsWith("unchecked")) ? " (partly not checked)" : "");
        const row = [a.label, `${a.points} of ${a.max}`, status];
        if (i.prior) row.push(String(i.prior.areas.find((p) => p.key === a.key)?.points ?? "-"));
        return row;
      }),
    },
  });

  sections.push({
    heading: "What we found",
    paragraphs: i.audit.fixes.length
      ? ["These are the gaps we found, biggest first. Red items matter most."]
      : ["We found no gaps in the areas we checked."],
    bullets: i.audit.fixes.slice(0, 12).map((f) => `${COLOR_WORD[f.color] ?? f.color}: ${clean(f.message)}`),
    note: i.audit.fixes.length > 12 ? `${i.audit.fixes.length - 12} smaller items are not listed here.` : undefined,
  });

  const comps = capped(
    (i.audit.snapshot?.competitors ?? []).filter((c) => c.name),
    MAX_ROWS,
    "competitors",
  );
  if (comps.shown.length) {
    sections.push({
      heading: "Nearby competitors",
      paragraphs: [
        "Facts from their public profiles on the day we checked, for comparison only.",
        ...(comps.more ? [comps.more] : []),
      ],
      table: {
        columns: ["Business", "Reviews", "Rating", "Reviews, last 90 days", "Photos"],
        rows: comps.shown.map((c) => [
          clean(c.name),
          n(c.review_count),
          n(c.review_rating),
          n(c.reviews_90d),
          n(c.photo_count),
        ]),
      },
    });
  }

  const spots = capped(i.spotChecks, MAX_ROWS, "spot checks");
  if (spots.shown.length) {
    sections.push({
      heading: "AI search spot check",
      note: SPOT_CHECK_NOTE,
      paragraphs: spots.more ? [spots.more] : undefined,
      table: {
        columns: ["Tool", "Question asked", "Business mentioned", "Date"],
        rows: spots.shown.map((s) => [
          ENGINE[s.engine] ?? s.engine,
          clean(s.query),
          s.mentioned ? (s.position ? `Yes (listed ${s.position})` : "Yes") : "No",
          longDate(s.checkedAt),
        ]),
      },
    });
  }

  // Slim 3 rule: null = not checked, "" = checked and the profile has none.
  const before = i.audit.snapshot?.client?.description;
  const drafts = capped(i.drafts, MAX_ROWS, "drafts");
  if (drafts.shown.length) {
    sections.push({
      heading: "Before and after",
      paragraphs: drafts.more ? [drafts.more] : undefined,
      beforeAfter: drafts.shown.map((d) => ({
        label: clean(d.title) || KIND[d.kind] || d.kind,
        before:
          d.kind === "gbp_description"
            ? before === null || before === undefined
              ? "(not checked)"
              : clean(before).trim() || "(no description on the profile)"
            : "(new)",
        after: clean(d.text),
      })),
    });
    sections.push({
      heading: "What we copy into Google",
      paragraphs: [
        "Each text below was approved before it was used. We paste it into your profile by hand.",
        ...(drafts.more ? [drafts.more] : []),
      ],
      bullets: drafts.shown.map(
        (d) =>
          `${clean(d.title) || KIND[d.kind] || d.kind}: ${d.postedAt ? `posted on ${longDate(d.postedAt)}` : "approved, ready to post"}`,
      ),
    });
  }

  const reds = i.audit.fixes.filter((f) => f.color === "red").slice(0, 3);
  sections.push({
    heading: "Next steps",
    bullets: [
      ...reds.map((f) => `Fix: ${clean(f.message)}`),
      "Keep the profile current: new photos and a post every week or two.",
      "Reply to every review, good or bad, within a few days.",
      "We'll re-check your profile next month and compare it with this report.",
    ],
  });

  return {
    kind: "gbp",
    title: "Google Business Profile report",
    theme: i.theme,
    clientName: clean(i.clientName),
    jobTitle: clean(i.jobTitle),
    date: i.date,
    score: i.audit.score,
    priorScore: i.prior?.score ?? null,
    sections,
  };
}

// ---------------------------------------------------------------------------
// Listing file report
// ---------------------------------------------------------------------------
export type ListingReportInput = {
  clientName: string;
  jobTitle: string;
  date: string;
  theme: Theme;
  summary: {
    score: number;
    counts: { green: number; yellow: number; red: number };
    items: { title: string; sku: string; score: number; color: string; questions: string[] }[];
  };
  topFindings: { message: string; count: number }[];
  samples: {
    title: string;
    before: { title: string; bullets: string[] };
    after: { title: string; bullets: string[] };
  }[];
  exported: number;
};

export function buildListingReport(i: ListingReportInput): ReportModel {
  const total = i.summary.items.length;
  const questions = i.summary.items.flatMap((it) => it.questions.map((q) => clean(`${q} (${it.sku || it.title})`)));
  const sections: Section[] = [
    {
      heading: "Your listings score",
      paragraphs: [
        `Your ${total} listing${total === 1 ? "" : "s"} averaged ${i.summary.score} out of 100 on ${longDate(i.date)}, using our published checklist (title, bullet points, description, SKU and UPC/GTIN, brand, price).`,
      ],
      table: {
        columns: ["Status", "Listings"],
        rows: [
          ["Green (80 and up)", String(i.summary.counts.green)],
          ["Yellow (50 to 79)", String(i.summary.counts.yellow)],
          ["Red (under 50)", String(i.summary.counts.red)],
        ],
      },
    },
    {
      heading: "What we found",
      bullets: i.topFindings
        .slice(0, 10)
        .map((f) => `${clean(f.message)} (${f.count} listing${f.count === 1 ? "" : "s"})`),
      table: {
        columns: ["Listing", "SKU", "Score"],
        rows: [...i.summary.items]
          .sort((a, b) => a.score - b.score)
          .slice(0, 8)
          .map((it) => [clean(it.title), clean(it.sku), `${it.score} (${COLOR_WORD[it.color] ?? it.color})`]),
      },
      note: "The lowest-scoring listings are shown first.",
    },
  ];
  if (i.samples.length) {
    sections.push({
      heading: "Before and after",
      beforeAfter: i.samples.map((s) => ({
        label: clean(s.title),
        before: clean([s.before.title, ...s.before.bullets.map((b) => `- ${b}`)].join("\n")),
        after: clean([s.after.title, ...s.after.bullets.map((b) => `- ${b}`)].join("\n")),
      })),
    });
  }
  sections.push({
    heading: "Questions for you",
    paragraphs: questions.length
      ? ["We never fill in facts we don't have. Answers to these let us finish the listings."]
      : ["We have everything we need from your file."],
    bullets: questions.slice(0, 30),
    note:
      questions.length > 30 ? `${questions.length - 30} more questions are in a separate questions file.` : undefined,
  });
  sections.push({
    heading: "What we did",
    bullets: [
      `Scored all ${total} listings from your file.`,
      i.exported
        ? `Rewrote and approved ${i.exported} listing${i.exported === 1 ? "" : "s"}, ready in a clean file for upload.`
        : "Approved listings will be delivered in a clean file for upload.",
    ],
  });
  sections.push({
    heading: "Next steps",
    bullets: [
      "Send us the answers to the questions above.",
      "Upload the clean file, or send it back with changes.",
      "We'll re-score the remaining listings once we have your answers.",
    ],
  });
  return {
    kind: "listing",
    title: "Listing review report",
    theme: i.theme,
    clientName: clean(i.clientName),
    jobTitle: clean(i.jobTitle),
    date: i.date,
    score: i.summary.score,
    priorScore: null,
    sections,
  };
}

/** Every string in the report, for checks and tests. */
export function reportText(m: ReportModel): string {
  const parts: string[] = [m.title, m.clientName, m.jobTitle];
  for (const s of m.sections) {
    parts.push(s.heading, ...(s.paragraphs ?? []), ...(s.bullets ?? []), s.note ?? "");
    for (const r of s.table?.rows ?? []) parts.push(...r);
    parts.push(...(s.table?.columns ?? []));
    for (const b of s.beforeAfter ?? []) parts.push(b.label, b.before, b.after);
  }
  return parts.filter(Boolean).join("\n");
}
