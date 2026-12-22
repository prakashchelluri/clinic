/** The page frame for money papers (Settings › Printing). `invoice`: invoice, refund slip, estimate. `bill`: receipt and pharmacy bill.
 *  The seller's name, address, GSTIN and drug licence are not switches: GST and drug rules want them on the paper (on a letterhead,
 *  the picture carries the name and address, and the numbers still print). */
export type DocKind = 'invoice' | 'bill';
export type DocPaper = {
  size: 'auto' | 'A4' | 'A5' | '80mm' | '58mm'; // auto: whatever paper the printer is set to, as before this setting
  head: 'app' | 'image' | 'preprinted'; imageUrl?: string;
  margins: { top: number; bottom: number; left: number; right: number }; // mm, used on a letterhead
  show: { logo: boolean; patient: boolean; signature: boolean; receivedBy: boolean; notTaken: boolean };
  footer: string; pharmacyTitle: string; pharmacyFooter: string; // empty: the built-in line
};
export const docPaper = (print: any, kind: DocKind): DocPaper => {
  const p = print?.paper?.[kind] ?? {};
  return { size: 'auto', head: 'app', footer: '', pharmacyTitle: '', pharmacyFooter: '', ...p,
    margins: { top: 42, bottom: 28, left: 12, right: 12, ...p.margins }, show: { logo: true, patient: true, signature: false, receivedBy: true, notTaken: true, ...p.show } };
};

export const esc = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

/** The clinic's block at the top. `ids`: GSTIN and drug licence; `sub`: e.g. the pharmacy's name under the clinic's. */
export function headHtml(paper: DocPaper, name: string, print: any, ids: (string | false | null | undefined)[] = [], sub = '') {
  const reg = ids.filter(Boolean) as string[];
  if (paper.head !== 'app') return sub || reg.length ? `<div>${sub ? `<b>${esc(sub)}</b>` : ''}<div class="s m">${reg.map(esc).join(' · ')}</div></div>` : '';
  const logo = paper.show.logo && print?.logoUrl ? `<img src="${esc(print.logoUrl)}" alt="" style="display:block;height:44px;max-width:150px;object-fit:contain;margin:0 0 6px">` : '';
  return `<div>${logo}<h1>${esc(name)}</h1>${sub ? `<div><b>${esc(sub)}</b></div>` : ''}<div class="s m">${[print?.address, print?.phone, ...reg].filter(Boolean).map(esc).join(' · ')}</div></div>`;
}
export const signHtml = (paper: DocPaper, name: string) => (paper.show.signature ? `<p class="s m" style="margin-top:44px;text-align:right">For ${esc(name)} · signature</p>` : '');

const MM = { A4: [210, 297], A5: [148, 210] } as const;
const ROLL = { '80mm': [72, 11], '58mm': [48, 9.5] } as const; // printable width in mm, text size in px

/** The whole document. A roll gets no page size: its length is whatever was bought, and the printer's driver holds its width. */
export function pageHtml(paper: DocPaper, title: string, css: string, body: string) {
  const roll = ROLL[paper.size as '80mm']; const sheet = MM[paper.size as 'A4'];
  const own = !!sheet && paper.head !== 'app'; const m = paper.margins;
  const page = roll ? `@page{margin:0}body{width:${roll[0]}mm;max-width:none;margin:0 auto;padding:2mm 0;font-size:${roll[1]}px}h1{font-size:${roll[1] + 3}px}.m,.s{font-size:${roll[1] - 0.5}px}`
    : !sheet ? '' : !own ? `@page{size:${paper.size};margin:10mm}@media print{body{margin:0;max-width:none}}`
    : `@page{size:${paper.size};margin:0}body{width:${sheet[0]}mm;max-width:none;margin:0 auto;padding:0;position:relative}@media print{body{width:auto}.lh{position:fixed!important}}
.lh{position:absolute;left:0;top:0;width:${sheet[0]}mm;height:${sheet[1]}mm}.sheet{width:100%;border-collapse:collapse;margin:0;position:relative}.sheet>*>tr>td{border:0;padding:0;text-align:left;vertical-align:top}.sheet>tbody>tr>td{padding:0 ${m.right}mm 0 ${m.left}mm}`;
  const img = own && paper.head === 'image' && paper.imageUrl ? `<img class="lh" src="${esc(paper.imageUrl)}" alt="">` : '';
  const inner = own ? `${img}<table class="sheet"><thead><tr><td style="height:${m.top}mm"></td></tr></thead><tbody><tr><td>${body}</td></tr></tbody><tfoot><tr><td style="height:${m.bottom}mm"></td></tr></tfoot></table>` : body;
  return `<!doctype html><meta charset="utf-8"><title>${esc(title)}</title><style>${css}${page}</style>${inner}`;
}
