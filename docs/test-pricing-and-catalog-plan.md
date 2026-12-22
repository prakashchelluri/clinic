# Plan: tests without a price, tests missing from Settings, and IDs vs names

22 Dec 2026. Plan only: no app code or data has been changed.

## 1. Diagnosis

### Main cause: tests have no ID

Medicines, procedures and services are database rows with IDs. A lab test is only text, in four unconnected places:

| Where | What is stored | Code |
|---|---|---|
| Settings › Lab tests | A list of names in the clinic's settings | `tenant.settings.labTests` |
| Prices | A separate name → price list | `tenant.settings.labTestPrices`, `src/modules/admin.ts:62` |
| The doctor's order | The name, in `recommendation.notes` | `src/modules/clinical.ts:151-172` |
| The invoice line | The text `Test: <name>` | `src/modules/bills.ts:112` |

They match only when the text is the same, ignoring capitals.

### The path from order to payment

1. **Order.** The pad's search offers the Settings list **plus** 47 built-in lab values, and accepts any typed text (`Encounter.tsx:660`, `:756`). Templates and "Load previous" also add names unchecked.
2. **Price.** The desk looks the name up in the price list (`FrontDesk.tsx:768`).
3. **Payment.** `takePayment.tsx:169-171` **drops** an ordered test with no match. The popup gives no reason.
4. **Front desk.** "No price set for X" is small grey text. If none of the tests has a price there is no Collect button at all (`FrontDesk.tsx:828-829`).
5. **Settings.** The page lists only `labTests`. It never shows names that doctors ordered but the list lacks.

### Why a prescribed test cannot be found in Settings

| Possible cause | Verdict |
|---|---|
| Built-in names offered on the pad but not in Settings | **Confirmed.** 32 of 47 against the standard list, including ESR, CRP, Zinc, Total IgE, Testosterone (total) and Serum creatinine |
| Free text | **Confirmed possible.** Any text is accepted and never linked |
| Different name or spacing | **Confirmed.** Capitals are ignored; double spaces and aliases are not |
| Template names | **Confirmed.** The demo pack adds "Urine pregnancy test", "USG pelvis" and "Stool for ova and cysts" |
| Removed from the list | **Possible.** Tests have no inactive state; removal just drops the name |
| Stale screen | **Partly.** Settings are cached for 5 minutes, so another computer can show an old price. This does not hide a test for good |
| Search or page limits | **No.** Settings shows the full list (maximum 200) |
| Clinic or branch scoping | **No.** Settings are per clinic; there is no per-branch test list |

**Sisra's case is not confirmed.** The patient is not in the local data. The likeliest cause is a built-in or typed name. This read-only query on the live database settles it:

```sql
select t.slug, r.created_at::date as ordered, '[' || r.notes || ']' as test, r.status,
  exists (select 1 from jsonb_array_elements_text(t.settings->'labTests') x where lower(x) = lower(r.notes)) as in_settings,
  exists (select 1 from jsonb_object_keys(t.settings->'labTestPrices') x where lower(x) = lower(r.notes)) as has_price
from recommendation r
join patient p on p.id = r.patient_id and p.tenant_id = r.tenant_id
join tenant t on t.id = r.tenant_id
where r.kind = 'investigation' and p.full_name ilike '%sisra%'
order by r.created_at desc;
```

- `in_settings` is empty when the clinic never saved its own list: compare with the standard list in `src/lib/lists.ts`.
- The brackets make stray spaces visible.

### Other faults found on the same path

1. **A cleared price stays.** Saving merges the old and new price lists, so a removed key survives (`admin.ts:74`, `:454`). Running that merge function: a cleared TSH price was still ₹400.
2. **A "rename" leaves the old name priced.** Settings can only remove and add. In the same run, CBC → Complete blood count left both names priced, so one test can be billed twice under two names.
3. **Repeat tests disappear.** The server blocks a second bill for 30 days, but the popup hides a test that was *ever* billed (`takePayment.tsx:139`). A repeat HbA1c after three months is not offered.
4. **The desk's Collect amount ignores what is billed.** It adds up every priced test, including those already paid (`FrontDesk.tsx:829`).
5. **Collect disappears after "Explained".** The finished row does not draw it (`FrontDesk.tsx:796`).

Items 3 to 5 come from reading the code; I have not reproduced them in the app.

### IDs and saved copies today

| Item | Linked by ID | Saved copy | Gap |
|---|---|---|---|
| Prescribed medicine | `medicine_id` (optional) | Name, dose, frequency | **Generic is read live**, so editing it changes the reprint of an old prescription (`clinical.ts:291-293`) |
| Pharmacy bill | `medicineId`, batch | Name, MRP, GST, batch, expiry | None |
| Procedure plan | `procedure_id` | Agreed price, on the course | **Name is read live**, so a rename changes past visits |
| Ordered test | **None** | Name | No link |
| Invoice line | `procedure_id`; **none for tests** | Description, amount, discount, tax, date | No test link |

Issued invoices are already safe. The database refuses changes to a line's amount, discount, tax, description, invoice or order (`drizzle/0050_frozen_lines.sql`), and corrections are credit notes. `charge` already does the job of `name_snapshot`, `unit_price_snapshot`, `tax_snapshot` and `captured_at`, so no new snapshot columns are needed there.

## 2. Rules

### What a catalog change affects

| Record | Name | Price |
|---|---|---|
| **Past:** any issued invoice, paid or unpaid | As issued | As issued; only a credit note changes it |
| **Current:** ordered, not invoiced | As the doctor wrote it, with the current name beside it if different | Today's price, fixed when the invoice is made |
| **Current:** procedure with an agreed price | As ordered | The agreed price |
| **Future** | New name | New price |

- The ID decides what an item is. The name is only for display.
- An issued but unpaid invoice counts as past. A new price never reaches it.
- If the price changes while the popup is open, the server refuses and shows the new price.
- Used items are marked **Inactive**, never deleted. An inactive test leaves the pad, but orders already made can still be billed.

### An ordered test that matches nothing

Someone with settings access picks one:

1. **Link to an existing test.** Same test, different wording. Optionally remember the wording as another name.
2. **Add as a new test.** Refused if the name or another name is already in use, with a link to that test.
3. **Not billed here.** An outside lab does it.

Nothing is linked by guesswork. Even the app's built-in aliases are only suggestions: they treat T4 as Free T4 and RPR as VDRL, which are different tests.

### Editing a medicine

| Change | Rule |
|---|---|
| Spelling, capitals | Same medicine |
| MRP, GST, HSN, low-stock level, defaults | Same medicine; affects future bills and prescriptions |
| Strength, form or active ingredient | **New medicine**; mark the old one Inactive |
| Generic or drug group entered wrongly | Correct in place with a reason, audited. Allergy checks use it, so it must be fixable. Old prescriptions keep their copy |

Once a medicine is prescribed, sold or stocked, the server enforces this. Strength is part of the name ("Doxycycline 100 mg"), so a changed number or unit in the name counts as a strength change.

## 3. Payment screen

One missing price does not stop the rest. Bills are already itemised, so priced tests can be collected now and the other billed later.

**Front desk, some tests ready**

```
[Action required]  1 of 5 tests missing price: Serum zinc
                   The other 4 can be paid now.
                   [Collect ₹1,850]  [Request price]
```

**None can be billed**

```
[Payment blocked]  2 of 2 tests cannot be billed
   Serum zinc      Missing price            [Request price]
   "S. Zn level"   Not in the test list     [Request price]
```

| State | Text | Reception | Settings access (owner, admin) |
|---|---|---|---|
| Missing price | Missing price | Request price | Set price |
| Not linked | Not in the test list | Request price | Link or add |
| Requested | Price requested, 10:42 by Asha | Waiting | Set price, or Link or add |
| Not billed here | Done outside, not billed | – | Change |
| Billed | Paid, or ₹X due | Collect if due | Same |

- **Payment popup:** affected tests stay visible as rows that cannot be ticked, each with its reason and button.
- **Set price** opens Settings › Lab tests at that test, showing the patient and visit, with a way back. The bill is checked again on return.
- **Request price** records the patient, visit, test, who asked and when. Asking twice does nothing.
- **Admin side:** a count beside Settings and a "Needs attention" list at the top of Lab tests. It includes tests nobody has flagged.
- **Reception's screen** updates by itself; the state comes from the server, not the 5-minute cache.
- **Junior doctors** still see no prices.
- **Procedures** keep today's rule: reception may enter the quoted price when none exists. The popup now lists an unpriced procedure too, with "Agree price".

## 4. Build steps

37 changed files are uncommitted, including `takePayment.tsx` and `FrontDesk.tsx`. Commit those first.

### Step 1: stop the silent failures (no database change)

- Replace the price list on save instead of merging it (`admin.ts`).
- Show unpriced tests in the payment popup and on the desk, with the reason.
- Fix the repeat-test, Collect amount and "Explained" faults.

### Step 2: give tests an ID

Migration `0064_lab_tests`:

- New table `lab_test`: name, other names, price, billed here (yes/no), active, order. Unique per clinic on the tidied name (lower case, single spaces). Added to `TENANT_TABLES` for row security.
- `recommendation.test_id`, plus who requested a price and when.
- `charge.test_id` and `charge.recommendation_id`, both empty on old rows. One live charge per ordered test, enforced by a unique index.

Copying existing data, per clinic:

1. Create a test for each name in the clinic's list, or the standard list if it never saved one, with its price.
2. Add the built-in names the pad offers today, without a price, so everything the pad offers is in Settings. Standard tests the clinic removed come in as Inactive.
3. Priced names no longer in the list come in as Inactive and are listed for review.
4. Link existing orders only on an exact tidied-name match. The rest go to "Needs attention".
5. **Do not touch `charge`, `bill`, `payment` or `credit_note`.** For older invoices, "already billed" keeps matching the text.

Server:

- `/admin/lab-tests` to add, edit and mark inactive; `/admin/lab-tests/link` to link an order. Both need `config.write`.
- `/orders/:id/request-price` needs `payment.record`.
- Saving a consultation finds the test ID from the name or its other names. Unknown text is still accepted, so the doctor is never stopped.
- `/bills` takes the ordered test's ID and the price shown on screen.
- One helper works out each test's payment state, used by the desk, the popup and `/bills`.

### Step 3: Settings and requests

- Lab tests page: rename in place (the old name becomes another name), search including other names and inactive tests, filters for Missing price and Inactive, and Needs attention.
- Link or add drawer, Request price, and the count beside Settings.
- Merge two tests: names combine, unbilled orders move, the duplicate becomes Inactive. Billed orders and invoices stay as they are.

### Step 4: medicines and procedures

- Save the generic on each prescription line and the procedure name on each plan. Fill old rows with today's values, the best available.
- Enforce the medicine rules above and add Inactive for medicines.

### Left out

- Price history table: invoices hold what was charged and the audit log holds who changed a price.
- Per-branch prices and GST on tests: neither exists today.
- A general approvals system: Request price covers this need.

### Going live

Back up, then run a count first: orders that will link, orders that will not, and duplicate names. The new columns are optional, so the previous version still runs if the release is rolled back. Test edits made after the release would not appear in the old settings.

## 5. Checks

**Automated**

- Clearing a price removes it. Renaming keeps the ID, price and old orders, and the test cannot be billed under both names.
- Capitals and double spaces link; T4 does not link to Free T4.
- An unknown name is saved on the prescription and shows "Not in the test list".
- 5 tests with 1 unpriced: 4 are billed; the fifth is billed after its price is set.
- Two computers billing the same test: one invoice. A new order of the same test later can be billed.
- A price changed while the popup is open is refused, with the new price.
- Rename, reprice, mark inactive and merge: paid and unpaid invoices are identical before and after.
- The migration run on a copy: totals and row counts for charges, bills, payments and credit notes are unchanged. A second run changes nothing.
- Clinic A cannot see, link or bill clinic B's tests, including with row security on.
- Reception cannot set a price; a junior doctor receives none.
- A medicine's strength change is refused once used; a spelling fix is allowed.
- An old prescription prints the same after a generic is edited.

**In the browser, as reception and as owner**

- All tests priced, some priced, none priced, none billed here.
- Request → set price → reception's screen updates without a reload.
- Part payment, use of the advance, a discount awaiting approval, and a closed day with an unpriced test on the bill.
- A test added when the patient returns with results; a test cancelled after a price request.
- Invoice and prescription prints, and phone width.

## 6. Decided (22 Dec 2026)

**A blank price means Missing price.** "Not billed here" is its own setting on each test.

- A clinic with no test prices at all sees no warnings until it sets its first one.
- Tests left blank on purpose are marked "Not billed here" once. The migration does not guess: every blank comes in as Missing price.
- Until step 2 adds that setting, step 1 shows every blank as Missing price in clinics that have at least one test price.
- The Settings hint "leave blank for none" is reworded in step 1.
