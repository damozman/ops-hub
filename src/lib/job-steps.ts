// The four steps people see, mapped onto the nine database stages (docs/SLIM_PLAN.md, Slice 1).
// The stages, gates G1-G6 and transition_job are unchanged; this is only how a job is shown.
//
//   Intake  = intake
//   Draft   = audit, drafts
//   Review  = review
//   Deliver = approved (the delivery work happens here), then delivered / upkeep (done)

export const STEPS = [
  { key: "intake", label: "Intake" },
  { key: "draft", label: "Draft" },
  { key: "review", label: "Review" },
  { key: "deliver", label: "Deliver" },
] as const;

export type StepKey = (typeof STEPS)[number]["key"];

const STEP_OF: Record<string, StepKey> = {
  intake: "intake",
  audit: "draft",
  drafts: "draft",
  review: "review",
  approved: "deliver",
  delivered: "deliver",
  upkeep: "deliver",
  closed: "deliver",
  cancelled: "deliver",
};

export function stepOf(stage: string): StepKey {
  return STEP_OF[stage] ?? "intake";
}

/** True once the job has finished the four steps (or was closed or cancelled). */
export function isFinished(stage: string): boolean {
  return ["delivered", "upkeep", "closed", "cancelled"].includes(stage);
}

/** One short label for lists and badges, e.g. "Draft" or "Delivered". */
export function stepLabel(stage: string): string {
  switch (stage) {
    case "delivered":
      return "Delivered";
    case "upkeep":
      return "Delivered (upkeep)";
    case "closed":
      return "Closed";
    case "cancelled":
      return "Cancelled";
    default:
      return STEPS.find((s) => s.key === stepOf(stage))!.label;
  }
}

/** Plain name for the job type. The data model keeps offer A|B. */
export function jobTypeLabel(offer: string): string {
  if (offer === "B") return "Google profile job";
  if (offer === "A") return "Listing file job";
  return "Job";
}

/** "Gate G3 failed (drafts → review): Draft "x" ..." becomes "Not ready yet: Draft "x" ...". */
export function plainGateError(message: string): string {
  return message.replace(/^Gate G\d failed \([^)]*\):\s*/, "Not ready yet: ").replace(/^Gate G\d failed:\s*/, "");
}

export const CHECK_COLORS = {
  blocker: { word: "Red", hint: "must be fixed" },
  warning: { word: "Yellow", hint: "needs a reason to dismiss" },
  info: { word: "Green", hint: "no action" },
} as const;
