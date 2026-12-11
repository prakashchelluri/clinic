# Technician-performed procedures: design note (11 Dec 2026)

Design only, no code. Use case: some procedures (facials, about 5 to 10 percent) are done by a designated technician, not a doctor. A doctor only supervises for about 5 minutes.

## What exists today
A procedure session has one room and one optional doctor (`procedureSession.practitionerId`). The conflict check (`conflicts` in `procedures.ts`) tests room clashes and that doctor's clashes and blocks. Doctors have working hours (OP sessions). Technicians are not scheduled resources, so nothing knows their hours.

## Proposed data model
- `procedureCatalog.performerType`: `doctor` (default, today's behaviour) or `technician`.
- `procedureCatalog.supervisionMinutes`: doctor time needed (default 5, 0 = none). Only used for technician procedures.
- `procedureCatalog.eligibleTechnicianIds`: the staff allowed to perform it (empty = any technician).
- A technician is a staff record with working hours like a doctor, but no OP sessions. Reuse `practitioner` with `kind = 'technician'` (hours, leave and breaks come free via `calendarBlock`) rather than a new table.
- `procedureSession`: add `technicianId` (performer) and `supervisorId` (already exists, use it as the supervising doctor) plus `supervisionStart` (HH:MM, default the session start).

## How availability changes
A start time is free only when all three hold:
1. a suitable room is free (as now);
2. an eligible technician is inside their hours, not on leave or break, and has no other session (the doctor check, applied to the technician);
3. a supervising doctor has a free 5-minute slot at `supervisionStart` (not a full-session block; the doctor's OP capacity drops only for those minutes).
The booking-time check (use case 1, `/procedure-availability`) then also takes technician and doctor into account and can say which of the three is the limit ("no technician till Mon").

## Build order
1. Technician staff kind with hours and leave, and the Settings procedure form fields (performer type, eligible list, supervision minutes). No scheduling change yet.
2. Conflict check: technician clashes plus the short doctor block; the week plan and Book session use it.
3. Availability endpoint and booking-screen check use the same rule; session card shows technician and supervising doctor; completion records both.
4. Reports: technician workload.

## Open questions for the reviewer
- Does the doctor need to be present at the start, or anywhere in the session?
- Can one technician run two sessions at once (overlapping facials)?
- Who signs the record: technician, supervising doctor, or both?
