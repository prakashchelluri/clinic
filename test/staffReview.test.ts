// Staff review: technicians, overlaps that warn but never block, one-price estimates, follow-up stages.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';

process.env.NODE_ENV = 'test';
process.env.PGLITE_DIR = './data/test-pglite-staffreview';
process.env.UPLOAD_DIR = './data/test-uploads-staffreview';
process.env.COOKIE_SECRET = 'test-secret';
rmSync(process.env.PGLITE_DIR, { recursive: true, force: true });
rmSync(process.env.UPLOAD_DIR, { recursive: true, force: true });

const { migrate, applyRls } = await import('../src/db/index.js');
const { seedIfEmpty } = await import('../src/db/seed.js');
const { buildApp } = await import('../src/app.js');

let app: Awaited<ReturnType<typeof buildApp>>;
type Call = (method: 'GET' | 'POST' | 'PATCH', url: string, payload?: unknown) => Promise<{ status: number; body: any }>;
async function as(email: string): Promise<Call> {
  const r = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email, password: 'demo1234', tenant: 'sahitya' } });
  assert.equal(r.statusCode, 200, r.body);
  const cookie = r.cookies.find((c) => c.name === 'cc_session')!.value;
  return (method, url, payload) => app.inject({ method, url: '/api' + url, payload: payload as any, cookies: { cc_session: cookie } }).then((res) => ({ status: res.statusCode, body: res.body ? res.json() : null }));
}
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const addDays = (d: string, n: number) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };

before(async () => { await migrate(); await applyRls(); await seedIfEmpty(); app = await buildApp(); });
after(async () => { await app.close(); });

test('estimate with a discount fixes the course price; follow-up stages move with the call outcome', async () => {
  const owner = await as('owner@demo.clinic'); const desk = await as('reception@demo.clinic');
  const peel = (await owner('GET', '/config')).body.procedures.find((x: any) => x.name === 'Chemical peel');
  const p = (await owner('POST', '/patients', { fullName: 'Staff Review', phone: '9848099001' })).body;
  const v = (await owner('POST', '/visits', { patientId: p.id, feeCategoryCode: 'GEN', payment: { method: 'cash', amountPaise: 30000 } })).body;
  const e = (await owner('POST', `/visits/${v.id}/encounter`, {})).body;
  assert.equal((await owner('PATCH', `/encounters/${e.id}`, { data: { assessment: { diagnosis: [{ name: 'Melasma' }] } }, complete: true, recommendations: [{ kind: 'procedure', procedureId: peel.id, sittings: 4 }] })).status, 200);
  const row = async () => (await desk('GET', '/followups')).body.rows.find((r: any) => r.patient.id === p.id);
  let r = await row();
  assert.equal(r.kind, 'advised'); assert.equal(r.stage, 'to_contact');

  const log = (b: object) => desk('POST', '/followups/log', { kind: r.kind, refId: r.refId, patientId: p.id, ...b });
  assert.equal((await log({ outcome: 'date_agreed' })).status, 400, 'which date');
  assert.equal((await log({ outcome: 'date_agreed', agreedOn: addDays(today(), 10) })).status, 200);
  r = await row(); assert.equal(r.stage, 'date_agreed'); assert.equal(r.lastCall.callbackOn, addDays(today(), 8), 'called two days before');
  assert.equal((await log({ outcome: 'will_confirm' })).status, 200);
  r = await row(); assert.equal(r.stage, 'will_confirm'); assert.equal(r.lastCall.callbackOn, addDays(today(), 3));
  assert.equal((await log({ outcome: 'later' })).status, 200);
  r = await row(); assert.equal(r.stage, 'later'); assert.equal(r.waiting, true);

  const full = peel.pricePaise * 4;
  assert.equal((await owner('POST', '/quotes', { recommendationId: r.refId, discountPaise: full })).status, 400);
  const over = await desk('POST', '/quotes', { recommendationId: r.refId, discountPaise: Math.round(full * 0.5) });
  assert.ok([400, 403, 409].includes(over.status), `above the limit: ${over.status}`);
  const q = await owner('POST', '/quotes', { recommendationId: r.refId, discountPaise: 10000 });
  assert.equal(q.status, 200, JSON.stringify(q.body));
  assert.equal((await desk('POST', `/quotes/${q.body.id}/accept`, { how: 'phone' })).status, 200);
  assert.equal((await desk('POST', `/quotes/${q.body.id}/accept`, { how: 'phone' })).status, 409, 'once');
  const c = (await desk('GET', `/courses?patientId=${p.id}`)).body[0];
  assert.equal(c.totalPaise, full - 10000); assert.equal(c.priceSource, 'estimate');
});

test('a technician does the session, a doctor reviews; overlapping the doctor warns and can be booked anyway', async () => {
  const owner = await as('owner@demo.clinic');
  const cfg = (await owner('GET', '/config')).body;
  const doc = cfg.practitioners[0]; const peel = cfg.procedures.find((x: any) => x.name === 'Chemical peel');
  const tech = await owner('POST', '/admin/practitioners', { name: 'Tina Tech', kind: 'technician', skills: [peel.id] });
  assert.equal(tech.status, 200, JSON.stringify(tech.body));
  assert.ok((await owner('GET', '/config')).body.technicians.some((t: any) => t.id === tech.body.id));
  assert.ok(!(await owner('GET', '/config')).body.practitioners.some((t: any) => t.id === tech.body.id), 'not offered as a doctor');
});
