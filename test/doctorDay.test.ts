// The doctor's day and the calendar: change my day (late, break, leave early, away, stop, extra hours) with who is affected,
// free places, the front desk's attention list, the waiting list, and consultation templates.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';

process.env.NODE_ENV = 'test';
process.env.PGLITE_DIR = './data/test-pglite-doctorday';
process.env.COOKIE_SECRET = 'test-secret';
rmSync(process.env.PGLITE_DIR, { recursive: true, force: true });

const { migrate, applyRls, db } = await import('../src/db/index.js');
const { seedIfEmpty } = await import('../src/db/seed.js');
const { buildApp } = await import('../src/app.js');
const S = await import('../src/db/schema.js');
const { eq, and } = await import('drizzle-orm');

let app: Awaited<ReturnType<typeof buildApp>>;
const login = async (email: string) => (await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email, password: 'demo1234', tenant: 'sahitya' } })).cookies.find((c) => c.name === 'cc_session')!.value;
before(async () => { await migrate(); await applyRls(); await seedIfEmpty(); app = await buildApp(); });
after(async () => { await app.close(); });
const as = (c: string) => (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: unknown) => app.inject({ method, url: '/api' + url, cookies: { cc_session: c }, payload: payload as any });
const addDays = (d: string, n: number) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };

test('change my day: preview who is affected, move them, undo; doctors change only their own day', async () => {
  const R = as(await login('reception@demo.clinic')); const D2 = as(await login('doctor2@demo.clinic'));
  const cfg = (await R('GET', '/config')).json();
  const second = cfg.practitioners.find((p: any) => p.name.includes('Second'));
  const main = cfg.practitioners.find((p: any) => p.name.includes('Main'));
  // a future working day for Dr. Second with at least two windows
  let day = ''; let ws: any[] = [];
  for (let i = 2; i < 14 && !day; i++) { const d = addDays(new Date().toISOString().slice(0, 10), i); const c = (await R('GET', `/calendar?day=${d}&practitionerId=${second.id}`)).json(); if (c.windows.length >= 2) { day = d; ws = c.windows; } }
  assert.ok(day, 'Dr. Second works on some day in the next two weeks');
  const lastW = ws[ws.length - 1];
  const p = (await R('POST', '/patients', { fullName: 'Day Change Patient', phone: '9876500011' })).json();
  const a = (await R('POST', '/appointments', { sessionId: lastW.id, patientId: p.id })).json();
  assert.ok(a.id);

  // the doctor cannot change another doctor's day
  assert.equal((await D2('POST', '/calendar/day-change', { practitionerId: main.id, day, kind: 'away', preview: true })).statusCode, 403);
  // bad input
  assert.equal((await D2('POST', '/calendar/day-change', { practitionerId: second.id, day, kind: 'early' })).statusCode, 400, 'leave early needs a time');
  assert.equal((await D2('POST', '/calendar/day-change', { practitionerId: second.id, day, kind: 'early', time: '23:00' })).statusCode, 400, 'time inside the hours');
  assert.equal((await D2('POST', '/calendar/day-change', { practitionerId: second.id, day: addDays(day, -30), kind: 'away' })).statusCode, 409, 'not in the past');

  // preview: the booked patient is affected; no new date is picked for them; nothing is saved
  const pv = (await D2('POST', '/calendar/day-change', { practitionerId: second.id, day, kind: 'early', time: lastW.startTime, preview: true })).json();
  const mine = pv.affected.find((x: any) => x.id === a.id);
  assert.ok(mine, 'the booking in the closing hour is affected');
  assert.equal(mine.to, undefined, 'no automatic date');
  assert.equal((await db.select().from(S.calendarBlock).where(eq(S.calendarBlock.day, day))).length, 0, 'preview saves nothing');

  // the doctor only starts the request: the block is saved, nobody is moved or messaged
  const done = (await D2('POST', '/calendar/day-change', { practitionerId: second.id, day, kind: 'early', time: lastW.startTime, reason: 'Hospital call' })).json();
  assert.ok(done.request, 'a request is raised for the front desk');
  assert.equal((await db.select().from(S.appointment).where(eq(S.appointment.id, a.id)))[0].sessionId, lastW.id, 'not moved by the doctor');
  assert.equal((await db.select().from(S.message).where(eq(S.message.appointmentId, a.id))).filter((m: any) => ['moved', 'reschedule', 'late'].includes(m.kind)).length, 0, 'not messaged by the doctor');
  const after = (await R('GET', `/calendar?day=${day}&practitionerId=${second.id}`)).json();
  assert.ok(after.windows[after.windows.length - 1].free <= 0, 'the closed hour takes no new bookings');
  assert.ok(after.blocks.some((b: any) => /^Leaves at \d{1,2}:\d{2} [ap]m/.test(b.note)), 'the note reads in the 12-hour clock');

  // the front desk sees it, and the doctor cannot confirm for them
  const reqs = (await R('GET', '/calendar/requests')).json();
  const rq = reqs.find((x: any) => x.id === done.request.id);
  assert.ok(rq && rq.patients.some((x: any) => x.id === a.id && !x.checkedIn), 'the desk sees the patient to handle');
  assert.equal((await D2('POST', `/calendar/requests/${rq.id}/confirm`, { items: [{ appointmentId: a.id, action: 'keep' }] })).statusCode, 403, 'only the desk confirms');
  // the desk picks the new place; it is refused if none is given, and nothing is sent before it confirms
  assert.equal((await R('POST', `/calendar/requests/${rq.id}/confirm`, { items: [{ appointmentId: a.id, action: 'move' }] })).statusCode, 400);
  const later = (await R('GET', `/calendar/free?from=${addDays(day, 1)}&days=7&practitionerId=${second.id}`)).json();
  assert.ok(later.length, 'there is a free place to pick');
  const ok = await R('POST', `/calendar/requests/${rq.id}/confirm`, { items: [{ appointmentId: a.id, action: 'move', sessionId: later[0].sessionId }] });
  assert.equal(ok.statusCode, 200); assert.equal(ok.json().done, true); assert.equal(ok.json().moved, 1);
  assert.equal((await db.select().from(S.appointment).where(eq(S.appointment.id, a.id)))[0].sessionId, later[0].sessionId);
  assert.equal((await db.select().from(S.message).where(and(eq(S.message.appointmentId, a.id), eq(S.message.kind, 'moved')))).length, 1, 'patient told after the desk confirms');
  assert.equal((await R('POST', `/calendar/requests/${rq.id}/confirm`, { items: [{ appointmentId: a.id, action: 'keep' }] })).statusCode, 409, 'a closed request cannot be confirmed again');
  assert.ok(!(await R('GET', '/calendar/requests')).json().some((x: any) => x.id === rq.id), 'handled requests leave the list');

  // undo: the doctor removes their own change
  assert.equal((await D2('DELETE', `/calendar/blocks/${done.block.id}`)).statusCode, 200);

  // not coming: the desk asks the patient to pick a time (a message goes only at confirm) and the patient is handled
  const p2 = (await R('POST', '/patients', { fullName: 'Day Change Second', phone: '9876500012' })).json();
  const a2 = (await R('POST', '/appointments', { sessionId: lastW.id, patientId: p2.id })).json();
  const away = (await D2('POST', '/calendar/day-change', { practitionerId: second.id, day, kind: 'away', reason: 'Conference' })).json();
  assert.equal((await db.select().from(S.message).where(and(eq(S.message.appointmentId, a2.id), eq(S.message.kind, 'reschedule')))).length, 0, 'nothing sent yet');
  const att = (await R('GET', '/calendar/attention')).json();
  assert.ok(att.toCall.some((x: any) => x.id === a2.id), 'front desk sees the patient to call');
  assert.equal((await R('POST', `/calendar/requests/${away.request.id}/confirm`, { items: [{ appointmentId: a2.id, action: 'ask' }] })).statusCode, 200);
  assert.equal((await db.select().from(S.message).where(and(eq(S.message.appointmentId, a2.id), eq(S.message.kind, 'reschedule')))).length, 1);
  await D2('DELETE', `/calendar/blocks/${away.block.id}`);

  // running late: a request, no places lost; the desk tells the patients, and only then the message exists
  const late = (await D2('POST', '/calendar/day-change', { practitionerId: second.id, day, kind: 'late', minutes: 30 })).json();
  assert.ok(late.affected.length >= 1 && late.request);
  assert.equal((await db.select().from(S.message).where(and(eq(S.message.appointmentId, a2.id), eq(S.message.kind, 'late')))).length, 0, 'no message before the desk confirms');
  assert.equal((await R('POST', `/calendar/requests/${late.request.id}/confirm`, { items: [{ appointmentId: a2.id, action: 'tell' }] })).statusCode, 200);
  assert.ok((await db.select().from(S.message).where(and(eq(S.message.appointmentId, a2.id), eq(S.message.kind, 'late'))))[0].body.includes('30 minutes'));
  const c2 = (await R('GET', `/calendar?day=${day}&practitionerId=${second.id}`)).json();
  assert.equal(c2.windows[0].effectiveCapacity, c2.windows[0].capacity, 'running late does not reduce places');
  await D2('DELETE', `/calendar/blocks/${late.block.id}`);
  assert.equal((await db.select().from(S.message).where(and(eq(S.message.appointmentId, a2.id), eq(S.message.kind, 'late'))))[0].status, 'skipped', 'undo stops unsent late messages');

  // extra hours: new windows after the last one; overlapping is refused
  assert.equal((await D2('POST', '/calendar/day-change', { practitionerId: second.id, day, kind: 'extra', time: ws[0].startTime, minutes: 60 })).statusCode, 409);
  const ex = (await D2('POST', '/calendar/day-change', { practitionerId: second.id, day, kind: 'extra', time: '21:00', minutes: 60 })).json();
  assert.equal(ex.sessions.length, 1);

  // stop new bookings: free goes to zero, existing bookings stay
  const stop = (await D2('POST', '/calendar/day-change', { practitionerId: second.id, day, kind: 'stop' })).json();
  const c3 = (await R('GET', `/calendar?day=${day}&practitionerId=${second.id}`)).json();
  assert.ok(c3.windows.filter((w: any) => w.startTime < '21:00').every((w: any) => w.free <= 0));
  assert.equal((await db.select().from(S.appointment).where(eq(S.appointment.id, a2.id)))[0].status, 'booked');
  await D2('DELETE', `/calendar/blocks/${stop.block.id}`);

  // free places for the booking panel
  const free = (await R('GET', `/calendar/free?from=${day}&days=3&practitionerId=${second.id}`)).json();
  assert.ok(free.length > 0 && free.every((f: any) => f.free > 0 && f.practitionerId === second.id));
});

test('waiting list: add, listed, taken off when booked', async () => {
  const R = as(await login('reception@demo.clinic'));
  const p = (await R('POST', '/patients', { fullName: 'Waiting Patient', phone: '9876500022' })).json();
  assert.equal((await R('POST', '/waitlist', { patientId: 'nope' })).statusCode, 400);
  const w = (await R('POST', '/waitlist', { patientId: p.id, note: 'any evening' })).json();
  assert.ok((await R('GET', '/waitlist')).json().some((x: any) => x.id === w.id));
  assert.ok((await R('GET', '/calendar/attention')).json().waiting >= 1);
  const free = (await R('GET', '/calendar/free?days=7')).json();
  await R('POST', '/appointments', { sessionId: free[0].sessionId, patientId: p.id });
  assert.ok(!(await R('GET', '/waitlist')).json().some((x: any) => x.id === w.id), 'booked patients leave the list');
  const D = as(await login('doctor2@demo.clinic'));
  // doctors book since 14 Nov 2026 (appointment.write), so they may put a patient on the waiting list too
  assert.equal((await D('POST', '/waitlist', { patientId: p.id })).statusCode, 200, 'a doctor who can book can add to the list');
});

test('templates: save, list most used first, same name replaces, use counts', async () => {
  const D = as(await login('doctor2@demo.clinic'));
  assert.equal((await D('POST', '/rx-templates', { name: 'x' })).statusCode, 400);
  const t1 = (await D('POST', '/rx-templates', { name: 'Tinea corporis', data: { assessment: { diagnosis: [{ name: 'Tinea corporis', severity: 'Moderate' }] }, review: { response: 'Better' } },
    prescription: [{ name: 'Terbinafine 250 mg', frequency: '1-0-0', durationDays: 14 }], recommendations: [{ kind: 'followup', intervalDays: 14, dueOn: '2030-01-01' }] })).json();
  assert.equal(t1.data.review, undefined, 'review answers are not kept');
  assert.equal(t1.recommendations[0].dueOn, undefined, 'dates are not kept');
  const t2 = (await D('POST', '/rx-templates', { name: 'Acne moderate', prescription: [{ name: 'Adapalene 0.1% gel', frequency: 'at night' }] })).json();
  await D('POST', `/rx-templates/${t2.id}/use`); await D('POST', `/rx-templates/${t2.id}/use`);
  const list = (await D('GET', '/rx-templates')).json();
  assert.equal(list[0].id, t2.id, 'most used first');
  const again = (await D('POST', '/rx-templates', { name: 'tinea CORPORIS', prescription: [] })).json();
  assert.equal(again.id, t1.id, 'same name replaces');
  const stock = (await D('GET', '/encounters-stock')).json();
  assert.equal(typeof stock, 'object');
  assert.equal((await D('DELETE', `/rx-templates/${t1.id}`)).statusCode, 200);
  const R = as(await login('reception@demo.clinic'));
  assert.equal((await R('POST', '/rx-templates', { name: 'Reception try' })).statusCode, 403);
});

test('changed weekly hours show on a day that already has a booking, and extra hours stay', async () => {
  const O = as(await login('owner@demo.clinic')); const R = as(await login('reception@demo.clinic'));
  const second = (await O('GET', '/config')).json().practitioners.find((p: any) => p.name.includes('Second'));
  let day = ''; let ws: any[] = [];
  for (let i = 15; i < 30 && !day; i++) { const d = addDays(new Date().toISOString().slice(0, 10), i); const c = (await R('GET', `/sessions?day=${d}&practitionerId=${second.id}`)).json(); if (c.length >= 2) { day = d; ws = c; } }
  assert.ok(day);
  const wd = String(new Date(day + 'T00:00:00Z').getUTCDay());
  const p = (await R('POST', '/patients', { fullName: 'Hours Change Patient', phone: '9876500077' })).json();
  assert.ok((await R('POST', '/appointments', { sessionId: ws[0].id, patientId: p.id })).json().id); // a booked hour the change must keep
  const extra = await O('POST', '/calendar/day-change', { practitionerId: second.id, day, kind: 'extra', time: '21:00', minutes: 60 });
  assert.equal(extra.statusCode, 200);
  const old = (await O('GET', '/config')).json().practitioners.find((x: any) => x.id === second.id).routine;
  const routine = { ...old, days: { ...old.days, [wd]: [[ws[0].startTime, '18:00']] } };
  const r = await app.inject({ method: 'PUT', url: `/api/calendar/routine/${second.id}`, cookies: { cc_session: await login('owner@demo.clinic') }, payload: routine });
  assert.equal(r.statusCode, 200);
  const after = (await R('GET', `/sessions?day=${day}&practitionerId=${second.id}`)).json().map((w: any) => w.startTime);
  assert.ok(after.includes('17:00'), `new hours appear next to the booked one: ${after}`);
  assert.ok(after.includes(ws[0].startTime) && after.includes('21:00'), 'the booked hour and the extra hour stay');
  assert.equal(new Set(after).size, after.length, 'no hour twice');
});

test('hours till 11:59 pm save over an hour with a cancelled booking, and keep the short last hour', async () => {
  const owner = await login('owner@demo.clinic'); const R = as(await login('reception@demo.clinic'));
  const main = (await R('GET', '/config')).json().practitioners.find((p: any) => p.name.includes('Main'));
  let day = ''; let ws: any[] = [];
  for (let i = 31; i < 45 && !day; i++) { const d = addDays(new Date().toISOString().slice(0, 10), i); const c = (await R('GET', `/sessions?day=${d}&practitionerId=${main.id}`)).json(); if (c.length >= 2) { day = d; ws = c; } }
  assert.ok(day);
  const p = (await R('POST', '/patients', { fullName: 'Cancelled Hour Patient', phone: '9876500078' })).json();
  const a = (await R('POST', '/appointments', { sessionId: ws[ws.length - 1].id, patientId: p.id })).json();
  assert.equal((await R('PATCH', `/appointments/${a.id}`, { status: 'cancelled' })).statusCode, 200);
  const wd = String(new Date(day + 'T00:00:00Z').getUTCDay());
  const routine = { ...main.routine, days: { ...main.routine.days, [wd]: [['10:00', '12:00']] } };
  const put = (r: any) => app.inject({ method: 'PUT', url: `/api/calendar/routine/${main.id}`, cookies: { cc_session: owner }, payload: r });
  let res = await put(routine); assert.equal(res.statusCode, 200, res.body); // the cancelled hour is outside the new hours: no error
  const cut = (await R('GET', `/sessions?day=${day}&practitionerId=${main.id}`)).json();
  assert.equal(cut.find((w: any) => w.id === ws[ws.length - 1].id)?.effectiveCapacity, 0, 'the cancelled hour stays for its history but takes no one');
  res = await put({ ...routine, days: { ...routine.days, [wd]: [['10:00', '23:59']] } }); assert.equal(res.statusCode, 200, res.body);
  const late = (await R('GET', `/sessions?day=${day}&practitionerId=${main.id}`)).json();
  assert.ok(late.some((w: any) => w.startTime === '23:00' && w.endTime === '23:59'), 'the last, short hour is there');
  assert.ok(late.every((w: any) => w.effectiveCapacity > 0), 'every hour inside the new hours takes patients again');
});

test('hours ending 00:00 mean till midnight; an end before the start is refused', async () => {
  const owner = await login('owner@demo.clinic'); const R = as(await login('reception@demo.clinic'));
  const second = (await R('GET', '/config')).json().practitioners.find((p: any) => p.name.includes('Second'));
  const put = (days: any) => app.inject({ method: 'PUT', url: `/api/calendar/routine/${second.id}`, cookies: { cc_session: owner }, payload: { ...second.routine, days: { ...second.routine.days, ...days } } });
  const day = addDays(new Date().toISOString().slice(0, 10), 50); const wd = String(new Date(day + 'T00:00:00Z').getUTCDay());
  const bad = await put({ [wd]: [['16:00', '10:00']] }); assert.equal(bad.statusCode, 400); assert.equal(bad.json().code, 'END_BEFORE_START');
  const ok = await put({ [wd]: [['16:00', '00:00']] }); assert.equal(ok.statusCode, 200, ok.body);
  assert.deepEqual(ok.json().routine.days[wd], [['16:00', '23:59']]);
  const ws = (await R('GET', `/sessions?day=${day}&practitionerId=${second.id}`)).json();
  assert.equal(ws.length, 8); assert.equal(ws[ws.length - 1].endTime, '23:59');
});

test('leaving early: someone already checked in goes to the desk, who decides; nothing happens silently', async () => {
  const R = as(await login('reception@demo.clinic')); const D2 = as(await login('doctor2@demo.clinic'));
  const cfg = (await R('GET', '/config')).json(); const second = cfg.practitioners.find((p: any) => p.name.includes('Second')); const main = cfg.practitioners.find((p: any) => p.name.includes('Main'));
  let day = ''; let ws: any[] = [];
  for (let i = 3; i < 14 && !day; i++) { const d = addDays(new Date().toISOString().slice(0, 10), i); const c = (await R('GET', `/calendar?day=${d}&practitionerId=${second.id}`)).json(); if (c.windows.length >= 2) { day = d; ws = c.windows; } }
  const lastW = ws[ws.length - 1];
  const p = (await R('POST', '/patients', { fullName: 'Already Here Patient', phone: '9876500021' })).json();
  const a = (await R('POST', '/appointments', { sessionId: lastW.id, patientId: p.id })).json();
  await db.update(S.appointment).set({ status: 'arrived' }).where(eq(S.appointment.id, a.id));
  const pv = (await D2('POST', '/calendar/day-change', { practitionerId: second.id, day, kind: 'early', time: lastW.startTime, preview: true })).json();
  const row = pv.affected.find((x: any) => x.id === a.id);
  assert.ok(row, 'the checked-in patient is listed, not hidden');
  assert.equal(row.status, 'arrived');
  const done = (await D2('POST', '/calendar/day-change', { practitionerId: second.id, day, kind: 'early', time: lastW.startTime })).json();
  assert.equal((await db.select().from(S.appointment).where(eq(S.appointment.id, a.id)))[0].sessionId, lastW.id, 'not moved');
  const rq = (await R('GET', '/calendar/requests')).json().find((x: any) => x.id === done.request.id);
  assert.equal(rq.patients.find((x: any) => x.id === a.id).checkedIn, true, 'shown to the desk as checked in');
  assert.equal((await R('POST', `/calendar/requests/${rq.id}/confirm`, { items: [{ appointmentId: a.id, action: 'move', sessionId: lastW.id }] })).statusCode, 409, 'a checked-in patient is not rescheduled');
  assert.equal((await R('POST', `/calendar/requests/${rq.id}/confirm`, { items: [{ appointmentId: a.id, action: 'keep' }] })).json().done, true, 'the desk decides: keep waiting');
  assert.equal((await db.select().from(S.message).where(eq(S.message.appointmentId, a.id))).filter((m: any) => m.kind === 'moved' || m.kind === 'reschedule').length, 0, 'not messaged');
  await D2('DELETE', `/calendar/blocks/${done.block.id}`);
});
