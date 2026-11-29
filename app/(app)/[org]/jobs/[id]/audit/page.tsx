import Link from "next/link";
import { notFound } from "next/navigation";
import { jobsContext } from "@/server/jobs/context";
import { getJob } from "@/server/jobs/queries";
import { DIRECTORIES, getGbpAudit, getParentAudit } from "@/server/gbp/queries";
import { AREAS, DIRECTORY_LABELS, compareScores, type GbpProfileInput } from "@/server/gbp/score";
import { when } from "@/server/crm/context";
import { ActionForm } from "@/components/action-form";
import { Badge, Card, CardDescription, CardTitle } from "@/components/ui/card";
import { Input, Label, Select } from "@/components/ui/input";
import { NotAllowed } from "../../../not-allowed";
import { createDraft } from "../../actions";
import {
  addSpotCheck,
  deleteSpotCheck,
  removeCompetitor,
  saveCitations,
  saveProfile,
  scoreAudit,
  uploadScreenshot,
} from "./actions";

const textarea =
  "flex min-h-16 w-full rounded-md border border-border bg-background px-3 py-2 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
const COLOR_CLASS = {
  green: "border-emerald-500/50 text-emerald-700 dark:text-emerald-300",
  yellow: "border-amber-500/60 text-amber-700 dark:text-amber-300",
  red: "border-destructive/50 text-destructive",
} as const;
const COLOR_WORD = { green: "Green", yellow: "Yellow", red: "Red" } as const;
const ENGINES = {
  chatgpt: "ChatGPT",
  gemini: "Gemini",
  perplexity: "Perplexity",
  grok: "Grok",
  copilot: "Copilot",
  other: "Other",
};
const DRAFT_TITLES = {
  gbp_description: "Profile description",
  gbp_post: "Google profile post",
  review_reply: "Review reply",
};

type ProfileRow = Awaited<ReturnType<typeof getGbpAudit>>["profiles"][number];
const listText = (v: string[] | null | undefined) =>
  v === null || v === undefined ? "" : v.length === 0 ? "none" : v.join(", ");

export default async function GbpAuditPage({ params }: PageProps<"/[org]/jobs/[id]/audit">) {
  const { org: slug, id } = await params;
  const ctx = await jobsContext(slug);
  if (!ctx.canRead) return <NotAllowed what="jobs" />;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const job = await getJob(ctx.org.id, id);
  if (!job || job.offer !== "B") notFound();
  const [audit, parent] = await Promise.all([getGbpAudit(id), getParentAudit(job.parent_job_id)]);
  const editable = ctx.canWrite && ["intake", "audit", "drafts"].includes(job.stage);
  const canDraft = ctx.canWriteDrafts && ["audit", "drafts"].includes(job.stage);
  const latest = audit.latest?.summary?.areas ? audit.latest : null;
  const last = parent?.audit?.summary ?? null;
  const lastClient = last?.snapshot?.client ?? null;
  const comparison = latest && last?.areas ? compareScores(last, latest.summary) : null;
  const byPos = (p: number) => audit.profiles.find((r) => r.position === p);
  const hidden = (
    <>
      <input type="hidden" name="org" value={slug} />
      <input type="hidden" name="job_id" value={job.id} />
    </>
  );

  return (
    <div className="space-y-6">
      <Link href={`/${slug}/jobs/${job.id}`} className="text-sm text-muted-foreground underline">
        ← {job.title}
      </Link>
      <div>
        <h1 className="text-xl font-semibold">Google profile audit</h1>
        <p className="text-sm text-muted-foreground">
          Fill in what you can see on Google. Leave a field blank if you didn&apos;t check it; the score never guesses.
          {parent && (
            <>
              {" "}
              Re-check of{" "}
              <Link href={`/${slug}/jobs/${parent.job.id}`} className="underline">
                {parent.job.title}
              </Link>
              : last month&apos;s answers are filled in, so update what changed.
            </>
          )}
        </p>
      </div>

      {/* Score, breakdown, comparison and fix list */}
      <Card data-testid="gbp-score">
        <div className="flex flex-wrap items-center gap-3">
          <CardTitle>Score</CardTitle>
          {latest ? (
            <span className="text-2xl font-semibold" data-testid="gbp-score-value">
              {latest.score}/100
            </span>
          ) : (
            <span className="text-sm text-muted-foreground">Not scored yet.</span>
          )}
          {comparison && (
            <Badge
              className={comparison.delta > 0 ? COLOR_CLASS.green : comparison.delta < 0 ? COLOR_CLASS.red : ""}
              data-testid="gbp-delta"
            >
              {comparison.delta > 0 ? "+" : ""}
              {comparison.delta} since last month ({last?.score}/100)
            </Badge>
          )}
          {editable && (
            <ActionForm action={scoreAudit} submitLabel="Score this audit" pendingLabel="Scoring…" className="ml-auto">
              {hidden}
            </ActionForm>
          )}
        </div>
        {latest && (
          <CardDescription className="mt-1">
            Scored {when(audit.latest!.finished_at)} with rubric {latest.summary.rubric}. Re-score after you change
            answers.
          </CardDescription>
        )}
        {latest && (
          <table className="mt-4 w-full text-sm" data-testid="gbp-breakdown">
            <thead className="text-left text-xs text-muted-foreground">
              <tr>
                <th className="py-1 font-normal">Area</th>
                <th className="py-1 font-normal">Points</th>
                <th className="py-1 font-normal">Status</th>
                {comparison && <th className="py-1 font-normal">Last month</th>}
              </tr>
            </thead>
            <tbody>
              {latest.summary.areas.map((a) => {
                const change = comparison?.areas.find((c) => c.key === a.key);
                return (
                  <tr key={a.key} className="border-t border-border" data-testid={`area-${a.key}`}>
                    <td className="py-1.5">{a.label}</td>
                    <td className="py-1.5 font-mono">
                      {a.points}/{a.max}
                    </td>
                    <td className="py-1.5">
                      <Badge className={COLOR_CLASS[a.color]}>{COLOR_WORD[a.color]}</Badge>
                    </td>
                    {change && (
                      <td className="py-1.5 text-xs" data-testid={`trend-${a.key}`}>
                        {change.before} → {change.after} · {change.trend}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        {latest && latest.summary.fixes.length > 0 && (
          <div className="mt-5">
            <h3 className="text-sm font-medium">Fix list (biggest gains first)</h3>
            <ol className="mt-2 space-y-2 text-sm" data-testid="gbp-fixes">
              {latest.summary.fixes.map((f) => (
                <li key={f.key} className="flex flex-wrap items-center gap-2" data-testid="gbp-fix">
                  <Badge className={COLOR_CLASS[f.color]}>{COLOR_WORD[f.color]}</Badge>
                  <span>{f.message}</span>
                  <span className="text-xs text-muted-foreground">up to {Math.round(f.lost * 10) / 10} pts</span>
                  {f.draftKind && canDraft && (
                    <ActionForm action={createDraft} submitLabel="Write a draft" className="ml-auto">
                      {hidden}
                      <input type="hidden" name="kind" value={f.draftKind} />
                      <input type="hidden" name="draft_title" value={DRAFT_TITLES[f.draftKind]} />
                    </ActionForm>
                  )}
                </li>
              ))}
            </ol>
          </div>
        )}
      </Card>

      {/* The client */}
      <Card>
        <CardTitle>The client&apos;s profile</CardTitle>
        <CardDescription className="mb-3 mt-1">
          Lists: one per line or separated by commas. Write <code>none</code> when there are none.
        </CardDescription>
        <ProfileForm row={byPos(0)} position={0} editable={editable} hidden={hidden} last={lastClient} />
      </Card>

      {/* Competitors */}
      <Card>
        <CardTitle>Top competitors (up to 3)</CardTitle>
        <CardDescription className="mb-3 mt-1">
          Typed in by hand from their public profiles. Used to compare reviews, photos and services, never to copy them.
        </CardDescription>
        <div className="space-y-3">
          {[1, 2, 3].map((p) => {
            const row = byPos(p);
            return (
              <details
                key={p}
                className="rounded-md border border-border"
                open={!!row || p === 1}
                data-testid={`competitor-${p}`}
              >
                <summary className="cursor-pointer px-3 py-2 text-sm font-medium">
                  Competitor {p}: {row?.name ?? <span className="text-muted-foreground">not added</span>}
                </summary>
                <div className="border-t border-border p-3">
                  <ProfileForm row={row} position={p} editable={editable} hidden={hidden} last={null} />
                  {row && editable && (
                    <ActionForm action={removeCompetitor} submitLabel="Remove competitor" className="mt-2">
                      {hidden}
                      <input type="hidden" name="position" value={p} />
                    </ActionForm>
                  )}
                </div>
              </details>
            );
          })}
        </div>
      </Card>

      {/* Directories */}
      <Card>
        <CardTitle>Name, address and phone on directories</CardTitle>
        <CardDescription className="mb-3 mt-1">
          Check the business on each directory and compare with the Google profile.
        </CardDescription>
        <ActionForm action={saveCitations} submitLabel="Save directories" className="space-y-2" testId="citations-form">
          {hidden}
          <table className="w-full text-sm">
            <tbody>
              {DIRECTORIES.map((d) => {
                const row = audit.citations.find((c) => c.directory === d);
                return (
                  <tr key={d} className="border-t border-border">
                    <td className="py-1.5 pr-2">
                      {d === "other" ? (
                        <Input
                          name="other_name"
                          aria-label="Other directory name"
                          placeholder="Other directory"
                          defaultValue={row?.other_name ?? ""}
                          disabled={!editable}
                          className="h-8"
                        />
                      ) : (
                        DIRECTORY_LABELS[d]
                      )}
                    </td>
                    <td className="py-1.5 pr-2">
                      <Select
                        name={`status_${d}`}
                        aria-label={`${DIRECTORY_LABELS[d]} status`}
                        defaultValue={row?.status ?? "unknown"}
                        disabled={!editable}
                        className="h-8"
                      >
                        <option value="unknown">Not checked</option>
                        <option value="match">Matches</option>
                        <option value="mismatch">Doesn&apos;t match</option>
                        <option value="missing">Not listed</option>
                      </Select>
                    </td>
                    <td className="py-1.5 pr-2">
                      <Input
                        name={`url_${d}`}
                        aria-label={`${DIRECTORY_LABELS[d]} link`}
                        placeholder="Link (optional)"
                        defaultValue={row?.url ?? ""}
                        disabled={!editable}
                        className="h-8"
                      />
                    </td>
                    <td className="py-1.5">
                      <Input
                        name={`note_${d}`}
                        aria-label={`${DIRECTORY_LABELS[d]} note`}
                        placeholder="What's different"
                        defaultValue={row?.note ?? ""}
                        disabled={!editable}
                        className="h-8"
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </ActionForm>
      </Card>

      {/* Screenshots */}
      <Card>
        <CardTitle>Screenshots</CardTitle>
        <CardDescription className="mb-3 mt-1">
          Evidence for the audit and the report. PNG, JPEG or WebP, up to 10 MB.
        </CardDescription>
        <ul className="mb-4 grid gap-3 sm:grid-cols-3" data-testid="screenshots">
          {audit.files.filter((f) => f.purpose === "audit_screenshot").length === 0 && (
            <li className="text-sm text-muted-foreground">No screenshots yet.</li>
          )}
          {audit.files
            .filter((f) => f.purpose === "audit_screenshot")
            .map((f) => (
              <li key={f.id} className="space-y-1 text-xs" data-testid="screenshot">
                {f.url ? (
                  // eslint-disable-next-line @next/next/no-img-element -- short-lived signed link to private storage
                  <img
                    src={f.url}
                    alt={f.caption ?? "Audit screenshot"}
                    className="max-h-40 rounded-md border border-border object-contain"
                  />
                ) : (
                  <span className="text-muted-foreground">Image unavailable</span>
                )}
                <div>
                  {f.caption ?? "Screenshot"} · {when(f.created_at)}
                </div>
              </li>
            ))}
        </ul>
        {editable && (
          <ActionForm
            action={uploadScreenshot}
            submitLabel="Upload screenshot"
            pendingLabel="Uploading…"
            resetOnOk
            className="flex flex-wrap items-end gap-2"
          >
            {hidden}
            <Input
              type="file"
              name="file"
              accept="image/png,image/jpeg,image/webp"
              aria-label="Screenshot file"
              required
              className="max-w-xs"
            />
            <Input
              name="caption"
              aria-label="Caption"
              placeholder="What it shows (optional)"
              maxLength={200}
              className="max-w-xs"
            />
          </ActionForm>
        )}
      </Card>

      {/* AI-search spot check */}
      <Card data-testid="spot-checks">
        <CardTitle>AI-search spot check (optional)</CardTitle>
        <CardDescription className="mb-3 mt-1">
          A snapshot of one AI answer at one moment. Answers change by person, place and day, so this is a spot check,
          never a ranking, and nothing here is a promise about placement.
        </CardDescription>
        <ul className="mb-4 space-y-2 text-sm">
          {audit.spotChecks.map((s) => {
            const shot = audit.files.find((f) => f.file_id === s.screenshot_file_id);
            return (
              <li key={s.id} className="rounded-md border border-border p-2" data-testid="spot-check">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge>Spot check</Badge>
                  <span className="font-medium">{ENGINES[s.engine as keyof typeof ENGINES]}</span>
                  <span>&ldquo;{s.query}&rdquo;</span>
                  <Badge className={s.mentioned ? COLOR_CLASS.green : ""}>
                    {s.mentioned ? "mentioned" : "not mentioned"}
                  </Badge>
                  {s.position && <span className="text-xs text-muted-foreground">listed {s.position}</span>}
                  <span className="text-xs text-muted-foreground">{when(s.checked_at)}</span>
                  {editable && (
                    <ActionForm action={deleteSpotCheck} submitLabel="Remove" className="ml-auto">
                      {hidden}
                      <input type="hidden" name="check_id" value={s.id} />
                    </ActionForm>
                  )}
                </div>
                {s.answer && (
                  <p className="mt-1 whitespace-pre-wrap text-xs text-muted-foreground">{s.answer.slice(0, 600)}</p>
                )}
                {shot?.url && (
                  // eslint-disable-next-line @next/next/no-img-element -- short-lived signed link to private storage
                  <img
                    src={shot.url}
                    alt="Spot check screenshot"
                    className="mt-2 max-h-40 rounded-md border border-border"
                  />
                )}
              </li>
            );
          })}
        </ul>
        {editable && (
          <ActionForm action={addSpotCheck} submitLabel="Save spot check" resetOnOk className="space-y-2">
            {hidden}
            <div className="grid gap-2 sm:grid-cols-3">
              <Select name="engine" aria-label="AI tool" defaultValue="chatgpt">
                {Object.entries(ENGINES).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </Select>
              <Input
                name="query"
                aria-label="Question asked"
                placeholder="e.g. dog groomer near Fort Worth"
                maxLength={500}
                required
                className="sm:col-span-2"
              />
            </div>
            <textarea
              name="answer"
              aria-label="Answer (paste)"
              placeholder="Paste the answer"
              className={textarea}
              maxLength={10000}
            />
            <div className="flex flex-wrap items-center gap-4 text-sm">
              <label className="flex items-center gap-1">
                <input type="radio" name="mentioned" value="yes" required /> Mentioned
              </label>
              <label className="flex items-center gap-1">
                <input type="radio" name="mentioned" value="no" /> Not mentioned
              </label>
              <Input
                name="position"
                type="number"
                min={1}
                aria-label="Position in the answer"
                placeholder="Position (optional)"
                className="w-44"
              />
              <Input
                type="file"
                name="file"
                accept="image/png,image/jpeg,image/webp"
                aria-label="Spot check screenshot"
                className="max-w-xs"
              />
            </div>
          </ActionForm>
        )}
      </Card>

      <p className="text-xs text-muted-foreground">
        Rubric: {AREAS.map((a) => `${a.label} ${a.max}`).join(" · ")}. Total 100.
      </p>
    </div>
  );
}

function LastTime({ value }: { value: string | number | null | undefined }) {
  if (value === null || value === undefined || value === "") return null;
  return <span className="block text-xs text-muted-foreground">Last month: {String(value)}</span>;
}

function ProfileForm({
  row,
  position,
  editable,
  hidden,
  last,
}: {
  row: ProfileRow | undefined;
  position: number;
  editable: boolean;
  hidden: React.ReactNode;
  last: GbpProfileInput | null;
}) {
  const f = (k: string) => `p${position}_${k}`;
  const body = (
    <div className="space-y-3">
      <input type="hidden" name="position" value={position} />
      <div className="grid gap-3 sm:grid-cols-2">
        <Field id={f("name")} label="Business name on Google">
          <Input id={f("name")} name="name" defaultValue={row?.name ?? ""} maxLength={200} disabled={!editable} />
        </Field>
        <Field id={f("profile_url")} label="Profile link">
          <Input
            id={f("profile_url")}
            name="profile_url"
            defaultValue={row?.profile_url ?? ""}
            maxLength={500}
            disabled={!editable}
          />
        </Field>
        <Field id={f("primary_category")} label="Primary category">
          <Input
            id={f("primary_category")}
            name="primary_category"
            defaultValue={row?.primary_category ?? ""}
            maxLength={120}
            disabled={!editable}
          />
        </Field>
        <Field id={f("secondary_categories")} label="Secondary categories">
          <Input
            id={f("secondary_categories")}
            name="secondary_categories"
            defaultValue={listText(row?.secondary_categories)}
            disabled={!editable}
          />
        </Field>
        <Field id={f("hours_status")} label="Hours">
          <Select
            id={f("hours_status")}
            name="hours_status"
            defaultValue={row?.hours_status ?? "unknown"}
            disabled={!editable}
          >
            <option value="unknown">Not checked</option>
            <option value="complete">Complete (incl. special hours)</option>
            <option value="partial">Partial</option>
            <option value="missing">Missing</option>
          </Select>
          <LastTime value={last?.hours_status} />
        </Field>
        <Field id={f("hours_text")} label="Hours as shown">
          <Input
            id={f("hours_text")}
            name="hours_text"
            defaultValue={row?.hours_text ?? ""}
            maxLength={1000}
            disabled={!editable}
          />
        </Field>
        <Field id={f("services")} label="Services">
          <Input id={f("services")} name="services" defaultValue={listText(row?.services)} disabled={!editable} />
          <LastTime value={last?.services ? `${last.services.length} listed` : null} />
        </Field>
        <Field id={f("attributes")} label="Attributes">
          <Input id={f("attributes")} name="attributes" defaultValue={listText(row?.attributes)} disabled={!editable} />
        </Field>
      </div>
      <Field id={f("description")} label="Description (as shown on the profile)">
        <textarea
          id={f("description")}
          name="description"
          className={textarea}
          defaultValue={row?.description ?? ""}
          maxLength={5000}
          disabled={!editable}
        />
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            name="description_none"
            defaultChecked={row?.description === ""}
            disabled={!editable}
          />{" "}
          No description on the profile
        </label>
        <LastTime
          value={
            last
              ? last.description === null
                ? "not checked"
                : last.description
                  ? `${last.description.length} characters`
                  : "none"
              : null
          }
        />
      </Field>
      <div className="grid gap-3 sm:grid-cols-4">
        <Field id={f("photo_count")} label="Photos">
          <Input
            id={f("photo_count")}
            name="photo_count"
            type="number"
            min={0}
            defaultValue={row?.photo_count ?? ""}
            disabled={!editable}
          />
          <LastTime value={last?.photo_count} />
        </Field>
        <Field id={f("newest_photo_on")} label="Newest photo">
          <Input
            id={f("newest_photo_on")}
            name="newest_photo_on"
            type="date"
            defaultValue={row?.newest_photo_on ?? ""}
            disabled={!editable}
          />
        </Field>
        <Field id={f("last_post_on")} label="Last post">
          <Input
            id={f("last_post_on")}
            name="last_post_on"
            type="date"
            defaultValue={row?.last_post_on ?? ""}
            disabled={!editable}
          />
          <LastTime value={last ? (last.posts_never ? "never" : last.last_post_on) : null} />
        </Field>
        <label className="flex items-end gap-2 pb-2 text-sm">
          <input type="checkbox" name="posts_never" defaultChecked={row?.posts_never ?? false} disabled={!editable} />{" "}
          Never posted
        </label>
        <Field id={f("qa_status")} label="Questions & answers">
          <Select id={f("qa_status")} name="qa_status" defaultValue={row?.qa_status ?? "unknown"} disabled={!editable}>
            <option value="unknown">Not checked</option>
            <option value="present">Several</option>
            <option value="thin">A few</option>
            <option value="none">None</option>
          </Select>
        </Field>
        <Field id={f("review_count")} label="Reviews">
          <Input
            id={f("review_count")}
            name="review_count"
            type="number"
            min={0}
            defaultValue={row?.review_count ?? ""}
            disabled={!editable}
          />
          <LastTime value={last?.review_count} />
        </Field>
        <Field id={f("review_rating")} label="Average rating">
          <Input
            id={f("review_rating")}
            name="review_rating"
            type="number"
            min={0}
            max={5}
            step={0.1}
            defaultValue={row?.review_rating ?? ""}
            disabled={!editable}
          />
          <LastTime value={last?.review_rating} />
        </Field>
        <Field id={f("reviews_90d")} label="Reviews, last 90 days">
          <Input
            id={f("reviews_90d")}
            name="reviews_90d"
            type="number"
            min={0}
            defaultValue={row?.reviews_90d ?? ""}
            disabled={!editable}
          />
          <LastTime value={last?.reviews_90d} />
        </Field>
        <Field id={f("reply_rate_pct")} label="Reply rate %">
          <Input
            id={f("reply_rate_pct")}
            name="reply_rate_pct"
            type="number"
            min={0}
            max={100}
            defaultValue={row?.reply_rate_pct ?? ""}
            disabled={!editable}
          />
          <LastTime value={last?.reply_rate_pct} />
        </Field>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field id={f("nap_name")} label="Name (NAP)">
          <Input
            id={f("nap_name")}
            name="nap_name"
            defaultValue={row?.nap_name ?? ""}
            maxLength={200}
            disabled={!editable}
          />
        </Field>
        <Field id={f("nap_address")} label="Address">
          <Input
            id={f("nap_address")}
            name="nap_address"
            defaultValue={row?.nap_address ?? ""}
            maxLength={300}
            disabled={!editable}
          />
        </Field>
        <Field id={f("nap_phone")} label="Phone">
          <Input
            id={f("nap_phone")}
            name="nap_phone"
            defaultValue={row?.nap_phone ?? ""}
            maxLength={40}
            disabled={!editable}
          />
        </Field>
      </div>
    </div>
  );
  if (!editable) return body;
  return (
    <ActionForm
      action={saveProfile}
      submitLabel={position === 0 ? "Save client profile" : `Save competitor ${position}`}
      testId={`profile-form-${position}`}
      className="space-y-3"
    >
      {hidden}
      {body}
    </ActionForm>
  );
}

function Field({ id, label, children }: { id: string; label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1">
      <Label htmlFor={id}>{label}</Label>
      {children}
    </div>
  );
}
