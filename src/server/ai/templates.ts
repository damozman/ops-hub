import { z } from "zod";
import type { Json } from "@/types/db";

// What each saved prompt must return. The JSON schema goes to the model (structured output); the Zod schema
// checks the answer before it becomes a draft version. Unknown facts go to `questions`, never into the text.

const questions = z.array(z.string().trim().min(1).max(300)).max(10).default([]);

const textOutput = z.object({ body: z.string().trim().min(1).max(3000), questions });
const listingOutput = z.object({
  title: z.string().trim().min(1).max(250),
  bullets: z.array(z.string().trim().min(1).max(500)).min(1).max(10),
  description: z.string().trim().max(4000).default(""),
  questions,
});

export const AI_DRAFT_KINDS = ["gbp_description", "gbp_post", "review_reply", "listing"] as const;
export type AiDraftKind = (typeof AI_DRAFT_KINDS)[number];

export function isAiDraftKind(kind: string): kind is AiDraftKind {
  return (AI_DRAFT_KINDS as readonly string[]).includes(kind);
}

export function outputSchema(kind: AiDraftKind) {
  return kind === "listing" ? listingOutput : textOutput;
}

/** JSON schema for the model's structured output. */
export function outputJsonSchema(kind: AiDraftKind): Record<string, unknown> {
  return z.toJSONSchema(outputSchema(kind), { io: "input" }) as Record<string, unknown>;
}

export type ParsedOutput = { content: Record<string, Json>; questions: string[] };

/**
 * Parses the model's raw text into draft content (the same shape the draft editor writes) plus questions.
 * Returns null when the answer isn't JSON of the right shape.
 */
export function parseAiOutput(kind: AiDraftKind, raw: string): ParsedOutput | null {
  let value: unknown;
  try {
    value = JSON.parse(raw.trim().replace(/^```(?:json)?\s*|\s*```$/g, ""));
  } catch {
    return null;
  }
  const parsed = outputSchema(kind).safeParse(value);
  if (!parsed.success) return null;
  if (kind === "listing") {
    const o = parsed.data as z.infer<typeof listingOutput>;
    const content: Record<string, Json> = { title: o.title, bullets: o.bullets };
    if (o.description) content.description = o.description;
    return { content, questions: o.questions };
  }
  const o = parsed.data as z.infer<typeof textOutput>;
  return { content: { body: o.body }, questions: o.questions };
}
