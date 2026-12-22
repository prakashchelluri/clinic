// "No answer from the server": the desk presses again with the same key and must get the first booking or visit, not a second one.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';

process.env.NODE_ENV = 'test';
process.env.PGLITE_DIR = './data/test-pglite-retrysafe';
process.env.COOKIE_SECRET = 'test-secret';
delete process.env.WHATSAPP_TOKEN;
rmSync(process.env.PGLITE_DIR, { recursive: true, force: true });

const { migrate, applyRls } = await import('../src/db/index.js');
const { seedIfEmpty } = await import('../src/db/seed.js');
const { buildApp } = await import('../src/app.js');

let app: Awaited<ReturnType<typeof buildApp>>;
type Call = (method: 'GET' | 'POST', url: string, payload?: unknown) => Promise<{ status: number; body: any }>;
let desk: Call; let owner: Call;
async function as(email: string): Promise<Call> {
  const r = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email, password: 'demo1234', tenant: 'sahitya' } });
  assert.equal(r.statusCode, 200, r.body);
  const cookie = r.cookies.find((c) => c.name === 'cc_session')!.value;
  return (method, url, payload) => app.inject({ method, url: '/api' + url, payload: payload as any, cookies: { cc_session: cookie } }).then((res) => ({ status: res.statusCode, body: res.body ? res.json() : null }));
}
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
const addDays = (d: string, n: number) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };

before(async () => { await migrate(); await applyRls(); await seedIfEmpty(); app = await buildApp(); desk = await as('reception@demo.clinic'); owner = await as('owner@demo.clinic'); });
after(async () => { await app.close(); });

test('a repeated booking returns the first one, with what the desk reads from it', async () => {
  const doc = (await desk('GET', '/config')).body.practitioners.find((p: any) => p.name.startsWith('Dr. Main')).id;
  let w: any;
  for (let n = 2; n < 9 && !w; n++) w = (await desk('GET', `/sessions?day=${addDays(today(), n)}&practitionerId=${doc}`)).body.find((x: any) => x.free > 0);
  const body = { sessionId: w.id, newPatient: { fullName: 'Retry Booker', phone: '9000055501' }, repeat: { everyWeeks: 1, count: 3 }, idempotencyKey: 'retry-book-1' };
  const first = await desk('POST', '/appointments', body);
  assert.equal(first.status, 200, JSON.stringify(first.body));
  const again = await desk('POST', '/appointments', body);
  assert.equal(again.status, 200, JSON.stringify(again.body));
  assert.equal(again.body.id, first.body.id);
  assert.deepEqual(again.body.window, first.body.window);
  assert.equal(again.body.arriveEarlyMinutes, first.body.arriveEarlyMinutes);
  assert.equal(again.body.whatsapp, first.body.whatsapp);
  assert.deepEqual(again.body.series.created, first.body.series.created);
  const open = (await desk('GET', `/appointments?patientId=${first.body.patientId}`)).body;
  assert.equal(open.length, 1 + first.body.series.created.length);
});

test('a repeated walk-in check-in returns the first visit and receipt, and takes the fee once', async () => {
  const cfg = (await desk('GET', '/config')).body;
  const fee = cfg.feeCategories.find((c: any) => c.amountPaise > 0);
  const p = (await owner('POST', '/patients?force=1', { fullName: 'Retry Walkin', phone: '9000055502' })).body;
  const body = { patientId: p.id, feeCategoryCode: fee.code, payments: [{ method: 'cash', amountPaise: fee.amountPaise }], idempotencyKey: 'retry-visit-1' };
  const first = await desk('POST', '/visits', body);
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.ok(first.body.receiptNo);
  const again = await desk('POST', '/visits', body);
  assert.equal(again.status, 200, JSON.stringify(again.body));
  assert.equal(again.body.id, first.body.id);
  assert.equal(again.body.receiptNo, first.body.receiptNo);
  assert.equal(again.body.charge.id, first.body.charge.id);
  const t = (await owner('GET', `/patients/${p.id}/timeline`)).body;
  assert.equal(t.visits.length, 1);
  assert.equal(t.charges.filter((c: any) => c.description.startsWith('Consultation')).length, 1);
});
