import type { AiDraftKind } from "./templates";

// Prompt context comes from ONE job only (BUILD_PLAN §4.8 context minimization). Personal data is stripped, and
// everything from the client or the web goes inside a <job_data> block that the system prompt says is data only.

const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
// Phone numbers as people write them: with separators or brackets ("(817) 555-1234", "817-555-1234",
// "+44 20 7946 0958"), or in international form ("+15551234567"). A bare run of digits is NOT treated as a phone
// number, so UPCs, GTINs and item numbers ("012345678905", "Item 100200300") reach the AI intact.
const PHONE = /(?:\+\d{1,3}[\s.-]?)?(?:\(\d{2,4}\)[\s.-]?|\b\d{2,4}[\s.-])\d{2,4}[\s.-]\d{3,4}\b|\+\d{8,15}\b/g;
// Fields that hold product identifiers: only emails are stripped from these.
const IDENTIFIER_KEY = /^(upc|gtin|ean|isbn|sku|asin|mpn|model.*|part.*|item.*|.*_id)$/i;

export function stripPii(text: string): string {
  return text.replace(EMAIL, "[email removed]").replace(PHONE, "[phone removed]");
}

/** stripPii on every string in a JSON value (keys kept). Identifier fields keep their digits. */
export function stripPiiDeep(value: unknown, key?: string): unknown {
  if (typeof value === "string")
    return key && IDENTIFIER_KEY.test(key) ? value.replace(EMAIL, "[email removed]") : stripPii(value);
  if (Array.isArray(value)) return value.map((v) => stripPiiDeep(v, key));
  if (value && typeof value === "object")
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, stripPiiDeep(v, k)]));
  return value;
}

/** Only the first word of a name, without anything that looks like contact data. */
export function firstNameOnly(name: string | null | undefined): string | null {
  const first = stripPii(name ?? "")
    .trim()
    .split(/\s+/)[0]
    ?.replace(/[^\p{L}'-]/gu, "");
  return first ? first.slice(0, 40) : null;
}

export type JobContextInput = {
  kind: AiDraftKind;
  jobTitle: string;
  jobType: string;
  businessName: string | null;
  item: { title: string; marketplace: string; source_data: unknown } | null;
  findings: string[];
  currentDraft: unknown;
  notes: string;
  review?: { firstName: string | null; text: string };
};

/** The data block for one job. Review replies keep the reviewer's first name; nothing else personal. */
export function buildJobData(c: JobContextInput): Record<string, unknown> {
  const data: Record<string, unknown> = {
    job: { title: c.jobTitle, type: c.jobType },
    business_name: c.businessName,
  };
  if (c.item) data.item = { title: c.item.title, marketplace: c.item.marketplace, facts: c.item.source_data ?? {} };
  if (c.findings.length) data.audit_findings = c.findings.slice(0, 30);
  if (c.currentDraft && typeof c.currentDraft === "object" && Object.keys(c.currentDraft).length)
    data.current_draft = c.currentDraft;
  if (c.notes.trim()) data.notes_from_chris = c.notes.trim().slice(0, 2000);
  const stripped = stripPiiDeep(data) as Record<string, unknown>;
  if (c.kind === "review_reply" && c.review) {
    stripped.review = {
      reviewer_first_name: firstNameOnly(c.review.firstName),
      text: stripPii(c.review.text.trim()).slice(0, 4000),
    };
  }
  return stripped;
}

export type ChatMessage = { role: "system" | "user"; content: string };

/** System prompt + user prompt with the job data in a delimited block that can't be closed from inside. */
export function renderMessages(prompt: { system_prompt: string; user_prompt: string }, data: unknown): ChatMessage[] {
  const json = JSON.stringify(data, null, 2).replace(/<\/?job_data>/gi, (m) => m.replace("<", "&lt;"));
  return [
    { role: "system", content: prompt.system_prompt },
    { role: "user", content: `${prompt.user_prompt}\n\n<job_data>\n${json}\n</job_data>` },
  ];
}
