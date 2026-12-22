/** Where an ordered test stands for payment. Tests are matched by name (they have no id yet), ignoring capitals, as the server does.
 *  quiet: nothing to say (the clinic has no test prices, or this person sees none). */
export type TestState = { name: string; status: 'billed' | 'ready' | 'unpriced' | 'unlisted' | 'quiet'; key?: string; paise?: number };
export type TestPricing = { prices?: Record<string, number>; listed?: string[]; charges?: { description: string; status: string; createdAt: string }[]; now?: number };

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const MONTH = 30 * 86400000; // the server refuses a second invoice for the same test within 30 days

export function testState(name: string, orderedAt: string | undefined, { prices, listed = [], charges = [], now = Date.now() }: TestPricing): TestState {
  const key = Object.keys(prices ?? {}).find((k) => same(k, name));
  const what = `Test: ${key ?? name}`;
  // billed for this order: invoiced after it was ordered, or so lately that the server would refuse another
  const billed = charges.some((c) => c.status !== 'cancelled' && same(c.description, what)
    && ((!!orderedAt && new Date(c.createdAt) >= new Date(orderedAt)) || now - new Date(c.createdAt).getTime() < MONTH));
  if (billed) return { name, status: 'billed', key: key ?? name };
  if (key) return { name, status: 'ready', key, paise: prices![key] };
  if (!prices || !Object.keys(prices).length) return { name, status: 'quiet' };
  return { name, status: listed.some((t) => same(t, name)) ? 'unpriced' : 'unlisted' };
}

/** Every test ordered and not cancelled, once by name (the latest order of it). */
export function orderedTests(recs: { kind: string; notes?: string | null; status: string; createdAt: string }[], p: TestPricing): TestState[] {
  const latest = new Map<string, { name: string; at: string }>();
  for (const r of recs) {
    if (r.kind !== 'investigation' || r.status === 'cancelled' || !r.notes) continue;
    const have = latest.get(r.notes.toLowerCase());
    if (!have || new Date(r.createdAt) > new Date(have.at)) latest.set(r.notes.toLowerCase(), { name: r.notes, at: r.createdAt });
  }
  return [...latest.values()].map((t) => testState(t.name, t.at, p));
}

export const whyNot = (s: TestState) => (s.status === 'unlisted' ? 'Not in the test list' : 'Missing price');

/** "1 of 5 tests missing price: Serum zinc", or null when nothing blocks. */
export function blockedTests(all: TestState[]) {
  const bad = all.filter((s) => s.status === 'unpriced' || s.status === 'unlisted');
  if (!bad.length) return null;
  const of = `${bad.length} of ${all.length} test${all.length === 1 ? '' : 's'}`;
  const text = bad.every((s) => s.status === 'unpriced') ? `${of} missing price: ${bad.map((s) => s.name).join(', ')}`
    : `${of} cannot be billed: ${bad.map((s) => `${s.name} (${whyNot(s).toLowerCase()})`).join(', ')}`;
  return { bad, text, none: !all.some((s) => s.status === 'ready') }; // none: nothing is left that can be collected now
}
