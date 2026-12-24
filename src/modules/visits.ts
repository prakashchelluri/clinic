import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { and, eq, sql, asc, desc, gt, gte, lte, ilike, or, inArray } from 'drizzle-orm';
import jsonLogic from 'json-logic-js';
import { visit, appointment, patient, feeCategory, charge, payment, recommendation, practitioner, encounter, session, procedureCatalog, prescriptionItem, procedureSession, calendarBlock } from '../db/schema.js';
import type { Tx } from '../db/index.js';
import { route } from '../lib/route.js';
import { emit, nextNumber, todayIn, daysBetween, addDays } from '../lib/core.js';
import { HttpError, can, type Ctx } from '../lib/auth.js';
import { Vitals } from './rxpad.js';
import { assertDayOpen } from './dayclose.js';
import { nextReceiptNo } from './billing.js';
import { windowsForDay, nowHHMM } from './scheduling.js';

/** How many patients may be inside the consultation room at once. ponytail: fixed for every clinic; a tenant setting if one asks. */
export const ROOM_MAX = 3;

/** Facts the fee-category eligibility rules can look at. */
async function eligibilityContext(tx: Tx, ctx: Ctx, patientId: string) {
  const t = ctx.tenantId; const today = todayIn(ctx.timezone);
  const p = await tx.select().from(patient).where(and(eq(patient.id, patientId), eq(patient.tenantId, t))).then((r) => r[0]);
  if (!p) throw new HttpError(404, 'PATIENT_NOT_FOUND');
  const lastPaid = await tx.select({ at: payment.receivedAt }).from(payment).innerJoin(charge, eq(charge.id, payment.chargeId))
    .where(and(eq(payment.tenantId, t), eq(payment.patientId, patientId), gt(payment.amountPaise, 0), sql`${charge.description} like 'Consultation%'`)).orderBy(desc(payment.receivedAt)).limit(1).then((r) => r[0]);
  const openCourse = await tx.select({ id: recommendation.id }).from(recommendation)
    .where(and(eq(recommendation.tenantId, t), eq(recommendation.patientId, patientId), eq(recommendation.kind, 'procedure'), sql`${recommendation.status} in ('open','contacted','scheduled')`)).limit(1);
  const visits = await tx.select({ n: sql<number>`count(*)::int` }).from(visit).where(and(eq(visit.tenantId, t), eq(visit.patientId, patientId)));
  return {
    patient: { referralCard: p.referralCard, ageYears: p.ageYears },
    days_since_last_paid_consult: lastPaid ? daysBetween(todayIn(ctx.timezone, new Date(lastPaid.at)), today) : 99999, // never paid: rules like "<= 14" must not match null
    has_open_procedure_course: openCourse.length > 0,
    is_new_patient: visits[0].n === 0,
  };
}

export async function suggestCategory(tx: Tx, ctx: Ctx, patientId: string) {
  const facts = await eligibilityContext(tx, ctx, patientId);
  const cats = await tx.select().from(feeCategory).where(and(eq(feeCategory.tenantId, ctx.tenantId), eq(feeCategory.active, true)));
  const eligible = cats.filter((c) => { if (!c.eligibility) return false; try { return jsonLogic.apply(c.eligibility as any, facts); } catch { return false; } });
  // most specific rule wins: lowest fee among eligible; fall back to the default (no rule, code GEN or first)
  const pick = eligible.sort((a, b) => a.amountPaise - b.amountPaise)[0] ?? cats.find((c) => c.code === 'GEN') ?? cats[0];
  const p = await tx.select().from(patient).where(and(eq(patient.id, patientId), eq(patient.tenantId, ctx.tenantId))).then((r) => r[0]);
  return { suggested: pick, facts, categories: cats, patient: p };
}

/** Visit details: anything, but vitals in it must be in range (the pad's own check). */
const Details = z.record(z.string(), z.any()).superRefine((d, c) => { const r = Vitals.safeParse(d); if (!r.success) r.error.issues.forEach((i) => c.addIssue(i as any)); });

const CheckIn = z.object({
  patientId: z.string().uuid(), appointmentId: z.string().uuid().optional(), branchId: z.string().uuid().optional(),
  feeCategoryCode: z.string(), practitionerId: z.string().uuid().nullable().optional(),
  details: Details.default({}),
  payment: z.object({ method: z.enum(['cash', 'upi', 'card', 'bank']), amountPaise: z.number().int().min(0).max(100000000), reference: z.string().optional() }).optional(),
  // the fee split across modes (₹100 cash + ₹100 card); one receipt covers them all
  payments: z.array(z.object({ method: z.enum(['cash', 'upi', 'card', 'bank']), amountPaise: z.number().int().min(0).max(100000000), reference: z.string().trim().max(60).optional() })).max(4).optional(),
  waive: z.object({ reason: z.string().trim().min(3, 'Say why') }).optional(),
  allowReview: z.object({ reason: z.string().trim().min(3) }).optional(), // one more free review than the limit allows
  idempotencyKey: z.string().optional(),
});

/** Where a scheduled procedure stands: its next live sitting's day and time, by plan, so a "Scheduled" line can say when. */
async function sittingsOf(tx: any, t: string, recIds: string[]) {
  const rows: { recommendationId: string; day: string; startTime: string; sittingNo: number }[] = recIds.length
    ? await tx.select({ recommendationId: procedureSession.recommendationId, day: procedureSession.day, startTime: procedureSession.startTime, sittingNo: procedureSession.sittingNo }).from(procedureSession).where(and(eq(procedureSession.tenantId, t), inArray(procedureSession.recommendationId, recIds), sql`${procedureSession.state} = 'confirmed'`)).orderBy(asc(procedureSession.day), asc(procedureSession.startTime)) : [];
  const out = new Map<string, { day: string; startTime: string; sittingNo: number }>();
  for (const r of rows) if (!out.has(r.recommendationId)) out.set(r.recommendationId, { day: r.day, startTime: r.startTime, sittingNo: r.sittingNo });
  return out;
}

export function visitRoutes(app: FastifyInstance) {
  route(app, 'get', '/patients/:id/suggest-category', 'visit.write', async (req, tx) => suggestCategory(tx, req.ctx, (req.params as any).id));

  /** Arrival: register visit details, fee, payment and queue entry in one call. */
  route(app, 'post', '/visits', 'visit.write', async (req, tx) => {
    const body = CheckIn.parse(req.body); const t = req.ctx.tenantId; const day = todayIn(req.ctx.timezone);
    let parts = (body.payments ?? (body.payment ? [body.payment] : [])).filter((p) => p.amountPaise > 0);
    const paying = () => parts.reduce((s, p) => s + p.amountPaise, 0);
    if (body.idempotencyKey) {
      const dup = await tx.select().from(visit).where(and(eq(visit.tenantId, t), eq(visit.idempotencyKey, body.idempotencyKey))).then((r) => r[0]);
      // the same answer as the first time, receipt included: the desk pressed again after an answer that never arrived
      if (dup) {
        const ch = await tx.select().from(charge).where(and(eq(charge.tenantId, t), eq(charge.visitId, dup.id), sql`${charge.description} like 'Consultation%'`)).then((r) => r[0]);
        const paid = ch ? await tx.select({ receiptNo: payment.receiptNo }).from(payment).where(and(eq(payment.tenantId, t), eq(payment.chargeId, ch.id), gt(payment.amountPaise, 0))).orderBy(asc(payment.receivedAt)).limit(1).then((r) => r[0]) : undefined;
        return { ...dup, charge: ch, receiptNo: paid?.receiptNo ?? null };
      }
    }
    const open = await tx.select({ opNumber: visit.opNumber }).from(visit).where(and(eq(visit.tenantId, t), eq(visit.patientId, body.patientId), eq(visit.day, day), sql`${visit.status} not in ('done','left')`)).limit(1);
    if (open.length) throw new HttpError(409, 'ALREADY_CHECKED_IN', { opNumber: open[0].opNumber });
    const cat = await tx.select().from(feeCategory).where(and(eq(feeCategory.tenantId, t), eq(feeCategory.code, body.feeCategoryCode))).then((r) => r[0]);
    if (!cat) throw new HttpError(400, 'BAD_CATEGORY');
    // Back with reports for a consultation held open: within the clinic's free days it is free by the clinic's own rule
    // (Settings › The day at the desk), so it needs no waive permission and no review allowance, and it goes to the doctor who ordered the tests.
    const heldId = (body.details as any)?.reportsEncounterId as string | undefined;
    const held = heldId ? await tx.select({ id: encounter.id, practitionerId: encounter.practitionerId, at: encounter.createdAt }).from(encounter).where(and(eq(encounter.tenantId, t), eq(encounter.id, heldId), eq(encounter.patientId, body.patientId))).then((r) => r[0]) : undefined;
    if (heldId && !held) throw new HttpError(400, 'BAD_REPORTS_ENCOUNTER');
    const freeDays = Number((await tx.query.tenant.findFirst({ where: (tn, { eq }) => eq(tn.id, t) }))?.settings?.reports?.freeDays ?? 30);
    const freeReturn = !!held && daysBetween(new Date(held.at as any).toISOString().slice(0, 10), day) <= freeDays;
    if (held && !body.practitionerId) body.practitionerId = held.practitionerId ?? undefined;
    // Only to a doctor who still has hours today: not after their day is over, not on a day off or on leave. Lunch is fine, they come back.
    if (body.practitionerId) {
      const now = nowHHMM(req.ctx.timezone);
      const ws = await windowsForDay(tx, t, day, body.practitionerId);
      if (!ws.some((w) => w.endTime > now && w.effectiveCapacity > 0)) throw new HttpError(409, 'DOCTOR_NOT_WORKING', { lastEnd: ws.at(-1)?.endTime ?? null });
    }
    // Review limit: reviews since the last paid consultation are capped (default 1). A second one is for the head receptionist to allow, with a reason.
    if (cat.code === 'REN' && !freeReturn) {
      const limit = Number((await tx.query.tenant.findFirst({ where: (tn, { eq }) => eq(tn.id, t) }))?.settings?.reviewLimit ?? 1);
      const lastPaid = await tx.select({ at: payment.receivedAt }).from(payment).innerJoin(charge, eq(charge.id, payment.chargeId))
        .where(and(eq(payment.tenantId, t), eq(payment.patientId, body.patientId), gt(payment.amountPaise, 0), sql`${charge.description} like 'Consultation%'`, sql`${charge.amountPaise} > 0`)).orderBy(desc(payment.receivedAt)).limit(1).then((r) => r[0]);
      const used = await tx.select({ n: sql<number>`count(*)::int` }).from(visit).where(and(eq(visit.tenantId, t), eq(visit.patientId, body.patientId), eq(visit.feeCategoryId, cat.id), lastPaid ? gt(visit.arrivedAt, lastPaid.at) : sql`true`)).then((r) => r[0]?.n ?? 0);
      if (used >= limit) {
        if (!body.allowReview) throw new HttpError(409, 'REVIEW_LIMIT', { used, limit });
        if (!can(req.perms, 'payment.refund')) throw new HttpError(403, 'FORBIDDEN:payment.refund');
      }
    }
    // Money at check-in: never more than the fee (less is allowed and stays due), and not into a day that has been closed.
    if (paying() > 0 && !freeReturn) {
      if (paying() > cat.amountPaise) throw new HttpError(400, 'MORE_THAN_FEE', { feePaise: cat.amountPaise });
      await assertDayOpen(tx, req.ctx);
    }
    const branchId = body.branchId ??(await tx.query.branch.findFirst({ where: (b, { eq }) => eq(b.tenantId, t) }))!.id;
    const settings = (await tx.query.tenant.findFirst({ where: (tn, { eq }) => eq(tn.id, t) }))?.settings ?? {};
    const scope = settings.numbering?.opNumberScope === 'day' ? `${branchId}:${day}` : `${branchId}:${day}:${cat.code}`;
    const n = await nextNumber(tx, t, 'op_number', scope);
    const opNumber = settings.numbering?.opNumberScope === 'day' ? String(n) : `${cat.code}-${n}`;
    const [{ maxPos }] = await tx.select({ maxPos: sql<string>`coalesce(max(${visit.queuePosition}), 0)` }).from(visit).where(and(eq(visit.tenantId, t), eq(visit.day, day)));
    // No booking given (checked in from the top button): use the patient's open booking for today, if any
    if (!body.appointmentId) {
      const mine = await tx.select({ id: appointment.id }).from(appointment).innerJoin(session, eq(session.id, appointment.sessionId))
        .where(and(eq(appointment.tenantId, t), eq(appointment.patientId, body.patientId), eq(session.day, day), inArray(appointment.status, ['booked', 'confirmed']))).limit(1);
      body.appointmentId = mine[0]?.id;
    }
    const [v] = await tx.insert(visit).values({
      tenantId: t, branchId, patientId: body.patientId, appointmentId: body.appointmentId, practitionerId: body.practitionerId ?? null,
      feeCategoryId: cat.id, day, opNumber, details: body.details, queuePosition: String(Number(maxPos) + 1), priority: cat.priority, idempotencyKey: body.idempotencyKey,
    }).returning();
    if (body.appointmentId) await tx.update(appointment).set({ status: 'arrived' }).where(eq(appointment.id, body.appointmentId));
    // the patient is back: every review advised earlier is now met, on Calls and on the doctor's home
    await tx.update(recommendation).set({ status: 'done' }).where(and(eq(recommendation.tenantId, t), eq(recommendation.patientId, body.patientId), eq(recommendation.kind, 'followup'), inArray(recommendation.status, ['open', 'contacted', 'scheduled'])));

    // Fee: a charge row even when ₹0, so reports reconcile by category
    const amount = cat.amountPaise;
    let status = amount === 0 ? 'paid' : 'due';
    if (freeReturn && amount > 0) { status = 'waived'; body.waive = { reason: `Back with reports within ${freeDays} days` }; parts = []; }
    else if (body.waive) {
      if (!can(req.perms, 'payment.waive')) throw new HttpError(403, 'FORBIDDEN:payment.waive');
      status = 'waived';
    }
    const [ch] = await tx.insert(charge).values({ tenantId: t, patientId: body.patientId, visitId: v.id, description: `Consultation (${cat.name})`, amountPaise: amount, taxRateBp: cat.taxRateBp,
      status, adjustmentReason: body.waive?.reason, adjustedBy: body.waive ? req.ctx.userId : null }).returning();
    let receiptNo: string | null = null;
    if (paying() > 0) {
      if (!can(req.perms, 'payment.record')) throw new HttpError(403, 'FORBIDDEN:payment.record');
      receiptNo = await nextReceiptNo(tx, t, req.ctx.timezone); // the check-in fee gets its own numbered receipt
      for (const p of parts) await tx.insert(payment).values({ tenantId: t, patientId: body.patientId, chargeId: ch.id, amountPaise: p.amountPaise, method: p.method, reference: p.reference || null, receiptNo, receivedBy: req.ctx.userId });
      if (paying() >= amount) { await tx.update(charge).set({ status: 'paid' }).where(eq(charge.id, ch.id)); ch.status = 'paid'; }
    }
    await emit(tx, req.ctx, 'visit.checked_in', 'visit', v.id, { patientId: body.patientId, opNumber, category: cat.code, amountPaise: amount, status });
    return { ...v, charge: ch, receiptNo };
  });

  /** History across days: visits and no-shows in a date range, searchable, with outcome and what to tell the patient. */
  route(app, 'get', '/frontdesk/history', 'visit.read', async (req, tx) => {
    const t = req.ctx.tenantId; const q = req.query as any;
    const to = String(q.to ?? todayIn(req.ctx.timezone)); const from = String(q.from ?? addDays(to, -6));
    const term = String(q.q ?? '').trim(); const filter = String(q.filter ?? 'all');
    const like = (c: any) => ilike(c, `%${term}%`);
    const vrows = await tx.select({ v: visit, p: { id: patient.id, fullName: patient.fullName, patientNo: patient.patientNo, phone: patient.phone, ageYears: patient.ageYears, dob: patient.dob, sex: patient.sex, flags: patient.flags }, doctor: practitioner.name, encounterId: encounter.id, completedAt: encounter.completedAt })
      .from(visit).innerJoin(patient, eq(patient.id, visit.patientId)).leftJoin(practitioner, eq(practitioner.id, visit.practitionerId)).leftJoin(encounter, eq(encounter.visitId, visit.id))
      .where(and(eq(visit.tenantId, t), gte(visit.day, from), lte(visit.day, to), sql`${visit.status} in ('done','left')`, term ? or(like(patient.fullName), like(patient.phone), like(patient.patientNo), like(visit.opNumber)) : undefined))
      .orderBy(desc(visit.day), desc(visit.arrivedAt)).limit(500);
    const arows = await tx.select({ a: appointment, p: { id: patient.id, fullName: patient.fullName, patientNo: patient.patientNo, phone: patient.phone, ageYears: patient.ageYears, dob: patient.dob, sex: patient.sex, flags: patient.flags }, w: { day: session.day, startTime: session.startTime, practitionerId: session.practitionerId } })
      .from(appointment).innerJoin(patient, eq(patient.id, appointment.patientId)).innerJoin(session, eq(session.id, appointment.sessionId))
      .where(and(eq(appointment.tenantId, t), eq(appointment.status, 'no_show'), gte(session.day, from), lte(session.day, to), term ? or(like(patient.fullName), like(patient.phone), like(patient.patientNo)) : undefined))
      .orderBy(desc(session.day), desc(session.startTime)).limit(200);
    const vids = vrows.map((x) => x.v.id); const eids = vrows.map((x) => x.encounterId).filter(Boolean) as string[];
    const recs = eids.length ? await tx.select({ r: recommendation, procedure: sql<string | null>`coalesce(${recommendation.procedureName}, ${procedureCatalog.name})` }).from(recommendation).leftJoin(procedureCatalog, eq(procedureCatalog.id, recommendation.procedureId)).where(and(eq(recommendation.tenantId, t), sql`${recommendation.encounterId} in ${eids}`)) : [];
    const charges = vids.length ? await tx.select().from(charge).where(and(eq(charge.tenantId, t), sql`${charge.visitId} in ${vids}`)) : [];
    const paid = vids.length ? await tx.select({ total: sql<number>`coalesce(sum(${payment.amountPaise}),0)::int` }).from(payment).innerJoin(charge, eq(charge.id, payment.chargeId)).where(and(eq(payment.tenantId, t), sql`${charge.visitId} in ${vids}`)).then((r) => r[0].total) : 0;
    const docs = await tx.select({ id: practitioner.id, name: practitioner.name }).from(practitioner).where(eq(practitioner.tenantId, t)).orderBy(practitioner.createdAt, practitioner.id);
    let rows: any[] = [
      ...vrows.map((x) => ({ key: x.v.id, date: x.v.day, time: x.completedAt ?? x.v.arrivedAt, kind: 'visit', outcome: x.v.status === 'left' ? 'left' : x.v.status === 'done' ? 'completed' : x.v.status, token: x.v.opNumber, patient: x.p, doctor: x.doctor, encounterId: x.encounterId,
        recommendations: recs.filter((r) => r.r.encounterId === x.encounterId).map((r) => ({ ...r.r, procedure: r.procedure })),
        charges: charges.filter((c) => c.visitId === x.v.id).map((c) => ({ id: c.id, status: c.status, amountPaise: c.amountPaise, reason: c.adjustmentReason })), complaint: x.v.details?.complaint ?? null })),
      ...arows.map((x) => ({ key: x.a.id, date: x.w.day, time: x.w.startTime, kind: 'noshow', outcome: 'noshow', token: x.w.startTime, patient: x.p, doctor: docs.find((d) => d.id === x.w.practitionerId)?.name ?? null, encounterId: null, recommendations: [], charges: [], complaint: x.a.note })),
    ];
    if (filter === 'left') rows = rows.filter((r) => r.outcome === 'left');
    else if (filter === 'noshow') rows = rows.filter((r) => r.outcome === 'noshow');
    else if (filter === 'adjusted') rows = rows.filter((r) => r.charges.some((c: any) => ['waived', 'refunded'].includes(c.status)));
    rows.sort((a, b) => (b.date + String(b.time)).localeCompare(a.date + String(a.time)));
    return { from, to, rows,
      summary: { visits: vrows.length, left: vrows.filter((x) => x.v.status === 'left').length, noShows: arows.length, adjusted: charges.filter((c) => ['waived', 'refunded'].includes(c.status)).length, collectedPaise: paid } };
  });

  /** Everything the front desk screen shows, in one call: appointments, visits with plans and dues, money, doctors. */
  route(app, 'get', '/frontdesk', 'visit.read', async (req, tx) => {
    const t = req.ctx.tenantId; const day = String((req.query as any).day ?? todayIn(req.ctx.timezone));
    const appts = await tx.select({ a: appointment, p: { id: patient.id, fullName: patient.fullName, phone: patient.phone, patientNo: patient.patientNo, ageYears: patient.ageYears, dob: patient.dob, sex: patient.sex, locality: patient.locality, flags: patient.flags }, w: { startTime: session.startTime, endTime: session.endTime, practitionerId: session.practitionerId } })
      .from(appointment).innerJoin(patient, eq(patient.id, appointment.patientId)).innerJoin(session, eq(session.id, appointment.sessionId))
      .where(and(eq(appointment.tenantId, t), eq(session.day, day))).orderBy(asc(session.startTime), asc(appointment.createdAt));
    const visits = await tx.select({ v: visit, p: { id: patient.id, fullName: patient.fullName, patientNo: patient.patientNo, phone: patient.phone, ageYears: patient.ageYears, dob: patient.dob, sex: patient.sex, flags: patient.flags }, cat: feeCategory.code, doctor: practitioner.name, encounterId: encounter.id, encounterStatus: encounter.status, completedAt: encounter.completedAt })
      .from(visit).innerJoin(patient, eq(patient.id, visit.patientId)).innerJoin(feeCategory, eq(feeCategory.id, visit.feeCategoryId))
      .leftJoin(practitioner, eq(practitioner.id, visit.practitionerId)).leftJoin(encounter, eq(encounter.visitId, visit.id))
      .where(and(eq(visit.tenantId, t), eq(visit.day, day))).orderBy(desc(visit.priority), asc(visit.queuePosition));
    const vids = visits.map((x) => x.v.id);
    const encIds = visits.map((x) => x.encounterId).filter(Boolean) as string[];
    const recs = encIds.length ? await tx.select({ r: recommendation, procedure: sql<string | null>`coalesce(${recommendation.procedureName}, ${procedureCatalog.name})` }).from(recommendation).leftJoin(procedureCatalog, eq(procedureCatalog.id, recommendation.procedureId)).where(and(eq(recommendation.tenantId, t), sql`${recommendation.encounterId} in ${encIds}`)) : [];
    const sitting = await sittingsOf(tx, t, recs.filter((x) => x.r.kind === 'procedure').map((x) => x.r.id));
    const rxRows = encIds.length ? await tx.select({ encounterId: prescriptionItem.encounterId, n: sql<number>`count(*)::int`, inj: sql<number>`(count(*) filter (where ${prescriptionItem.name} ilike 'inj%' or ${prescriptionItem.name} ilike '%injection%'))::int` }).from(prescriptionItem).where(and(eq(prescriptionItem.tenantId, t), sql`${prescriptionItem.encounterId} in ${encIds}`)).groupBy(prescriptionItem.encounterId) : [];
    const dueRows = vids.length ? await tx.select().from(charge).where(and(eq(charge.tenantId, t), eq(charge.status, 'due'), sql`${charge.visitId} in ${vids}`)) : [];
    // what is already paid on each due charge (a part payment at check-in), so the desk collects only the rest
    const partPaid = dueRows.length ? await tx.select({ id: payment.chargeId, n: sql<number>`coalesce(sum(${payment.amountPaise}),0)::int` }).from(payment).where(and(eq(payment.tenantId, t), inArray(payment.chargeId, dueRows.map((c) => c.id)))).groupBy(payment.chargeId) : [];
    const dues = dueRows.map((c) => ({ ...c, paidPaise: partPaid.find((p) => p.id === c.id)?.n ?? 0 }));
    const pays = vids.length ? await tx.select({ method: payment.method, total: sql<number>`sum(${payment.amountPaise})::int` }).from(payment).innerJoin(charge, eq(charge.id, payment.chargeId)).where(and(eq(payment.tenantId, t), sql`${charge.visitId} in ${vids}`)).groupBy(payment.method) : [];
    const docs = await tx.select().from(practitioner).where(and(eq(practitioner.tenantId, t), eq(practitioner.active, true), eq(practitioner.kind, 'doctor'))).orderBy(practitioner.createdAt, practitioner.id);
    const windows = await tx.select({ practitionerId: session.practitionerId, startTime: session.startTime, endTime: session.endTime }).from(session).where(and(eq(session.tenantId, t), eq(session.day, day))).orderBy(asc(session.startTime));
    // where each doctor is right now, read from what is already recorded (no button for them to press)
    const live = day === todayIn(req.ctx.timezone); const now = nowHHMM(req.ctx.timezone);
    const inProc = live ? await tx.select({ d: procedureSession.practitionerId }).from(procedureSession).where(and(eq(procedureSession.tenantId, t), eq(procedureSession.day, day), eq(procedureSession.state, 'in_progress'))) : [];
    const blocksNow = live ? (await tx.select().from(calendarBlock).where(and(eq(calendarBlock.tenantId, t), eq(calendarBlock.day, day)))).filter((b) => b.startTime <= now && b.endTime > now) : [];
    const statusOf = (id: string) => {
      if (!live) return null;
      if (visits.some((x) => x.v.status === 'in_consult' && x.v.practitionerId === id)) return 'In consultation';
      if (inProc.some((p) => p.d === id)) return 'In procedure';
      const b = blocksNow.find((x) => x.practitionerId === id && ['leave', 'other', 'break'].includes(x.kind));
      if (b) return b.kind === 'break' ? 'On break' : 'Unavailable';
      return windows.some((w) => w.practitionerId === id && w.startTime <= now && w.endTime > now) ? 'Free' : 'Unavailable';
    };
    return {
      day,
      appointments: appts.map((x) => ({ ...x.a, patient: x.p, window: x.w })),
      visits: visits.map((x) => ({ ...x.v, patient: x.p, category: x.cat, doctor: x.doctor, encounterId: x.encounterId, encounterStatus: x.encounterStatus, completedAt: x.completedAt,
        rxCount: rxRows.find((r) => r.encounterId === x.encounterId)?.n ?? 0, rxInjections: rxRows.find((r) => r.encounterId === x.encounterId)?.inj ?? 0, recommendations: recs.filter((r) => r.r.encounterId === x.encounterId).map((r) => ({ ...r.r, procedure: r.procedure, nextSitting: sitting.get(r.r.id) ?? null })), due: can(req.perms, 'fees.see') ? dues.filter((d) => d.visitId === x.v.id) : [] })),
      payments: can(req.perms, 'report.daily') || can(req.perms, 'finance.read') ? pays : [],
      doctors: docs.map((d) => ({ id: d.id, name: d.name, status: statusOf(d.id), from: windows.find((w) => w.practitionerId === d.id)?.startTime ?? null, until: [...windows].reverse().find((w) => w.practitionerId === d.id)?.endTime ?? null })),
    };
  });

  /** Live queue for a day: waiting first by priority then position, then in-consult, then done. */
  route(app, 'get', '/queue', 'visit.read', async (req, tx) => {
    const day = String((req.query as any).day ?? todayIn(req.ctx.timezone));
    const rows = await tx.select({ v: visit, p: { id: patient.id, fullName: patient.fullName, patientNo: patient.patientNo, phone: patient.phone, ageYears: patient.ageYears, dob: patient.dob, sex: patient.sex, flags: patient.flags },
      cat: feeCategory.code, doctor: practitioner.name, encounterId: encounter.id, encounterStatus: encounter.status })
      .from(visit).innerJoin(patient, eq(patient.id, visit.patientId)).innerJoin(feeCategory, eq(feeCategory.id, visit.feeCategoryId))
      .leftJoin(practitioner, eq(practitioner.id, visit.practitionerId)).leftJoin(encounter, eq(encounter.visitId, visit.id))
      .where(and(eq(visit.tenantId, req.ctx.tenantId), eq(visit.day, day)))
      .orderBy(desc(visit.priority), asc(visit.queuePosition));
    return rows.map((r) => ({ ...r.v, patient: r.p, category: r.cat, doctor: r.doctor, encounterId: r.encounterId, encounterStatus: r.encounterStatus }));
  });

  /** Reorder/skip/call/done. Position is fractional: moving between 3 and 4 gives 3.5, nothing else is rewritten. */
  route(app, 'patch', '/visits/:id', 'visit.queue', async (req, tx) => {
    const body = z.object({ status: z.enum(['waiting', 'intake', 'screened', 'in_consult', 'done', 'left']).optional(), afterVisitId: z.string().uuid().nullable().optional(),
      practitionerId: z.string().uuid().nullable().optional(), details: Details.optional(), priority: z.number().int().min(0).max(99).optional(), reason: z.string().optional() }).parse(req.body);
    const t = req.ctx.tenantId; const id = (req.params as any).id;
    const cur = await tx.select().from(visit).where(and(eq(visit.id, id), eq(visit.tenantId, t))).then((r) => r[0]);
    if (!cur) throw new HttpError(404, 'NOT_FOUND');
    const set: any = {};
    if (body.status) set.status = body.status;
    if (body.practitionerId !== undefined) set.practitionerId = body.practitionerId;
    if (body.priority !== undefined) set.priority = body.priority;
    if (body.details) set.details = { ...cur.details, ...body.details };
    // Sending a patient in: who did it decides who gets the chime (the desk sends, the doctor is told; the doctor pulls, the desk is told).
    if (body.status === 'in_consult' && cur.status !== 'in_consult') {
      if (cur.status === 'intake') throw new HttpError(409, 'WITH_JUNIOR');
      // The room holds three: one with the doctor, two on the chairs inside. The desk waits for someone to come out before sending a fourth.
      const docId = body.practitionerId ?? cur.practitionerId;
      const inside = await tx.select({ n: sql<number>`count(*)` }).from(visit)
        .where(and(eq(visit.tenantId, t), eq(visit.day, cur.day), eq(visit.status, 'in_consult'), docId ? eq(visit.practitionerId, docId) : sql`true`)).then((r) => Number(r[0]?.n ?? 0));
      if (inside >= ROOM_MAX) throw new HttpError(409, 'ROOM_FULL', { max: ROOM_MAX, inside });
      // This is the desk's Send in, whoever presses it (an owner who is also a doctor included). The doctor pulling a patient in is
      // POST /visits/:id/encounter (Open), which marks calledBy 'doctor' itself; only that one rings the desk with "the doctor is calling".
      set.details = { ...(set.details ?? cur.details), calledBy: 'desk', calledAt: new Date().toISOString() };
    }
    if (body.afterVisitId !== undefined) {
      const others = await tx.select({ id: visit.id, pos: visit.queuePosition }).from(visit)
        .where(and(eq(visit.tenantId, t), eq(visit.day, cur.day), sql`${visit.id} <> ${id}`)).orderBy(asc(visit.queuePosition));
      const idx = body.afterVisitId ? others.findIndex((o) => o.id === body.afterVisitId) : -1;
      const prev = idx >= 0 ? Number(others[idx].pos) : 0;
      const next = others[idx + 1] ? Number(others[idx + 1].pos) : prev + 2;
      set.queuePosition = String((prev + next) / 2);
    }
    const [row] = await tx.update(visit).set(set).where(eq(visit.id, id)).returning();
    await emit(tx, req.ctx, 'visit.updated', 'visit', id, { ...body });
    return row;
  });
}
