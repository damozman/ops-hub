# UAT: Slim 5 (one-click branded PDF report)

Run locally after `npx supabase db reset` and `npm run seed:emails`. All data is invented.

## Google profile report

1. Take the Trinity Paws job through Slim 1 to 4's path: intake, score the audit, write and approve a profile
   description, add an AI-search spot check, and get to the **Deliver** step.
   - Expect: a **Client report** card with **Create report**. It isn't shown before the Deliver step.
2. Click **Create report**.
   - Expect: "Report created …" and a **Download PDF** link. The job is still in Deliver (not delivered).
3. Open the PDF.
   - Expect: the brand's colour band and name, client, job, date and score; the score table (Green/Yellow/Red); what
     we found; nearby competitors (facts only); the **AI search spot check** with the note that it's a snapshot, not a
     ranking; before and after; what we copy into Google (posted or ready); next steps, including next month's re-check;
     and the brand's legal footer with page numbers.
   - Expect: no "#1", "guaranteed", "rank first" or similar wording anywhere in our text.
4. Start a monthly re-check, score it, approve something, and create its report.
   - Expect: "Last month it scored N out of 100, a change of …" and a "Last month" column.

## Listing report

5. On a listing job with imported, scored listings and at least one approved listing draft, at the Deliver step, click
   **Create report**.
   - Expect: the average score with green/yellow/red counts, the most common findings with counts, the lowest-scoring
     listings, before and after for approved listings, the questions for the client, what we did, and next steps.

## Delivery and access

6. Tick the delivery checklist and **Mark delivered**.
   - Expect: the job is delivered and the report shows **delivered**. Nothing was emailed.
7. Sign in as the 369-only member and open a First Pass Data job's report link.
   - Expect: Not found.

## Branding

8. Optional: set a brand's `report_theme` to `{"accent": "#7a1f5c", "name": "First Pass Data"}` (database only for now)
   and create a report.
   - Expect: the band uses that colour and name. Anything that isn't a `#rrggbb` colour falls back to the default blue.
