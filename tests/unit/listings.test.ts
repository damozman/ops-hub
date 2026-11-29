import { describe, expect, it } from "vitest";
import { parseCsv } from "@/lib/csv";
import {
  csvCell,
  exportRows,
  guessListingMapping,
  headerProblem,
  jobListingScore,
  rowsToListings,
  scoreListing,
  stripHtml,
  toCsv,
  validGtin,
  type ListingSource,
} from "@/lib/listings";

// Slim 4: listing import, score and export. All products are invented.
const SHOPIFY = [
  "Handle,Title,Body (HTML),Vendor,Type,Tags,Published,Option1 Name,Option1 Value,Variant SKU,Variant Price,Variant Barcode,Image Src,Wax,Burn Time (hours),Size (oz)",
  'wildflower,Texas Wildflower Soy Candle 8 oz,"<p>Hand-poured soy candle with a cotton wick.</p><ul><li>Made in Fort Worth</li></ul>",Bluebonnet Candle Co,Candle,home,TRUE,Size,8 oz,BB-001,18.00,036000291452,https://example.test/a.png,soy,45,8',
  ",,,,,,,,,,,,https://example.test/b.png,,,",
  "cedar,Cedar Sage,,,,,,,,BB-002,abc,036000291453,,soy,,12",
].join("\n");

describe("column mapping", () => {
  it("guesses a Shopify product export", () => {
    const m = guessListingMapping(parseCsv(SHOPIFY)[0]);
    expect(m).toEqual({
      sku: "Variant SKU",
      gtin: "Variant Barcode",
      title: "Title",
      brand: "Vendor",
      price: "Variant Price",
      description: "Body (HTML)",
      bullets: [],
      specs: ["Wax", "Burn Time (hours)", "Size (oz)"],
    });
  });
  it("guesses a generic layout with bullet columns", () => {
    const m = guessListingMapping([
      "Item Number",
      "Product Name",
      "Brand",
      "Price",
      "Description",
      "Bullet 1",
      "Bullet 2",
      "Color",
    ]);
    expect(m).toMatchObject({
      sku: "Item Number",
      title: "Product Name",
      bullets: ["Bullet 1", "Bullet 2"],
      specs: ["Color"],
    });
  });
});

describe("rows to listings", () => {
  const rows = parseCsv(SHOPIFY);
  const items = rowsToListings(rows, guessListingMapping(rows[0]));
  it("skips rows without a title or SKU (Shopify image rows) and keeps every cell as text", () => {
    expect(items.map((i) => i.row)).toEqual([2, 4]);
    expect(items[0]).toEqual({
      title: "Texas Wildflower Soy Candle 8 oz",
      description: "Hand-poured soy candle with a cotton wick.\nMade in Fort Worth",
      bullets: [],
      brand: "Bluebonnet Candle Co",
      price: "18.00",
      sku: "BB-001",
      gtin: "036000291452",
      specs: { Wax: "soy", "Burn Time (hours)": "45", "Size (oz)": "8" },
      specOrder: ["Wax", "Burn Time (hours)", "Size (oz)"],
      row: 2,
    });
  });
  it("strips HTML from descriptions", () => {
    expect(stripHtml("<p>A &amp; B</p><br/>C&nbsp;D")).toBe("A & B\nC D");
  });
});

describe("GTIN check digits", () => {
  it("accepts valid UPC-A, EAN-13, GTIN-14 and GTIN-8", () => {
    expect(["036000291452", "4006381333931", "00036000291452", "96385074"].map(validGtin)).toEqual([
      true,
      true,
      true,
      true,
    ]);
  });
  it("rejects wrong check digits and lengths", () => {
    expect(["036000291453", "12345", "03600029145A"].map(validGtin)).toEqual([false, false, false]);
  });
});

describe("listing score (listing-v1)", () => {
  const full: ListingSource = {
    title: "Bluebonnet Texas Wildflower Soy Candle, 8 oz, 45 Hour Burn",
    description: "x".repeat(200),
    bullets: ["a", "b", "c", "d", "e"],
    brand: "Bluebonnet",
    price: "$18.00",
    sku: "BB-001",
    gtin: "036000291452",
    specs: { Wax: "soy" },
    specOrder: ["Wax"],
    row: 2,
  };
  it("a complete listing scores 100, green, no questions", () => {
    expect(scoreListing(full)).toMatchObject({ score: 100, color: "green", findings: [], questions: [] });
  });
  it("scores the Shopify fixture rows exactly", () => {
    const rows = parseCsv(SHOPIFY);
    const [a, b] = rowsToListings(rows, guessListingMapping(rows[0])).map(scoreListing);
    // Row 2: title 10 + 10 (32 chars) + 0 (no "Bluebonnet Candle Co" in title) = 20; bullets 0; description 10 (short);
    // ids 5 + 10; brand 10; price 10 -> 65, yellow.
    expect(a.score).toBe(65);
    expect(a.color).toBe("yellow");
    // Row 4: title 10 + 0 (short) + 0 (brand unknown); bullets 0; description 0; ids 5 + 0 (bad check digit);
    // brand 0; price 0 ("abc") -> 15, red.
    expect(b.score).toBe(15);
    expect(b.color).toBe("red");
    expect(b.questions).toEqual([
      "What are 3 to 5 key features of Cedar Sage?",
      "Can you describe Cedar Sage in a few sentences (what it is, what it's made of, who it's for)?",
      'Please confirm the UPC/GTIN for Cedar Sage: "036000291453" doesn\'t check out.',
      "What brand is Cedar Sage sold under?",
      'Please confirm the price of Cedar Sage: "abc".',
      "What is the Burn Time (hours) of Cedar Sage?",
    ]);
    expect(jobListingScore([a.score, b.score])).toBe(40);
  });
  it("never fills a blank spec: it becomes a question", () => {
    const s = scoreListing({ ...full, specs: { Wax: "soy", "Wick type": "" } });
    expect(s.score).toBe(100);
    expect(s.questions).toEqual([`What is the Wick type of ${full.title}?`]);
  });
});

describe("CSV export", () => {
  it("keeps the file's spec column order even when the stored keys come back reordered (jsonb)", () => {
    const s: ListingSource = {
      title: "T",
      description: "",
      bullets: [],
      brand: "",
      price: "",
      sku: "S",
      gtin: "",
      specs: { "Size (oz)": "8", Wax: "soy", "Burn Time (hours)": "45" },
      specOrder: ["Wax", "Burn Time (hours)", "Size (oz)"],
      row: 2,
    };
    expect(exportRows([{ source: s, approved: null }], 1)[0].slice(-3)).toEqual([
      "Wax",
      "Burn Time (hours)",
      "Size (oz)",
    ]);
  });
  it("escapes formula injection and quotes per RFC 4180", () => {
    expect(["=SUM(A1)", "+1", "-2", "@cmd", "\tx", "plain", 'say "hi"', "a,b"].map(csvCell)).toEqual([
      "'=SUM(A1)",
      "'+1",
      "'-2",
      "'@cmd",
      "'\tx",
      "plain",
      '"say ""hi"""',
      '"a,b"',
    ]);
  });
  it("uses approved text where approved and the client's facts otherwise", () => {
    const s: ListingSource = {
      title: "Old title",
      description: "Old",
      bullets: ["old"],
      brand: "Bluebonnet",
      price: "18",
      sku: "=BB-1",
      gtin: "036000291452",
      specs: { Wax: "soy" },
      specOrder: ["Wax"],
      row: 2,
    };
    const rows = exportRows(
      [{ source: s, approved: { title: "New title", bullets: ["n1", "n2"], description: "New" } }],
      3,
    );
    expect(rows).toEqual([
      ["SKU", "UPC/GTIN", "Title", "Brand", "Price", "Bullet 1", "Bullet 2", "Bullet 3", "Description", "Wax"],
      ["=BB-1", "036000291452", "New title", "Bluebonnet", "18", "n1", "n2", "", "New", "soy"],
    ]);
    expect(toCsv(rows).split("\r\n")[1].startsWith("'=BB-1,036000291452,New title")).toBe(true);
  });
});

// Jack's review of PR #10.
describe("review fixes", () => {
  const base: ListingSource = {
    title: "Lantern",
    description: "",
    bullets: ["b1", "b2", "b3", "b4", "b5", "b6", "b7"],
    brand: "",
    price: "",
    sku: "L-1",
    gtin: "",
    specs: {},
    specOrder: [],
    row: 2,
  };

  it("B2: the export keeps every bullet (7 bullets -> 7 columns)", () => {
    const [header, row] = exportRows([{ source: base, approved: null }]);
    expect(header).toContain("Bullet 7");
    expect(header).not.toContain("Bullet 8");
    expect(row[header.indexOf("Bullet 7")]).toBe("b7");
  });

  it("B2: at least 5 bullet columns, sized by approved bullets when present", () => {
    const short = exportRows([{ source: { ...base, bullets: ["x"] }, approved: null }])[0];
    expect(short.filter((h) => h.startsWith("Bullet "))).toHaveLength(5);
    const approved = exportRows([
      { source: { ...base, bullets: [] }, approved: { bullets: ["a", "b", "c", "d", "e", "f"] } },
    ])[0];
    expect(approved).toContain("Bullet 6");
  });

  it("N1: the row cap also applies without a trailing newline", () => {
    expect(() => parseCsv("a\n1\n2", 2)).toThrow();
    expect(parseCsv("a\n1\n", 2)).toEqual([["a"], ["1"]]);
  });

  it("N3: header rows must be unique, at most 200 columns, names at most 200 characters", () => {
    expect(headerProblem(["Title", "SKU"])).toBeNull();
    expect(headerProblem(["Title", "title "])).toBe("Column names must be unique.");
    expect(headerProblem(["Title", "SKU", "", ""])).toBeNull(); // Excel's empty trailing columns
    expect(headerProblem(Array.from({ length: 201 }, (_, i) => `c${i}`))).toBe("The file has more than 200 columns.");
    expect(headerProblem(["x".repeat(201)])).toBe("A column name is longer than 200 characters.");
  });
});
