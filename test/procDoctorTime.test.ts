// Doctor time on a procedure plan: the doctor is blocked only for that part of each session (a soft clash, bookable anyway); the patient is still blocked for the whole of it.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';

process.env.NODE_ENV = 'test';
process.env.PGLITE_DIR = './data/test-pglite-doctortime';
process.env.COOKIE_SECRET = 'test-secret';
rmSync(process.env.PGLITE_DIR, { recursive: true, force: true });

const { migrate, applyRls } = await import('../src/db/index.js');
const { seedIfEmpty } = await import('../src/db/seed.js');
const { buildApp } = await import('../src/app.js');
/** Every procedure session has a doctor: Dr. Main Doctor (the owner) unless a test says otherwise. */
const drMain = async (X: any) => { const r = await X('GET', '/config'); const b = typeof r.json === 'function' ? r.json() : r.body; return b.practitioners.find((p: any) => p.name === 'Dr. Main Doctor').id as string; };

let app: Awaited<ReturnType<typeof buildApp>>;
const as = async (email: string) => {
  const c = (await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email, password: 'demo1234', tenant: 'sahitya' } })).cookies.find((x) => x.name === 'cc_session')!.value;
  return (method: 'GET' | 'POST' | 'PATCH', url: string, payload?: unknown) => app.inject({ method, url: '/api' + url, cookies: { cc_session: c }, payload: payload as any });
};
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const plusDays = (n: number) => { const d = new Date(today() + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
before(async () => { await migrate(); await applyRls(); await seedIfEmpty(); app = await buildApp(); });
after(async () => { await app.close(); });

async function plan(owner: any, reception: any, name: string, phone: string) {
  const peel = (await owner('GET', '/config')).json().procedures.find((x: any) => x.name === 'Chemical peel');
  const p = (await reception('POST', '/patients', { fullName: name, phone })).json();
  const v = (await owner('POST', '/visits', { patientId: p.id, feeCategoryCode: 'GEN', payment: { method: 'cash', amountPaise: 30000 } })).json();
  const e = (await owner('POST', `/visits/${v.id}/encounter`, {})).json();
  const r = await owner('PATCH', `/encounters/${e.id}`, { data: { complaint: { chief_complaint: ['Acne'] }, assessment: { diagnosis: [{ name: 'Acne' }] } }, complete: true, recommendations: [{ kind: 'procedure', procedureId: peel.id, sittings: 3, gapDays: 14, minutes: 60, doctorMinutes: 15 }] });
  assert.equal(r.statusCode, 200, r.body);
  const rec = (await owner('GET', '/worklist?kind=procedure')).json().find((x: any) => x.patientId === p.id);
  return { p, rec };
}

test('the doctor is blocked only for doctor time; the clash is a warning, not a wall', async () => {
  const owner = await as('owner@demo.clinic'); const reception = await as('reception@demo.clinic');
  const doctor = await drMain(reception); const day = plusDays(2);
  const a = await plan(owner, reception, 'DocTime A', '9848077701');
  const b = await plan(owner, reception, 'DocTime B', '9848077702');
  const c = await plan(owner, reception, 'DocTime C', '9848077703');
  assert.equal(a.rec.doctorMinutes, 15, 'kept on the plan');

  const first = (await reception('POST', '/procedure-sessions', { practitionerId: doctor, recommendationId: a.rec.id, day, startTime: '10:00', minutes: 60 })).json();
  assert.equal(first.doctorMinutes, 15); assert.equal(first.endTime, '11:00', 'the patient has the whole hour');

  // inside the first one's hour but after its 15 minutes of doctor time: no clash
  const ok = await reception('POST', '/procedure-sessions', { practitionerId: doctor, recommendationId: b.rec.id, day, startTime: '10:30', minutes: 60 });
  assert.equal(ok.statusCode, 200, ok.body); assert.deepEqual(ok.json().warnings, []);

  // inside the doctor's 15 minutes: a warning that "Book anyway" gets past, never a hard block
  const clash = await reception('POST', '/procedure-sessions', { practitionerId: doctor, recommendationId: c.rec.id, day, startTime: '10:10', minutes: 60 });
  assert.equal(clash.statusCode, 409); assert.equal(clash.json().conflicts[0].kind, 'doctor');
  const forced = await reception('POST', '/procedure-sessions', { practitionerId: doctor, recommendationId: c.rec.id, day, startTime: '10:10', minutes: 60, force: true });
  assert.equal(forced.statusCode, 200, forced.body); assert.equal(forced.json().warnings[0].kind, 'doctor');

  // the same patient is still blocked for the whole session
  const same = await reception('POST', '/procedure-sessions', { practitionerId: doctor, recommendationId: a.rec.id, day, startTime: '10:40', minutes: 60, force: true });
  assert.equal(same.statusCode, 409, 'the patient cannot be in two places');
});
