/** "The same medicine, another brand", for the counter and the server. No imports: it runs in both. */
type Med = { name: string; generic?: string | null; form?: string | null; strength?: string | null; packSize?: number | null };
const genericKey = (g?: string | null) => (g ?? '').toLowerCase().split(/\+|,|&|\/|\band\b|\bwith\b/).map((x) => x.replace(/[^a-z0-9]/g, '')).filter(Boolean).sort().join('+');
/** The strength column, else the amounts written in the name ("Doxycycline 100 mg"); '' when not known. */
const strengthKey = (m: Med) => (m.strength?.trim() || (m.name.match(/\d+(\.\d+)?\s*(mg|mcg|g|ml|iu|%)(?![a-z])/gi) ?? []).join('+')).toLowerCase().replace(/\s/g, '');
/** Same molecule, and the same strength and form where both are known. Tablets must also come in the same strip size:
 *  the prescription counts strips, so another size would change how much is left on it. */
export function sameMedicine(a: Med, b: Med) {
  const g = genericKey(a.generic); if (!g || g !== genericKey(b.generic)) return false;
  if (a.form && b.form && a.form !== b.form) return false;
  if (['tab', 'cap'].includes(a.form ?? b.form ?? '') && (a.packSize ?? 1) !== (b.packSize ?? 1)) return false;
  const x = strengthKey(a), y = strengthKey(b);
  return !x || !y || x === y;
}
