import { STEPS, isFinished, stepOf } from "@/lib/job-steps";
import { cn } from "@/lib/utils";

/** Intake → Draft → Review → Deliver, with the current step highlighted. */
export function StepHeader({ stage }: { stage: string }) {
  const current = STEPS.findIndex((s) => s.key === stepOf(stage));
  const finished = isFinished(stage);
  return (
    <ol className="flex flex-wrap items-center gap-2 text-sm" data-testid="job-steps" aria-label="Job steps">
      {STEPS.map((s, i) => {
        const done = finished || i < current;
        const here = !finished && i === current;
        return (
          <li key={s.key} className="flex items-center gap-2">
            {i > 0 && <span aria-hidden className="h-px w-6 bg-border" />}
            <span
              aria-current={here ? "step" : undefined}
              className={cn(
                "rounded-full border px-3 py-1",
                here && "border-primary bg-primary font-medium text-primary-foreground",
                done && "border-border bg-muted text-muted-foreground",
                !here && !done && "border-border",
              )}
            >
              <span aria-hidden>{done ? "✓ " : `${i + 1}. `}</span>
              {s.label}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
