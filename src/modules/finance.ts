import type { FastifyInstance } from 'fastify';
import { and, asc, desc, eq, gte, inArray, isNull, lt, lte, sql } from 'drizzle-orm';
import { appUser, charge, course, dayClose, expense, medicine, patient, payment, pharmacySale, procedureCatalog, stockBatch, stockMove } from '../db/schema.js';
import type { Tx } from '../db/index.js';
import { route } from '../lib/route.js';
import { chargeBalance } from '../lib/money.js';
import { addDays, daysBetween, todayIn } from '../lib/core.js';
import { HttpError } from '../lib/auth.js';
import { dayBounds } from './billing.js';
import { moneyByDay } from './dayclose.js';
import { marginOf, pharmacySaleLines } from './pharmacyReports.js';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const okDay = (d: unknown): d is string => typeof d === 'string' && DAY.test(d) && !Number.isNaN(Date.parse(d + 'T00:00:00Z'));

/**
 * Stock that left without being sold, at the batch's cost: hand write-offs (expired, damaged, lost, a return not fit to sell) and
 * count shortages. What counts and corrections added is totalled apart, never netted. A return to the vendor is not a loss.
 */
async function stockLoss(tx: Tx, t: string, tz: string, start: string, end: string) {
  const moves = await tx.select({ x: stockMove, med: medicine.name, batch: stockBatch.batchNo, expiry: stockBatch.expiry, cost: stockBatch.costPaise }).from(stockMove)
    .innerJoin(medicine, eq(medicine.id, stockMove.medicineId)).innerJoin(stockBatch, eq(stockBatch.id, stockMove.batchId))
    .where(and(eq(stockMove.tenantId, t), inArray(stockMove.kind, ['adjust', 'count']), gte(stockMove.createdAt, start), lt(stockMove.createdAt, end))).orderBy(desc(stockMove.createdAt));
  const sum = { expired: 0, returned: 0, other: 0, shortage: 0, added: 0 };
  const rows = moves.map(({ x, med, batch, expiry, cost }) => {
    const day = todayIn(tz, new Date(x.createdAt));
    // 'Written off: returned by the patient' is the note a pharmacy return writes
    const type: keyof typeof sum = x.change > 0 ? 'added' : x.kind === 'count' ? 'shortage' : x.note?.startsWith('Written off: returned') ? 'returned' : expiry < day || /expir/i.test(x.note ?? '') ? 'expired' : 'other';
    const qty = Math.abs(x.change); sum[type] += qty * cost;
    return { id: x.id, day, medicine: med, batchNo: batch, type, qty, reason: x.note ?? x.docNo ?? '', costPaise: cost ? qty * cost : null, by: x.byName };
  });
  return { rows, ...sum, totalPaise: sum.expired + sum.returned + sum.other + sum.shortage, uncosted: rows.filter((r) => r.type !== 'added' && r.costPaise === null).length };
}

/**
 * The owner's Accounts page in one call: what came in by source over any period (the same ledger as End of day),
 * what went out, the comparison period, the pharmacy margin, and what is not in yet.
 */
export function financeRoutes(app: FastifyInstance) {
  route(app, 'get', '/finance', 'finance.read', async (req, tx) => {
    const t = req.ctx.tenantId; const tz = req.ctx.timezone; const q = req.query as any; const today = todayIn(tz);
    const to = okDay(q.to) ? q.to : today; const from = okDay(q.from) ? q.from : to.slice(0, 8) + '01';
    if (from > to) throw new HttpError(400, 'BAD_RANGE');
    if (daysBetween(from, to) > 366) throw new HttpError(400, 'RANGE_TOO_LONG');
    const len = daysBetween(from, to);
    const prevTo = okDay(q.prevTo) ? q.prevTo : addDays(from, -1); const prevFrom = okDay(q.prevFrom) ? q.prevFrom : addDays(prevTo, -len);

    const cur = await moneyByDay(tx, t, tz, from, to);
    const prev = await moneyByDay(tx, t, tz, prevFrom, prevTo);

    const exRows = await tx.select({ e: expense, by: appUser.name }).from(expense).leftJoin(appUser, eq(appUser.id, expense.enteredBy))
      .where(and(eq(expense.tenantId, t), gte(expense.day, from), lte(expense.day, to), isNull(expense.voidedAt))).orderBy(desc(expense.day), desc(expense.createdAt));
    const prevOut = (await tx.select({ n: sql<number>`coalesce(sum(amount_paise),0)::int` }).from(expense)
      .where(and(eq(expense.tenantId, t), gte(expense.day, prevFrom), lte(expense.day, prevTo), isNull(expense.voidedAt))))[0]?.n ?? 0;
    const exByDay: Record<string, number> = {}; const cats: Record<string, { totalPaise: number; n: number }> = {};
    for (const { e } of exRows) { exByDay[e.day] = (exByDay[e.day] ?? 0) + e.amountPaise; (cats[e.category] ??= { totalPaise: 0, n: 0 }); cats[e.category].totalPaise += e.amountPaise; cats[e.category].n++; }

    const closes = await tx.select().from(dayClose).where(and(eq(dayClose.tenantId, t), gte(dayClose.day, from), lte(dayClose.day, to)));
    const closedOn = new Map(closes.map((c) => [c.day, { by: c.closedBy, at: c.createdAt }]));
    // every day with money or spending, and today while it is in the range
    const days = [];
    for (let d = from; d <= to; d = addDays(d, 1)) {
      const m = cur.days[d]; const ex = exByDay[d] ?? 0;
      if (!m && !ex && d !== today) continue;
      days.push({ day: d, money: m ?? null, alloc: cur.alloc[d] ?? null, expensesPaise: ex, closed: closedOn.get(d) ?? null, today: d === today });
    }

    // pharmacy: what the bills made in the range took (GST included), and the margin the margin downloads show for the same dates
    const { start, end } = { start: dayBounds(from, tz).start, end: dayBounds(to, tz).end };
    const sales = await tx.select({ total: pharmacySale.totalPaise, returns: pharmacySale.returns }).from(pharmacySale).where(and(eq(pharmacySale.tenantId, t), gte(pharmacySale.createdAt, start), lt(pharmacySale.createdAt, end)));
    const soldPaise = sales.reduce((n, s) => n + s.total - (s.returns ?? []).reduce((k, r) => k + r.refundPaise, 0), 0);
    const margin = marginOf(await pharmacySaleLines(tx, t, tz, from, to));

    // not in yet: owed by patients (any date), EMI the lender has not paid, and what went back or was let go in the range
    const dueRows = await tx.select({ c: charge, bal: chargeBalance, name: patient.fullName, phone: patient.phone, no: patient.patientNo }).from(charge).innerJoin(patient, eq(patient.id, charge.patientId))
      .where(and(eq(charge.tenantId, t), eq(charge.status, 'due'))).orderBy(asc(charge.createdAt));
    const owed = new Map<string, { patientId: string; name: string; phone: string | null; patientNo: string; totalPaise: number; since: string; items: string[] }>();
    for (const r of dueRows) {
      if (r.bal <= 0) continue;
      const o = owed.get(r.c.patientId) ?? { patientId: r.c.patientId, name: r.name, phone: r.phone, patientNo: r.no, totalPaise: 0, since: todayIn(tz, new Date(r.c.createdAt)), items: [] };
      o.totalPaise += r.bal; o.items.push(r.c.description); owed.set(r.c.patientId, o); // what is still owed on it, part payments taken off
    }
    const emi = (await tx.select({ n: sql<number>`count(*)::int`, total: sql<number>`coalesce(sum(${payment.amountPaise}),0)::int` }).from(payment)
      .where(and(eq(payment.tenantId, t), eq(payment.method, 'emi'), isNull(payment.settledAt))))[0];
    const refunds = (await tx.select({ p: payment, name: patient.fullName, what: charge.description }).from(payment).innerJoin(patient, eq(patient.id, payment.patientId)).leftJoin(charge, eq(charge.id, payment.chargeId))
      .where(and(eq(payment.tenantId, t), lt(payment.amountPaise, 0), gte(payment.receivedAt, start), lt(payment.receivedAt, end),
        sql`${payment.method} <> 'advance'`, // a move into or out of the advance is bookkeeping, not money out
        sql`(${charge.description} is null or ${charge.description} not like 'Pharmacy%')`)).orderBy(asc(payment.receivedAt))) // pharmacy returns are counted from the sale below
      .map((r) => ({ kind: 'refund', name: r.name, what: r.what ?? (r.p.receiptNo ? `Refund ${r.p.receiptNo}` : 'Refund'), method: r.p.method, day: todayIn(tz, new Date(r.p.receivedAt)), amountPaise: -r.p.amountPaise }));
    const pharmacyBack = (await tx.select({ s: pharmacySale, name: patient.fullName }).from(pharmacySale).innerJoin(patient, eq(patient.id, pharmacySale.patientId))
      .where(and(eq(pharmacySale.tenantId, t), gte(pharmacySale.createdAt, addDays(from, -90)), lt(pharmacySale.createdAt, end))))
      .flatMap(({ s, name }) => (s.returns ?? []).filter((r) => r.at >= start && r.at < end).map((r) => ({ kind: 'refund', name: s.buyerName ?? name, what: `Pharmacy return, bill ${s.invoiceNo}`, method: r.method, day: todayIn(tz, new Date(r.at)), amountPaise: r.refundPaise })));
    const waived = (await tx.select({ c: charge, name: patient.fullName }).from(charge).innerJoin(patient, eq(patient.id, charge.patientId))
      .where(and(eq(charge.tenantId, t), eq(charge.status, 'waived'), gte(charge.createdAt, start), lt(charge.createdAt, end))).orderBy(asc(charge.createdAt)))
      .map((r) => ({ kind: 'waived', name: r.name, what: r.c.description + (r.c.adjustmentReason ? ` · ${r.c.adjustmentReason}` : ''), method: null, day: todayIn(tz, new Date(r.c.createdAt)), amountPaise: r.c.amountPaise }));

    const outPaise = exRows.reduce((s, r) => s + r.e.amountPaise, 0);
    // courses priced by the doctor in the period: so the accounts see a price above or below the standard came from the doctor, agreed by the patient
    const dp = await tx.select({ c: course, patient: patient.fullName, patientNo: patient.patientNo, procedure: procedureCatalog.name }).from(course).innerJoin(patient, eq(patient.id, course.patientId)).leftJoin(procedureCatalog, eq(procedureCatalog.id, course.procedureId))
      .where(and(eq(course.tenantId, t), eq(course.priceSource, 'doctor'), gte(course.createdAt, dayBounds(from, tz).start), lt(course.createdAt, dayBounds(to, tz).end))).orderBy(desc(course.createdAt));
    const doctorPrices = dp.map((x) => ({ id: x.c.id, day: new Date(x.c.createdAt).toLocaleDateString('en-CA', { timeZone: tz }), patient: x.patient, patientNo: x.patientNo, procedure: x.procedure, sittings: x.c.sittings,
      totalPaise: x.c.totalPaise, standardPaise: x.c.standardPaise, doctor: x.c.priceBy, recordedBy: x.c.agreedBy }));
    return {
      from, to, prevFrom, prevTo, today,
      income: cur.total, prevIncome: prev.total, outPaise, prevOutPaise: prevOut,
      days,
      expenses: { n: exRows.length, byCategory: Object.entries(cats).map(([category, v]) => ({ category, ...v })).sort((a, b) => b.totalPaise - a.totalPaise),
        rows: exRows.map((r) => ({ id: r.e.id, day: r.e.day, description: r.e.description, category: r.e.category, method: r.e.method, amountPaise: r.e.amountPaise, enteredByName: r.by })) },
      pharmacy: { soldPaise, ...margin },
      stockLoss: await stockLoss(tx, t, tz, start, end),
      owed: { totalPaise: [...owed.values()].reduce((s, o) => s + o.totalPaise, 0), patients: [...owed.values()] },
      emi: { n: emi?.n ?? 0, totalPaise: emi?.total ?? 0 },
      givenBack: [...refunds, ...pharmacyBack, ...waived].sort((a, b) => a.day.localeCompare(b.day)),
      doctorPrices,
    };
  });
}
