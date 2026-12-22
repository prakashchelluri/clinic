import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { and, eq, sql, asc, desc, gte, lte, inArray, or, ilike } from 'drizzle-orm';
import { session, appointment, service, message, recommendation, OPEN_STATUSES, patient, calendarBlock, procedureSession, procedureCatalog, room, practitioner, branch, waitlist, visit, dayChangeRequest, type Routine } from '../db/schema.js';
import type { Tx } from '../db/index.js';
import { route } from '../lib/route.js';
import { emit, sent, todayIn, nextNumber, addDays, OPTED_OUT, to12 } from '../lib/core.js';
import { HttpError, can } from '../lib/auth.js';
import { newToken, queueMessage, planReminders, dropReminders, originOf, bookingSettings, checkOneADay } from '../lib/booking.js';
import { whatsappReady } from '../lib/messaging.js';

/** Same rule as web/src/phone.ts: "+91 98765 43210" or "098765 43210" → "9876543210". */
export function normPhone(raw: string): string {
  const s = String(raw ?? '').trim();
  let d = s.replace(/\D/g, '');
  let intl = s.startsWith('+');
  if (d.startsWith('00')) { d = d.slice(2); intl = true; }
  if (d.startsWith('91') && (intl || d.length > 10)) d = d.slice(2);
  d = d.replace(/^0+/, '');
  return d.slice(0, 10);
}
/** Whether a patient message really went in the queue, so screens never say "the patient is told" when they are not. */
export type WhatsApp = 'queued' | 'no_phone' | 'opted_out' | 'off' | 'not_connected' | 'none';
export const msgOutcome = (m: { status: string; error?: string | null } | null | undefined): WhatsApp =>
  !m ? 'none' : m.status === 'skipped' ? (m.error === 'no mobile number' ? 'no_phone' : m.error === OPTED_OUT ? 'opted_out' : 'off') : whatsappReady() ? 'queued' : 'not_connected';
/** "Meena  R" and "meena r" are one name. */
const sameName = sql`lower(regexp_replace(trim(${patient.fullName}), '\\s+', ' ', 'g'))`;

export const toMin = (hhmm: string) => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; };
/** An end time of 00:00 means midnight, the end of the day (a time box offers 12:00 AM for "till midnight"). */
export const endMin = (hhmm: string) => (hhmm === '00:00' ? 24 * 60 - 1 : toMin(hhmm));
export const toHHMM = (min: number) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
const overlapMin = (aS: number, aE: number, bS: number, bE: number) => Math.max(0, Math.min(aE, bE) - Math.max(aS, bS));
const HHMM = z.string().regex(/^\d{2}:\d{2}$/); const DAY = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
/** Current local time as HH:MM in the clinic's timezone. */
export const nowHHMM = (tz: string) => new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date());

/** 0=Sunday … 6=Saturday for a YYYY-MM-DD day. */
const weekday = (day: string) => new Date(day + 'T00:00:00Z').getUTCDay();

/**
 * Lazy materialisation: the first time a day is looked at, every doctor with a weekly routine gets their OP windows
 * for that day created from it. Doctors never fill a calendar; they only record exceptions.
 */
/** The routine windows a day is still missing (none for most days, once they have been filled). Reads only. */
export async function missingWindows(tx: Tx, t: string, day: string) {
  const [docs, existing] = await Promise.all([
    tx.select().from(practitioner).where(and(eq(practitioner.tenantId, t), eq(practitioner.active, true))),
    tx.select({ p: session.practitionerId, s: session.startTime, e: session.endTime }).from(session).where(and(eq(session.tenantId, t), eq(session.day, day))),
  ]);
  const withRoutine = docs.filter((d) => d.kind !== 'technician' && d.routine?.days?.[String(weekday(day))]?.length); // technicians get no OP windows
  if (!withRoutine.length) return [];
  const values: any[] = [];
  for (const d of withRoutine) {
    // Fill only the routine hours the day is missing: a booked hour kept through a routine change, or extra hours, never block the rest.
    const mine = existing.filter((x) => x.p === d.id).map((x) => [toMin(x.s), toMin(x.e)]);
    const r = d.routine as Routine; const len = r.windowMinutes || 60;
    for (const [start, end] of r.days[String(weekday(day))]) for (let m = toMin(start); m < endMin(end); m += len) {
      const e = Math.min(m + len, endMin(end)); // the last hour may be short: "till 11:59 pm" keeps 23:00–23:59
      if (!mine.some(([s, x]) => s < e && x > m)) values.push({ tenantId: t, practitionerId: d.id, day, startTime: toHHMM(m), endTime: toHHMM(e), capacity: r.capacity || 7, source: 'routine' });
    }
  }
  return values;
}

export async function ensureDaySessions(tx: Tx, t: string, day: string) {
  const missing = () => missingWindows(tx, t, day);
  if (!(await missing()).length) return;
  // Two screens opening the same day at once (the calendar asks for it several ways) must not both fill it: that left every
  // hour twice, and an hour with two windows offers no "+ Book". One request fills the day; the other waits, then finds it full.
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`day-windows:${t}:${day}`}))`);
  const values = await missing();
  if (!values.length) return;
  const br = (await tx.select().from(branch).where(eq(branch.tenantId, t)))[0];
  await tx.insert(session).values(values.map((v) => ({ ...v, branchId: br.id })));
}

/**
 * Windows for a day with allocated counts and *effective* capacity.
 * A block (break, leave) on the window's doctor removes a proportional share of places. A procedure session does NOT:
 * the clinic marks it on the window and leaves the places open (never block, only show).
 */
export async function windowsForDay(tx: Tx, t: string, day: string, practitionerId?: string | null, ensure = true) {
  if (ensure) await ensureDaySessions(tx, t, day);
  const [rows, blocks] = await Promise.all([tx.select({
    s: session,
    // explicit "session"."id": an embedded column renders unqualified here and would match a.id instead
    allocated: sql<number>`(select coalesce(sum(coalesce(sv.places, 1)), 0)::int from appointment a left join service sv on sv.id = a.service_id where a.session_id = "session"."id" and a.status in ('booked','confirmed','arrived'))`,
  }).from(session).where(and(eq(session.tenantId, t), eq(session.day, day), ...(practitionerId ? [eq(session.practitionerId, practitionerId)] : []))).orderBy(asc(session.startTime)),
    tx.select().from(calendarBlock).where(and(eq(calendarBlock.tenantId, t), eq(calendarBlock.day, day)))]);
  return rows.map((r) => {
    const s = r.s; const sS = toMin(s.startTime), sE = toMin(s.endTime); const len = Math.max(1, sE - sS);
    const mine = blocks.filter((b) => b.practitionerId && b.practitionerId === s.practitionerId).map((b) => ({ ...b, minutes: overlapMin(sS, sE, toMin(b.startTime), toMin(b.endTime)) })).filter((b) => b.minutes > 0);
    const hits = mine.filter((b) => b.kind !== 'procedure');
    const blocked = Math.min(len, hits.reduce((m, b) => m + b.minutes, 0));
    const effective = Math.max(0, Math.round(s.capacity * (1 - blocked / len)));
    return { ...s, allocated: r.allocated, effectiveCapacity: effective, free: effective - r.allocated,
      reductions: hits.map((b) => ({ kind: b.kind, note: b.note, startTime: b.startTime, endTime: b.endTime, minutes: b.minutes })),
      procedures: mine.filter((b) => b.kind === 'procedure').map((b) => ({ note: b.note, startTime: b.startTime, endTime: b.endTime })) };
  });
}

export function schedulingRoutes(app: FastifyInstance) {
  route(app, 'get', '/sessions', 'appointment.read', async (req, tx) => {
    const q = req.query as any;
    return windowsForDay(tx, req.ctx.tenantId, String(q.day ?? todayIn(req.ctx.timezone)), q.practitionerId || null);
  });

  const SessionIn = z.object({ branchId: z.string().uuid(), practitionerId: z.string().uuid().nullable().optional(), day: DAY, startTime: HHMM, endTime: HHMM, capacity: z.number().int().min(0).max(100), note: z.string().optional() });
  route(app, 'post', '/sessions', 'appointment.write', async (req, tx) => (await tx.insert(session).values({ ...SessionIn.parse(req.body), tenantId: req.ctx.tenantId }).returning())[0]);
  route(app, 'patch', '/sessions/:id', 'appointment.write', async (req, tx) => {
    const [row] = await tx.update(session).set(sent(SessionIn.partial().parse(req.body), req.body)).where(and(eq(session.id, (req.params as any).id), eq(session.tenantId, req.ctx.tenantId))).returning();
    if (!row) throw new HttpError(404, 'NOT_FOUND'); return row;
  });
  route(app, 'delete', '/sessions/:id', 'appointment.write', async (req, tx) => {
    const [{ n }] = await tx.select({ n: sql<number>`count(*)::int` }).from(appointment).where(and(eq(appointment.sessionId, (req.params as any).id), sql`${appointment.status} in ('booked','confirmed','arrived')`));
    if (n > 0) throw new HttpError(409, 'HAS_BOOKINGS', { bookings: n });
    await tx.delete(session).where(and(eq(session.id, (req.params as any).id), eq(session.tenantId, req.ctx.tenantId))); return { ok: true };
  });

  /** The doctor's "I'm available 10 to 1 and 4 to 8, lunch at 1": generates hourly windows, skipping breaks, and records the breaks as blocks. */
  route(app, 'post', '/sessions/generate', 'appointment.write', async (req, tx) => {
    const body = z.object({ day: DAY, practitionerId: z.string().uuid(), branchId: z.string().uuid().optional(),
      ranges: z.array(z.object({ startTime: HHMM, endTime: HHMM })).min(1), windowMinutes: z.number().int().min(15).max(240).default(60), capacity: z.number().int().min(1).max(50),
      breaks: z.array(z.object({ startTime: HHMM, endTime: HHMM, note: z.string().optional() })).default([]), replace: z.boolean().default(false) }).parse(req.body);
    const t = req.ctx.tenantId;
    const branchId = body.branchId ?? (await tx.query.branch.findFirst({ where: (b, { eq }) => eq(b.tenantId, t) }))!.id;
    if (body.replace) {
      const existing = await tx.select({ id: session.id }).from(session).where(and(eq(session.tenantId, t), eq(session.day, body.day), eq(session.practitionerId, body.practitionerId)));
      for (const s of existing) {
        const [{ n }] = await tx.select({ n: sql<number>`count(*)::int` }).from(appointment).where(and(eq(appointment.sessionId, s.id), sql`${appointment.status} in ('booked','confirmed','arrived')`));
        if (n === 0) await tx.delete(session).where(eq(session.id, s.id));
      }
      await tx.delete(calendarBlock).where(and(eq(calendarBlock.tenantId, t), eq(calendarBlock.day, body.day), eq(calendarBlock.practitionerId, body.practitionerId), eq(calendarBlock.kind, 'break')));
    }
    const values: any[] = [];
    for (const r of body.ranges) for (let m = toMin(r.startTime); m + body.windowMinutes <= toMin(r.endTime); m += body.windowMinutes) {
      const s = m, e = m + body.windowMinutes;
      if (body.breaks.some((b) => toMin(b.startTime) <= s && toMin(b.endTime) >= e)) continue; // fully inside a break
      values.push({ tenantId: t, branchId, practitionerId: body.practitionerId, day: body.day, startTime: toHHMM(s), endTime: toHHMM(e), capacity: body.capacity });
    }
    const created = values.length ? await tx.insert(session).values(values).returning() : [];
    if (body.breaks.length) await tx.insert(calendarBlock).values(body.breaks.map((b) => ({ tenantId: t, practitionerId: body.practitionerId, day: body.day, startTime: b.startTime, endTime: b.endTime, kind: 'break', note: b.note ?? 'Break' })));
    await emit(tx, req.ctx, 'availability.set', 'practitioner', body.practitionerId, { day: body.day, windows: created.length, breaks: body.breaks.length });
    return { windows: created.length, breaks: body.breaks.length };
  });

  route(app, 'post', '/sessions/copy', 'appointment.write', async (req, tx) => {
    const { fromDay, toDay } = z.object({ fromDay: DAY, toDay: DAY }).parse(req.body); const t = req.ctx.tenantId;
    const src = await tx.select().from(session).where(and(eq(session.tenantId, t), eq(session.day, fromDay)));
    const blocks = await tx.select().from(calendarBlock).where(and(eq(calendarBlock.tenantId, t), eq(calendarBlock.day, fromDay), eq(calendarBlock.kind, 'break')));
    if (blocks.length) await tx.insert(calendarBlock).values(blocks.map(({ id, createdAt, procedureSessionId, ...b }) => ({ ...b, day: toDay })));
    if (!src.length) return [];
    return tx.insert(session).values(src.map(({ id, createdAt, ...s }) => ({ ...s, day: toDay }))).returning();
  });

  // --- weekly routine: set once by the doctor (own), the owner, or the desk that books into it ---
  const RoutineIn = z.object({ days: z.record(z.string().regex(/^[0-6]$/), z.array(z.tuple([HHMM, HHMM]))), capacity: z.number().int().min(1).max(50), windowMinutes: z.number().int().min(15).max(240) });
  route(app, 'put', '/calendar/routine/:practitionerId', null, async (req, tx) => {
    const pid = (req.params as any).practitionerId; const t = req.ctx.tenantId;
    if (!(can(req.perms, 'config.write') || can(req.perms, 'appointment.write') || req.ctx.practitionerId === pid)) throw new HttpError(403, 'FORBIDDEN:routine');
    const routine = RoutineIn.parse(req.body);
    for (const ranges of Object.values(routine.days)) for (const r of ranges) {
      if (r[1] === '00:00') r[1] = '23:59'; // till midnight
      if (endMin(r[1]) <= toMin(r[0])) throw new HttpError(400, 'END_BEFORE_START', { start: r[0], end: r[1] });
    }
    const [row] = await tx.update(practitioner).set({ routine }).where(and(eq(practitioner.id, pid), eq(practitioner.tenantId, t))).returning();
    if (!row) throw new HttpError(404, 'NOT_FOUND');
    // From today on, every unbooked hour except one-off extra hours is dropped, so the days rebuild from the new routine.
    const today = todayIn(req.ctx.timezone);
    await tx.execute(sql`delete from session s where s.tenant_id = ${t} and s.practitioner_id = ${pid} and s.source <> 'extra' and s.day >= ${today}
      and not exists (select 1 from appointment a where a.session_id = s.id)`);
    // An hour that only holds past bookings (cancelled, no-show) cannot be deleted: it keeps its history and takes the new
    // routine's places, or none when the new hours no longer cover it. Hours with open bookings are left as they are.
    const kept = await tx.select({ id: session.id, day: session.day, s: session.startTime, e: session.endTime }).from(session)
      .where(and(eq(session.tenantId, t), eq(session.practitionerId, pid), sql`${session.source} <> 'extra'`, gte(session.day, today),
        sql`not exists (select 1 from appointment a where a.session_id = ${session.id} and a.status in ('booked','confirmed','arrived'))`));
    for (const k of kept) {
      const inside = (routine.days[String(weekday(k.day))] ?? []).some(([a, b]) => toMin(a) <= toMin(k.s) && toMin(k.e) <= endMin(b));
      await tx.update(session).set({ capacity: inside ? routine.capacity : 0 }).where(eq(session.id, k.id));
    }
    await emit(tx, req.ctx, 'routine.updated', 'practitioner', pid, routine);
    return row;
  });

  // --- calendar: one view of a day for a doctor, rooms and the clinic ---
  /** A day with each window's patients (booked, arrived, no-show) so the calendar can show names, not just counts. */
  async function calendarDay(tx: Tx, t: string, day: string, pid: string | null, ensure = true) {
    // The day's windows are filled first; then the four reads go out together (one round trip to the database, not four).
    if (ensure) await ensureDaySessions(tx, t, day);
    const [windows, appts, blocks, procs] = await Promise.all([windowsForDay(tx, t, day, pid, false), tx.select({ id: appointment.id, sessionId: appointment.sessionId, status: appointment.status, note: appointment.note, source: appointment.source, seriesId: appointment.seriesId, patientId: patient.id, name: patient.fullName, phone: patient.phone, serviceId: appointment.serviceId, service: service.name, color: service.color,
      visitStatus: sql<string | null>`(select v.status from visit v where v.appointment_id = ${appointment.id} order by v.arrived_at desc limit 1)` }) // seen or with the doctor, not just arrived
      .from(appointment).innerJoin(patient, eq(patient.id, appointment.patientId)).innerJoin(session, eq(session.id, appointment.sessionId)).leftJoin(service, eq(service.id, appointment.serviceId))
      .where(and(eq(appointment.tenantId, t), eq(session.day, day), sql`${appointment.status} in ('booked','confirmed','arrived','no_show','cancelled')`)).orderBy(asc(appointment.createdAt)), // cancelled stay on the calendar, struck through; only those in the day's windows are shown
      tx.select({ b: calendarBlock, patient: patient.fullName }).from(calendarBlock).leftJoin(patient, eq(patient.id, calendarBlock.patientId))
        .where(and(eq(calendarBlock.tenantId, t), eq(calendarBlock.day, day), ...(pid ? [eq(calendarBlock.practitionerId, pid)] : []))).then((rows) => rows.map((r) => ({ ...r.b, patient: r.patient }))),
      tx.select({ ps: procedureSession, patient: patient.fullName, phone: patient.phone, procedure: procedureCatalog.name, room: room.name, doctor: practitioner.name, of: recommendation.sittings, review: procedureCatalog.requiresReview })
      .from(procedureSession).innerJoin(patient, eq(patient.id, procedureSession.patientId)).leftJoin(recommendation, eq(recommendation.id, procedureSession.recommendationId)).leftJoin(procedureCatalog, eq(procedureCatalog.id, procedureSession.procedureId))
      .leftJoin(room, eq(room.id, procedureSession.roomId)).leftJoin(practitioner, eq(practitioner.id, procedureSession.practitionerId))
      .where(and(eq(procedureSession.tenantId, t), eq(procedureSession.day, day), sql`${procedureSession.state} not in ('cancelled','postponed')`, ...(pid ? [eq(procedureSession.practitionerId, pid)] : []))).orderBy(asc(procedureSession.startTime)),
    ]);
    return { day, windows: windows.map((w) => ({ ...w, appointments: appts.filter((a) => a.sessionId === w.id) })), blocks: blocks.filter((b) => b.kind !== 'procedure'),
      procedures: procs.map((p) => ({ ...p.ps, patient: p.patient, phone: p.phone, procedure: p.procedure, room: p.room, doctor: p.doctor, of: p.of, requiresReview: p.review })) };
  }
  route(app, 'get', '/calendar', 'appointment.read', async (req, tx) => {
    const q = req.query as any;
    return calendarDay(tx, req.ctx.tenantId, String(q.day ?? todayIn(req.ctx.timezone)), q.practitionerId || null);
  });
  /** Several days at once for the week view (at most 14). */
  route(app, 'get', '/calendar/range', 'appointment.read', async (req, tx) => {
    const q = z.object({ from: DAY.refine((d) => { const x = new Date(d + 'T00:00:00Z'); return !isNaN(+x) && x.toISOString().startsWith(d); }, 'BAD_DATE'), days: z.coerce.number().int().min(1).max(14).default(7), practitionerId: z.string().uuid().optional() }).parse(req.query);
    const t = req.ctx.tenantId;
    const days = Array.from({ length: q.days }, (_, i) => { const d = new Date(q.from + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + i); return d.toISOString().slice(0, 10); });
    // Days are read together: one after another cost a round trip per query per day (20 s for a week with a far database).
    // Filling a day takes a lock per day, so the few days still missing windows are filled one at a time in date order:
    // two requests taking those locks in different orders could deadlock.
    const missing = await Promise.all(days.map((d) => missingWindows(tx, t, d)));
    for (const [i, d] of days.entries()) if (missing[i].length) await ensureDaySessions(tx, t, d);
    return Promise.all(days.map((d) => calendarDay(tx, t, d, q.practitionerId ?? null, false)));
  });
  /** A room booked for a time is busy for sittings and other room bookings; nothing else may be in the room then. */
  async function roomFree(tx: Tx, t: string, b: { roomId: string; day: string; startTime: string; endTime: string }, self?: string) {
    const s = toMin(b.startTime), e = toMin(b.endTime); const hit = (x: { startTime: string; endTime: string }) => toMin(x.startTime) < e && toMin(x.endTime) > s;
    const sits = await tx.select({ startTime: procedureSession.startTime, endTime: procedureSession.endTime, who: patient.fullName }).from(procedureSession).innerJoin(patient, eq(patient.id, procedureSession.patientId))
      .where(and(eq(procedureSession.tenantId, t), eq(procedureSession.day, b.day), eq(procedureSession.roomId, b.roomId), sql`${procedureSession.state} in ('confirmed','in_progress')`));
    const books = await tx.select().from(calendarBlock).where(and(eq(calendarBlock.tenantId, t), eq(calendarBlock.day, b.day), eq(calendarBlock.roomId, b.roomId), sql`${calendarBlock.practitionerId} is null`));
    const clash = [...sits.filter(hit).map((x) => ({ startTime: x.startTime, endTime: x.endTime, who: x.who })), ...books.filter((x) => x.id !== self && hit(x)).map((x) => ({ startTime: x.startTime, endTime: x.endTime, who: x.purpose ?? x.note ?? 'Booked' }))];
    if (clash.length) throw new HttpError(409, 'ROOM_BUSY', { clash });
  }
  const BlockIn = z.object({ practitionerId: z.string().uuid().nullable().optional(), roomId: z.string().uuid().nullable().optional(), day: DAY, startTime: HHMM, endTime: HHMM, kind: z.enum(['break', 'leave', 'other']), note: z.string().max(200).optional(),
    purpose: z.string().max(40).nullable().optional(), patientId: z.string().uuid().nullable().optional() });
  route(app, 'post', '/calendar/blocks', 'appointment.write', async (req, tx) => {
    const body = BlockIn.parse(req.body);
    if (toMin(body.endTime) <= toMin(body.startTime)) throw new HttpError(400, 'BAD_RANGE');
    if (body.roomId && !body.practitionerId) await roomFree(tx, req.ctx.tenantId, body as any);
    const [row] = await tx.insert(calendarBlock).values({ ...body, tenantId: req.ctx.tenantId }).returning();
    await emit(tx, req.ctx, 'calendar.blocked', 'calendar_block', row.id, body);
    return row;
  });
  /** A room booking's time, purpose, note or patient changes. */
  route(app, 'patch', '/calendar/blocks/:id', 'appointment.write', async (req, tx) => {
    const t = req.ctx.tenantId; const body = BlockIn.pick({ day: true, startTime: true, endTime: true, note: true, purpose: true, patientId: true }).partial().parse(req.body);
    const cur = await tx.select().from(calendarBlock).where(and(eq(calendarBlock.id, (req.params as any).id), eq(calendarBlock.tenantId, t), sql`${calendarBlock.kind} <> 'procedure'`)).then((r) => r[0]);
    if (!cur) throw new HttpError(404, 'NOT_FOUND');
    const next = { ...cur, ...sent(body, req.body) };
    if (toMin(next.endTime) <= toMin(next.startTime)) throw new HttpError(400, 'BAD_RANGE');
    if (next.roomId && !next.practitionerId) await roomFree(tx, t, next as any, cur.id);
    const [row] = await tx.update(calendarBlock).set(sent(body, req.body)).where(eq(calendarBlock.id, cur.id)).returning();
    await emit(tx, req.ctx, 'calendar.block_changed', 'calendar_block', cur.id, body);
    return row;
  });
  route(app, 'delete', '/calendar/blocks/:id', null, async (req, tx) => {
    const cur = await tx.select().from(calendarBlock).where(and(eq(calendarBlock.id, (req.params as any).id), eq(calendarBlock.tenantId, req.ctx.tenantId), sql`${calendarBlock.kind} <> 'procedure'`)).then((r) => r[0]);
    if (!cur) throw new HttpError(404, 'NOT_FOUND');
    if (!(can(req.perms, 'appointment.write') || (cur.practitionerId && req.ctx.practitionerId === cur.practitionerId))) throw new HttpError(403, 'FORBIDDEN:appointment.write');
    await tx.delete(calendarBlock).where(eq(calendarBlock.id, cur.id));
    // Undoing "running late" also stops the late messages that have not gone out yet.
    if (cur.kind === 'late' && cur.practitionerId) await tx.execute(sql`update message m set status = 'skipped', error = 'undone' from appointment a join session s on s.id = a.session_id
      where m.appointment_id = a.id and m.tenant_id = ${req.ctx.tenantId} and m.kind = 'late' and m.status = 'pending' and s.practitioner_id = ${cur.practitionerId} and s.day = ${cur.day}`);
    await tx.update(dayChangeRequest).set({ status: 'cancelled', doneAt: new Date().toISOString() }).where(and(eq(dayChangeRequest.tenantId, req.ctx.tenantId), eq(dayChangeRequest.blockId, cur.id), eq(dayChangeRequest.status, 'open')));
    await emit(tx, req.ctx, 'calendar.unblocked', 'calendar_block', cur.id, cur);
    return { ok: true };
  });

  /** Free places for one doctor (or all) over the next days: what the booking panel and "move to" offer. */
  async function freePlaces(tx: Tx, t: string, from: string, days: number, pid: string | null, minStart?: string) {
    const out: any[] = [];
    const docs = new Map((await tx.select({ id: practitioner.id, name: practitioner.name }).from(practitioner).where(eq(practitioner.tenantId, t))).map((d) => [d.id, d.name]));
    for (let i = 0; i < days; i++) {
      const day = addDays(from, i);
      for (const w of await windowsForDay(tx, t, day, pid)) if (w.free > 0 && !(i === 0 && minStart && w.startTime < minStart))
        out.push({ sessionId: w.id, day, startTime: w.startTime, endTime: w.endTime, free: w.free, practitionerId: w.practitionerId, doctor: w.practitionerId ? docs.get(w.practitionerId) : null });
    }
    return out;
  }
  route(app, 'get', '/calendar/free', 'appointment.read', async (req, tx) => {
    const q = z.object({ from: DAY.optional(), days: z.coerce.number().int().min(1).max(21).default(7), practitionerId: z.string().uuid().optional() }).parse(req.query);
    const today = todayIn(req.ctx.timezone); const from = q.from && q.from > today ? q.from : today;
    return freePlaces(tx, req.ctx.tenantId, from, q.days, q.practitionerId ?? null, from === today ? nowHHMM(req.ctx.timezone) : undefined);
  });

  /**
   * The doctor's "Change my day": running late, break, leave early, away, stop new bookings, extra hours.
   * Shows who is affected first (preview), then saves the block and handles the patients: move to the next free place,
   * ask them to pick a new time, or leave it to the front desk to call. Doctors may change only their own day.
   */
  const DayChange = z.object({ practitionerId: z.string().uuid(), day: DAY, kind: z.enum(['late', 'break', 'early', 'away', 'stop', 'extra']),
    minutes: z.number().int().min(5).max(240).optional(), time: HHMM.optional(), reason: z.string().trim().max(200).optional(),
    preview: z.boolean().default(false) });
  route(app, 'post', '/calendar/day-change', null, async (req, tx) => {
    const b = DayChange.parse(req.body); const t = req.ctx.tenantId; const origin = originOf(req);
    // the desk changes any doctor's day; a doctor (who can book since 14 Nov) changes only their own, unless they also run the clinic's settings
    const own = req.ctx.practitionerId === b.practitionerId;
    if (!own && !(req.ctx.practitionerId ? can(req.perms, 'config.write') : can(req.perms, 'appointment.write'))) throw new HttpError(403, 'FORBIDDEN:appointment.write');
    const today = todayIn(req.ctx.timezone);
    if (b.day < today) throw new HttpError(409, 'PAST_DAY');
    const doc = await tx.select().from(practitioner).where(and(eq(practitioner.id, b.practitionerId), eq(practitioner.tenantId, t))).then((r) => r[0]);
    if (!doc) throw new HttpError(404, 'NOT_FOUND');
    const ws = await windowsForDay(tx, t, b.day, b.practitionerId);
    const now = b.day === today ? nowHHMM(req.ctx.timezone) : '00:00';
    const first = ws[0]?.startTime; const last = ws[ws.length - 1]?.endTime;
    if (b.kind !== 'extra' && !ws.length && !(b.kind === 'away' && doc.kind === 'technician')) throw new HttpError(409, 'NOT_WORKING');
    const need = (x: string | undefined, code: string) => { if (!x) throw new HttpError(400, code); return x; };
    let block: any = null; let affectedWindows: string[] = []; let lateMins = 0; let extra: any = null;
    switch (b.kind) {
      case 'late': { lateMins = b.minutes ?? 30; block = { kind: 'late', startTime: now, endTime: now, note: `Running ${lateMins} min late` }; break; }
      case 'break': { const s = b.time ?? (now > first! ? now : first!); const e = toHHMM(Math.min(toMin(s) + (b.minutes ?? 15), toMin(last!)));
        if (toMin(e) <= toMin(s)) throw new HttpError(400, 'OUTSIDE_HOURS'); block = { kind: 'break', startTime: s, endTime: e, note: `Break until ${to12(e)}` }; break; }
      case 'early': { const at = need(b.time, 'TIME_REQUIRED'); if (toMin(at) >= toMin(last!) || toMin(at) <= toMin(first!)) throw new HttpError(400, 'OUTSIDE_HOURS');
        block = { kind: 'other', startTime: at, endTime: last!, note: `Leaves at ${to12(at)}${b.reason ? ` · ${b.reason}` : ''}` }; affectedWindows = ws.filter((w) => w.startTime >= at).map((w) => w.id); break; }
      case 'away': { block = { kind: 'leave', startTime: '00:00', endTime: '23:59', note: b.reason ? `Away · ${b.reason}` : 'Away' }; affectedWindows = ws.map((w) => w.id); break; }
      case 'stop': { const s = b.day === today ? now : first!; if (toMin(s) >= toMin(last!)) throw new HttpError(400, 'OUTSIDE_HOURS');
        block = { kind: 'stop', startTime: s, endTime: last!, note: 'No new bookings' }; break; }
      case 'extra': { const s = need(b.time, 'TIME_REQUIRED'); const e = toHHMM(toMin(s) + (b.minutes ?? 60));
        if (toMin(e) > 23 * 60 + 59 || ws.some((w) => toMin(w.startTime) < toMin(e) && toMin(w.endTime) > toMin(s))) throw new HttpError(409, 'OVERLAPS_HOURS');
        extra = { startTime: s, endTime: e }; break; }
    }
    // Who is affected: open bookings in the windows that close, or (running late) everyone still to be seen today.
    const affectedIds = b.kind === 'late' ? ws.filter((w) => w.endTime > now).map((w) => w.id) : affectedWindows;
    const appts = affectedIds.length ? await tx.select({ id: appointment.id, status: appointment.status, sessionId: appointment.sessionId, name: patient.fullName, phone: patient.phone, patientId: patient.id })
      .from(appointment).innerJoin(patient, eq(patient.id, appointment.patientId))
      .where(and(eq(appointment.tenantId, t), inArray(appointment.sessionId, affectedIds), inArray(appointment.status, b.kind === 'late' ? ['booked', 'confirmed', 'arrived'] : [...OPEN_STATUSES, 'arrived']))) : [];
    const wOf = new Map(ws.map((w) => [w.id, w]));
    const affected = appts.map((a) => ({ ...a, time: wOf.get(a.sessionId)?.startTime ?? '' })).sort((x, y) => x.time.localeCompare(y.time));
    if (b.preview) return { affected, block, extra };

    let blockRow = null; let sessionRows: any[] = [];
    if (block) [blockRow] = await tx.insert(calendarBlock).values({ tenantId: t, practitionerId: b.practitionerId, day: b.day, ...block }).returning();
    if (extra) {
      const len = (doc.routine as Routine | null)?.windowMinutes || 60; const cap = (doc.routine as Routine | null)?.capacity || 7;
      const br = (await tx.select().from(branch).where(eq(branch.tenantId, t)))[0];
      const vals = []; for (let m = toMin(extra.startTime); m < toMin(extra.endTime); m += len) vals.push({ tenantId: t, branchId: br.id, practitionerId: b.practitionerId, day: b.day, startTime: toHHMM(m), endTime: toHHMM(Math.min(m + len, toMin(extra.endTime))), capacity: cap, note: 'Extra hours', source: 'extra' });
      sessionRows = await tx.insert(session).values(vals).returning();
    }
    // Late, leaving early and not coming only START a request: the front desk decides what happens to each patient and confirms.
    // Nobody is moved or messaged here, and no date is picked for anyone.
    let request: any = null;
    if (['late', 'early', 'away'].includes(b.kind) && affected.length) {
      [request] = await tx.insert(dayChangeRequest).values({ tenantId: t, practitionerId: b.practitionerId, day: b.day, kind: b.kind, fromTime: b.kind === 'late' ? now : b.kind === 'early' ? b.time! : '00:00',
        minutes: b.kind === 'late' ? lateMins : null, reason: b.reason ?? null, blockId: blockRow?.id ?? null, requestedBy: req.ctx.userId }).returning();
    }
    await emit(tx, req.ctx, 'calendar.day_changed', 'practitioner', b.practitionerId, { ...b, affected: affected.length });
    return { block: blockRow, sessions: sessionRows, affected, request };
  });

  /** Open day-change requests with the patients still to be handled: booked ones, and ones already checked in and waiting. Shown on the front desk's login. */
  async function pendingFor(tx: Tx, t: string, r: typeof dayChangeRequest.$inferSelect) {
    const rows = await tx.select({ id: appointment.id, status: appointment.status, sessionId: appointment.sessionId, patientId: patient.id, name: patient.fullName, phone: patient.phone, time: session.startTime, endTime: session.endTime, visitId: visit.id, visitStatus: visit.status })
      .from(appointment).innerJoin(session, eq(session.id, appointment.sessionId)).innerJoin(patient, eq(patient.id, appointment.patientId)).leftJoin(visit, eq(visit.appointmentId, appointment.id))
      .where(and(eq(appointment.tenantId, t), eq(session.practitionerId, r.practitionerId), eq(session.day, r.day), inArray(appointment.status, [...OPEN_STATUSES, 'arrived']),
        r.kind === 'late' ? sql`${session.endTime} > ${r.fromTime}` : gte(session.startTime, r.fromTime)));
    return rows.filter((x) => !r.handled[x.id] && !(x.status === 'arrived' && x.visitStatus && ['in_consult', 'done', 'left'].includes(x.visitStatus)))
      .map((x) => ({ id: x.id, patientId: x.patientId, name: x.name, phone: x.phone, time: x.time, endTime: x.endTime, checkedIn: x.status === 'arrived', visitId: x.visitId })).sort((x, y) => x.time.localeCompare(y.time));
  }
  route(app, 'get', '/calendar/requests', 'appointment.read', async (req, tx) => {
    const t = req.ctx.tenantId; const today = todayIn(req.ctx.timezone);
    const rs = await tx.select({ r: dayChangeRequest, doctor: practitioner.name }).from(dayChangeRequest).innerJoin(practitioner, eq(practitioner.id, dayChangeRequest.practitionerId))
      .where(and(eq(dayChangeRequest.tenantId, t), eq(dayChangeRequest.status, 'open'), gte(dayChangeRequest.day, today))).orderBy(asc(dayChangeRequest.createdAt));
    const out = [];
    for (const { r, doctor } of rs) {
      const patients = await pendingFor(tx, t, r);
      if (!patients.length) { await tx.update(dayChangeRequest).set({ status: 'done', doneAt: new Date().toISOString() }).where(eq(dayChangeRequest.id, r.id)); continue; }
      out.push({ id: r.id, kind: r.kind, day: r.day, fromTime: r.fromTime, minutes: r.minutes, reason: r.reason, doctor, practitionerId: r.practitionerId, createdAt: r.createdAt, patients });
    }
    return out;
  });

  /** The front desk's decision for each patient, confirmed in one go. Only now does anything move or any patient get a message. */
  route(app, 'post', '/calendar/requests/:id/confirm', 'appointment.write', async (req, tx) => {
    const body = z.object({ items: z.array(z.object({ appointmentId: z.string().uuid(), action: z.enum(['move', 'ask', 'tell', 'call', 'keep', 'doctor']), sessionId: z.string().uuid().optional(), practitionerId: z.string().uuid().optional() })).min(1).max(100) }).parse(req.body);
    const t = req.ctx.tenantId; const origin = originOf(req); const today = todayIn(req.ctx.timezone);
    const r = await tx.select().from(dayChangeRequest).where(and(eq(dayChangeRequest.id, (req.params as any).id), eq(dayChangeRequest.tenantId, t))).for('update').then((x) => x[0]);
    if (!r) throw new HttpError(404, 'NOT_FOUND');
    if (r.status !== 'open') throw new HttpError(409, 'REQUEST_CLOSED');
    // the doctor who raised it does not clear it: the desk owns the patients (the owner may, for a clinic with no desk)
    if (req.ctx.practitionerId === r.practitionerId && !can(req.perms, 'config.write')) throw new HttpError(403, 'FORBIDDEN:desk_only');
    const pending = new Map((await pendingFor(tx, t, r)).map((p) => [p.id, p]));
    const handled = { ...r.handled }; let moved = 0; let told = 0;
    for (const it of body.items) {
      const p = pending.get(it.appointmentId); if (!p) throw new HttpError(409, 'ALREADY_HANDLED', { appointmentId: it.appointmentId });
      const cur = await tx.select().from(appointment).where(eq(appointment.id, p.id)).then((x) => x[0]);
      if (it.action === 'move') {
        if (p.checkedIn) throw new HttpError(409, 'ALREADY_ARRIVED');
        if (!it.sessionId) throw new HttpError(400, 'SESSION_REQUIRED');
        const s = await tx.select().from(session).where(and(eq(session.id, it.sessionId), eq(session.tenantId, t))).for('update').then((x) => x[0]);
        if (!s) throw new HttpError(404, 'SESSION_NOT_FOUND');
        if (s.id === cur.sessionId) throw new HttpError(409, 'SAME_PLACE');
        if (s.day < today || (s.day === today && s.endTime <= nowHHMM(req.ctx.timezone))) throw new HttpError(409, 'PAST_WINDOW');
        await checkOneADay(tx, req.ctx.timezone, t, cur.patientId, s.day, true, cur.id);
        const svc = cur.serviceId ? await tx.select().from(service).where(eq(service.id, cur.serviceId)).then((x) => x[0]) : null;
        const { full } = await takePlace(tx, req, s, svc?.places ?? 1, false);
        await tx.update(appointment).set({ sessionId: s.id, overbooked: full }).where(eq(appointment.id, cur.id));
        await emit(tx, req.ctx, 'appointment.moved', 'appointment', cur.id, { from: cur.sessionId, sessionId: s.id, why: r.kind });
        await planReminders(tx, t, cur.id, origin); await queueMessage(tx, t, cur.id, 'moved', origin); moved++; told++;
      } else if (it.action === 'ask') {
        if (p.checkedIn) throw new HttpError(409, 'ALREADY_ARRIVED');
        await queueMessage(tx, t, cur.id, 'reschedule', origin, { extra: { reason: r.reason ? `${r.reason}.` : '' } }); told++;
      } else if (it.action === 'tell') {
        if (r.kind !== 'late') throw new HttpError(400, 'NOT_LATE');
        await queueMessage(tx, t, cur.id, 'late', origin, { extra: { reason: `${r.minutes ?? 30} minutes`, minutes: String(r.minutes ?? 30) } }); told++;
      } else if (it.action === 'doctor') {
        if (!p.checkedIn || !p.visitId) throw new HttpError(409, 'NOT_CHECKED_IN');
        if (!it.practitionerId || it.practitionerId === r.practitionerId) throw new HttpError(400, 'DOCTOR_REQUIRED');
        const d = await tx.select({ id: practitioner.id }).from(practitioner).where(and(eq(practitioner.id, it.practitionerId), eq(practitioner.tenantId, t))).then((x) => x[0]);
        if (!d) throw new HttpError(404, 'NOT_FOUND');
        await tx.update(visit).set({ practitionerId: d.id }).where(eq(visit.id, p.visitId));
        await emit(tx, req.ctx, 'visit.doctor_changed', 'visit', p.visitId, { from: r.practitionerId, to: d.id, why: r.kind });
      } else if (p.checkedIn && it.action === 'call') throw new HttpError(400, 'NOT_FOR_CHECKED_IN');
      handled[p.id] = it.action; pending.delete(p.id);
    }
    const done = pending.size === 0;
    await tx.update(dayChangeRequest).set({ handled, ...(done ? { status: 'done', doneAt: new Date().toISOString() } : {}) }).where(eq(dayChangeRequest.id, r.id));
    await emit(tx, req.ctx, 'calendar.request_handled', 'day_change_request', r.id, { items: body.items.length, moved, told, done });
    return { done, left: pending.size, moved, told };
  });

  /** What the front desk must handle: patients left in hours a doctor gave up, places that opened for the waiting list. */
  route(app, 'get', '/calendar/attention', 'appointment.read', async (req, tx) => {
    const t = req.ctx.tenantId; const today = todayIn(req.ctx.timezone); const until = addDays(today, 14);
    const blocks = await tx.select().from(calendarBlock).where(and(eq(calendarBlock.tenantId, t), gte(calendarBlock.day, today), lte(calendarBlock.day, until), inArray(calendarBlock.kind, ['leave', 'other'])));
    const toCall: any[] = [];
    for (const bl of blocks.filter((x) => x.practitionerId)) {
      const rows = await tx.select({ id: appointment.id, name: patient.fullName, phone: patient.phone, day: session.day, startTime: session.startTime, practitionerId: session.practitionerId, status: appointment.status })
        .from(appointment).innerJoin(session, eq(session.id, appointment.sessionId)).innerJoin(patient, eq(patient.id, appointment.patientId))
        .where(and(eq(appointment.tenantId, t), eq(session.practitionerId, bl.practitionerId!), eq(session.day, bl.day), inArray(appointment.status, ['booked', 'confirmed']),
          sql`${session.startTime} < ${bl.endTime} and ${session.endTime} > ${bl.startTime}`));
      for (const r of rows) toCall.push({ ...r, why: bl.note ?? bl.kind });
    }
    const waiting = await tx.select({ n: sql<number>`count(*)::int` }).from(waitlist).where(and(eq(waitlist.tenantId, t), inArray(waitlist.status, ['waiting', 'offered']))).then((r) => r[0].n);
    const open = waiting ? (await freePlaces(tx, t, today, 1, null, nowHHMM(req.ctx.timezone))).length : 0;
    toCall.sort((x, y) => `${x.day}${x.startTime}`.localeCompare(`${y.day}${y.startTime}`));
    return { toCall, waiting, openToday: open };
  });

  // --- waiting list: patients who want an earlier place ---
  route(app, 'get', '/waitlist', 'appointment.read', async (req, tx) =>
    tx.select({ w: waitlist, p: { id: patient.id, fullName: patient.fullName, phone: patient.phone, patientNo: patient.patientNo }, doctor: practitioner.name })
      .from(waitlist).innerJoin(patient, eq(patient.id, waitlist.patientId)).leftJoin(practitioner, eq(practitioner.id, waitlist.practitionerId))
      .where(and(eq(waitlist.tenantId, req.ctx.tenantId), inArray(waitlist.status, ['waiting', 'offered']))).orderBy(asc(waitlist.createdAt))
      .then((rows) => rows.map((r) => ({ ...r.w, patient: r.p, doctor: r.doctor }))));
  route(app, 'post', '/waitlist', 'appointment.write', async (req, tx) => {
    const b = z.object({ patientId: z.string().uuid(), practitionerId: z.string().uuid().nullable().optional(), note: z.string().trim().max(300).optional(), untilDay: DAY.optional() }).parse(req.body);
    const [row] = await tx.insert(waitlist).values({ ...b, tenantId: req.ctx.tenantId }).returning();
    await emit(tx, req.ctx, 'waitlist.added', 'waitlist', row.id, b);
    return row;
  });
  route(app, 'patch', '/waitlist/:id', 'appointment.write', async (req, tx) => {
    const b = z.object({ status: z.enum(['waiting', 'offered', 'booked', 'removed']) }).parse(req.body);
    const [row] = await tx.update(waitlist).set({ status: b.status, ...(b.status === 'offered' ? { offeredAt: new Date().toISOString() } : {}) })
      .where(and(eq(waitlist.id, (req.params as any).id), eq(waitlist.tenantId, req.ctx.tenantId))).returning();
    if (!row) throw new HttpError(404, 'NOT_FOUND');
    return row;
  });

  // --- appointments ---
  route(app, 'get', '/appointments', 'appointment.read', async (req, tx) => {
    const q = z.object({ day: DAY.optional(), patientId: z.string().uuid().optional() }).parse(req.query); const today = todayIn(req.ctx.timezone);
    const day = String(q.day ?? today);
    // ?patientId= lists that patient's open bookings from today on (the calendar's search), otherwise one day.
    const where = q.patientId ? and(eq(appointment.tenantId, req.ctx.tenantId), eq(appointment.patientId, q.patientId), gte(session.day, today), inArray(appointment.status, [...OPEN_STATUSES]))
      : and(eq(appointment.tenantId, req.ctx.tenantId), eq(session.day, day));
    return tx.select({ a: appointment, p: { id: patient.id, fullName: patient.fullName, phone: patient.phone, patientNo: patient.patientNo }, s: { day: session.day, startTime: session.startTime, endTime: session.endTime, practitionerId: session.practitionerId }, svc: { name: service.name, color: service.color } })
      .from(appointment).innerJoin(patient, eq(patient.id, appointment.patientId)).innerJoin(session, eq(session.id, appointment.sessionId)).leftJoin(service, eq(service.id, appointment.serviceId))
      .where(where).orderBy(asc(session.day), asc(session.startTime), asc(appointment.createdAt))
      .then((rows) => rows.map((r) => ({ ...r.a, patient: r.p, window: r.s, service: r.svc?.name ? r.svc : null })));
  });

  const ApptIn = z.object({ sessionId: z.string().uuid(), patientId: z.string().uuid().optional(), newPatient: z.object({ fullName: z.string().trim().min(2).max(100), phone: z.preprocess((v) => (typeof v === 'string' ? normPhone(v) || undefined : v), z.string().regex(/^\d{10}$/)) }).optional(),
    serviceId: z.string().uuid().nullable().optional(), note: z.string().trim().max(500).optional(), source: z.enum(['phone', 'walk_in', 'online', 'repeat']).default('phone'), overbook: z.boolean().default(false), idempotencyKey: z.string().max(100).optional(),
    repeat: z.object({ everyWeeks: z.number().int().min(1).max(12), count: z.number().int().min(2).max(26) }).optional(), notify: z.boolean().default(true),
    another: z.boolean().default(false) }); // the patient already has a visit on another day and the desk chose "Book another visit"

  /** Check a window has room for one more booking of this visit type; throws WINDOW_FULL (with free alternatives) unless overbooking is allowed. */
  async function takePlace(tx: Tx, req: any, s: any, places: number, overbook: boolean) {
    const t = req.ctx.tenantId;
    const all = await windowsForDay(tx, t, s.day);
    const w = all.find((x) => x.id === s.id)!;
    // The doctor is away for the whole hour (leave, holiday, gone early): no booking there, not even an overbooking.
    if (w.effectiveCapacity === 0 && w.reductions.length) throw new HttpError(409, 'DOCTOR_AWAY', { reductions: w.reductions });
    const full = w.allocated + places > w.effectiveCapacity;
    if (full && !(overbook && can(req.perms, 'appointment.overbook') && w.allocated + places <= w.effectiveCapacity + 1)) { // one extra booking per doctor per hour, never more
      const extraTaken = w.allocated >= w.effectiveCapacity + 1 && overbook;
      throw new HttpError(409, 'WINDOW_FULL', { alternatives: all.filter((x) => x.free >= places).map((x) => ({ id: x.id, startTime: x.startTime, endTime: x.endTime, free: x.free, practitionerId: x.practitionerId })), overrideRequires: 'appointment.overbook', reductions: w.reductions, extraTaken });
    }
    return { w, full };
  }
  async function serviceFor(tx: Tx, t: string, id?: string | null, practitionerId?: string | null) {
    if (!id) return null;
    const svc = await tx.select().from(service).where(and(eq(service.id, id), eq(service.tenantId, t))).then((r) => r[0]);
    if (!svc || !svc.active) throw new HttpError(404, 'SERVICE_NOT_FOUND');
    if (practitionerId && svc.practitionerIds.length && !svc.practitionerIds.includes(practitionerId)) throw new HttpError(409, 'SERVICE_NOT_OFFERED');
    return svc;
  }

  /** Book: checked against *effective* capacity, idempotent, creates a minimal patient for a new caller; optional weekly repeat. */
  route(app, 'post', '/appointments', 'appointment.write', async (req, tx) => {
    const body = ApptIn.parse(req.body); const t = req.ctx.tenantId; const origin = originOf(req);
    if (body.idempotencyKey) {
      const dup = await tx.select().from(appointment).where(and(eq(appointment.tenantId, t), eq(appointment.idempotencyKey, body.idempotencyKey))).then((r) => r[0]);
      // the same shape as the first answer: the desk reads the window and the message outcome from it
      if (dup) {
        const w = await tx.select().from(session).where(and(eq(session.id, dup.sessionId), eq(session.tenantId, t))).then((r) => r[0]);
        const conf = await tx.select({ status: message.status, error: message.error }).from(message).where(and(eq(message.tenantId, t), eq(message.appointmentId, dup.id), eq(message.kind, 'confirmation'))).then((r) => r[0]);
        const repeated = dup.seriesId === dup.id;
        const rest = repeated ? await tx.select({ day: session.day }).from(appointment).innerJoin(session, eq(session.id, appointment.sessionId)).where(and(eq(appointment.tenantId, t), eq(appointment.seriesId, dup.id), sql`${appointment.id} <> ${dup.id}`)).orderBy(asc(session.day)) : [];
        const cfg = bookingSettings((await tx.query.tenant.findFirst({ where: (tn, { eq }) => eq(tn.id, t) }))?.settings);
        return { ...dup, whatsapp: msgOutcome(conf), reusedPatient: false, series: repeated ? { created: rest.map((r) => r.day), skipped: [] } : undefined, window: { day: w.day, startTime: w.startTime, endTime: w.endTime }, arriveEarlyMinutes: cfg.arriveEarlyMinutes };
      }
    }
    const s = await tx.select().from(session).where(and(eq(session.id, body.sessionId), eq(session.tenantId, t))).for('update').then((r) => r[0]);
    if (!s) throw new HttpError(404, 'SESSION_NOT_FOUND');
    const today = todayIn(req.ctx.timezone); const now = nowHHMM(req.ctx.timezone);
    if (s.day < today || (s.day === today && s.endTime <= now)) throw new HttpError(409, 'PAST_WINDOW');
    const svc = await serviceFor(tx, t, body.serviceId, s.practitionerId);
    const { w, full } = await takePlace(tx, req, s, svc?.places ?? 1, body.overbook);
    let patientId = body.patientId; let reusedPatient = false;
    // A "new" caller with the same mobile and the same name (case and spaces aside) is the patient we already have: no second record.
    if (!patientId && body.newPatient?.phone) {
      const nm = body.newPatient.fullName.trim().replace(/\s+/g, ' ').toLowerCase();
      const same = await tx.select({ id: patient.id }).from(patient).where(and(eq(patient.tenantId, t), eq(patient.phone, body.newPatient.phone), sql`${sameName} = ${nm}`)).orderBy(asc(patient.createdAt)).limit(1);
      if (same.length) { patientId = same[0].id; reusedPatient = true; }
    }
    // Never two visits on one day; another day only when the desk chose "Book another visit". One being seen today is booked after the visit.
    if (patientId) {
      await checkOneADay(tx, req.ctx.timezone, t, patientId, s.day, body.another);
      const seen = await tx.select({ opNumber: visit.opNumber }).from(visit).where(and(eq(visit.tenantId, t), eq(visit.patientId, patientId), eq(visit.day, today), inArray(visit.status, ['waiting', 'intake', 'in_consult']))).limit(1);
      if (seen.length) throw new HttpError(409, 'IN_VISIT', { opNumber: seen[0].opNumber });
    }
    if (!patientId) {
      if (!body.newPatient) throw new HttpError(400, 'PATIENT_REQUIRED');
      const num = await nextNumber(tx, t, 'patient_no', 'tenant');
      const [p] = await tx.insert(patient).values({ tenantId: t, patientNo: `P${String(num).padStart(5, '0')}`, fullName: body.newPatient.fullName, phone: body.newPatient.phone ?? null }).returning();
      patientId = p.id;
    }
    const [row] = await tx.insert(appointment).values({ tenantId: t, patientId, sessionId: s.id, serviceId: svc?.id ?? null, note: body.note, source: body.source, overbooked: full, idempotencyKey: body.idempotencyKey, publicToken: newToken() }).returning();
    await emit(tx, req.ctx, 'appointment.booked', 'appointment', row.id, { patientId, sessionId: s.id, day: s.day, window: [s.startTime, s.endTime], overbooked: full, serviceId: svc?.id ?? null });
    // Booking a patient who was on the waiting list takes them off it.
    await tx.update(waitlist).set({ status: 'booked' }).where(and(eq(waitlist.tenantId, t), eq(waitlist.patientId, patientId!), inArray(waitlist.status, ['waiting', 'offered'])));
    // a visit booked: an open review of this patient is on its way, so nobody needs to call about it
    await tx.update(recommendation).set({ status: 'scheduled' }).where(and(eq(recommendation.tenantId, t), eq(recommendation.patientId, patientId!), eq(recommendation.kind, 'followup'), inArray(recommendation.status, ['open', 'contacted'])));

    // Repeat: same doctor, same window time, every N weeks. Dates without that window or with no room are reported, not forced.
    const series = { created: [] as string[], skipped: [] as { day: string; reason: string }[] };
    if (body.repeat) {
      await tx.update(appointment).set({ seriesId: row.id }).where(eq(appointment.id, row.id));
      for (let i = 1; i < body.repeat.count; i++) {
        const d = new Date(s.day + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + 7 * body.repeat.everyWeeks * i); const day = d.toISOString().slice(0, 10);
        const ws = await windowsForDay(tx, t, day, s.practitionerId);
        const target = ws.find((x) => x.startTime === s.startTime);
        if (!target) { series.skipped.push({ day, reason: 'no window at this time' }); continue; }
        if (target.allocated + (svc?.places ?? 1) > target.effectiveCapacity) { series.skipped.push({ day, reason: 'full' }); continue; }
        const [r2] = await tx.insert(appointment).values({ tenantId: t, patientId: patientId!, sessionId: target.id, serviceId: svc?.id ?? null, note: body.note, source: 'repeat', seriesId: row.id, publicToken: newToken() }).returning();
        series.created.push(day);
        await planReminders(tx, t, r2.id, origin);
      }
    }
    const cfg = bookingSettings((await tx.query.tenant.findFirst({ where: (tn, { eq }) => eq(tn.id, t) }))?.settings);
    const conf = body.notify && cfg.messages.sendConfirmation ? await queueMessage(tx, t, row.id, 'confirmation', origin) : null;
    await planReminders(tx, t, row.id, origin);
    return { ...row, whatsapp: msgOutcome(conf), reusedPatient, seriesId: body.repeat ? row.id : null, series: body.repeat ? series : undefined, window: { day: s.day, startTime: s.startTime, endTime: s.endTime }, arriveEarlyMinutes: cfg.arriveEarlyMinutes, capacity: { allocated: w.allocated + (svc?.places ?? 1), limit: w.effectiveCapacity } };
  });

  /** Change status, move to another window (drag), or edit the note. Cancelling can take the rest of a repeat series with it. */
  route(app, 'patch', '/appointments/:id', 'appointment.write', async (req, tx) => {
    const body = z.object({ status: z.enum(['booked', 'confirmed', 'cancelled', 'no_show']).optional(), sessionId: z.string().uuid().optional(), note: z.string().trim().max(500).optional(), serviceId: z.string().uuid().nullable().optional(),
      cancelReason: z.string().trim().max(300).optional(), overbook: z.boolean().default(false), series: z.enum(['one', 'future']).default('one'), notify: z.boolean().default(true) }).parse(req.body);
    const t = req.ctx.tenantId; const id = (req.params as any).id; const origin = originOf(req);
    const cur = await tx.select().from(appointment).where(and(eq(appointment.id, id), eq(appointment.tenantId, t))).then((r) => r[0]);
    if (!cur) throw new HttpError(404, 'NOT_FOUND');
    const changes: Record<string, any> = {};
    if (body.note !== undefined) changes.note = body.note;
    let moved = false;
    if (body.serviceId !== undefined) changes.serviceId = (await serviceFor(tx, t, body.serviceId))?.id ?? null;
    if (body.sessionId && body.sessionId !== cur.sessionId) {
      // Moving (drag on the calendar): same capacity rule as booking; an arrived patient is already in the queue.
      if (!(OPEN_STATUSES as readonly string[]).includes(cur.status)) throw new HttpError(409, 'NOT_MOVABLE', { status: cur.status });
      const s = await tx.select().from(session).where(and(eq(session.id, body.sessionId), eq(session.tenantId, t))).for('update').then((r) => r[0]);
      if (!s) throw new HttpError(404, 'SESSION_NOT_FOUND');
      const today = todayIn(req.ctx.timezone);
      if (s.day < today || (s.day === today && s.endTime <= nowHHMM(req.ctx.timezone))) throw new HttpError(409, 'PAST_WINDOW');
      // moved onto a day the patient already has another visit: refused, like booking it (the visit itself is left out of the check)
      await checkOneADay(tx, req.ctx.timezone, t, cur.patientId, s.day, true, cur.id);
      const svc = cur.serviceId ? await tx.select().from(service).where(eq(service.id, cur.serviceId)).then((r) => r[0]) : null;
      const { full } = await takePlace(tx, req, s, svc?.places ?? 1, body.overbook);
      changes.sessionId = s.id; changes.overbooked = full; moved = true;
    } else if (body.sessionId && !(OPEN_STATUSES as readonly string[]).includes(cur.status)) throw new HttpError(409, 'NOT_MOVABLE', { status: cur.status });
    if (body.status) {
      if (cur.status === 'arrived') throw new HttpError(409, 'ALREADY_ARRIVED');
      changes.status = body.status;
      if (body.status === 'confirmed') changes.confirmedAt = new Date().toISOString();
      if (body.status === 'cancelled') changes.cancelReason = body.cancelReason ?? null;
    }
    const [row] = await tx.update(appointment).set(changes).where(and(eq(appointment.id, id), eq(appointment.tenantId, t))).returning();
    await emit(tx, req.ctx, moved ? 'appointment.moved' : 'appointment.updated', 'appointment', row.id, { ...body, from: moved ? cur.sessionId : undefined });

    const closed = ['cancelled', 'no_show'].includes(row.status);
    let alsoCancelled = 0; let msg: any = null;
    if (closed) {
      await dropReminders(tx, t, [row.id]);
      if (row.status === 'cancelled' && body.series === 'future' && cur.seriesId) {
        const s0 = await tx.select().from(session).where(eq(session.id, row.sessionId)).then((r) => r[0]);
        const rest = await tx.select({ id: appointment.id }).from(appointment).innerJoin(session, eq(session.id, appointment.sessionId))
          .where(and(eq(appointment.tenantId, t), eq(appointment.seriesId, cur.seriesId), inArray(appointment.status, [...OPEN_STATUSES]), gte(session.day, s0.day)));
        const ids = rest.map((r) => r.id).filter((x) => x !== row.id);
        if (ids.length) { await tx.update(appointment).set({ status: 'cancelled', cancelReason: body.cancelReason ?? 'series cancelled' }).where(inArray(appointment.id, ids)); await dropReminders(tx, t, ids); }
        alsoCancelled = ids.length;
      }
      if (row.status === 'cancelled' && body.notify && (OPEN_STATUSES as readonly string[]).includes(cur.status)) msg = await queueMessage(tx, t, row.id, 'cancelled', origin);
    } else if (moved || body.status === 'booked' || body.status === 'confirmed') {
      await planReminders(tx, t, row.id, origin);
      if (moved && body.notify) msg = await queueMessage(tx, t, row.id, 'moved', origin);
    }
    return { ...row, alsoCancelled, whatsapp: msgOutcome(msg) };
  });

  /** Send a reminder now (reception's "nudge"). */
  route(app, 'post', '/appointments/:id/remind', 'appointment.write', async (req, tx) => {
    const t = req.ctx.tenantId; const id = (req.params as any).id;
    const cur = await tx.select().from(appointment).where(and(eq(appointment.id, id), eq(appointment.tenantId, t))).then((r) => r[0]);
    if (!cur) throw new HttpError(404, 'NOT_FOUND');
    if (!(OPEN_STATUSES as readonly string[]).includes(cur.status)) throw new HttpError(409, 'NOT_OPEN');
    const m = await queueMessage(tx, t, id, 'reminder', originOf(req));
    return { ...m, whatsapp: msgOutcome(m) };
  });

  /** One booking with everything the drawer shows: patient history, visit type, series position, messages. */
  route(app, 'get', '/appointments/:id', 'appointment.read', async (req, tx) => {
    const t = req.ctx.tenantId; const id = (req.params as any).id;
    const r = await tx.select({ a: appointment, s: session, p: patient, svc: service, doctor: practitioner.name }).from(appointment)
      .innerJoin(session, eq(session.id, appointment.sessionId)).innerJoin(patient, eq(patient.id, appointment.patientId))
      .leftJoin(service, eq(service.id, appointment.serviceId)).leftJoin(practitioner, eq(practitioner.id, session.practitionerId))
      .where(and(eq(appointment.id, id), eq(appointment.tenantId, t))).then((x) => x[0]);
    if (!r) throw new HttpError(404, 'NOT_FOUND');
    const [hist] = await tx.select({ total: sql<number>`count(*)::int`, noShows: sql<number>`count(*) filter (where ${appointment.status} = 'no_show')::int`, arrived: sql<number>`count(*) filter (where ${appointment.status} = 'arrived')::int` })
      .from(appointment).where(and(eq(appointment.tenantId, t), eq(appointment.patientId, r.p.id)));
    let series = null;
    if (r.a.seriesId) {
      const all = await tx.select({ id: appointment.id, day: session.day, status: appointment.status }).from(appointment).innerJoin(session, eq(session.id, appointment.sessionId))
        .where(and(eq(appointment.tenantId, t), eq(appointment.seriesId, r.a.seriesId))).orderBy(asc(session.day));
      series = { index: all.findIndex((x) => x.id === r.a.id) + 1, total: all.length, items: all };
    }
    const msgs = await tx.select().from(message).where(and(eq(message.tenantId, t), eq(message.appointmentId, id))).orderBy(desc(message.sendAfter));
    const ten = await tx.query.tenant.findFirst({ where: (tn, { eq }) => eq(tn.id, t) });
    return { ...r.a, window: { day: r.s.day, startTime: r.s.startTime, endTime: r.s.endTime, practitionerId: r.s.practitionerId, doctor: r.doctor },
      patient: { id: r.p.id, fullName: r.p.fullName, phone: r.p.phone, patientNo: r.p.patientNo, ageYears: r.p.ageYears, sex: r.p.sex, noWhatsapp: r.p.noWhatsapp }, history: hist,
      service: r.svc, series, messages: msgs, link: r.a.publicToken && ten ? `${originOf(req)}/a/${ten.slug}/${r.a.publicToken}` : null };
  });

  /** The Bookings list: upcoming, past, no-shows, cancelled; filterable. */
  route(app, 'get', '/bookings', 'appointment.read', async (req, tx) => {
    const q = z.object({ tab: z.enum(['upcoming', 'past', 'no_show', 'cancelled']).default('upcoming'), practitionerId: z.string().uuid().optional(), serviceId: z.string().uuid().optional(),
      from: DAY.optional(), to: DAY.optional(), q: z.string().trim().max(60).optional(), limit: z.coerce.number().int().min(1).max(500).default(200) }).parse(req.query);
    const t = req.ctx.tenantId; const today = todayIn(req.ctx.timezone);
    const conds: any[] = [eq(appointment.tenantId, t)];
    if (q.tab === 'upcoming') conds.push(inArray(appointment.status, ['booked', 'confirmed']), gte(session.day, today));    if (q.tab === 'past') conds.push(sql`${session.day} < ${today}`);
    if (q.tab === 'no_show') conds.push(eq(appointment.status, 'no_show'));
    if (q.tab === 'cancelled') conds.push(eq(appointment.status, 'cancelled'));
    if (q.practitionerId) conds.push(eq(session.practitionerId, q.practitionerId));
    if (q.serviceId) conds.push(eq(appointment.serviceId, q.serviceId));
    if (q.from) conds.push(gte(session.day, q.from));
    if (q.to) conds.push(lte(session.day, q.to));
    if (q.q) { const like = `%${q.q}%`; conds.push(or(ilike(patient.fullName, like), ilike(patient.phone, like), ilike(patient.patientNo, like))); }
    const pastFirst = ['past', 'no_show', 'cancelled'].includes(q.tab);
    const rows = await tx.select({ a: appointment, day: session.day, startTime: session.startTime, endTime: session.endTime, practitionerId: session.practitionerId, doctor: practitioner.name,
      p: { id: patient.id, fullName: patient.fullName, phone: patient.phone, patientNo: patient.patientNo }, svc: { id: service.id, name: service.name, color: service.color },
      noShows: sql<number>`(select count(*)::int from appointment x where x.patient_id = ${appointment.patientId} and x.status = 'no_show')`,
      lastMsg: sql<any>`(select json_build_object('kind', m.kind, 'status', m.status, 'at', coalesce(m.sent_at, m.send_after)) from message m where m.appointment_id = ${appointment.id} and m.status <> 'skipped' order by coalesce(m.sent_at, m.send_after) desc limit 1)` })
      .from(appointment).innerJoin(session, eq(session.id, appointment.sessionId)).innerJoin(patient, eq(patient.id, appointment.patientId))
      .leftJoin(service, eq(service.id, appointment.serviceId)).leftJoin(practitioner, eq(practitioner.id, session.practitionerId))
      .where(and(...conds)).orderBy(pastFirst ? desc(session.day) : asc(session.day), pastFirst ? desc(session.startTime) : asc(session.startTime), asc(appointment.createdAt)).limit(q.limit);
    return rows.map((r) => ({ ...r.a, window: { day: r.day, startTime: r.startTime, endTime: r.endTime, practitionerId: r.practitionerId, doctor: r.doctor }, patient: r.p, service: r.svc?.id ? r.svc : null, noShows: r.noShows, lastMessage: r.lastMsg }));
  });
  route(app, 'get', '/bookings/counts', 'appointment.read', async (req, tx) => {
    const today = todayIn(req.ctx.timezone);
    const [c] = await tx.select({ unconfirmed: sql<number>`count(*) filter (where ${appointment.status} = 'booked' and ${session.day} >= ${today})::int` })
      .from(appointment).innerJoin(session, eq(session.id, appointment.sessionId)).where(eq(appointment.tenantId, req.ctx.tenantId));
    // plans the doctor made today that nobody has acted on yet (the coordinator's "new")
    const [p] = await tx.select({ n: sql<number>`count(*)::int` }).from(recommendation).where(and(eq(recommendation.tenantId, req.ctx.tenantId), eq(recommendation.status, 'open'), sql`(${recommendation.createdAt} at time zone ${req.ctx.timezone})::date = ${today}`));
    return { ...c, plans: p.n };
  });

  /** Message outbox, newest first: what went out, what is waiting, what failed. */
  route(app, 'get', '/messages', 'appointment.read', async (req, tx) => {
    const q = z.object({ status: z.enum(['pending', 'sent', 'logged', 'failed', 'skipped']).optional(), patientId: z.string().uuid().optional(), limit: z.coerce.number().int().min(1).max(500).default(100) }).parse(req.query);
    return tx.select({ m: message, patient: patient.fullName }).from(message).leftJoin(patient, eq(patient.id, message.patientId))
      .where(and(eq(message.tenantId, req.ctx.tenantId), ...(q.status ? [eq(message.status, q.status)] : []), ...(q.patientId ? [eq(message.patientId, q.patientId)] : []))).orderBy(desc(message.sendAfter)).limit(q.limit)
      .then((r) => r.map((x) => ({ ...x.m, patient: x.patient })));
  });
}
