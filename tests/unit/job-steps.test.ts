import { describe, expect, it } from "vitest";
import { isFinished, jobTypeLabel, plainGateError, stepLabel, stepOf, STEPS } from "@/lib/job-steps";

describe("job steps (Slim 1)", () => {
  it("shows exactly four steps", () => {
    expect(STEPS.map((s) => s.label)).toEqual(["Intake", "Draft", "Review", "Deliver"]);
  });

  it("maps every database stage to a step without renaming the stages", () => {
    expect(
      Object.fromEntries(
        ["intake", "audit", "drafts", "review", "approved", "delivered", "upkeep", "closed", "cancelled"].map((s) => [
          s,
          stepOf(s),
        ]),
      ),
    ).toEqual({
      intake: "intake",
      audit: "draft",
      drafts: "draft",
      review: "review",
      approved: "deliver",
      delivered: "deliver",
      upkeep: "deliver",
      closed: "deliver",
      cancelled: "deliver",
    });
  });

  it("labels finished jobs plainly", () => {
    expect(stepLabel("audit")).toBe("Draft");
    expect(stepLabel("approved")).toBe("Deliver");
    expect(stepLabel("delivered")).toBe("Delivered");
    expect(stepLabel("cancelled")).toBe("Cancelled");
    expect(isFinished("approved")).toBe(false);
    expect(isFinished("upkeep")).toBe(true);
  });

  it("names job types in plain words, keeping offer A|B in the data", () => {
    expect(jobTypeLabel("B")).toBe("Google profile job");
    expect(jobTypeLabel("A")).toBe("Listing file job");
  });

  it("turns gate errors into plain language", () => {
    expect(plainGateError('Gate G3 failed (drafts → review): Draft "Bio" has red checks to fix.')).toBe(
      'Not ready yet: Draft "Bio" has red checks to fix.',
    );
    expect(plainGateError("Gate G6 failed: only the owner can override it.")).toBe("only the owner can override it.");
    expect(plainGateError("Something else")).toBe("Something else");
  });
});
