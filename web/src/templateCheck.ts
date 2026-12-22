// A template keeps its own copy of each medicine, test and procedure. This checks that copy against today's lists.
import type { LabTest } from './testPricing';

/** A list that has not loaded yet is left undefined, and nothing is judged against it. */
export type Catalog = { medicines?: any[]; procedures?: any[]; tests?: LabTest[] };
/** unlisted: a test name that is not in Lab tests. It is still added (the doctor's order stands); the other two are not. */
export type Why = 'inactive' | 'removed' | 'unlisted';
export type Problem = { type: 'medicine' | 'test' | 'procedure'; name: string; why: Why };

const tidy = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();

export function medicineProblem(i: { name: string; medicineId?: string | null }, meds?: any[]): Why | null {
  if (!meds) return null;
  if (i.medicineId) { const m = meds.find((x) => x.id === i.medicineId); return !m ? 'removed' : m.active === false ? 'inactive' : null; }
  // typed by hand: only a name the clinic has switched off is held back
  const same = meds.filter((x) => tidy(x.name) === tidy(i.name));
  return same.length && same.every((x) => x.active === false) ? 'inactive' : null;
}

export function testProblem(name: string, tests?: LabTest[]): Why | null {
  if (!tests) return null;
  const hit = tests.find((x) => tidy(x.name) === tidy(name)) ?? tests.find((x) => x.aliases.some((a) => tidy(a) === tidy(name)));
  return !hit ? 'unlisted' : hit.active ? null : 'inactive';
}

/** The configuration only sends active procedures, so one that is missing is inactive or removed. */
export const procedureProblem = (id: string | null | undefined, procs?: any[]): Why | null => (id && procs && !procs.some((x) => x.id === id) ? 'inactive' : null);

/** Everything wrong in a section template (medicines or tests) or a whole-pad template. */
export function templateProblems(t: any, c: Catalog): Problem[] {
  const out: Problem[] = [];
  const meds = t.kind === 'medicine' ? t.payload?.items : t.kind ? [] : t.prescription;
  const tests: string[] = t.kind === 'tests' ? (t.payload?.tests ?? []).map((x: any) => x.name) : t.kind ? [] : (t.recommendations ?? []).filter((r: any) => r.kind === 'investigation' && r.notes).map((r: any) => r.notes);
  for (const i of meds ?? []) { const why = medicineProblem(i, c.medicines); if (why) out.push({ type: 'medicine', name: i.name, why }); }
  for (const name of tests) { const why = testProblem(name, c.tests); if (why) out.push({ type: 'test', name, why }); }
  if (!t.kind) for (const r of t.recommendations ?? []) { const why = r.kind === 'procedure' ? procedureProblem(r.procedureId, c.procedures) : null; if (why) out.push({ type: 'procedure', name: r.procedureId, why }); }
  return out;
}

export const whyWord: Record<Why, string> = { inactive: 'inactive', removed: 'removed', unlisted: 'not in Lab tests' };

/** "Not added: Doxycycline 100 mg (inactive)", or nothing when all of it went in. */
export const notAdded = (skipped: { name: string; why: Why }[]) => (skipped.length ? `Not added: ${skipped.map((s) => `${s.name} (${whyWord[s.why]})`).join(', ')}.` : '');
