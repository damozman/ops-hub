# UAT: Slim 1 (four-step job flow, solo review)

Run against a local stack after `npx supabase db reset` (README steps). All data is invented. Sign in as
`owner@example.test` (or your own address after `npm run seed:emails`). One browser is enough: this script is the solo
path.

## Home and menu

1. Sign in.
   - Expect: **Home** with three lists: **Today's jobs** (both seed jobs, labelled Intake), **Leads to follow up**, and
     **Drafts waiting**. No "arrive in Phase 2" text.
   - Expect: the top bar shows only **Home**, **Jobs**, **Inbox** and **More**. CRM, Tasks, Review queue, Outbox and
     every settings page are under **More**, and each still opens.
2. Pick **369 Agentic Systems** in the brand switcher.
   - Expect: only the Trinity Paws job is listed.
3. Open **More → Org settings**.
   - Expect: **Two-person rule** is off, with the help text "When this is on, someone other than the writer must
     approve a draft. Leave this off if you work alone."

## Trinity Paws Google profile job, start to finish

4. Open **Jobs**, then "Trinity Paws Google profile tune-up".
   - Expect: the badge **Google profile job** (not "Offer B"), four steps (Intake → Draft → Review → Deliver) with
     Intake highlighted, and one primary button, **Continue to draft**. No G1–G6 codes or "Scope (JSON)" until you open
     **Details**.
5. Tick the four intake items (contact set, what they want, what you need, public or confidential), then **Continue to
   draft**.
   - Expect: the step changes to Draft. Nothing asks for a contract or an OAuth connection.
6. **Start the audit**, add a finding, enter a score, then **Finish audit**.
7. Create a **Google profile description** draft. Write "Guaranteed #1 on Google. Call 817-555-0100." and **Save
   version**.
   - Expect: checks show **Red** (ranking promise) and **Yellow** (phone number in the text).
8. Back on the job, click **Send to review**.
   - Expect: refused with "Not ready yet: … red checks …". The job stays in Draft.
9. Edit the draft: remove the ranking promise, keep the phone number, **Save version**.
   - Expect: no red; one yellow. **Send to review** now works and the step changes to Review.
10. On Review, tick both self-review boxes and click **Approve and continue to deliver**.
    - Expect: refused, naming the draft and "yellow check(s) without a reason".
11. Open the draft. Next to the yellow check, enter a reason (for example "Public booking line") and **Dismiss**.
    - Expect: "Dismissed by Chris (dev): Public booking line".
12. Back on the job, tick both self-review boxes and **Approve and continue to deliver**.
    - Expect: the step changes to Deliver. The draft page's approval history shows your approval with your role and
      time.
13. Click **Mark delivered**.
    - Expect: refused; "Still to do" lists the backup, hand-over and client-notified items.
14. Tick those three items, then **Mark delivered**.
    - Expect: **Delivered**. Open **Details**: the database stages (intake → audit → drafts → review → approved →
      delivered) are all in History.

## Two-person rule back on

15. Turn **Two-person rule** on in Org settings. Write and save a draft on the Bluebonnet job, then try to approve it
    yourself.
    - Expect: "Two-person rule: you wrote this version, so someone else approves it." The Review step says someone
      other than the writer must approve.
16. Turn the rule off again.

## Company page

17. Open **More → CRM → Companies → Lone Star Lift & Rack Supply (fictional)**.
    - Expect: no cross-sell card. (Winning an Offer A deal still creates a cross-sell task on **Tasks**.)
