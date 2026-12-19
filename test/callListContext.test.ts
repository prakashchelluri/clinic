// The call list says how many of a consultation's procedures are still to book, and the front desk says when a scheduled one is.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';

process.env.NODE_ENV = 'test';
process.env.PGLITE_DIR = './data/test-pglite-calllist';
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


test('the call list reads "Book 3 of 4"; a scheduled procedure says when', async () => {
  const owner = await as('owner@demo.clinic'); const reception = await as('reception@demo.clinic');
  const procs = (await owner('GET', '/config')).json().procedures.slice(0, 4);
  const p = (await reception('POST', '/patients', { fullName: 'Four Advised', phone: '9848088801' })).json();
  const v = (await owner('POST', '/visits', { patientId: p.id, feeCategoryCode: 'GEN', payment: { method: 'cash', amountPaise: 30000 } })).json();
  const e = (await owner('POST', `/visits/${v.id}/encounter`, {})).json();
  const r = await owner('PATCH', `/encounters/${e.id}`, { data: { complaint: { chief_complaint: ['Acne'] }, assessment: { diagnosis: [{ name: 'Acne' }] } }, complete: true, recommendations: procs.map((x: any) => ({ kind: 'procedure', procedureId: x.id, sittings: 2, gapDays: 14 })) });
  assert.equal(r.statusCode, 200, r.body);
  const recs = (await owner('GET', '/worklist?kind=procedure')).json().filter((x: any) => x.patientId === p.id);
  assert.equal(recs.length, 4);
  const day = today();
  const ps = await reception('POST', '/procedure-sessions', { practitionerId: await drMain(reception), recommendationId: recs[0].id, day, startTime: '16:30', minutes: 30, force: true });
  assert.equal(ps.statusCode, 200, ps.body);

  const row = (await reception('GET', '/followups?tab=all')).json().rows.find((x: any) => x.patient.id === p.id && x.items);
  assert.equal(row.items.length, 3, 'three still to book'); assert.deepEqual(row.advised, { total: 4, settled: 1 });

  const fd = (await owner('GET', `/frontdesk?day=${day}`)).json().visits.find((x: any) => x.patient.id === p.id);
  const sched = fd.recommendations.find((x: any) => x.id === recs[0].id);
  assert.equal(sched.nextSitting.day, day); assert.equal(sched.nextSitting.startTime, '16:30');
});
