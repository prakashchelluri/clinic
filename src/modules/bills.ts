import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { bill, charge, course, discountAsk, domainEvent, patient, payment, procedureCatalog, service, tenant, recommendation } from '../db/schema.js';
import type { Tx } from '../db/index.js';
import { route } from '../lib/route.js';
import { emit, todayIn } from '../lib/core.js';
import { HttpError, can } from '../lib/auth.js';
import { assertDayOpen } from './dayclose.js';
import { nextReceiptNo } from './billing.js';
import { findTest, testsFor } from '../lib/labTests.js';
import { ensureCourse, standing } from './courses.js';
import { advanceBalance, balancesOf, issueCredit, lineMoney, refundDone, refundFromAdvance, settle } from '../lib/money.js';
export { advanceBalance } from '../lib/money.js';

const Line = z.object({
  chargeId: z.string().uuid().optional(),         // an invoice already due
  procedureId: z.string().uuid().optional(),      // a procedure from the price list, billed now
  serviceId: z.string().uuid().optional(),        // a clinic service from the price list, billed now
  testName: z.string().trim().min(1).max(60).optional(), // a test, at its price in Settings › Lab tests
  testId: z.string().uuid().optional(),           // with testName: which test it is
  orderId: z.string().uuid().optional(),          // with testName: the doctor's order it bills
  pricePaise: z.number().int().optional(),        // with testName: the price shown on screen; a changed price is refused
  qty: z.number().int().min(1).max(20).default(1),
  recommendationId: z.string().uuid().optional(), // a doctor's procedure or package: the whole treatment (what is not invoiced yet)
  sittings: z.number().int().min(1).max(60).default(1),
  discountPaise: z.number().int().min(0).max(100_000_000).default(0),
}).refine((l) => [l.chargeId, l.procedureId, l.serviceId, l.testName, l.recommendationId].filter(Boolean).length === 1, 'One of chargeId, procedureId, serviceId, testName or recommendationId');

const Bill = z.object({
  patientId: z.string().uuid(),
  lines: z.array(Line).max(20).default([]),       // none: the money is all advance
  extraDiscountPaise: z.number().int().min(0).max(100_000_000).default(0), // off the whole bill, shared across the lines that can take a discount
  reason: z.string().trim().max(200).default(''),
  // 'advance' = paid from the patient's advance balance
  parts: z.array(z.object({ method: z.enum(['cash', 'upi', 'card', 'bank', 'emi', 'advance']), amountPaise: z.number().int().positive().max(100_000_000), reference: z.string().trim().max(60).optional(), lender: z.string().trim().max(60).optional() })).max(5).default([]),
  keepExtraAsAdvance: z.boolean().default(false), // more than the bill: the rest goes to the patient's advance
  idempotencyKey: z.string().min(8).max(80),
});


type Item = { what: string; gross: number; prior: number; disc: number; canDiscount: boolean; why?: string; chargeId?: string; billId?: string; courseId?: string; procedureId?: string; at: string; ln?: number; tax?: number; isNew?: boolean; sessions?: number; testId?: string; orderId?: string };
type BillBody = z.infer<typeof Bill>;

const paidOn = async (tx: Tx, ids: string[]) => {
  if (!ids.length) return new Map<string, number>();
  const rows = await tx.select({ id: payment.chargeId, n: sql<number>`coalesce(sum(amount_paise),0)::int` }).from(payment).where(inArray(payment.chargeId, ids)).groupBy(payment.chargeId);
  return new Map(rows.map((r) => [r.id!, r.n]));
};

/** Discounts waiting for approval, by invoice and by course: what the desk must not collect until someone decides. */
export async function waitingOff(tx: Tx, t: string, patientId: string) {
  const asks = await tx.select().from(discountAsk).where(and(eq(discountAsk.tenantId, t), eq(discountAsk.patientId, patientId), eq(discountAsk.status, 'pending')));
  const m = new Map<string, number>();
  for (const a of asks) for (const l of a.lines) { const k = l.chargeId ?? l.courseId!; m.set(k, (m.get(k) ?? 0) + l.offPaise); }
  return m;
}

export function billRoutes(app: FastifyInstance) {
  route(app, 'post', '/bills', 'payment.record', async (req, tx) => takeBill(req, tx, Bill.parse(req.body)));

  /** Record payment: money from the patient, not for one item. It clears the oldest dues first; whatever is left becomes the patient's advance. */
  route(app, 'post', '/patients/:id/payments', 'payment.record', async (req, tx) => {
    const p = z.object({ amountPaise: z.number().int().positive().max(100_000_000), method: z.enum(['cash', 'upi', 'card', 'bank', 'emi']), reference: z.string().trim().max(60).optional(), lender: z.string().trim().max(60).optional(), idempotencyKey: z.string().min(8).max(80) }).parse(req.body);
    const t = req.ctx.tenantId; const pid = (req.params as any).id;
    const dues = await tx.select().from(charge).where(and(eq(charge.tenantId, t), eq(charge.patientId, pid), eq(charge.status, 'due'))).orderBy(charge.createdAt);
    const bal = await balancesOf(tx, t, dues); const waiting = await waitingOff(tx, t, pid);
    const open = dues.filter((c) => (bal.get(c.id) ?? 0) - (waiting.get(c.id) ?? 0) > 0);
    return takeBill(req, tx, { patientId: pid, lines: open.map((c) => ({ chargeId: c.id, qty: 1, sittings: 1, discountPaise: 0 })), extraDiscountPaise: 0, reason: '', keepExtraAsAdvance: true, idempotencyKey: p.idempotencyKey,
      parts: [{ method: p.method, amountPaise: p.amountPaise, reference: p.reference, lender: p.lender }] });
  });
  moreBillRoutes(app);
}

/**
 * One bill: invoices already due, items from the price list and the doctor's treatments (each invoiced once, as a whole), with a discount per line
 * and one off the whole bill, paid now in up to four modes, or partly, or not at all (the rest stays due). Prices are never typed.
 * A discount within the clinic limit, from someone allowed to give one, applies at once. Anything else waits for an approver;
 * meanwhile only the discounted amount can be taken, and the rest stays open until they decide.
 */
async function takeBill(req: any, tx: Tx, b: BillBody) {
    const t = req.ctx.tenantId; const ctx = req.ctx;
    const dup = await tx.select({ p: domainEvent.payload }).from(domainEvent).where(and(eq(domainEvent.tenantId, t), eq(domainEvent.type, 'bill.created'), sql`${domainEvent.payload}->>'key' = ${b.idempotencyKey}`)).limit(1);
    if (dup.length) return { ...(dup[0].p as any), repeated: true };
    if (b.parts.some((p) => p.method !== 'advance')) await assertDayOpen(tx, ctx); // the advance used on a bill moves no money: allowed after the day is closed
    for (const p of b.parts) if (p.method === 'emi' && (!p.lender || !p.reference)) throw new HttpError(400, 'EMI_NEEDS_LENDER_AND_APPROVAL_CODE');
    const pt = await tx.select({ id: patient.id }).from(patient).where(and(eq(patient.id, b.patientId), eq(patient.tenantId, t))).then((r) => r[0]);
    if (!pt) throw new HttpError(404, 'PATIENT_NOT_FOUND');
    const waiting = await waitingOff(tx, t, b.patientId);

    // what each line is and what is owed on it now
    const items: Item[] = [];
    const chargeIds = b.lines.map((l) => l.chargeId).filter(Boolean) as string[];
    if (new Set(chargeIds).size !== chargeIds.length) throw new HttpError(400, 'SAME_INVOICE_TWICE');
    const paid = await paidOn(tx, chargeIds);
    // money ever taken on a line (even if it later moved to the advance): a discount is only given before any money is taken
    const tookMoney = new Set(chargeIds.length ? (await tx.select({ id: payment.chargeId }).from(payment).where(and(eq(payment.tenantId, t), inArray(payment.chargeId, chargeIds), sql`${payment.amountPaise} > 0`))).map((r) => r.id!) : []);
    const left = await balancesOf(tx, t, chargeIds.length ? await tx.select({ id: charge.id, amountPaise: charge.amountPaise }).from(charge).where(and(eq(charge.tenantId, t), inArray(charge.id, chargeIds))) : []);
    for (const l of b.lines) {
      if (l.chargeId) {
        const c = await tx.select().from(charge).where(and(eq(charge.id, l.chargeId), eq(charge.tenantId, t), eq(charge.patientId, b.patientId))).then((r) => r[0]);
        if (!c) throw new HttpError(404, 'CHARGE_NOT_FOUND');
        const owing = (left.get(c.id) ?? 0) - (waiting.get(c.id) ?? 0);
        if (c.status !== 'due' || owing <= 0) throw new HttpError(409, 'NOTHING_DUE', { chargeId: c.id });
        const why = c.visitId ? 'NO_DISCOUNT_ON_CONSULTATION' : c.description.startsWith('Pharmacy') ? 'NO_DISCOUNT_ON_PHARMACY' : (paid.get(c.id) ?? 0) > 0 || tookMoney.has(c.id) ? 'DISCOUNT_ONLY_BEFORE_PAYMENT' : waiting.has(c.id) ? 'DISCOUNT_ALREADY_WAITING' : undefined;
        items.push({ what: c.description, gross: owing, prior: c.discountPaise, disc: l.discountPaise, canDiscount: !why, why, chargeId: c.id, billId: c.billId ?? undefined, at: c.createdAt, ln: c.lineNo ?? 0 });
      } else if (l.procedureId) {
        const p = await tx.select().from(procedureCatalog).where(and(eq(procedureCatalog.id, l.procedureId), eq(procedureCatalog.tenantId, t))).then((r) => r[0]);
        if (!p) throw new HttpError(404, 'PROCEDURE_NOT_FOUND');
        if (!p.pricePaise) throw new HttpError(400, 'NO_PRICE_ON_THE_PRICE_LIST');
        items.push({ what: l.qty > 1 ? `${p.name} × ${l.qty}` : p.name, gross: p.pricePaise * l.qty, prior: 0, disc: l.discountPaise, canDiscount: true, isNew: true, tax: p.taxRateBp, procedureId: p.id, at: new Date().toISOString() });
      } else if (l.testName) {
        const tests = await testsFor(tx, t);
        const test = l.testId ? tests.find((x) => x.id === l.testId) : findTest(tests, l.testName);
        if (!test?.pricePaise || !test.billedHere) throw new HttpError(400, 'NO_PRICE_ON_THE_PRICE_LIST');
        if (l.pricePaise !== undefined && l.pricePaise !== test.pricePaise) throw new HttpError(409, 'PRICE_CHANGED', { pricePaise: test.pricePaise });
        const what = `Test: ${test.name}`;
        if (l.orderId && !(await tx.select({ id: recommendation.id }).from(recommendation).where(and(eq(recommendation.id, l.orderId), eq(recommendation.tenantId, t), eq(recommendation.patientId, b.patientId), eq(recommendation.kind, 'investigation'))).then((r) => r[0]))) throw new HttpError(404, 'ORDER_NOT_FOUND');
        // one test is billed once in 30 days for the patient, under any of its names, unless the earlier invoice was cancelled
        const names = [test.name, ...test.aliases].map((n) => `test: ${n}`.toLowerCase());
        const billed = await tx.select({ id: charge.id }).from(charge).where(and(eq(charge.tenantId, t), eq(charge.patientId, b.patientId), sql`${charge.status} <> 'cancelled'`,
          sql`(${charge.createdAt} > now() - interval '30 days' and (${charge.testId} = ${test.id} or ${inArray(sql`lower(${charge.description})`, names)}))${l.orderId ? sql` or ${charge.recommendationId} = ${l.orderId}` : sql``}`)).limit(1);
        if (billed.length || items.some((i) => i.testId === test.id)) throw new HttpError(409, 'TEST_ALREADY_BILLED', { what });
        items.push({ what, gross: test.pricePaise, prior: 0, disc: l.discountPaise, canDiscount: true, isNew: true, tax: 0, testId: test.id, orderId: l.orderId, at: new Date().toISOString() });
      } else if (l.serviceId) {
        const s = await tx.select().from(service).where(and(eq(service.id, l.serviceId), eq(service.tenantId, t))).then((r) => r[0]);
        if (!s) throw new HttpError(404, 'SERVICE_NOT_FOUND');
        if (s.feeCategoryId) throw new HttpError(400, 'CONSULTATION_AT_CHECK_IN'); // a visit type is charged at check-in, where its fee rules apply
        if (!s.pricePaise) throw new HttpError(400, 'NO_PRICE_ON_THE_PRICE_LIST');
        items.push({ what: l.qty > 1 ? `${s.name} × ${l.qty}` : s.name, gross: s.pricePaise * l.qty, prior: 0, disc: l.discountPaise, canDiscount: true, isNew: true, tax: 0, at: new Date().toISOString() });
      } else {
        const c = await ensureCourse(tx, ctx, l.recommendationId!);
        if (c.patientId !== b.patientId) throw new HttpError(404, 'PLAN_NOT_FOUND');
        const st = await standing(tx, t, c);
        if (st.uninvoicedPaise <= 0) throw new HttpError(409, 'ALREADY_INVOICED');
        if (c.validUntil && c.validUntil < todayIn(ctx.timezone)) throw new HttpError(409, 'PACKAGE_EXPIRED', { validUntil: c.validUntil });
        const proc = c.procedureId ? await tx.select({ n: procedureCatalog.name, tax: procedureCatalog.taxRateBp }).from(procedureCatalog).where(eq(procedureCatalog.id, c.procedureId)).then((r) => r[0]) : null;
        const n = st.uninvoicedSessions || c.sittings;
        items.push({ what: `${proc?.n ?? 'Procedure'}${c.packageName ? ` (${c.packageName})` : ''} · ${n} session${n === 1 ? '' : 's'}${st.invoiced ? ' added' : ''}`, gross: st.uninvoicedPaise, prior: 0, disc: l.discountPaise, canDiscount: true, courseId: c.id, procedureId: c.procedureId ?? undefined, isNew: true, tax: proc?.tax ?? 0, at: new Date().toISOString(), sessions: n });
      }
    }
    // a package is invoiced whole: every procedure of it still to invoice goes on the same invoice
    const onBill = new Set(items.map((i) => i.courseId).filter(Boolean));
    for (const id of onBill) {
      const c = await tx.select().from(course).where(eq(course.id, id!)).then((r) => r[0]); if (!c?.packageGroup) continue;
      const sibs = await tx.select().from(course).where(and(eq(course.tenantId, t), eq(course.patientId, b.patientId), eq(course.packageGroup, c.packageGroup)));
      for (const s of sibs) if (!onBill.has(s.id) && (await standing(tx, t, s)).uninvoicedPaise > 0) throw new HttpError(400, 'A_PACKAGE_IS_INVOICED_WHOLE', { packageName: c.packageName });
    }

    // the discount: per line, then the extra shared across the lines that can take one, in proportion
    const bad = items.find((i) => i.disc > 0 && !i.canDiscount); if (bad) throw new HttpError(400, bad.why!);
    if (b.extraDiscountPaise > 0) {
      const room = items.filter((i) => i.canDiscount); const base = room.reduce((s, i) => s + i.gross - i.disc, 0);
      if (!base) throw new HttpError(400, 'NOTHING_TO_DISCOUNT');
      let left = b.extraDiscountPaise;
      room.forEach((i, k) => { const share = k === room.length - 1 ? left : Math.round((b.extraDiscountPaise * (i.gross - i.disc)) / base / 100) * 100; i.disc += share; left -= share; }); // whole rupees per line; the last takes the rest
    }
    for (const i of items) if (i.disc >= i.gross && i.disc > 0) // an item for free is not a discount; the bill-wide one says so as such
      throw new HttpError(400, b.extraDiscountPaise > 0 ? 'EXTRA_DISCOUNT_TOO_BIG' : 'DISCOUNT_MORE_THAN_THE_ITEM', { what: i.what });
    const off = items.reduce((s, i) => s + i.disc, 0);
    if (off > 0 && b.reason.length < 3) throw new HttpError(400, 'REASON_REQUIRED');
    const ten = await tx.select().from(tenant).where(eq(tenant.id, t)).then((r) => r[0]);
    const cap = Number((ten?.settings as any)?.discountCapPct ?? 10);
    const off_ = items.filter((i) => i.disc > 0); const listSum = off_.reduce((s, i) => s + i.gross + i.prior, 0);
    const pct = listSum ? Math.round(((off + off_.reduce((s, i) => s + i.prior, 0)) / listSum) * 1000) / 10 : 0; // what was already taken off these lines counts too
    const ask = off > 0 && (!can(req.perms, 'discount.give') || (pct > cap && !can(req.perms, 'discount.approve')));

    // new items become one invoice, in the order entered. A discount that may be given now is printed on it (price, discount, amount);
    // on an invoice already issued it is a credit note (an issued line never changes). One waiting for approval leaves the invoice at full price.
    let newBill: string | undefined;
    for (const i of items) if (i.isNew) {
      const now = off > 0 && !ask ? i.disc : 0;
      const [row] = await tx.insert(charge).values({ billId: newBill, tenantId: t, patientId: b.patientId, description: i.what, amountPaise: i.gross - now, discountPaise: now, discountReason: now ? b.reason : null,
        taxRateBp: i.tax ?? 0, courseId: i.courseId ?? null, procedureId: i.procedureId ?? null, sessions: i.sessions ?? null, testId: i.testId ?? null, recommendationId: i.orderId ?? null, status: 'due' }).returning();
      if (i.courseId) await tx.update(course).set({ lockedAt: sql`coalesce(${course.lockedAt}, now())` }).where(eq(course.id, i.courseId)); // invoiced: the price holds
      i.chargeId = row.id; i.at = row.createdAt; i.ln = row.lineNo ?? 0; i.billId = row.billId ?? undefined; newBill = row.billId ?? undefined;
      if (now) await emit(tx, ctx, 'charge.discounted', 'charge', row.id, { reason: b.reason, discountPaise: now, pct });
    }
    let askId: string | null = null;
    if (off > 0 && !ask) {
      const issued = off_.filter((i) => !i.isNew);
      for (const billId of [...new Set(issued.map((i) => i.billId!))])
        await issueCredit(tx, ctx, { billId, patientId: b.patientId, reason: `Discount: ${b.reason}`, lines: issued.filter((i) => i.billId === billId).map((i) => ({ chargeId: i.chargeId!, amountPaise: i.disc, what: `Discount on ${i.what}` })) });
    } else if (ask) {
      const [row] = await tx.insert(discountAsk).values({ tenantId: t, patientId: b.patientId, reason: b.reason, askedBy: ctx.name, listPaise: listSum, offPaise: off,
        lines: off_.map((i) => ({ chargeId: i.chargeId!, what: i.what, listPaise: i.gross + i.prior, offPaise: i.disc })) }).returning();
      askId = row.id;
      await emit(tx, ctx, 'discount.asked', 'discount_ask', row.id, { offPaise: off, pct, capPct: cap, reason: b.reason });
    }

    // the money: the invoices, oldest first; anything beyond the bill goes to the advance
    const payable = items.reduce((s, i) => s + i.gross - i.disc, 0);
    const total = b.parts.reduce((s, p) => s + p.amountPaise, 0);
    const fromAdvance = b.parts.filter((p) => p.method === 'advance').reduce((s, p) => s + p.amountPaise, 0);
    if (fromAdvance) { const bal = await advanceBalance(tx, t, b.patientId); if (fromAdvance > bal) throw new HttpError(400, 'MORE_THAN_THE_ADVANCE', { balancePaise: bal }); }
    const extra = total - payable;
    if (extra > 0 && (!b.keepExtraAsAdvance || extra > total - fromAdvance)) throw new HttpError(400, 'MORE_THAN_DUE', { duePaise: payable }); // the advance never pays into itself
    const emiIn = b.parts.filter((p) => p.method === 'emi').reduce((s, p) => s + p.amountPaise, 0);
    if (emiIn > Math.max(0, payable - fromAdvance)) throw new HttpError(400, 'EMI_MORE_THAN_DUE', { duePaise: Math.max(0, payable - fromAdvance) }); // the lender pays for the bill, never into the advance
    if (!items.length && total <= 0) throw new HttpError(400, 'NOTHING_TO_BILL');
    if (!items.some((i) => i.isNew) && off === 0 && total <= 0) throw new HttpError(400, 'NOTHING_TO_SAVE'); // only old dues ticked, nothing taken: nothing happens
    const targets = [...items].sort((x, y) => x.at.localeCompare(y.at) || (x.ln ?? 0) - (y.ln ?? 0)).map((i) => ({ i, room: i.gross - i.disc })); // oldest first, then in line order
    const receiptNo = total - fromAdvance ? await nextReceiptNo(tx, t, ctx.timezone) : null; // a receipt is for money handed over
    let seq = 0;
    const put = (v: Partial<typeof payment.$inferInsert> & { amountPaise: number; method: string }) => tx.insert(payment).values({ tenantId: t, patientId: b.patientId, receiptNo: v.method === 'advance' ? null : receiptNo, receivedBy: ctx.userId, idempotencyKey: `${b.idempotencyKey}#${seq++}`, ...v });
    // the advance is used first, so new money is what is left for the rest (and for any extra)
    const order = (m: string) => (m === 'advance' ? 0 : m === 'emi' ? 1 : 2); // the advance first, then EMI, so any extra is money handed over
    for (const part of [...b.parts].sort((x, y) => order(x.method) - order(y.method))) {
      let rest = part.amountPaise;
      for (const g of targets) {
        if (!rest) break; if (!g.room) continue;
        const take = Math.min(rest, g.room); rest -= take; g.room -= take;
        await put({ chargeId: g.i.chargeId, amountPaise: take, method: part.method, reference: part.reference ?? null, lender: part.lender ?? null });
        if (part.method === 'advance') await put({ advance: true, amountPaise: -take, method: 'advance', reference: g.i.what.slice(0, 60) });
      }
      if (rest > 0) await put({ advance: true, amountPaise: rest, method: part.method, reference: part.reference ?? null, lender: part.lender ?? null }); // kept as advance
    }
    await settle(tx, t, items.map((i) => i.chargeId!));
    if (askId) await tx.update(discountAsk).set({ paidPaise: total }).where(eq(discountAsk.id, askId));
    const out = { key: b.idempotencyKey, receiptNo, paidPaise: total, payablePaise: payable, balancePaise: Math.max(0, payable - total), keptAsAdvancePaise: Math.max(0, total - payable), advancePaise: await advanceBalance(tx, t, b.patientId), offPaise: off, pct, capPct: cap, askId, waitingForApproval: ask,
      bills: items.length ? await tx.selectDistinct({ id: bill.id, invoiceNo: bill.invoiceNo }).from(charge).innerJoin(bill, eq(bill.id, charge.billId)).where(inArray(charge.id, items.map((i) => i.chargeId!))) : [] };
    await emit(tx, ctx, 'bill.created', 'patient', b.patientId, out);
    if (total) await emit(tx, ctx, 'payment.recorded', 'patient', b.patientId, { amountPaise: total, methods: b.parts.map((p) => p.method), receiptNo });
    return { ...out, repeated: false };
}

function moreBillRoutes(app: FastifyInstance) {
  /** Give back what is left of the advance: money out today, with a reason, by someone who may refund. */
  route(app, 'post', '/patients/:id/advance/refund', 'payment.refund', async (req, tx) => {
    const b = z.object({ amountPaise: z.number().int().positive().max(100_000_000), method: z.enum(['cash', 'upi', 'card', 'bank']), reference: z.string().trim().max(60).optional(), reason: z.string().trim().min(3, 'Say why').max(200), idempotencyKey: z.string().min(8).max(80).optional() }).parse(req.body);
    const done = await refundDone(tx, req.ctx.tenantId, b.idempotencyKey); if (done) return { ...done, balancePaise: await advanceBalance(tx, req.ctx.tenantId, (req.params as any).id) };
    await assertDayOpen(tx, req.ctx);
    const r = await refundFromAdvance(tx, req.ctx, { patientId: (req.params as any).id, parts: [{ amountPaise: b.amountPaise, method: b.method, reference: b.reference }], reason: b.reason, key: b.idempotencyKey });
    return { balancePaise: r.balancePaise, receiptNo: r.voucherNo };
  });

  /** Discounts waiting for a decision (or one patient's, any state). Anyone who sees fees sees them; only an approver decides. */
  route(app, 'get', '/discount-asks', 'fees.invoices', async (req, tx) => {
    const q = req.query as any; const t = req.ctx.tenantId;
    const where = q.patientId ? and(eq(discountAsk.tenantId, t), eq(discountAsk.patientId, String(q.patientId))) : and(eq(discountAsk.tenantId, t), eq(discountAsk.status, 'pending'));
    const rows = await tx.select({ a: discountAsk, name: patient.fullName, phone: patient.phone, no: patient.patientNo }).from(discountAsk).innerJoin(patient, eq(patient.id, discountAsk.patientId)).where(where).orderBy(discountAsk.createdAt).limit(100);
    const ids = [...new Set(rows.flatMap((r) => r.a.lines.map((l) => l.chargeId).filter(Boolean)))] as string[];
    const got = await paidOn(tx, ids);
    const nos = ids.length ? await tx.select({ id: charge.id, no: bill.invoiceNo }).from(charge).innerJoin(bill, eq(bill.id, charge.billId)).where(inArray(charge.id, ids)) : [];
    return rows.map((r) => ({ ...r.a, invoices: [...new Set(r.a.lines.map((l) => nos.find((n) => n.id === l.chargeId)?.no).filter(Boolean))] as string[], paidPaise: r.a.lines.reduce((s, l) => s + (l.chargeId ? got.get(l.chargeId) ?? 0 : 0), 0) || r.a.paidPaise, patient: { id: r.a.patientId, fullName: r.name, phone: r.phone, patientNo: r.no }, pct: Math.round((r.a.offPaise / Math.max(1, r.a.listPaise)) * 1000) / 10 }));
  });

  /** Approve: the discount comes off the invoices (and the course). Say no: the amount stays due, as billed. */
  route(app, 'post', '/discount-asks/:id/decide', 'discount.approve', async (req, tx) => {
    const b = z.object({ action: z.enum(['approve', 'reject']) }).parse(req.body);
    const t = req.ctx.tenantId;
    const a = await tx.select().from(discountAsk).where(and(eq(discountAsk.id, (req.params as any).id), eq(discountAsk.tenantId, t))).then((r) => r[0]);
    if (!a) throw new HttpError(404, 'NOT_FOUND');
    if (a.status !== 'pending') throw new HttpError(409, 'ALREADY_DECIDED', { status: a.status });
    if (b.action === 'approve') { // the invoice stays as issued: the approved discount is a credit note against it
      const live = (await tx.select().from(charge).where(and(eq(charge.tenantId, t), inArray(charge.id, a.lines.map((l) => l.chargeId).filter(Boolean) as string[])))).filter((c) => ['due', 'paid'].includes(c.status));
      // never more than is still left of each line (part of it may have been taken off since the discount was asked for)
      const lm = await lineMoney(tx, t, live.map((c) => c.id));
      let given = 0;
      for (const billId of [...new Set(live.map((c) => c.billId!))]) {
        const lines = a.lines.map((l) => { const c = live.find((x) => x.id === l.chargeId && x.billId === billId); return c ? { chargeId: c.id, amountPaise: Math.min(l.offPaise, c.amountPaise - lm.credited(c.id)), what: `Discount on ${l.what}` } : null; })
          .filter((l): l is { chargeId: string; amountPaise: number; what: string } => !!l && l.amountPaise > 0);
        if (lines.length) { await issueCredit(tx, req.ctx, { billId, patientId: a.patientId, reason: `Discount approved: ${a.reason}`, lines }); given += lines.reduce((s, l) => s + l.amountPaise, 0); }
      }
      if (!given) { // nothing left to take a discount off: the request has nothing to decide
        const [w] = await tx.update(discountAsk).set({ status: 'withdrawn', decidedBy: req.ctx.name, decidedAt: new Date().toISOString() }).where(eq(discountAsk.id, a.id)).returning();
        return w;
      }
    }
    const [row] = await tx.update(discountAsk).set({ status: b.action === 'approve' ? 'approved' : 'rejected', decidedBy: req.ctx.name, decidedAt: new Date().toISOString() }).where(eq(discountAsk.id, a.id)).returning();
    await emit(tx, req.ctx, b.action === 'approve' ? 'discount.approved' : 'discount.rejected', 'discount_ask', a.id, { offPaise: a.offPaise, patientId: a.patientId });
    return row;
  });
}
