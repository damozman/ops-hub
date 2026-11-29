import Link from "next/link";
import type { aiTasksForJob, listPrompts } from "@/server/ai/queries";
import { when } from "@/server/crm/context";
import { ActionForm } from "@/components/action-form";
import { AutoRefresh } from "@/components/auto-refresh";
import { Badge, Card, CardDescription, CardTitle } from "@/components/ui/card";
import { Input, Label, Select } from "@/components/ui/input";
import { cancelAiTask, draftWithAi } from "../ai-actions";

export type AiPanelData = {
  prompts: Awaited<ReturnType<typeof listPrompts>>;
  tasks: Awaited<ReturnType<typeof aiTasksForJob>>;
  workerConnected: boolean;
  useLocalAi: boolean;
  cloudFallback: boolean;
  localOnly: boolean;
};

const TASK_STATE: Record<string, string> = {
  queued: "Waiting for your local AI",
  claimed: "AI is writing",
  done: "Draft written",
  failed: "Failed",
  cancelled: "Cancelled",
};

/** Plain status line: where the next AI draft would run, or why it can't. */
export function aiAvailability(ai: AiPanelData): { ok: boolean; text: string } {
  if (ai.useLocalAi && ai.workerConnected) return { ok: true, text: "Local AI is connected." };
  const why = !ai.useLocalAi ? "Local AI is turned off." : "Local AI is not connected.";
  if (ai.localOnly) return { ok: false, text: `${why} This client is local only, so cloud AI is never used.` };
  if (ai.cloudFallback)
    return { ok: true, text: `${why} Cloud fallback is on, so the draft would be written in the cloud.` };
  return { ok: false, text: `${why} Start the worker on your PC (see Settings → AI).` };
}

/** "Draft with AI" on the Draft step: pick a saved prompt, add notes, queue it. */
export function AiDraftCard({
  ai,
  slug,
  jobId,
  offer,
  items,
  canWrite,
}: {
  ai: AiPanelData;
  slug: string;
  jobId: string;
  offer: string;
  items: { id: string; title: string; kind: string }[];
  canWrite: boolean;
}) {
  const live = ai.tasks.some((t) => t.status === "queued" || t.status === "claimed");
  const avail = aiAvailability(ai);
  const prompts = ai.prompts.filter(
    (p) => p.latest && (offer === "A" ? p.draft_kind === "listing" : p.draft_kind !== "listing"),
  );
  return (
    <Card data-testid="ai-card">
      <AutoRefresh active={live} />
      <CardTitle>Draft with AI</CardTitle>
      <CardDescription className="mb-3 mt-1">
        The AI only sees this job. It won&apos;t guess missing facts: it lists them as questions for the client. Checks
        run on every AI draft, and you still review and approve it.
      </CardDescription>
      <p className={avail.ok ? "text-sm" : "text-sm text-amber-700 dark:text-amber-300"} data-testid="ai-availability">
        {avail.text}
      </p>
      {canWrite && (
        <ActionForm
          action={draftWithAi}
          submitLabel="Draft with AI"
          pendingLabel="Asking the AI…"
          className="mt-3 space-y-3"
        >
          <input type="hidden" name="org" value={slug} />
          <input type="hidden" name="job_id" value={jobId} />
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor="ai_template">Prompt</Label>
              <Select id="ai_template" name="template">
                {prompts.map((p) => (
                  <option key={p.key} value={p.key}>
                    {p.title}
                  </option>
                ))}
              </Select>
            </div>
            {offer === "A" && items.length > 0 && (
              <div className="space-y-1">
                <Label htmlFor="ai_item">Listing item</Label>
                <Select id="ai_item" name="job_item_id">
                  {items
                    .filter((i) => i.kind === "listing")
                    .map((i) => (
                      <option key={i.id} value={i.id}>
                        {i.title}
                      </option>
                    ))}
                </Select>
              </div>
            )}
          </div>
          <div className="space-y-1">
            <Label htmlFor="ai_notes">Notes for the AI (optional)</Label>
            <Input id="ai_notes" name="notes" maxLength={2000} placeholder="e.g. focus on walk-in grooming" />
          </div>
          {offer !== "A" && (
            <details className="text-sm">
              <summary className="cursor-pointer text-muted-foreground">Replying to a review?</summary>
              <div className="mt-2 grid gap-2 sm:grid-cols-3">
                <Input
                  name="reviewer_first_name"
                  aria-label="Reviewer first name"
                  placeholder="Reviewer first name"
                  maxLength={40}
                />
                <textarea
                  name="review_text"
                  aria-label="Review text"
                  placeholder="Paste the review here (pick the Review reply prompt)"
                  className="flex min-h-16 w-full rounded-md border border-border bg-background px-3 py-2 text-sm sm:col-span-2"
                  maxLength={4000}
                />
              </div>
            </details>
          )}
        </ActionForm>
      )}
      {ai.tasks.length > 0 && (
        <ul className="mt-4 divide-y divide-border text-sm" data-testid="ai-tasks">
          {ai.tasks.map((t) => (
            <li
              key={t.id}
              className="flex flex-wrap items-center gap-2 py-2"
              data-testid="ai-task"
              data-status={t.status}
            >
              <Link href={`/${slug}/jobs/${jobId}/drafts/${t.draft_id}`} className="font-medium underline">
                {t.drafts?.title ?? "Draft"}
              </Link>
              <Badge>{TASK_STATE[t.status] ?? t.status}</Badge>
              <span className="text-xs text-muted-foreground">
                {t.target === "cloud" ? "cloud" : "local"} · {when(t.created_at)}
              </span>
              {t.error && t.status !== "done" && <span className="w-full text-xs text-destructive">{t.error}</span>}
              {(t.status === "queued" || t.status === "claimed") && canWrite && (
                <ActionForm action={cancelAiTask} submitLabel="Cancel" className="ml-auto">
                  <input type="hidden" name="org" value={slug} />
                  <input type="hidden" name="task_id" value={t.id} />
                </ActionForm>
              )}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
