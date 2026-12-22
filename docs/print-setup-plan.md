# Print setup: plan (22 Dec 2026; all three steps built)

Design: https://claude.ai/artifact/GJD516EGWBSW72ZL68zddY

## Goal
Each hospital prints the prescription, invoice and small bills on its own letterhead or format, set up in Settings without a developer.

## Today
| Paper | Built in | Size |
|---|---|---|
| Prescription, results sheet | `web/src/pages/PrintRx.tsx` | A5, fixed |
| Invoice, refund slip | `web/src/billing.tsx` | browser default |
| Receipt | `web/src/invoices.tsx` | browser default |
| Estimate | `web/src/courses.tsx` | browser default |
| Pharmacy bill | `web/src/pages/Pharmacy.tsx` | narrow, fixed |

Each writes its own header. Only logo, address, phone and footer can be changed.

Two gaps in the pharmacy bill:
- The address never prints: the server reads `settings.address`, Settings saves `settings.print.address`.
- The drug licence number cannot be entered anywhere.

## Design

### Settings shape (per clinic, in `tenant.settings.print`, no migration)
```ts
print: {
  // already there: address, phone, footer, logoUrl, rx { lang, outOfRangeOnly, vitals }
  drugLicence, email,
  paper: {
    rx:      { size: 'A4'|'A5', head: 'app'|'image'|'preprinted', imageUrl?, margins: { top, bottom, left, right }, show: {...}, footer? },
    invoice: { size: 'A4'|'A5', head, imageUrl?, margins, show: {...}, footer? },
    bill:    { size: '80mm'|'58mm'|'A5'|'A4', head, imageUrl?, margins, show: {...}, title?, footer? },
  }
}
```
- `invoice` covers invoice, refund slip and estimate. `bill` covers receipt and pharmacy bill.
- No `paper` set means today's output (app header, A5 Rx), so nothing changes for a running clinic.
- One zod schema on `PATCH /admin/clinic`: margins 0 to 100 mm, known `show` keys only.

### Letterhead
- One full-page PNG or JPG per paper type, matching its size, under 3 MB. PDF is not accepted (export it as an image).
- Uploaded like the logo (`/admin/clinic/letterhead/:paper`), served from the same public brand route. It holds no patient data.
- Print: `@page { margin: 0 }`, the image fixed behind the page, and margins held by a table `thead`/`tfoot` spacer so they repeat on page 2.
- Pre-printed: same margins, no image.

### One shared frame
`web/src/paper.ts`: given the config and the body, returns the page (size, header or letterhead, margins, footer). The five builders drop their own header and CSS page rules and call it. The Rx uses the same rules as a React wrapper.

No template editor, no drag-and-drop, no per-hospital code.

### Always printed (cannot be switched off)
- Prescription: patient, date, medicines, allergies. Doctor name and reg. no. may be off only when the letterhead carries them.
- Bills: number, date, GSTIN and tax split when registered, HSN, and on pharmacy bills drug licence, batch, expiry.

## Order of work
1. Fix the two pharmacy gaps.
2. Shared frame, Settings › Printing for the prescription (three header choices, paper size, margins, preview, test page).
3. Invoice and small bill tabs (sizes, show/hide, title, footer).

## Checks before calling it done
- Unit check: schema rejects bad sizes and margins; a clinic with no `paper` renders as today.
- Print to PDF for every paper × header choice, including a two-page prescription.
- Real printer at the hospital: A4/A5 pre-printed alignment and the thermal roll. PDF cannot prove this.

## Open questions
1. Which printers: 80 mm or 58 mm thermal, or A4/A5 only?
2. Does any hospital need a different letterhead per doctor or per branch? Assumed one per clinic.
3. Can the hospital share its letterhead file and one sample bill?

## Built differently from the plan
- Invoice and small bill start on "Printer's own" paper size, so an untouched clinic prints as before.
- Name, address, GSTIN and drug licence are not switches on bills. The doctor on pharmacy bills is not either.
- No UPI QR on bills: receipts and pharmacy bills are paid when printed.
