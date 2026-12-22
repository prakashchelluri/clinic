# Plan: patient profile grouped by visit

22 Dec 2026. Both steps built and checked in the app; not committed.

## Today

Each consultation holds its prescription, tests, typed results, advice and follow-up. Two things do not follow it:

1. A report uploaded from the profile's **Test reports** tab is linked to its test but not to the consultation, so it is missing from that visit's **Full notes**.
2. A return with results has no entry of its own. What the doctor added that day looks like it was written at the first visit.

## Step 1: reports show under the right visit

**Change:** `web/src/encounterDetail.tsx`, the "Photos & files" list. Show a file when it belongs to the consultation **or** is tagged to one of its tests.

- One line, screen only. No database change.
- Files already uploaded appear too, so nothing needs backfilling.
- A report covering tests from two visits shows under both.

**Check:** upload a report from the profile against a pending test, then open that visit's Full notes.

## Step 2: show the return with results inside its visit

**Change:** the Visit summary header and Full notes (`web/src/pages/Patients.tsx`, `web/src/encounterDetail.tsx`).

- A line per return: "Came back with results on 29 Dec", with that day's vitals. The return visit already records which consultation it came for.
- Medicines and tests added after the first prescription carry an "Added later" tag, worked out from when each line was created against when the prescription was signed.
- The visit list stays one entry per consultation.
- The printed prescription does not change.

**Limit:** lines the doctor removed or edited at the return are not recorded anywhere, so they cannot be shown. Keeping them would mean saving a copy of the first prescription, which this plan leaves out.

**Check:** order a test, check the patient in with results, add a medicine, finish. The visit shows the return line and tags only the new medicine. The profile lists 20 visits at most, so an older return shows no line.

## Left as they are

- **Vitals:** already a column per visit date, return day included.
- **Photos:** grouped by procedure session or day, which suits comparing before and after.
- **Medical history, current medicines, pending items:** belong to the patient, not to a visit.

## Order

Step 1 first: it is small and fixes information that looks lost. Step 2 is separate and can follow.
