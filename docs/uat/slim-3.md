# UAT: Slim 3 (manual Google profile audit and monthly re-check)

Run locally after `npx supabase db reset` and `npm run seed:emails`. All data is invented. The seed fills in Trinity
Paws (fictional) with a client profile, three fictional competitors and six directory checks.

## Audit the seed job

1. Open the Trinity Paws job and get it to the **Draft** step.
   - Expect: a **Google profile audit** card ("Fill in the audit"). **Send to review** is refused with "No audit has
     been run for this job."
2. Click **Fill in the audit**.
   - Expect: the client's profile, three competitors and the directory table are filled in from the seed. Every field
     has "Not checked" or blank as an option; nothing is pre-guessed.
3. Click **Score this audit**.
   - Expect: **31/100**, a 10-row breakdown with green/yellow/red, and a fix list led by "No business description".
     The competitor gaps read like "You reply to 10% of reviews; competitors reply to about 60%."
4. Add the client's description (250 to 750 characters), save, and score again.
   - Expect: a higher score; Description turns green.
5. Upload a screenshot (PNG/JPEG/WebP). Then try a text file renamed to `.png`.
   - Expect: the image shows; the fake one is refused ("Upload a PNG, JPEG or WebP image").
6. Add an AI-search spot check (tool, question, pasted answer, mentioned or not).
   - Expect: it's labelled **Spot check**, with a note that answers vary and it's never a ranking.
7. In the fix list, click **Write a draft** next to "No posts on the profile".
   - Expect: a new Google profile post draft opens. You can write it yourself or use **Redraft with AI**.

## Deliver and post by hand

8. Take the job through Review to Deliver (Slim 1 path).
   - Expect: a **Copy into Google** card lists each approved Google profile draft with **Copy** and **Marked as posted in
     Google**. Ticking it records who and when; nothing is sent anywhere.

## Monthly re-check

9. After **Mark delivered**, click **Start monthly re-check**.
   - Expect: a new job titled "… — <Month Year> re-check", linked back to last month's, with the same answers filled in
     and "Last month: …" hints under the key fields.
10. Update a few answers (for example more photos and a newer photo date), get to the Draft step, and score.
    - Expect: "+N since last month" and each area marked improved, slipped or unchanged.

## Guard rails

11. As the viewer, open the audit page.
    - Expect: read-only fields, no Score button.
12. After delivery, try to change last month's answers.
    - Expect: the fields are read-only (the database refuses changes too).
