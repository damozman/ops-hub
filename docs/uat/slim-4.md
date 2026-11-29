# UAT: Slim 4 (listing CSV import, score and export)

Run locally after `npx supabase db reset` and `npm run seed:emails`. All data is invented. Make a small CSV yourself
(10 to 20 rows of made-up products), for example a Shopify product export layout:
`Handle,Title,Body (HTML),Vendor,Variant SKU,Variant Price,Variant Barcode,Wax,Burn Time (hours),Size (oz)`.

## Import

1. Create a **Listing file job** for the Bluebonnet (fictional) client and get it to the **Draft** step.
   - Expect: a **Listings** card ("Import listings"). **Send to review** is refused until the listings are scored.
2. Open **Import listings** and upload a CSV whose header row is `VENDOR_ITEM_NO,EXCH_DEPT,MFR_PART,UPC_CODE,RETAIL_PRICE`
   (the seed's test import-guard template).
   - Expect: "Blocked: this file matches the protected template …", and nothing is stored or imported.
3. Upload your own CSV.
   - Expect: a preview with each column's role guessed (SKU, UPC/GTIN, Title, Brand, Price, Description, Bullet point,
     Spec, or Ignore). Shopify bookkeeping columns such as Handle and Tags are ignored.
4. Pick where it's sold, fill in **Remember this layout for the client as** (e.g. "Shopify export"), and **Import
   listings**.
   - Expect: "Imported N listings. Column layout saved …". Image-only rows are skipped.

## Score and questions

5. Click **Score listings**.
   - Expect: a job score (the average), counts of green, yellow and red, and a score and color for each row. Rubric:
     title 25, bullets 20, description 20, SKU and UPC/GTIN 15, brand 10, price 10.
6. Look at **Questions for the client**.
   - Expect: one question per missing or doubtful fact (no brand, bad UPC check digit, blank spec, price that isn't a
     number). Nothing is filled in for the client. **Download questions (CSV)** saves `customer-questions-<job id>.csv`.

## Drafts and export

7. Click **Write a draft** on a row. Write a title that adds a number the file doesn't have (for example "60 hours" when
   the file says 45) and save.
   - Expect: a red **Unverified spec** check. Fix it and save again: no red.
8. Before any draft is approved:
   - Expect: "Approve at least one listing draft to export."
9. Take the job through Review (Slim 1) so the draft is approved, then open **Listings** again.
   - Expect: **Download listing-export-<job id>.csv**, with how many listings are approved and how many are left out.
   - Expect in the file: approved title, bullets and description; the client's own facts for the rest; any cell that
     starts with `=`, `+`, `-` or `@` begins with an apostrophe.
10. Upload the same CSV again.
    - Expect: "Using your saved column layout …", and every row whose SKU is already on the job is skipped.

## Guard rails

11. As the viewer, open the listings page.
    - Expect: no import, no Score button; the score, questions and downloads are readable.
12. Search the code and `package.json` for marketplace connectors.
    - Expect: none. The security-guard unit test fails if one is added.
