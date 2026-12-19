import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { and, desc, eq, gte, inArray, lte, sql } from 'drizzle-orm';
import { appointment, calendarBlock, callback, chat, course, encounter, message, patient, practitioner, procedureCatalog, procedureSession, recommendation, session, tenant } from '../db/schema.js';
import type { Tx } from '../db/index.js';
import { route } from '../lib/route.js';
import { emit, todayIn, addDays, to12 } from '../lib/core.js';
import { HttpError, can, type Ctx } from '../lib/auth.js';
import { MSG, patientLang } from '../lib/patientText.js';
import { clinical } from './patients.js';
import { dayBounds } from './billing.js';
import { standing } from './courses.js';
import { shortCache } from '../lib/writes.js';

const KINDS = ['review', 'missed_visit', 'missed_sitting', 'schedule', 'advised', 'confirm_week', 'confirm_day', 'balance'] as const;
type Kind = (typeof KINDS)[number];
const CONFIRM = ['confirm_week', 'confirm_day'];
const TABS = { all: KINDS, confirm: CONFIRM, reviews: ['review'], missed: ['missed_visit', 'missed_sitting'], procedures: ['schedule', 'advised'], schedule: ['schedule'], advised: ['advised'], balance: ['balance'] } as const;
/** Where a follow-up stands, read from the kind and the last call. A call pushed a month or more out is a lead for a quiet day. */
export const STAGES = ['to_contact', 'call_back', 'will_confirm', 'date_agreed', 'scheduled', 'didnt_come', 'later', 'closed'] as const;
const stageOf = (kind: string, last: { outcome: string; callbackOn: string | null } | null | undefined, today: string) => {
  if (last?.outcome === 'not_interested') return 'closed';
  if (CONFIRM.includes(kind)) return 'scheduled';
  if (last?.outcome === 'later' || (last?.outcome === 'call_later' && last.callbackOn && last.callbackOn >= addDays(today, 30))) return 'later';
  if (last?.outcome === 'will_confirm' || last?.outcome === 'date_agreed') return last.outcome;
  if (kind === 'missed_visit' || kind === 'missed_sitting') return 'didnt_come';
  return last ? 'call_back' : 'to_contact';
};
/** A booked sitting is called a week before (from 7 days out until 2 days out) and again the day before (or on the day, if still not confirmed). */
export const WEEK_CALL = { from: 2, to: 7 }; export const DAY_CALL = 1;
type Tab = keyof typeof TABS;
const P = { id: patient.id, fullName: patient.fullName, phone: patient.phone, patientNo: patient.patientNo, ageYears: patient.ageYears, sex: patient.sex, flags: patient.flags };
/** recId/procedureId: the plan a Book button books a sitting for; order: the report a "Told" button closes. */
type Row = { key: string; kind: Kind; refId: string; patient: any; what: string; dueOn: string | null; recId?: string | null; procedureId?: string | null; sittings?: number | null; order?: { encounterId: string; orderNo: number; needsVisit: boolean }; lastCall?: { outcome: string; note: string | null; at: string; by: string; callbackOn: string | null; agreedOn?: string | null; attempts: number } | null; waiting?: boolean; stage?: (typeof STAGES)[number]; /** a patient's procedures to book, all in this one row */ items?: Row[]; /** procedures advised in all in those consultations, and how many are already scheduled, done or declined */ advised?: { total: number; settled: number };
  /** for the drawer: when and by whom it was advised, a course's price and gap; every call so far, newest first */
  detail?: { advisedOn: string; by: string | null; amountPaise?: number | null; gapDays?: number | null; procedure?: string | null; package?: unknown; encounterId?: string; advisedTotal?: number; advisedSettled?: number }; history?: { outcome: string; note: string | null; at: string; by: string; callbackOn: string | null }[];
  /** confirm rows: the booked sitting, so Move can reschedule it and Not coming can postpone it */
  sitting?: { id: string; day: string; startTime: string; endTime: string; practitionerId: string | null; sittingNo: number; of: number | null; weekConfirmedAt: string | null } };

/** The visit's diagnoses as one line, so a review says what it is for. */
const dxOf = (d: any): string => ([] as any[]).concat(d?.assessment?.diagnosis ?? []).map((x) => typeof x === 'string' ? x : x?.name).filter(Boolean).join(', ');

const dayLabel = (d: string) => new Date(d + 'T00:00:00Z').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' });

/** Every patient the desk should call, in one list: reviews, missed visits and sittings, procedure plans (reports are told from Test reports).
 *  A call outcome of Booked or Not interested takes a row off; so does a real booking (a sitting for the plan, a visit after a missed one) or telling the patient the report. */
async function build(tx: Tx, t: string, tz: string, dx = true) {
  const today = todayIn(tz);
  const open = sql`${recommendation.status} in ('open','contacted')`;
  const recs = (kind: string) => tx.select({ r: recommendation, p: P, proc: procedureCatalog.name, enc: encounter.data, doc: practitioner.name }).from(recommendation).innerJoin(patient, eq(patient.id, recommendation.patientId)).leftJoin(encounter, eq(encounter.id, recommendation.encounterId)).leftJoin(practitioner, eq(practitioner.id, encounter.practitionerId))
    .leftJoin(procedureCatalog, eq(procedureCatalog.id, recommendation.procedureId)).where(and(eq(recommendation.tenantId, t), eq(recommendation.kind, kind), open));
  const followups = await recs('followup');
  // a course between sittings is 'scheduled' with nothing booked ahead: it comes back to book the next one (rows with a booked sitting drop out below)
  const procs = await tx.select({ r: recommendation, p: P, proc: procedureCatalog.name, enc: encounter.data, doc: practitioner.name }).from(recommendation).innerJoin(patient, eq(patient.id, recommendation.patientId)).leftJoin(encounter, eq(encounter.id, recommendation.encounterId)).leftJoin(practitioner, eq(practitioner.id, encounter.practitionerId))
    .leftJoin(procedureCatalog, eq(procedureCatalog.id, recommendation.procedureId)).where(and(eq(recommendation.tenantId, t), eq(recommendation.kind, 'procedure'), sql`${recommendation.status} in ('open','contacted','scheduled')`));
  // per course: sittings done, and the last day a sitting ended (done, missed or called off); calls before it were about an earlier sitting
  const course0 = new Map<string, { done: number; lastDay: string | null; live: boolean }>();
  if (procs.length) for (const s of await tx.select({ rec: procedureSession.recommendationId, state: procedureSession.state, day: procedureSession.day }).from(procedureSession).where(and(eq(procedureSession.tenantId, t), inArray(procedureSession.recommendationId, procs.map((x) => x.r.id))))) {
    const c = course0.get(s.rec) ?? { done: 0, lastDay: null, live: false };
    if (s.state === 'completed') c.done++;
    if (s.state === 'in_progress') c.live = true;
    if (['completed', 'missed', 'cancelled', 'postponed'].includes(s.state) && (!c.lastDay || s.day > c.lastDay)) c.lastDay = s.day;
    course0.set(s.rec, c);
  }
  const agreed = new Set((await tx.select({ id: course.recommendationId }).from(course).where(eq(course.tenantId, t))).map((c) => c.id));
  const missed = await tx.select({ ps: procedureSession, p: P, proc: procedureCatalog.name }).from(procedureSession).innerJoin(patient, eq(patient.id, procedureSession.patientId)).leftJoin(procedureCatalog, eq(procedureCatalog.id, procedureSession.procedureId))
    .where(and(eq(procedureSession.tenantId, t), eq(procedureSession.state, 'missed'), gte(procedureSession.day, addDays(today, -60))));
  const recIds = [...procs.map((x) => x.r.id), ...missed.map((x) => x.ps.recommendationId).filter((x): x is string => !!x)];
  const booked = recIds.length ? new Set((await tx.select({ id: procedureSession.recommendationId }).from(procedureSession).where(and(eq(procedureSession.tenantId, t), inArray(procedureSession.recommendationId, recIds), eq(procedureSession.state, 'confirmed')))).map((x) => x.id)) : new Set<string>();
  // how many procedures each consultation advised, and how many of those are already settled (scheduled, done or declined): the call list says "3 of 4"
  const encIds = [...new Set(procs.map((x) => x.r.encounterId))];
  const advisedIn = new Map<string, { total: number; settled: number }>();
  if (encIds.length) for (const e of await tx.select({ id: recommendation.encounterId, status: recommendation.status }).from(recommendation).where(and(eq(recommendation.tenantId, t), eq(recommendation.kind, 'procedure'), inArray(recommendation.encounterId, encIds)))) {
    if (e.status === 'cancelled') continue; const a = advisedIn.get(e.id) ?? { total: 0, settled: 0 }; a.total++; if (['scheduled', 'done'].includes(e.status)) a.settled++; advisedIn.set(e.id, a);
  }
  const rows: Row[] = [];
  // a review is settled once the patient has a visit booked from today on, however it was booked (Calendar, the desk, the patient link)
  const comingIn = followups.length ? new Set((await tx.select({ id: appointment.patientId }).from(appointment).innerJoin(session, eq(session.id, appointment.sessionId))
    .where(and(eq(appointment.tenantId, t), inArray(appointment.patientId, [...new Set(followups.map((x) => x.p.id))]), inArray(appointment.status, ['booked', 'confirmed']), gte(session.day, today)))).map((x) => x.id)) : new Set<string>();
  for (const x of followups) if (!comingIn.has(x.p.id)) rows.push({ key: x.r.id, kind: 'review', refId: x.r.id, patient: x.p, what: dx ? x.r.notes?.trim() || dxOf(x.enc) || 'Review' : 'Follow-up visit', dueOn: x.r.dueOn, detail: { advisedOn: x.r.createdAt, by: x.doc } });
  for (const x of procs) {
    const c = course0.get(x.r.id);
    if (booked.has(x.r.id) || c?.live) continue;
    if (x.r.status === 'scheduled' && !c?.done && !c?.lastDay) continue; // booked once and nothing has happened to it since (old data)
    const what = `${x.proc ?? 'Procedure'}${c?.done ? ` · session ${c.done + 1}${x.r.sittings ? ` of ${x.r.sittings}` : ''} to book` : x.r.sittings ? ` · ${x.r.sittings} session${x.r.sittings === 1 ? '' : 's'}` : ''}`;
    rows.push({ key: x.r.id, kind: agreed.has(x.r.id) ? 'schedule' : 'advised', refId: x.r.id, patient: x.p, what, dueOn: x.r.dueOn, recId: x.r.id, procedureId: x.r.procedureId, sittings: x.r.sittings, detail: { advisedOn: x.r.createdAt, by: x.doc, amountPaise: x.r.amountPaise, gapDays: x.r.gapDays, procedure: x.proc, package: x.r.package, encounterId: x.r.encounterId, advisedTotal: advisedIn.get(x.r.encounterId)?.total ?? 1, advisedSettled: advisedIn.get(x.r.encounterId)?.settled ?? 0 } });
  }
  const from = addDays(today, -30);
  const noShows = await tx.select({ a: appointment, p: P, day: session.day, start: session.startTime }).from(appointment).innerJoin(session, eq(session.id, appointment.sessionId)).innerJoin(patient, eq(patient.id, appointment.patientId))
    .where(and(eq(appointment.tenantId, t), eq(appointment.status, 'no_show'), gte(session.day, from)));
  // a missed visit is settled once the patient has a visit booked again: booked on or after the missed day,
  // not a later visit of a repeat series or one booked weeks ago, which were there before they missed
  const nextBookings = noShows.length ? await tx.select({ id: appointment.patientId, at: appointment.createdAt }).from(appointment).innerJoin(session, eq(session.id, appointment.sessionId))
    .where(and(eq(appointment.tenantId, t), inArray(appointment.patientId, noShows.map((x) => x.p.id)), inArray(appointment.status, ['booked', 'confirmed']), gte(session.day, today))) : [];
  const rebooked = (x: { p: { id: string }; day: string }) => nextBookings.some((b) => b.id === x.p.id && new Date(b.at).getTime() >= Date.parse(dayBounds(x.day, tz).start));
  for (const x of noShows) if (!rebooked(x)) rows.push({ key: x.a.id, kind: 'missed_visit', refId: x.a.id, patient: x.p, what: `Visit on ${dayLabel(x.day)}, ${to12(x.start)}`, dueOn: x.day });
  for (const x of missed) if (!x.ps.recommendationId || !booked.has(x.ps.recommendationId)) rows.push({ key: x.ps.id, kind: 'missed_sitting', refId: x.ps.id, patient: x.p, what: `${x.proc ?? 'Procedure'}, session ${x.ps.sittingNo} on ${dayLabel(x.ps.day)}`, dueOn: x.ps.day, recId: x.ps.recommendationId, procedureId: x.ps.procedureId });
  // reports to tell are not here: the desk tells the patient from Test reports, where the doctor's words and Book are
  // booked sittings to confirm: a week before, and the day before
  const ahead = await tx.select({ ps: procedureSession, p: P, proc: procedureCatalog.name, of: recommendation.sittings }).from(procedureSession).innerJoin(patient, eq(patient.id, procedureSession.patientId))
    .leftJoin(procedureCatalog, eq(procedureCatalog.id, procedureSession.procedureId)).leftJoin(recommendation, eq(recommendation.id, procedureSession.recommendationId))
    .where(and(eq(procedureSession.tenantId, t), eq(procedureSession.state, 'confirmed'), eq(procedureSession.approval, 'approved'), gte(procedureSession.day, today), lte(procedureSession.day, addDays(today, WEEK_CALL.to)), sql`${procedureSession.patientConfirmedAt} is null`)); // patients are called once the doctor has approved
  for (const x of ahead) {
    const n = Math.round((Date.parse(x.ps.day) - Date.parse(today)) / 864e5);
    const kind: Kind | null = n <= DAY_CALL ? 'confirm_day' : n >= WEEK_CALL.from && !x.ps.weekConfirmedAt ? 'confirm_week' : null;
    if (!kind) continue;
    const at = `${dayLabel(x.ps.day)}, ${x.ps.startTime}`;
    rows.push({ key: `${kind}:${x.ps.id}`, kind, refId: x.ps.id, patient: x.p, what: `${x.proc ?? 'Procedure'} · session ${x.ps.sittingNo}${x.of ? ` of ${x.of}` : ''} ${n === 0 ? 'today,' : n === 1 ? 'tomorrow,' : 'on'} ${n <= 1 ? x.ps.startTime : at}`,
      dueOn: today, recId: x.ps.recommendationId, procedureId: x.ps.procedureId, sittings: x.of,
      sitting: { id: x.ps.id, day: x.ps.day, startTime: x.ps.startTime, endTime: x.ps.endTime, practitionerId: x.ps.practitionerId, sittingNo: x.ps.sittingNo, of: x.of, weekConfirmedAt: x.ps.weekConfirmedAt } });
  }
  // money still owed on a treatment by the session the clinic wants it paid by: a row of its own until it is paid
  const set = (await tx.select({ s: tenant.settings }).from(tenant).where(eq(tenant.id, t)).then((r) => r[0]))?.s as any; const dueBy = Number(set?.payDueSession ?? 2);
  const courses = await tx.select({ c: course, p: P, proc: procedureCatalog.name }).from(course).innerJoin(patient, eq(patient.id, course.patientId)).leftJoin(procedureCatalog, eq(procedureCatalog.id, course.procedureId))
    .where(and(eq(course.tenantId, t), sql`(select count(*) from procedure_session ps where ps.tenant_id = ${t} and ps.recommendation_id = ${course.recommendationId} and ps.state = 'completed') >= ${Math.max(1, dueBy - 1)}`)).limit(300);
  for (const x of courses) {
    const owing = (await standing(tx, t, x.c)).stillToPayPaise;
    if (owing > 0) rows.push({ key: `balance:${x.c.id}`, kind: 'balance', refId: x.c.id, patient: x.p, what: `₹${(owing / 100).toLocaleString('en-IN')} still to pay · ${x.proc ?? 'Procedure'}`, dueOn: today, recId: x.c.recommendationId, procedureId: x.c.procedureId });
  }
  // last call and number of attempts per row
  const calls = rows.length ? await tx.select().from(callback).where(and(eq(callback.tenantId, t), inArray(callback.refId, rows.map((r) => r.refId)))).orderBy(desc(callback.createdAt)) : [];
  const out: Row[] = [];
  for (const r of rows) {
    const since = r.recId && ['schedule', 'advised'].includes(r.kind) ? course0.get(r.recId)?.lastDay : null;
    const mine = calls.filter((c) => (!since || c.createdAt.slice(0, 10) > since) && ((c.refId === r.refId && c.kind === r.kind) || (c.refId === r.refId && ['schedule', 'advised'].includes(c.kind) && ['schedule', 'advised'].includes(r.kind))));
    const last = mine[0];
    if (last && ['booked', 'not_interested'].includes(last.outcome)) continue;
    r.lastCall = last ? { outcome: last.outcome, note: last.note, at: last.createdAt, by: last.byName, callbackOn: last.callbackOn, agreedOn: last.agreedOn, attempts: mine.length } : null;
    r.stage = stageOf(r.kind, r.lastCall, today);
    r.history = mine.map((c) => ({ outcome: c.outcome, note: c.note, at: c.createdAt, by: c.byName, callbackOn: c.callbackOn }));
    r.waiting = last?.outcome === 'later' ? !last.callbackOn || last.callbackOn > today : !!last?.callbackOn && last.callbackOn > today;
    out.push(r);
  }
  // closed in the last 90 days: kept findable under "Not interested"
  const closed = await tx.select({ c: callback, p: P }).from(callback).innerJoin(patient, eq(patient.id, callback.patientId))
    .where(and(eq(callback.tenantId, t), eq(callback.outcome, 'not_interested'), gte(callback.createdAt, addDays(today, -90)))).orderBy(desc(callback.createdAt)).limit(200);
  const seenClosed = new Set<string>();
  for (const x of closed) {
    const id = x.c.refId ?? x.c.id; if (seenClosed.has(id)) continue; seenClosed.add(id);
    const call = { outcome: x.c.outcome, note: x.c.note, at: x.c.createdAt, by: x.c.byName, callbackOn: null };
    out.push({ key: `closed:${x.c.id}`, kind: x.c.kind as Kind, refId: id, patient: x.p, what: x.c.note ?? 'Closed', dueOn: null, stage: 'closed', waiting: true, lastCall: { ...call, attempts: 1 }, history: [call] });
  }
  out.sort((a, b) => Number(!!a.waiting) - Number(!!b.waiting) || (a.lastCall?.callbackOn ?? a.dueOn ?? '9999').localeCompare(b.lastCall?.callbackOn ?? b.dueOn ?? '9999'));
  // a patient's procedures to book are one call: one row per patient, each procedure inside it
  const merged: Row[] = []; const byP = new Map<string, Row>();
  for (const r of out) {
    if (!['schedule', 'advised'].includes(r.kind)) { merged.push(r); continue; }
    const g = byP.get(r.patient.id);
    if (!g) { const h: Row = { ...r, items: [r] }; byP.set(r.patient.id, h); merged.push(h); continue; }
    g.items!.push(r);
    if ((r.dueOn ?? '9999') < (g.dueOn ?? '9999')) g.dueOn = r.dueOn;
    g.waiting = g.waiting && r.waiting;
    // one call logged on each procedure shows once
    const seen = new Set<string>(); g.history = [...(g.history ?? []), ...(r.history ?? [])].sort((x, y) => y.at.localeCompare(x.at)).filter((c) => { const k = `${c.at.slice(0, 16)}|${c.outcome}|${c.by}`; return !seen.has(k) && !!seen.add(k); });
    const last = [g.lastCall, r.lastCall].filter(Boolean).sort((x, y) => y!.at.localeCompare(x!.at))[0];
    g.lastCall = last ? { ...last, attempts: g.history.length } : null;
  }
  // a row that gathers a patient's procedures says how many were advised in all, so "Book 3" is read as 3 of 4
  for (const g of merged) if (g.items?.length) {
    const enc = new Map<string, any>(); for (const it of g.items) if (it.detail?.encounterId) enc.set(it.detail.encounterId, it.detail);
    const total = [...enc.values()].reduce((n, d) => n + (d.advisedTotal ?? 0), 0); const settled = [...enc.values()].reduce((n, d) => n + (d.advisedSettled ?? 0), 0);
    if (total > g.items.length) g.advised = { total, settled };
  }
  return merged;
}

/** A booking whose day has passed with no visit for that patient that day is a "did not come": nobody has to remember to mark it.
 *  Only days before today (late arrivals still check in while the doctor works), and only the last 30 days, the call list's reach. */
export async function markMissed(tx: Tx, ctx: Ctx) {
  const today = todayIn(ctx.timezone); const t = ctx.tenantId;
  // a booked session nobody started by the end of its day: didn't come
  const sat = await tx.update(procedureSession).set({ state: 'missed', stateReason: 'Not started by the end of the day' }).where(and(eq(procedureSession.tenantId, t), eq(procedureSession.state, 'confirmed'),
    sql`${procedureSession.day} < ${today} and ${procedureSession.day} >= ${addDays(today, -30)}`, sql`${procedureSession.createdAt}::date <= ${procedureSession.day}`)).returning({ id: procedureSession.id });
  if (sat.length) { await tx.delete(calendarBlock).where(inArray(calendarBlock.procedureSessionId, sat.map((x) => x.id))); await emit(tx, ctx, 'procedure_session.marked_missed', 'tenant', t, { n: sat.length, ids: sat.map((x) => x.id) }); }
  const rows = await tx.update(appointment).set({ status: 'no_show' }).where(and(eq(appointment.tenantId, t), inArray(appointment.status, ['booked', 'confirmed']),
    sql`${appointment.sessionId} in (select id from session where tenant_id = ${t} and day < ${today} and day >= ${addDays(today, -30)})`,
    sql`not exists (select 1 from visit v join session s on s.id = ${appointment.sessionId} where v.tenant_id = ${t} and v.patient_id = ${appointment.patientId} and v.day = s.day)`)).returning({ id: appointment.id });
  if (rows.length) await emit(tx, ctx, 'appointment.marked_missed', 'tenant', t, { n: rows.length, ids: rows.map((r) => r.id) });
  return rows.length;
}

const menuCounts = shortCache<{ calls: number; sittings: number; unconfirmed: number; toSend: { n: number; week: string | null }; chats: number }>(60_000);

export function followupRoutes(app: FastifyInstance) {
  route(app, 'get', '/followups', 'worklist.read', async (req, tx) => {
    await markMissed(tx, req.ctx);
    // the reason for a review is the diagnosis: only clinical roles see it
    const all = await build(tx, req.ctx.tenantId, req.ctx.timezone, clinical(req.perms));
    const tab = (String((req.query as any).tab ?? 'all') as Tab); if (!Object.hasOwn(TABS, tab)) throw new HttpError(400, 'BAD_TAB');
    const counts = Object.fromEntries((Object.keys(TABS) as Tab[]).map((k) => [k, all.filter((r) => (TABS[k] as readonly string[]).includes(r.kind) && !r.waiting && r.stage !== 'closed').length]));
    return { counts, rows: all.filter((r) => (TABS[tab] as readonly string[]).includes(r.kind)) };
  });

  /** The side menu's badges. Calls: what the Calls page lists for today.
   *  Procedures: today's sittings still to happen, and how many of them nobody has confirmed with the patient. */
  // The menu badges, asked for every 30 seconds by every open screen: the same answer is kept for a minute per clinic, and made again
  // as soon as anything is saved. Building the whole Calls list to count it took 250-700 ms on the free server.
  route(app, 'get', '/followups/menu-counts', 'worklist.read', async (req, tx) => menuCounts(`${req.ctx.tenantId}|${todayIn(req.ctx.timezone)}|${can(req.perms, 'worklist.write')}`, async () => {
    await markMissed(tx, req.ctx);
    const t = req.ctx.tenantId; const today = todayIn(req.ctx.timezone);
    // what the Calls page shows for today: due today, or late by up to 30 days (older ones sit behind a link); a call-back day replaces the due day
    const calls = (await build(tx, t, req.ctx.timezone, false)).filter((r) => { if (r.stage === 'closed' || (r.stage === 'later' && r.waiting)) return false; const d = r.lastCall?.callbackOn ?? r.dueOn ?? today; return d <= today && d >= addDays(today, -30); }).length;
    const [s] = await tx.select({ n: sql<number>`count(*)::int`, unconfirmed: sql<number>`count(*) filter (where ${procedureSession.state} = 'confirmed' and ${procedureSession.patientConfirmedAt} is null)::int` })
      .from(procedureSession).where(and(eq(procedureSession.tenantId, t), eq(procedureSession.day, today), inArray(procedureSession.state, ['confirmed', 'in_progress'])));
    // for the desk and the coordinator: sessions still to send for the doctor's approval, and the first week they are in
    const [d] = can(req.perms, 'worklist.write') ? await tx.select({ n: sql<number>`count(*)::int`, first: sql<string | null>`min(${procedureSession.day})::text` }).from(procedureSession)
      .where(and(eq(procedureSession.tenantId, t), gte(procedureSession.day, today), eq(procedureSession.state, 'confirmed'), eq(procedureSession.approval, 'draft'), sql`${procedureSession.practitionerId} is not null`)) : [{ n: 0, first: null }];
    const week = d.first ? addDays(d.first, -((new Date(d.first + 'T00:00:00Z').getUTCDay() + 6) % 7)) : null;
    // WhatsApp chats waiting for the front desk (the assistant handed them over)
    const [w] = await tx.select({ n: sql<number>`count(*)::int` }).from(chat).where(and(eq(chat.tenantId, t), eq(chat.status, 'staff')));
    return { calls, sittings: s.n, unconfirmed: s.unconfirmed, toSend: { n: d.n, week }, chats: w.n };
  }));

  /** One call attempt. Call later needs a date (a Sunday asks to be confirmed); Not interested needs a reason; No answer can send a short message. */
  route(app, 'post', '/followups/log', 'worklist.write', async (req, tx) => {
    const b = z.object({ kind: z.enum(KINDS), refId: z.string().uuid(), patientId: z.string().uuid(),
      outcome: z.enum(['booked', 'call_later', 'no_answer', 'not_interested', 'confirmed', 'will_confirm', 'date_agreed', 'later']), note: z.string().trim().max(200).optional(), callbackOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), agreedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      sendMessage: z.boolean().optional(), confirmClosedDay: z.boolean().optional() }).parse(req.body);
    const t = req.ctx.tenantId; const today = todayIn(req.ctx.timezone);
    if (b.outcome === 'call_later') {
      if (!b.callbackOn) throw new HttpError(400, 'DATE_NEEDED');
      if (b.callbackOn < today) throw new HttpError(400, 'DATE_IN_THE_PAST');
      if (new Date(b.callbackOn + 'T00:00:00Z').getUTCDay() === 0 && !b.confirmClosedDay) throw new HttpError(409, 'CLOSED_DAY', { day: b.callbackOn });
    }
    if (b.outcome === 'not_interested' && (b.note ?? '').length < 3) throw new HttpError(400, 'REASON_NEEDED');
    let callbackOn = b.outcome === 'call_later' ? b.callbackOn! : null;
    if (b.outcome === 'will_confirm') callbackOn = b.callbackOn ?? addDays(today, 3);
    if (b.outcome === 'later') callbackOn = b.callbackOn ?? null;
    if (b.outcome === 'date_agreed') { // the patient named the day; the call for the time is two days before
      if (!b.agreedOn) throw new HttpError(400, 'DATE_NEEDED');
      if (b.agreedOn < today) throw new HttpError(400, 'DATE_IN_THE_PAST');
      callbackOn = addDays(b.agreedOn, -2) > today ? addDays(b.agreedOn, -2) : today;
    }
    if (callbackOn && callbackOn < today) throw new HttpError(400, 'DATE_IN_THE_PAST');
    if (b.outcome === 'confirmed' && !CONFIRM.includes(b.kind)) throw new HttpError(400, 'CONFIRM_IS_FOR_SITTINGS');
    // a confirm call is about one booked sitting of this patient; Confirmed stamps it so it leaves the list (moving the sitting clears the stamps)
    if (CONFIRM.includes(b.kind)) {
      const ps = await tx.select().from(procedureSession).where(and(eq(procedureSession.id, b.refId), eq(procedureSession.tenantId, t), eq(procedureSession.patientId, b.patientId))).then((r) => r[0]);
      if (!ps) throw new HttpError(404, 'NOT_FOUND');
      if (b.outcome === 'confirmed') {
        if (ps.state !== 'confirmed') throw new HttpError(409, 'NOT_BOOKED', { state: ps.state });
        const now = new Date().toISOString();
        await tx.update(procedureSession).set(b.kind === 'confirm_day' ? { patientConfirmedAt: now, weekConfirmedAt: ps.weekConfirmedAt ?? now } : { weekConfirmedAt: now }).where(eq(procedureSession.id, ps.id));
        await emit(tx, req.ctx, 'procedure_session.patient_confirmed', 'procedure_session', ps.id, { call: b.kind });
      }
    }
    const p = await tx.select().from(patient).where(and(eq(patient.id, b.patientId), eq(patient.tenantId, t))).then((r) => r[0]);
    if (!p) throw new HttpError(404, 'NOT_FOUND');
    const [row] = await tx.insert(callback).values({ tenantId: t, patientId: b.patientId, kind: b.kind, refId: b.refId, outcome: b.outcome, note: b.note ?? null, callbackOn, agreedOn: b.outcome === 'date_agreed' ? b.agreedOn! : null, byName: req.ctx.name }).returning();
    if (['review', 'schedule', 'advised'].includes(b.kind)) {
      const rec = await tx.select().from(recommendation).where(and(eq(recommendation.id, b.refId), eq(recommendation.tenantId, t))).then((r) => r[0]);
      if (rec) await tx.update(recommendation).set({ status: b.outcome === 'not_interested' ? 'cancelled' : b.outcome === 'booked' && b.kind === 'review' ? 'scheduled' : rec.status === 'open' ? 'contacted' : rec.status, contactLog: [...rec.contactLog, { at: new Date().toISOString(), by: req.ctx.name, outcome: b.outcome, note: b.note }] }).where(eq(recommendation.id, rec.id));
    }
    let messaged = false;
    if (b.outcome === 'no_answer' && b.sendMessage && p.phone && /^\d{10}$/.test(p.phone) && !p.noWhatsapp) {
      const ten = await tx.select().from(tenant).where(eq(tenant.id, t)).then((r) => r[0]);
      const phone = (ten?.settings as any)?.print?.phone;
      await tx.insert(message).values({ tenantId: t, patientId: p.id, kind: 'followup_call', channel: 'whatsapp', toPhone: p.phone, params: { name: p.fullName, lang: patientLang(p, ten?.settings) },
        body: MSG[patientLang(p, ten?.settings)].triedToCall(p.fullName.split(' ')[0], ten?.name ?? 'the clinic', phone) });
      messaged = true;
      await tx.update(callback).set({ note: [row.note, 'WhatsApp sent'].filter(Boolean).join(' · ') }).where(eq(callback.id, row.id)); // the call history says a message went
    }
    await emit(tx, req.ctx, 'followup.logged', 'callback', row.id, { kind: b.kind, outcome: b.outcome, callbackOn: b.callbackOn });
    return { ...row, messaged };
  });
}
