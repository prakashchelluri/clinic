# Notion "Validation - Internal": new UI wording + consistency feedback, plan (10 Dec 2026)

Scope: the new block under "@Today UI wording and consistency feedback" (screenshots 1 to 10, 4 "All screens" items, plus the reviewer's own questions typed inside it) and the two new "Use case / question" items. Nothing here is built yet. Nothing in this block is struck through.

## 1. What the new feedback is (about 85 points)

| Kind | Count | Examples |
|---|---|---|
| Plain wording swaps | ~45 | "late" to "overdue", "Finished" to "Completed", "No show" to "No-show", "Money" to "Payment" |
| Behaviour / layout asks ("Beyond wording") | ~25 | Calls filters, collapse empty past hours, Register parity with check-in, duplicate-patient warning |
| Questions the reviewer wants answered (business logic) | 9 | Why only name at register, what is Language / RMP card for, what are Not booked / Not started / Standard price |
| New use cases | 2 | Procedure availability while booking OP; technician-performed procedures |

## 2. Workstreams (build order)

### A. One vocabulary, app-wide (small, mechanical, do first)
Single sweep with a shared constants file so a word is changed once. Grep counts: about 48 hits in 23 files in `web/src`.
- **Overdue**: "late", "Behind", "days late", "was due" to "Overdue" / "N days overdue" (Followups.tsx lines 98, 125, 149, 150, 189; Treatment plans; Calls drawer).
- **Completed** for "Finished" (Treatment plans filters). **No-show** (hyphen) everywhere, incl. calendar legend.
- **Capitals**: first word of every label and line ("session 1 · not rebooked", "was due", "now").
- **One product name** (Cubott OPD vs CUBOTT Clinical): decide one spelling (proposal: "Cubott OPD" in app, matching the login), apply to sidebar, login, titles, help, PWA manifest.
- **One search placeholder**: "Search by name, phone or patient ID" on the four search boxes (global palette, Patients, page search, Procedures "Find a course").
- Buttons: "Schedule a procedure" to "Schedule procedure"; "Follow-up" hyphen: check font glyph/Unicode non-breaking hyphen (likely `‑` U+2011 rendering wide in the display font).
- Sidebar clinic and user names cut off: allow two lines or add `title` tooltip.
- Contrast: light grey text and pale status colours. Raise the muted token and tone-soft chips to AA (4.5:1), and add an icon or text beside colour-only status. Touches `glass.css` tokens, so check every page after.

### B. Calendar (screenshot 1)
Wording: "11 am–12 pm" time column (also Week plan), "Now", "Earlier today · no patients", right panel "Actions / Ready to send in / No patients waiting", approval section titles, full date range with year on approval cards, legend "Arrived" and "No-show" plus fix clipped "!" icon.
Behaviour:
1. **Missing 2 to 4 pm**: show a labelled "Break / Closed" row for the gap in the doctor's routine.
2. **"24 free" with greyed rows** (Dr. Second Doctor): audit the free count so it excludes past hours and hours outside the doctor's hours. Needs a test.
3. **Empty "+" slots show time**: time on hover / title and in the accessible name.
4. **Collapse empty past hours** by default, with one "Show earlier hours" row.

### C. Patients and Register (screenshots 2 and 3)
- "No visits yet", and a **total patient count** above the list.
- **Same basic-details block in Register and check-in**: one shared component (date of birth, age, sex, address) with the same labels and order. Age accepts years / months / weeks and derives from date of birth.
- Sex becomes Male / Female / Other, none preselected. Required fields get one mark ("Full name (required)" plus an asterisk style) used on every form in the app, so build a single `Required` label helper.
- Phone validated while typing; warn on same name or phone already registered; disabled "Register" shows what is missing.
- Wording: "Preferred message language", "Not asked yet", "Don't send WhatsApp messages", "Has an RMP/PMP referral card", "Needs extra care".

### D. Procedures (screenshots 4, 5, 6)
- Today's sessions empty message; Week plan: "1 approved", helper text rewrite, date range "14–20 Dec 2026", tab-count tooltip or remove the "1".
- **Booking card cut off**: show full details (wrap or hover card).
- **Multi-hour booking**: draw one block across the whole span in the Week plan (as 9–10 am does) instead of a greyed copy in the next hour. Needs a look at `procBlocks.tsx` row layout.
- **Hours mismatch**: Week plan starts at 9 am (hard-coded `Math.min(9, ...)` in `procBlocks.tsx` line 20) while the Calendar starts at 10 am. Drive both from the doctors' routine settings.
- **Treatment plans** (was "All courses"): rename tab and search ("Search treatment plans"), filters Overdue / Completed, merged column "6 sessions · every 28 days", "Payment" column with "₹15,000 due", every amount labelled total / paid / due, "Standard price" explained.
- Missed sessions need a visible next step: a "Reschedule" action on the row (or row menu) from the plan. Same for Not booked and Payment: each filter state gets one primary action on its row.
- Define the filters in a small "?" help text: Not booked = plan has sessions left with no date; Not started = no session done yet; Due = next session date reached. Confirm these definitions with the code before shipping.

### E. Calls (screenshots 7, 8, 9)
Wording: "Not called yet", "No-show", "N days overdue", "Mark as no answer", "Book appointment", "Call outcome", "Will visit", "Treated elsewhere".
Behaviour:
1. **Heading says "Today" but rows start 10 Nov**: the list shows everything overdue, not today. Change heading to "Calls due" with the range or a "Due today and overdue" label, and make the filter explicit.
2. **Filters** for call status (Not called yet, No answer, Call later) and overdue band (1 to 7, 8 to 30, more than 30 days). 225 calls listed.
3. **Reshape the grid**: patient name first (name click opens the profile, replacing "View profile" in the menu), phone number shown, then due and overdue. Add a **"last contact" column**: who called, outcome, when ("Ravi · No answer · 2 days ago"). Data: the call log already stores who, outcome and time; needs the API to return the last log per row.
4. **Row menu**: define what "other options" are (replace "More" with named actions) and keep Log call as the one primary button.
5. **Call later**: quick choices Tomorrow / Next week, past dates blocked.
6. Phone number as a `tel:` link is a question (desktop cannot dial; memory says show the number). Proposal: keep it as plain bold text with copy-on-click.

### F. Test reports (screenshot 10)
Wording of subtitle, filters ("Awaiting results", "Awaiting review"), overdue and reviewed lines. Behaviour: "N days overdue" per result; **a visible Upload / Add result and View report action** on each row (today only "View profile"); check how staff attach a file now and surface it.

## 3. Questions to answer before building (the reviewer asked, we should reply in Notion)

1. **Why only name at register?** Reason: a walk-in can be registered in seconds and the rest filled at check-in. Reviewer wants the full details at registration. Proposal: show the same fields as check-in, with only name and phone required.
2. **Language for messages**: it picks the language of WhatsApp reminders and the patient link (English, Telugu, Hindi). Is it used on sends today? Verify before replying.
3. **RMP/PMP referral card**: today a checkbox that affects the visit type and fee (a free or special consult for referred patients). The reviewer says the doctor wants to name the referring RMP. Proposal: keep the card, add "Referred by" (RMP name) so the doctor can thank them. Needs the owner's call.
4. **Not booked / Not started / Due / Standard price / Treatment plan** definitions: write short help text in the app (D above).
5. **Where is action taken on a missed or unpaid plan row?** Answer with the row action in D.
6. **Product name spelling**: confirm "Cubott OPD".

## 4. The two new use cases

1. **Check procedure availability while booking OP** (5 to 10 percent of cases). Plan: in New booking, an optional "Patient also wants a procedure" picker. It shows free procedure room slots for the same date or the chosen future date and an estimated wait. It is a read-only check, no hold on a slot; the doctor decides after consulting. Reuses the procedure week-plan availability.
2. **Technician-performed procedures** (facials, 5 to 10 percent). Larger scheduling-model change: a procedure carries a performer type (doctor or designated technician); availability checks the technician's hours and also reserves a 5-minute doctor slot. Reviewer says this may be longer term. Proposal: design only now (mockup plus data model note), build later.

## 5. Delivery plan

| Round | Content | Size | Check |
|---|---|---|---|
| 1 | A (vocabulary sweep + contrast) and all pure wording in B to F | 1 day | grep for the old strings, tests that assert text, screenshot every page |
| 2 | B and D behaviour (free count, hours source, break row, collapse past hours, multi-hour block, treatment plan columns and actions) | 1.5 days | free-count test, browser pass at 3 widths |
| 3 | C (shared basic-details block, age units, required marker, duplicate warning) | 1 day | type into every input ([[regex check]]), register then check-in round trip |
| 4 | E and F (Calls reshape + last contact, filters, Test reports actions) | 1.5 days | API change plus test; click through Calls and Reports |
| 5 | Use case 1 (availability in booking); use case 2 design only | 1 day plus mockup | availability test |

Rounds 2 to 4 are design-heavy (Calls grid, Register block, multi-hour block). Per working rules, mockups on the canvas for Calls and the Week plan card before building.

## 6. Risks
- Wording sweep may break tests that assert labels; run all 186 tests (about 10 min).
- Contrast token change affects every page; do it last in round 1 and screenshot.
- Lost backslashes in scripted edits: edit with the Edit tool only, then grep the diff for `[^d]` and `/s+/`.
- Do not use the client name in any external text.
