/** Takes anything that could be about a patient out of an error text: quoted words, ids, phone numbers, dates, what follows a "?".
 *  Browser and server both use it. No imports: it runs in both. */
export const scrub = (s: string) => s
  .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f-]{20,}/gi, ':id')
  .replace(/"[^"\n]*"|“[^”\n]*”|`[^`\n]*`/g, '"…"')
  .replace(/'[^'\n]{25,}'/g, "'…'")
  .replace(/\?[^\s:)]*/g, '')
  .replace(/\S+@\S+\.\S+/g, (m) => (/^https?:|^\(?https?:|\.js/.test(m) ? m : '…'))
  .replace(/\+?\d[\d -]{5,}\d/g, '…');
/** /patients/0b1c…/visits → /patients/:id/visits; anything that is not a plain word is an id or a token. */
export const scrubPage = (p: string) => p.split('?')[0].split('/').map((x) => (/^[a-z-]{0,30}$/i.test(x) ? x : ':id')).join('/').slice(0, 120);
