// The clinic's lab tests. A clinic's first read copies its old name list and prices into the table and links the orders already made.
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import { labTest, recommendation, tenant } from '../db/schema.js';
import type { Tx } from '../db/index.js';
import { DEFAULT_LAB_TESTS, labTestsOf } from './lists.js';
import { LAB_PARAMS } from './labs.js';

export type LabTest = typeof labTest.$inferSelect;
/** Capitals and spaces never make two tests. */
export const tidy = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();
/** By its name or another name of it. Never by guesswork. */
export const findTest = <T extends { name: string; aliases: string[] }>(tests: T[], name: string): T | undefined => {
  const k = tidy(name);
  return tests.find((x) => tidy(x.name) === k) ?? tests.find((x) => x.aliases.some((a) => tidy(a) === k));
};

const read = (tx: Tx, t: string) => tx.select().from(labTest).where(eq(labTest.tenantId, t)).orderBy(asc(labTest.sortOrder), asc(labTest.name));

export async function testsFor(tx: Tx, t: string): Promise<LabTest[]> {
  const have = await read(tx, t);
  if (have.length) return have;
  const s: any = (await tx.select({ s: tenant.settings }).from(tenant).where(eq(tenant.id, t)).then((r) => r[0]?.s)) ?? {};
  const prices: Record<string, number> = s.labTestPrices ?? {};
  const price = new Map(Object.entries(prices).map(([k, v]) => [tidy(k), v]));
  const rows = new Map<string, { name: string; active: boolean }>();
  const add = (name: string, active: boolean) => { if (!rows.has(tidy(name))) rows.set(tidy(name), { name: name.trim().replace(/\s+/g, ' '), active }); };
  for (const n of labTestsOf(s) as string[]) add(n, true);
  for (const n of DEFAULT_LAB_TESTS) add(n, false); // a standard test the clinic took off its list
  for (const p of LAB_PARAMS) add(p.name, true);    // everything the pad offers is in Settings
  for (const n of Object.keys(prices)) add(n, false); // priced but no longer listed: kept for review
  await tx.insert(labTest).values([...rows].map(([k, r], i) => ({ tenantId: t, name: r.name, active: r.active, pricePaise: price.get(k) ?? null, sortOrder: i }))).onConflictDoNothing();
  const all = await read(tx, t);
  await linkOrders(tx, t, all);
  return all;
}

/** Orders with no test yet are linked where the written name is a test's name or another name of it. Invoices are never touched. */
export async function linkOrders(tx: Tx, t: string, tests: LabTest[]) {
  const open = await tx.select({ id: recommendation.id, notes: recommendation.notes }).from(recommendation)
    .where(and(eq(recommendation.tenantId, t), eq(recommendation.kind, 'investigation'), isNull(recommendation.testId)));
  const by = new Map<string, string[]>();
  for (const r of open) { const hit = r.notes ? findTest(tests, r.notes) : undefined; if (hit) by.set(hit.id, [...(by.get(hit.id) ?? []), r.id]); }
  for (const [testId, ids] of by) await tx.update(recommendation).set({ testId }).where(inArray(recommendation.id, ids));
}
