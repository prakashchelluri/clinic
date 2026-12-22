// Turning a typed line into a prescription row. Kept apart from the page so it can be tested.
export type RxItem = { medicineId?: string | null; name: string; dose?: string; route?: string; frequency?: string; durationDays?: number; instructions?: string };
const FREQ_WORDS = ['at night', 'once daily', 'twice daily', 'thrice daily', 'alternate days'];
/** "itra 100 1-0-1 7d after food" → the medicine whose name has those words, with frequency, days and how. */
export function parseRxLine(line: string, meds: any[]): RxItem | null {
  const freq = line.match(/\b([0-2]-[0-2]-[0-2](?:-[0-2])?)\b/)?.[1] ?? FREQ_WORDS.find((f) => line.toLowerCase().includes(f));
  const weeks = line.match(/\b(\d{1,2})\s*(?:w|wk|weeks?)\b/i)?.[1];
  const days = line.match(/\b(\d{1,3})\s*(?:d|days?)\b/i)?.[1] ?? (weeks ? String(Number(weeks) * 7) : undefined);
  const rest = line.replace(/\b[0-2]-[0-2]-[0-2](?:-[0-2])?\b/, '').replace(/\b\d{1,3}\s*(?:d|days?|w|wk|weeks?)\b/i, '').replace(new RegExp(FREQ_WORDS.join('|'), 'i'), '');
  const words = rest.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return null;
  // a number alone ("100") never picks a medicine: at least one word with letters must match, so "itra 100" does not become "Doxycycline 100 mg"
  const alpha = words.filter((w) => /[a-z]/.test(w));
  const score = (name: string) => { const n = name.toLowerCase(); const a = alpha.filter((w) => n.includes(w)).length; return a ? a + words.filter((w) => !/[a-z]/.test(w) && n.includes(w)).length + (n.startsWith(words[0]) ? 0.5 : 0) : 0; };
  const best = [...meds].sort((a, b) => score(b.name) - score(a.name))[0];
  const m = best && score(best.name) >= 1 ? best : null;
  const how = m ? words.filter((w) => !m.name.toLowerCase().includes(w)).join(' ') : '';
  return { name: m?.name ?? rest.trim(), medicineId: m?.id ?? null, dose: m?.defaults?.dose, route: m?.defaults?.route, frequency: freq ?? m?.defaults?.frequency, durationDays: days ? Number(days) : m?.defaults?.durationDays, instructions: how || m?.defaults?.instructions };
}

/** Doses a day from "1-0-1", "twice daily", "at night"…; null when it cannot be counted (SOS, "as directed"). */
export function dosesPerDay(freq: string | null | undefined): number | null {
  if (!freq) return null; const f = freq.toLowerCase().trim();
  const m = f.match(/^([0-2])-([0-2])-([0-2])(?:-([0-2]))?$/); if (m) return m.slice(1).filter(Boolean).reduce((n, x) => n + Number(x), 0);
  if (/once|at night|morning|at bedtime|daily$/.test(f) && !/twice|thrice/.test(f)) return 1;
  if (/twice/.test(f)) return 2; if (/thrice|three times/.test(f)) return 3;
  if (/alternate/.test(f)) return 0.5; if (/weekly/.test(f)) return 1 / 7;
  return null;
}
/** Units to dispense: units per dose × doses a day × days, rounded up; 1 for creams and lotions; null when it cannot be worked out.
 *  A syrup is counted in bottles: ml per dose × doses a day × days ÷ bottle size, and one bottle when the size is not known. */
export function qtyFor(i: { dose?: string | null; frequency?: string | null; durationDays?: number | null; route?: string | null }, med?: DoseMed | null): number | null {
  if (i.route && /topical|local|apply/i.test(i.route)) return 1;
  const ml = (i.dose ?? '').trim().match(/^(\d+(?:\.\d+)?)\s*ml$/i)?.[1];
  if (med?.form === 'syrup' || (ml && !med)) {
    const bottle = med?.defaults?.bottleMl; if (!bottle || !ml) return 1;
    const n = dosesPerDay(i.frequency); return n === null || !i.durationDays ? null : Math.max(1, Math.ceil((n * Number(ml) * i.durationDays) / bottle));
  }
  const per = dosesPerDay(i.frequency); if (per === null || !i.durationDays) return null;
  return Math.ceil(per * unitsPerDose(i.dose) * i.durationDays);
}
/** Units taken each time: "2 tab" → 2, "½" → 0.5. A strength ("500 mg", "0.1%", "5 ml") is not a count of units, so it is 1. */
export function unitsPerDose(dose: string | null | undefined): number {
  const d = (dose ?? '').trim().toLowerCase().replace('½', '0.5');
  const m = d.match(/^(\d+(?:\.\d+)?)\s*(?:tabs?|tablets?|caps?|capsules?|units?|drops?|puffs?|sachets?)?$/);
  return m ? Number(m[1]) || 1 : 1;
}

// --- weight-based dosing: set up once per medicine, worked out from the patient's weight ---
/** Strength is `mg` in `per` ml for a liquid, and `mg` in one tablet or capsule. `maxMg` caps the dose, or the day's total when basis is 'day'. */
export type Dosing = { mg: number; per?: number; mgPerKg: number; basis: 'dose' | 'day'; maxMg?: number };
export type DoseMed = { form?: string | null; defaults?: { dose?: string; dosing?: Dosing | null; bottleMl?: number } | null };
export const LIQUID_FORMS = ['syrup', 'inj'];
/** Forms dosed by body weight. Creams, gels and lotions go by the area treated, so they are not here. */
export const weighable = (form: string | null | undefined) => ['tab', 'cap', ...LIQUID_FORMS].includes(form ?? '');
export type Dose = { text: string; why: string } | { need: 'weight' | 'frequency' | 'smaller' };
/** The dose for this patient, or what is missing; null when the medicine has no dosing set up.
 *  Rounds down (ml to 0.1, tablets to a half, capsules whole) with a little leeway, so a maximum is not overshot. */
export function doseFor(med: DoseMed | null | undefined, weightKg: number, frequency?: string | null): Dose | null {
  const d = med?.defaults?.dosing; if (!d?.mg || !d.mgPerKg || !weighable(med?.form)) return null;
  if (!(weightKg > 0)) return { need: 'weight' };
  const times = d.basis === 'day' ? dosesPerDay(frequency) : 1;
  if (times === null || times < 1) return { need: 'frequency' }; // a daily total cannot be split over "SOS" or "weekly"
  const raw = weightKg * d.mgPerKg; const capped = d.maxMg ? Math.min(raw, d.maxMg) : raw; const target = capped / times;
  const liquid = LIQUID_FORMS.includes(med!.form!); const each = liquid ? d.mg / (d.per || 1) : d.mg; const step = liquid ? 0.1 : med!.form === 'cap' ? 1 : 0.5;
  const units = Number((Math.floor(target / each / step + (liquid ? 1e-6 : 0.1)) * step).toFixed(1));
  if (!units) return { need: 'smaller' };
  const n = (x: number) => Number(x.toFixed(1));
  const why = [`${n(weightKg)} kg × ${d.mgPerKg} mg/kg${d.basis === 'day' ? ' a day' : ''} = ${n(raw)} mg`, capped < raw ? `capped at ${d.maxMg} mg` : '', times > 1 ? `${n(target)} mg each of ${times} doses` : '', n(units * each) !== n(target) ? `gives ${n(units * each)} mg` : ''].filter(Boolean).join(' · ');
  return { text: `${units} ${liquid ? 'ml' : med!.form === 'cap' ? 'cap' : 'tab'}`, why };
}
/** What goes in "Unit per dose": the worked-out dose, blank while something is missing; the medicine's own default when it has no dosing. */
export function autoDose(med: DoseMed | null | undefined, weightKg: number, frequency?: string | null): string | undefined {
  const r = doseFor(med, weightKg, frequency); return r === null ? med?.defaults?.dose : 'text' in r ? r.text : '';
}

// The safety checks (allergy, same medicine twice, pregnancy, interactions) live in rxSafety.ts; re-exported for older imports.
export { ALLERGY_CLASSES, allergyHit, rxWarnings, pregnancyFlag } from './rxSafety.js';
/** "0 y"; "7 m" under two years when the date of birth is known; else the age in years; null when neither is known. */
export function ageText(p: { ageYears?: number | null; dob?: string | null }, now = new Date()): string | null {
  if (p.dob) { const b = new Date(p.dob); const m = (now.getFullYear() - b.getFullYear()) * 12 + now.getMonth() - b.getMonth() - (now.getDate() < b.getDate() ? 1 : 0); if (m >= 0) return m < 24 ? `${m} m` : `${Math.floor(m / 12)} y`; }
  return p.ageYears === null || p.ageYears === undefined ? null : `${p.ageYears} y`;
}

/** "5", "5 days", "2 weeks", "1 month" → days; a word (Stat, Till required …) stays a word. */
export const parseDuration = (t: string): { durationDays?: number; durationNote: string | null } => {
  const v = t.trim(); if (!v) return { durationDays: undefined, durationNote: null };
  const m = v.match(/^(\d{1,3})\s*(d|days?|w|wks?|weeks?|m|mons?|months?)?$/i);
  if (m) { const n = Number(m[1]) * (/^w/i.test(m[2] ?? '') ? 7 : /^m/i.test(m[2] ?? '') ? 30 : 1); return { durationDays: Math.min(365, n) || undefined, durationNote: null }; }
  return { durationDays: undefined, durationNote: v.slice(0, 40) };
};
/** "3 days", "2 weeks", "1 month" → days, for the follow-up box. */
export const parseAfter = (t: string): number | null => { const m = t.trim().match(/^(\d{1,3})\s*(d|days?|w|wks?|weeks?|m|mons?|months?)?$/i); return m ? Number(m[1]) * (/^w/i.test(m[2] ?? '') ? 7 : /^m/i.test(m[2] ?? '') ? 30 : 1) || null : null; };
export const afterText = (d: number) => (d % 30 === 0 ? `${d / 30} ${d === 30 ? 'month' : 'months'}` : d % 7 === 0 ? `${d / 7} ${d === 7 ? 'week' : 'weeks'}` : `${d} ${d === 1 ? 'day' : 'days'}`);
