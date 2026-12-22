/** Where an ordered test stands for payment. An order carries its test's id; wording that matches no test stays unlinked.
 *  outside: an outside lab bills it. quiet: nothing to say (the clinic prices no test, or this person sees no prices). */
export type LabTest = { id: string; name: string; aliases: string[]; billedHere: boolean; active: boolean; pricePaise: number | null };
export type TestState = { name: string; status: 'billed' | 'ready' | 'unpriced' | 'unlisted' | 'outside' | 'quiet'; testId?: string; orderId?: string; key?: string; paise?: number; askedBy?: string; askedAt?: string };
export type TestOrder = { id?: string; kind: string; notes?: string | null; status: string; createdAt: string; testId?: string | null; priceAskedAt?: string | null; priceAskedBy?: string | null };
export type TestPricing = { tests?: LabTest[]; charges?: { description: string; status: string; createdAt: string; testId?: string | null; recommendationId?: string | null }[]; now?: number };

/** Capitals and spaces never make two tests (the server does the same). */
const tidy = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();
const MONTH = 30 * 86400000; // the server refuses a second invoice for the same test within 30 days
const find = (tests: LabTest[], name: string) => tests.find((x) => tidy(x.name) === tidy(name)) ?? tests.find((x) => x.aliases.some((a) => tidy(a) === tidy(name)));

export function testState(name: string, order: Partial<TestOrder> | undefined, { tests = [], charges = [], now = Date.now() }: TestPricing): TestState {
  const test = tests.find((x) => x.id === order?.testId) ?? find(tests, name);
  const texts = (test ? [test.name, ...test.aliases] : [name]).map((n) => tidy(`Test: ${n}`));
  const base = { name, testId: test?.id, orderId: order?.id, key: test?.name ?? name, askedBy: order?.priceAskedBy ?? undefined, askedAt: order?.priceAskedAt ?? undefined };
  // billed for this order: its own invoice, one made after it was ordered, or one so recent that the server would refuse another
  const billed = charges.some((c) => c.status !== 'cancelled' && ((!!order?.id && c.recommendationId === order.id)
    || (((!!test && c.testId === test.id) || texts.includes(tidy(c.description)))
      && ((!!order?.createdAt && new Date(c.createdAt) >= new Date(order.createdAt)) || now - new Date(c.createdAt).getTime() < MONTH))));
  if (billed) return { ...base, status: 'billed' };
  if (test && !test.billedHere) return { ...base, status: 'outside' };
  if (test?.pricePaise) return { ...base, status: 'ready', paise: test.pricePaise };
  if (!tests.some((x) => x.pricePaise) && !order?.priceAskedAt) return { ...base, status: 'quiet' };
  return { ...base, status: test ? 'unpriced' : 'unlisted' };
}

/** Every test ordered and not cancelled, once per test (the latest order of it). */
export function orderedTests(recs: TestOrder[], p: TestPricing): TestState[] {
  const latest = new Map<string, TestOrder>();
  for (const r of recs) {
    if (r.kind !== 'investigation' || r.status === 'cancelled' || !r.notes) continue;
    const k = r.testId ?? find(p.tests ?? [], r.notes)?.id ?? tidy(r.notes);
    const have = latest.get(k);
    if (!have || new Date(r.createdAt) > new Date(have.createdAt)) latest.set(k, r);
  }
  return [...latest.values()].map((r) => testState(r.notes!, r, p));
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
