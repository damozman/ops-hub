// Listing CSV import, score and export (docs/SLIM_PLAN.md, Slice 4). Pure and unit-tested (tests/unit/listings.test.ts).
// No guessing: a missing fact never gets filled in; it becomes a question for the client.

export const LISTING_RUBRIC = "listing-v1";

export type ListingMapping = {
  sku: string;
  gtin: string;
  title: string;
  brand: string;
  price: string;
  description: string;
  bullets: string[];
  specs: string[];
};

/** What one CSV row becomes: job_items.source_data. Every cell is kept as text. */
export type ListingSource = {
  title: string;
  description: string;
  bullets: string[];
  brand: string;
  price: string;
  sku: string;
  gtin: string;
  specs: Record<string, string>;
  /** Spec column names in the file's order (jsonb doesn't keep key order). */
  specOrder: string[];
  row: number;
};

const norm = (h: string) =>
  h
    .trim()
    .toLowerCase()
    .replace(/[_\s]+/g, " ");
const PATTERNS: Record<Exclude<keyof ListingMapping, "bullets" | "specs">, RegExp> = {
  sku: /^(variant sku|sku|seller sku|item sku|item number|item no|product id|part number)$/,
  gtin: /^(variant barcode|barcode|upc|gtin|ean|upc code|gtin 14)$/,
  title: /^(title|product name|item name|name|product title)$/,
  brand: /^(vendor|brand|brand name|manufacturer)$/,
  price: /^(variant price|price|list price|standard price|retail price|sale price)$/,
  description: /^(body \(html\)|body html|description|product description|long description)$/,
};
const BULLET = /(bullet|feature|key point|highlight)/;
// Shopify bookkeeping columns that aren't product facts.
const NOT_A_SPEC =
  /^(handle|published|status|tags|type|product category|seo .*|image .*|gift card|variant inventory.*|variant fulfillment service|variant requires shipping|variant taxable|variant grams|variant compare at price|option\d (name|value)|google shopping.*|cost per item|variant image|variant weight unit|variant tax code)$/;

export function guessListingMapping(headers: string[]): ListingMapping {
  const m: ListingMapping = {
    sku: "",
    gtin: "",
    title: "",
    brand: "",
    price: "",
    description: "",
    bullets: [],
    specs: [],
  };
  const used = new Set<string>();
  for (const key of Object.keys(PATTERNS) as (keyof typeof PATTERNS)[]) {
    const hit = headers.find((h) => !used.has(h) && PATTERNS[key].test(norm(h)));
    if (hit) {
      m[key] = hit;
      used.add(hit);
    }
  }
  m.bullets = headers.filter((h) => !used.has(h) && BULLET.test(norm(h))).slice(0, 10);
  m.bullets.forEach((h) => used.add(h));
  m.specs = headers.filter((h) => !used.has(h) && h.trim() && !NOT_A_SPEC.test(norm(h)));
  return m;
}

/** Plain text from a description that may contain HTML (Shopify's Body (HTML)). */
export function stripHtml(s: string): string {
  return s
    .replace(/<(br|\/p|\/li|\/div)\s*\/?>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n+/g, "\n")
    .trim();
}

/** Rows (header first) into listing sources. Rows with neither a title nor a SKU are skipped (e.g. Shopify image rows). */
export function rowsToListings(rows: string[][], mapping: ListingMapping): ListingSource[] {
  const headers = rows[0].map((h) => h.trim());
  const idx = (h: string) => (h ? headers.indexOf(h) : -1);
  const cell = (r: string[], h: string) => {
    const i = idx(h);
    return i >= 0 ? (r[i] ?? "").trim() : "";
  };
  const out: ListingSource[] = [];
  rows.slice(1).forEach((r, n) => {
    const title = cell(r, mapping.title);
    const sku = cell(r, mapping.sku);
    if (!title && !sku) return;
    out.push({
      title,
      description: stripHtml(cell(r, mapping.description)),
      bullets: mapping.bullets.map((h) => cell(r, h)).filter(Boolean),
      brand: cell(r, mapping.brand),
      price: cell(r, mapping.price),
      sku,
      gtin: cell(r, mapping.gtin).replace(/[\s-]/g, ""),
      specs: Object.fromEntries(mapping.specs.filter((h) => idx(h) >= 0).map((h) => [h, cell(r, h)])),
      specOrder: mapping.specs.filter((h) => idx(h) >= 0),
      row: n + 2, // spreadsheet row number (header is row 1)
    });
  });
  return out;
}

/** GTIN-8/12/13/14 (UPC, EAN) with a valid check digit. */
export function validGtin(code: string): boolean {
  if (!/^(\d{8}|\d{12}|\d{13}|\d{14})$/.test(code)) return false;
  const digits = code.split("").map(Number);
  const check = digits.pop()!;
  const sum = digits.reverse().reduce((s, d, i) => s + d * (i % 2 === 0 ? 3 : 1), 0);
  return (10 - (sum % 10)) % 10 === check;
}

export type Color = "green" | "yellow" | "red";
export type ListingFinding = { key: string; area: string; color: Color; message: string; lost: number };
export type ListingScore = {
  score: number;
  color: Color;
  parts: { key: string; label: string; points: number; max: number }[];
  findings: ListingFinding[];
  questions: string[];
};

const colorFor = (score: number): Color => (score >= 80 ? "green" : score >= 50 ? "yellow" : "red");

/** Score one listing 0-100 from its source facts (rubric listing-v1). Missing facts become questions, not guesses. */
export function scoreListing(s: ListingSource): ListingScore {
  const name = s.title || s.sku || `row ${s.row}`;
  const findings: ListingFinding[] = [];
  const questions: string[] = [];
  const f = (area: string, code: string, color: Color, lost: number, message: string) =>
    findings.push({ key: `${area}.${code}`, area, color, lost, message });
  const pts = { title: 0, bullets: 0, description: 0, ids: 0, brand: 0, price: 0 };

  // Title (25): present 10, 30-200 characters 10, includes the brand 5.
  if (!s.title) {
    f("title", "missing", "red", 25, "No title.");
    questions.push(`What is the product name for SKU ${s.sku || "(none)"}?`);
  } else {
    pts.title += 10;
    if (s.title.length > 200) f("title", "too_long", "yellow", 10, `Title is ${s.title.length} characters (over 200).`);
    else if (s.title.length < 30) f("title", "short", "yellow", 10, `Title is short (${s.title.length} characters).`);
    else pts.title += 10;
    if (s.brand && s.title.toLowerCase().includes(s.brand.toLowerCase())) pts.title += 5;
    else if (s.brand) f("title", "no_brand", "yellow", 5, "Title doesn't include the brand.");
    else f("title", "brand_unknown", "yellow", 5, "Can't check the title for the brand (no brand in the file).");
  }

  // Bullets (20).
  const b = s.bullets.length;
  pts.bullets = b >= 5 ? 20 : b >= 3 ? 12 : b >= 1 ? 6 : 0;
  if (b < 5)
    f(
      "bullets",
      b === 0 ? "none" : "few",
      b === 0 ? "red" : "yellow",
      20 - pts.bullets,
      b === 0 ? "No bullet points." : `Only ${b} bullet point${b === 1 ? "" : "s"}.`,
    );
  if (b < 3) questions.push(`What are 3 to 5 key features of ${name}?`);

  // Description (20).
  if (!s.description) {
    f("description", "missing", "red", 20, "No description.");
    questions.push(`Can you describe ${name} in a few sentences (what it is, what it's made of, who it's for)?`);
  } else if (s.description.length < 150) {
    pts.description = 10;
    f("description", "short", "yellow", 10, `Description is short (${s.description.length} characters).`);
  } else pts.description = 20;

  // Identifiers (15): SKU 5, valid GTIN/UPC 10.
  if (s.sku) pts.ids += 5;
  else {
    f("ids", "no_sku", "yellow", 5, "No SKU.");
    questions.push(`What SKU do you use for ${name}?`);
  }
  if (!s.gtin) {
    f("ids", "no_gtin", "yellow", 10, "No UPC/GTIN.");
    questions.push(`What is the UPC/GTIN for ${name}?`);
  } else if (!validGtin(s.gtin)) {
    f("ids", "bad_gtin", "red", 10, `UPC/GTIN "${s.gtin}" isn't valid (wrong length or check digit).`);
    questions.push(`Please confirm the UPC/GTIN for ${name}: "${s.gtin}" doesn't check out.`);
  } else pts.ids += 10;

  // Brand (10).
  if (s.brand) pts.brand = 10;
  else {
    f("brand", "missing", "red", 10, "No brand.");
    questions.push(`What brand is ${name} sold under?`);
  }

  // Price (10).
  const price = Number(s.price.replace(/[$,\s]/g, ""));
  if (!s.price) {
    f("price", "missing", "red", 10, "No price.");
    questions.push(`What is the price of ${name}?`);
  } else if (!Number.isFinite(price) || price <= 0) {
    f("price", "invalid", "red", 10, `Price "${s.price}" isn't a number above zero.`);
    questions.push(`Please confirm the price of ${name}: "${s.price}".`);
  } else pts.price = 10;

  // Specs: no points, but every blank mapped spec is a question (never a guess).
  for (const [spec, value] of Object.entries(s.specs)) if (!value) questions.push(`What is the ${spec} of ${name}?`);

  const score = pts.title + pts.bullets + pts.description + pts.ids + pts.brand + pts.price;
  return {
    score,
    color: colorFor(score),
    parts: [
      { key: "title", label: "Title", points: pts.title, max: 25 },
      { key: "bullets", label: "Bullet points", points: pts.bullets, max: 20 },
      { key: "description", label: "Description", points: pts.description, max: 20 },
      { key: "ids", label: "SKU and UPC/GTIN", points: pts.ids, max: 15 },
      { key: "brand", label: "Brand", points: pts.brand, max: 10 },
      { key: "price", label: "Price", points: pts.price, max: 10 },
    ],
    findings: findings.sort((a, b) => b.lost - a.lost),
    questions,
  };
}

/** The job's score: the average of its listings, rounded. */
export function jobListingScore(scores: number[]): number {
  return scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : 0;
}

// ---------------------------------------------------------------------------
// CSV export
// ---------------------------------------------------------------------------
/**
 * One CSV cell. Cells that a spreadsheet would run as a formula (starting with = + - @, or a tab/CR that can hide one)
 * get a leading apostrophe (BUILD_PLAN §5.9). Quotes, commas and line breaks are quoted per RFC 4180.
 */
export function csvCell(value: string): string {
  let v = value ?? "";
  if (/^[=+\-@\t\r]/.test(v)) v = `'${v}`;
  return /[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

export function toCsv(rows: string[][]): string {
  return rows.map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

export type ExportItem = {
  source: ListingSource;
  /** Approved draft content (title, bullets, description) when there is one. */
  approved: { title?: string; bullets?: string[]; description?: string } | null;
};

/** The clean export: approved text where approved, the client's own facts for everything else. */
export function exportRows(items: ExportItem[], maxBullets?: number): string[][] {
  // As many bullet columns as the longest listing needs (at least 5), so no client bullet is dropped.
  const nB = maxBullets ?? Math.max(5, ...items.map((i) => (i.approved?.bullets ?? i.source.bullets).length));
  // Spec columns in the client's own file order.
  const specNames = [
    ...new Set(items.flatMap((i) => (i.source.specOrder.length ? i.source.specOrder : Object.keys(i.source.specs)))),
  ];
  const header = ["SKU", "UPC/GTIN", "Title", "Brand", "Price"]
    .concat(Array.from({ length: nB }, (_, i) => `Bullet ${i + 1}`))
    .concat(["Description"], specNames);
  const body = items.map(({ source: s, approved: a }) => {
    const bullets = a?.bullets ?? s.bullets;
    return [s.sku, s.gtin, a?.title ?? s.title, s.brand, s.price]
      .concat(Array.from({ length: nB }, (_, i) => bullets[i] ?? ""))
      .concat(
        [a?.description ?? s.description],
        specNames.map((n) => s.specs[n] ?? ""),
      );
  });
  return [header, ...body];
}

// ---------------------------------------------------------------------------
// Column roles in the mapping form, and older items
// ---------------------------------------------------------------------------
export const COLUMN_ROLES = [
  ["", "Ignore"],
  ["sku", "SKU"],
  ["gtin", "UPC/GTIN"],
  ["title", "Title"],
  ["brand", "Brand"],
  ["price", "Price"],
  ["description", "Description"],
  ["bullet", "Bullet point"],
  ["spec", "Spec (fact to keep)"],
] as const;
export type ColumnRole = (typeof COLUMN_ROLES)[number][0];

export function roleOf(m: ListingMapping, header: string): ColumnRole {
  for (const k of ["sku", "gtin", "title", "brand", "price", "description"] as const) if (m[k] === header) return k;
  if (m.bullets.includes(header)) return "bullet";
  if (m.specs.includes(header)) return "spec";
  return "";
}

/** Builds a mapping from one role per column (headers in file order). The first column wins for single fields. */
export function mappingFromRoles(headers: string[], roles: string[]): ListingMapping {
  const m: ListingMapping = {
    sku: "",
    gtin: "",
    title: "",
    brand: "",
    price: "",
    description: "",
    bullets: [],
    specs: [],
  };
  headers.forEach((h, i) => {
    const r = roles[i];
    if (r === "bullet") m.bullets.push(h);
    else if (r === "spec") m.specs.push(h);
    else if (r === "sku" || r === "gtin" || r === "title" || r === "brand" || r === "price" || r === "description")
      m[r] ||= h;
  });
  m.bullets = m.bullets.slice(0, 10);
  return m;
}

/** A listing item's facts. Items added before Slim 4 kept free-form source data: their other keys count as specs. */
export function asListingSource(data: unknown, fallbackTitle: string, ref: string | null): ListingSource {
  const d = (data && typeof data === "object" ? data : {}) as Record<string, unknown>;
  const s = (v: unknown) => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");
  if (d.specs && typeof d.specs === "object" && Array.isArray(d.bullets)) {
    return {
      title: s(d.title),
      description: s(d.description),
      bullets: (d.bullets as unknown[]).map(s).filter(Boolean),
      brand: s(d.brand),
      price: s(d.price),
      sku: s(d.sku),
      gtin: s(d.gtin),
      specs: Object.fromEntries(Object.entries(d.specs as Record<string, unknown>).map(([k, v]) => [k, s(v)])),
      specOrder: Array.isArray(d.specOrder)
        ? (d.specOrder as unknown[]).filter((x): x is string => typeof x === "string")
        : Object.keys(d.specs as object),
      row: typeof d.row === "number" ? d.row : 0,
    };
  }
  const known = new Set(["title", "description", "bullets", "brand", "price", "sku", "gtin", "upc"]);
  return {
    title: s(d.title) || fallbackTitle,
    description: s(d.description),
    bullets: Array.isArray(d.bullets) ? (d.bullets as unknown[]).map(s).filter(Boolean) : [],
    brand: s(d.brand),
    price: s(d.price),
    sku: s(d.sku) || ref || "",
    gtin: s(d.gtin) || s(d.upc),
    specs: Object.fromEntries(
      Object.entries(d)
        .filter(([k]) => !known.has(k))
        .map(([k, v]) => [k, s(v)]),
    ),
    specOrder: Object.keys(d).filter((k) => !known.has(k)),
    row: 0,
  };
}

/** Refuses header rows the mapping can't handle safely. Null when the headers are fine. */
export function headerProblem(headers: string[]): string | null {
  if (headers.length > 200) return "The file has more than 200 columns.";
  if (headers.some((h) => h.length > 200)) return "A column name is longer than 200 characters.";
  // Blank names don't count: Excel often saves empty trailing columns ("Title,SKU,,").
  const named = headers.map((h) => h.trim().toLowerCase()).filter((h) => h !== "");
  if (new Set(named).size < named.length) return "Column names must be unique.";
  return null;
}

/** Plain labels for each listing finding type, for summaries that count findings across listings. */
export const LISTING_FINDING_LABELS: Record<string, string> = {
  "title.missing": "No title",
  "title.too_long": "Title over 200 characters",
  "title.short": "Title under 30 characters",
  "title.no_brand": "Title doesn't include the brand",
  "title.brand_unknown": "No brand to check the title against",
  "bullets.none": "No bullet points",
  "bullets.few": "Fewer than 5 bullet points",
  "description.missing": "No description",
  "description.short": "Description under 150 characters",
  "ids.no_sku": "No SKU",
  "ids.no_gtin": "No UPC/GTIN",
  "ids.bad_gtin": "UPC/GTIN fails its check digit",
  "brand.missing": "No brand",
  "price.missing": "No price",
  "price.invalid": "Price isn't a number above zero",
};
