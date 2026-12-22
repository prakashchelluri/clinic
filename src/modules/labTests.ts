import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { and, desc, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import { charge, labTest, patient, recommendation } from '../db/schema.js';
import type { Tx } from '../db/index.js';
import { route } from '../lib/route.js';
import { emit } from '../lib/core.js';
import { HttpError, can } from '../lib/auth.js';
import { findTest, linkOrders, testsFor, tidy, type LabTest } from '../lib/labTests.js';

const Name = z.string().trim().min(1).max(60).transform((s) => s.replace(/\s+/g, ' '));
const Price = z.number().int().min(100).max(10_000_000).nullable();
const Fields = z.object({ name: Name, pricePaise: Price, billedHere: z.boolean(), active: z.boolean(), aliases: z.array(Name).max(20) }).partial();

/** No name or other name may belong to two tests. */
function free(tests: LabTest[], names: string[], selfId?: string) {
  for (const n of names) {
    const hit = findTest(tests.filter((x) => x.id !== selfId), n);
    if (hit) throw new HttpError(409, 'TEST_NAME_IN_USE', { name: hit.name, testId: hit.id });
  }
}
const oneTest = (tests: LabTest[], id: string) => { const x = tests.find((y) => y.id === id); if (!x) throw new HttpError(404, 'TEST_NOT_FOUND'); return x; };

/** Orders the desk cannot bill: no such test, or a test billed here with no price. Only the last 90 days, newest first. */
async function needsAttention(tx: Tx, t: string, tests: LabTest[]) {
  const rows = await tx.select({ r: recommendation, patient: patient.fullName }).from(recommendation)
    .innerJoin(patient, eq(patient.id, recommendation.patientId))
    .where(and(eq(recommendation.tenantId, t), eq(recommendation.kind, 'investigation'), ne(recommendation.status, 'cancelled'), sql`${recommendation.createdAt} > now() - interval '90 days'`))
    .orderBy(desc(recommendation.createdAt));
  const priced = tests.some((x) => x.pricePaise);
  const billed = rows.length ? new Set((await tx.select({ id: charge.recommendationId }).from(charge).where(and(eq(charge.tenantId, t), inArray(charge.recommendationId, rows.map((x) => x.r.id)), ne(charge.status, 'cancelled')))).map((c) => c.id)) : new Set();
  const out = new Map<string, { name: string; testId: string | null; patientId: string; patient: string; orderedAt: string; askedBy: string | null; orders: number }>();
  for (const { r, patient: who } of rows) {
    if (!r.notes || billed.has(r.id)) continue;
    const test = tests.find((x) => x.id === r.testId) ?? findTest(tests, r.notes);
    if (test && (!test.billedHere || test.pricePaise)) continue;
    if (!priced && !r.priceAskedAt) continue; // a clinic that prices no tests is not nagged
    const k = test?.id ?? tidy(r.notes); const have = out.get(k);
    if (have) { have.orders++; have.askedBy ??= r.priceAskedBy; continue; }
    out.set(k, { name: test?.name ?? r.notes, testId: test?.id ?? null, patientId: r.patientId, patient: who, orderedAt: r.createdAt, askedBy: r.priceAskedBy, orders: 1 });
  }
  return [...out.values()].sort((a, b) => Number(!!b.askedBy) - Number(!!a.askedBy));
}

export function labTestRoutes(app: FastifyInstance) {
  /** What the desk and the pad match against. No prices for someone who sees no money. */
  route(app, 'get', '/lab-tests', null, async (req, tx) => {
    const see = can(req.perms, 'fees.see');
    return { tests: (await testsFor(tx, req.ctx.tenantId)).map((x) => ({ id: x.id, name: x.name, aliases: x.aliases, billedHere: x.billedHere, active: x.active, pricePaise: see ? x.pricePaise : null })) };
  });
  route(app, 'get', '/admin/lab-tests', 'config.write', async (req, tx) => {
    const tests = await testsFor(tx, req.ctx.tenantId);
    return { tests, needs: await needsAttention(tx, req.ctx.tenantId, tests) };
  });
  route(app, 'post', '/admin/lab-tests', 'config.write', async (req, tx) => {
    const t = req.ctx.tenantId; const b = Fields.required({ name: true }).parse(req.body);
    const tests = await testsFor(tx, t); free(tests, [b.name, ...(b.aliases ?? [])]);
    const [row] = await tx.insert(labTest).values({ ...b, tenantId: t, sortOrder: tests.length }).returning();
    await linkOrders(tx, t, [...tests, row]);
    await emit(tx, req.ctx, 'lab_test.saved', 'lab_test', row.id, b);
    return row;
  });
  /** A renamed test keeps its id, price and orders; the old wording stays as another name. */
  route(app, 'patch', '/admin/lab-tests/:id', 'config.write', async (req, tx) => {
    const t = req.ctx.tenantId; const b = Fields.parse(req.body);
    const tests = await testsFor(tx, t); const cur = oneTest(tests, (req.params as any).id);
    let aliases = b.aliases ?? cur.aliases;
    if (b.name && tidy(b.name) !== tidy(cur.name)) aliases = [...aliases.filter((a) => tidy(a) !== tidy(b.name!)), cur.name];
    free(tests, [...(b.name ? [b.name] : []), ...aliases], cur.id);
    req.auditBefore = cur;
    const [row] = await tx.update(labTest).set({ ...b, aliases }).where(eq(labTest.id, cur.id)).returning();
    await linkOrders(tx, t, tests.map((x) => (x.id === row.id ? row : x)));
    await emit(tx, req.ctx, 'lab_test.saved', 'lab_test', row.id, b);
    return row;
  });
  /** "Same test, different wording": every unlinked order with that wording gets the test. */
  route(app, 'post', '/admin/lab-tests/link', 'config.write', async (req, tx) => {
    const t = req.ctx.tenantId; const b = z.object({ name: Name, testId: z.string().uuid(), remember: z.boolean().default(true) }).parse(req.body);
    const tests = await testsFor(tx, t); const cur = oneTest(tests, b.testId);
    if (b.remember && !findTest([cur], b.name)) {
      free(tests, [b.name], cur.id);
      await tx.update(labTest).set({ aliases: [...cur.aliases, b.name] }).where(eq(labTest.id, cur.id));
    }
    const open = await tx.select({ id: recommendation.id, notes: recommendation.notes }).from(recommendation)
      .where(and(eq(recommendation.tenantId, t), eq(recommendation.kind, 'investigation'), isNull(recommendation.testId)));
    const ids = open.filter((r) => r.notes && tidy(r.notes) === tidy(b.name)).map((r) => r.id);
    if (ids.length) await tx.update(recommendation).set({ testId: cur.id }).where(inArray(recommendation.id, ids));
    await emit(tx, req.ctx, 'lab_test.linked', 'lab_test', cur.id, { name: b.name, orders: ids.length });
    return { linked: ids.length };
  });
  /** Two tests that are one: names combine, unbilled orders move, the duplicate is made inactive. Billed orders and invoices stay. */
  route(app, 'post', '/admin/lab-tests/:id/merge', 'config.write', async (req, tx) => {
    const t = req.ctx.tenantId; const b = z.object({ intoId: z.string().uuid() }).parse(req.body);
    const tests = await testsFor(tx, t); const from = oneTest(tests, (req.params as any).id); const into = oneTest(tests, b.intoId);
    if (from.id === into.id) throw new HttpError(400, 'SAME_TEST');
    await tx.update(labTest).set({ aliases: [...into.aliases, from.name, ...from.aliases] }).where(eq(labTest.id, into.id));
    // its own name is moved out of the way so it can be found only as the other test
    await tx.update(labTest).set({ active: false, aliases: [], name: `${from.name} (merged)`.slice(0, 60), pricePaise: null }).where(eq(labTest.id, from.id));
    await tx.update(recommendation).set({ testId: into.id }).where(and(eq(recommendation.tenantId, t), eq(recommendation.testId, from.id),
      sql`not exists (select 1 from charge c where c.recommendation_id = ${recommendation.id} and c.status <> 'cancelled')`));
    await emit(tx, req.ctx, 'lab_test.merged', 'lab_test', into.id, { from: from.name });
    return { ok: true };
  });
  /** Reception asks for a price. Asking twice changes nothing. */
  route(app, 'post', '/orders/:id/request-price', 'payment.record', async (req, tx) => {
    const t = req.ctx.tenantId; const id = z.string().uuid().parse((req.params as any).id);
    const at = and(eq(recommendation.id, id), eq(recommendation.tenantId, t), eq(recommendation.kind, 'investigation'));
    const r = await tx.select().from(recommendation).where(at).then((x) => x[0]);
    if (!r) throw new HttpError(404, 'NOT_FOUND');
    if (!r.priceAskedAt) {
      await tx.update(recommendation).set({ priceAskedAt: new Date().toISOString(), priceAskedBy: req.ctx.name }).where(at);
      await emit(tx, req.ctx, 'lab_test.price_asked', 'recommendation', id, { test: r.notes, patientId: r.patientId });
    }
    return { ok: true };
  });
}
