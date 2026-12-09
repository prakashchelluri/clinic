# Validation – Internal: latest feedback and proposed solutions (8 Dec 2026)

Source: Notion page "Validation – Internal", only from the line "Refer this for latest Feedback which I was talking in the morning" to the end. Items marked DONE were built on 8 Dec; the rest are proposals.

Where I could, I named the file the change lands in. Items marked **(check)** rest on a screenshot I could only read at low resolution, so confirm before building.

---

## A. Reception, Today and Calendar

### A1. Medicine names repeat inside the Rx text box border - DONE 8 Dec
**Seen:** one medicine shows "Isotretinoin" again in the border area of its input; the others don't. (Screenshots: Rx pad with a Dose calculator / Dose library open.)
**Likely cause (check):** the medicine row renders the drug name twice: once as the row label and once as the input's placeholder or a floating label. It shows only on the first row because that row holds the generic-name suggestion and the others have none.
**Fix:** show the drug name once, as the row label. Leave the input's placeholder empty, or show "Notes" only. Make every row use the same component so rows can't differ.
**Where:** medicines block in `web/src/pages/Encounter.tsx` and `web/src/rxLine.ts`.
**Done when:** every medicine row shows its name once, whatever the row position.

### A2. Additional slot (one extra appointment when the hour is full) - DONE 8 Dec (one extra per doctor per hour)
**Ask:** the receptionist can add at most one extra appointment even when the current and next hour are both full.
**Fix:**
- Booking drawer: when an hour is full, show "Add one extra" instead of a dead end.
- Store the booking with `extra: true`. The server allows exactly one extra per doctor per hour (capacity + 1), and refuses a second with a clear message.
- The calendar draws extras with a small "+1" tag so the doctor sees the hour is over-booked.
- Reception only; the doctor sees it but does not need to approve.
**Where:** booking rules in `src/` (scheduling module), `web/src/roomBooking.tsx`, `web/src/pages/Booking.tsx`.
**Open question:** is the cap per doctor per hour, or per clinic per hour? I assume per doctor.

### A3. Consistent time format (12-hour in New booking, 24-hour in Calendar) - DONE 8 Dec
**Fix:** one formatter, 12-hour with am/pm everywhere ("10:30 am"), used by Calendar, New booking, drawers and Calls. Today the code builds times in five different ways (`Intl.DateTimeFormat` with `hour12:false` in `apptDrawer.tsx`, `dayChange.tsx`, `Booking.tsx`; `toLocaleTimeString` in `FrontDesk.tsx`, `Encounter.tsx`; a custom `clock()` in `Display.tsx`). Replace them with the existing `fmtTime` in `web/src/ui.tsx`.
**Open question:** you said "consistent", not which. I propose 12-hour because patients and the receptionist read it that way. Say so if the doctor prefers 24-hour.

### A4. Current hour shows "Now" but not whether slots are free - DONE 8 Dec
**Fix:** the "Now" hour label also carries "3 of 8 free" (same count the hour rows already show). Colour: green free, amber under 25 % left, red full. This reuses the hourly-window count, no new data.

### A5. Doctor-wise slot visibility when all doctors are shown - DONE 8 Dec
**Fix:** in the all-doctors view each doctor column header shows "Booked 5 · Free 3" for the visible day, and the hour rows show a tiny per-doctor dot strip. Keep the overall count too. This is the receptionist's decision view, so it sits in the column header where the eye already is.

---

## B. Pharmacy

### B1. Wrong terminology ("Part given", "Issued", "Parts") - DONE 8 Dec
**Where:** `web/src/pages/Pharmacy.tsx:221`, the status chip.
**Fix (labels only, same internal statuses):**

| Now | Proposed |
|---|---|
| Issued | Dispensed |
| Part given | Partly dispensed |
| Bought elsewhere | Bought outside |
| On the bill | On the bill (keep) |
| "N to fill" | "N to dispense" |

Then search the Pharmacy pages and `Help.tsx` for "issue", "part" and "parts" and replace them with pharmacy words (dispense, stock, batch). Internal field names stay as they are, so there is no migration.

### B2. Pharmacy layout feels off: the selected patient looks different from the other patients' tabs - DONE 8 Dec
**Seen:** the open patient ("Varshini") is shown in a different style from the others in the queue.
**Fix:** one queue row component. The selected row is the same row with a highlight (left bar and tint), not a different card. The detail panel on the right carries the patient's name and chips. **(check)** against the screenshot at full size.

---

## C. Junior doctor and pre-screening

### C1. Junior doctor UI should match the senior doctor's - DONE 8 Dec
**Fix:** use the same Rx pad shell for both; the junior sees the same sections but with fewer permissions (no sign-off). Add **"Refer to senior"** (puts the patient in the senior doctor's queue with the junior's notes attached).

### C2. Pre-screening option for the receptionist - DONE 8 Dec
**Fix:** on check-in, a "Send for pre-screening" choice with a doctor picker (any junior doctor). The patient goes to that doctor's pre-screening queue, then returns to the main doctor. This lives beside the existing screening setting (`web/src/screening.tsx`).

### C3. Pre-screening data visible in the main doctor's Rx form - DONE 8 Dec (same form, same encounter)
**Fix:** a "Pre-screening" strip at the top of the pad, collapsed, showing what the junior captured (vitals, complaints, diagnosis, checklist answers). Each item has "Use" which copies it into the pad. No retyping, and the source is labelled "from Dr X" so it is not mistaken for the main doctor's own entry.

### C4. Checklist layout in the pre-screening Rx form - DONE 8 Dec
**Fix:** group the checklist questions under headings, two columns on wide screens, yes/no as toggles, one line per question. Confirm the actual question list with the doctor before laying it out.

### C5. Investigations and Procedures should be default sections, and must survive Save - DONE 8 Dec
**Seen:** they are extra "Select" sections; after adding and saving they vanish and must be re-added.
**Fix:** make both default sections of the pad (always present, empty until used). Root cause to check first: the saved pad layout does not persist the "added module" flag, so they reset on reload. Fix that persistence, and add a test that adds the section, saves, reloads and checks it is still there.
**Where:** `web/src/padModules.tsx`, `web/src/pages/Encounter.tsx`, pad-layout save on the server.
**This is a data-loss style bug; do it first in this group.**

### C6. Follow-up choices - DONE 8 Dec
**Fix:** quick chips "1 week · 2 weeks · 3 weeks · 1 month" above a clear date picker (today's date highlighted, next-clinic-days marked). The pad already has a free-typed field (`Encounter.tsx:257`); the chips go above it.

### C7. Paediatric calculator in Medicines (Enhancement, under Issue 1) - DONE 8 Dec
**Ask:** the Consultation form should have a paediatric dose calculator in Medicines, so the doctor can work out the dose quickly (refer Tatva Practice).
**Fix:** a "Dose" button on each medicine row opens a small popover: child weight (prefilled from vitals), mg/kg from the medicine library, strength per ml or per tablet, giving the dose to write in "Unit per dose". Needs a mg/kg field per medicine in Settings; start with the common paediatric medicines.
**Also:** the Notion note says "2 weeks, 3 weeks follow-up compared to the current 1 day, 1 week, 1 month as quick select" - same as C6 above; the chips become 1 week, 2 weeks, 3 weeks, 1 month.

---

## D. Calls and tests

### D1. Calls page is confusing to start a call - DONE 8 Dec
**Reminder (memory):** desktops cannot dial, so no call button. **Fix:** each row shows the name, the number (copyable) and one primary action, "Log call" (outcome plus note). Put the primary action in the same place on every row and give the page one sentence at the top saying what to do.

### D2. Procedure-related information on that page is cluttered - DONE 8 Dec
**Fix:** first confirm why it is there (the Notion note asks the same). My guess is that it helps the caller say "your next session is on…". If so, reduce it to one line ("PRP · session 2 of 6 · due 12 Dec"). If nobody needs it, remove it.

### D3. Payments for diagnostic tests - DONE 9 Dec (test price list in Settings › Lab tests; tests on Generate Invoice)
**Fix:** tests become billable lines: a price per test in Settings, and test orders appear in Generate invoice (like procedures). Payment is taken against the patient, as agreed.

### D4. Bulk test-result entry - DONE 8 Dec
**Fix:** one table per patient (test name · value · unit · flag), tab key moves down, one Save. Replaces open-each-test, close, open-next.
**Where:** `web/src/pages/TestReports.tsx`.

---

## E. Procedures and payments (Staff feedback 1-4)

### E1 (Feedback 1). Price not set by the doctor: receptionist adds price and discount - DONE 8 Dec (price entry when none exists; discount stays on the bill)
**Fix:** in the procedure drawer, if the doctor left it blank, a "Set price" field is prefilled with the standard price. A discount field next to it (% or ₹) with a mandatory reason; above a threshold it needs the owner's approval (the approval flow already exists). The final price is stored on the plan and shown on the quote.

### E2 (Feedback 2). "Generate invoice" is confusing
**Fix:** rename by what the user wants: **"Bill this treatment"** where it bills the whole course; keep **"Collect payment"** for taking money. The popup title is "Invoice" (capital I, see E4). Update `billing.tsx:355`, `courses.tsx:89`, `Patients.tsx:136`, `Help.tsx`.
**Open question:** the wording. "Bill treatment" is my pick; use another if the staff prefer.

### E3 (Feedback 2 part 2). Reschedule, cancellation and payment rules - DONE 9 Dec (On hold with reason; Payment missed chip)
Staff described these cases:
- Patient reschedules, which already works.
- Patient says "I'll let you know": today there is no state for this. Add **"On hold – patient will inform"** with a reason, visible to the doctor and reception on the session and the course.
- Advance on booking is optional and small.
- Payment of sessions in one or two parts, with the missed one tracked.
**Fix:** add the on-hold state with a reason and a follow-up date, and show a "Payment missed" chip when a session happens with a part still due. Splits already work through partial payments.

### E4 (Feedback 3). Take Payment opens one more page before the payment page - DONE 8 Dec (Take payment on the Procedures board goes straight to the payment popup)
**Fix:** "Take payment" goes straight to the payment popup, with the amount and method prefilled. Drop the in-between step.
**Where:** `web/src/takePayment.tsx` and the call sites that open it twice.

### E5 (Feedback 4). Extra click, and "invoice" needs a capital letter
**Fix:** same as E4 for the extra click; sentence-case title "Invoice". (Memory: labels start with a capital.)

### E6 (Feedback 4). Remove "Consultation fees are taken at check-in; medicines at the pharmacy." - DONE 8 Dec
**Fix:** delete the footer text at `web/src/takePayment.tsx:261` and the matching message at `:18`. Staff know the process, and the line is noise on a money screen.

---

## Suggested order for what is left

1. **E4, E5 (extra click), E2** payment flow (needs the full billing re-test from the billing QA notes)
2. **C6, C7** follow-up quick options, paediatric dose calculator
3. **A2, A4, A5** extra slot, "Now" availability, per-doctor counts
4. **B2** Pharmacy queue layout
5. **C1-C4** junior doctor and pre-screening
6. **D1-D4, E1, E3** calls, tests, price, on-hold

## Decisions I need from you

1. E2: wording for "Generate invoice" ("Bill this treatment" is my pick).
2. A2: extra slot cap per doctor per hour, or per clinic per hour?

Out of scope (above the "latest feedback" line, removed from this document): the doctor-availability and undo-quick-actions issue, appointment/procedure filter, "What does Exception mean", Today as landing page, and embeds.
