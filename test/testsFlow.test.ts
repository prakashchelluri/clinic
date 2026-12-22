// Test reports from order to review: the desk sends what is in, a review closes the consultation, the doctor reviews in the consultation,
// and a patient back with the reports is reviewed at that visit. Holds at any hour: the test sets up its own doctor hours.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';

process.env.NODE_ENV = 'test';
process.env.PGLITE_DIR = './data/test-pglite-tests-flow';
process.env.COOKIE_SECRET = 'test-secret';
delete process.env.WHATSAPP_TOKEN;
rmSync(process.env.PGLITE_DIR, { recursive: true, force: true });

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
const addDays = (d: string, n: number) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());

before(async () => { await migrate(); await applyRls(); await seedIfEmpty(); app = await buildApp(); });
after(async () => { await app.close(); });

test('reports: sent to the doctor, reviewed in the consultation (Keep open / Complete), completed, and a report added afterwards', async () => {
  const doc = await as('owner@demo.clinic'); const desk = await as('reception@demo.clinic');
  const cfg = (await doc('GET', '/config')).body; const cat = cfg.feeCategories.find((c: any) => c.code === 'GEN') ?? cfg.feeCategories[0];
  const docId = cfg.practitioners[0].id; const branchId = cfg.branches[0].id;
  await doc('POST', '/sessions', { branchId, practitionerId: docId, day: today(), startTime: '00:00', endTime: '23:59', capacity: 50 });
  const pay = cat.amountPaise > 0 ? { method: 'cash', amountPaise: cat.amountPaise } : undefined;
  // a consultation that orders tests and is held open for them
  const consult = async (name: string, tests: string[]) => {
    const pid = (await desk('POST', '/patients?force=1', { fullName: name, phone: '9000010013' })).body.id as string;
    const v = await desk('POST', '/visits', { patientId: pid, feeCategoryCode: cat.code, details: {}, idempotencyKey: `${name}-${Date.now()}`, payment: pay });
    assert.equal(v.status, 200, JSON.stringify(v.body));
    const enc = (await doc('POST', `/visits/${v.body.id}/encounter`)).body.id as string;
    const done = await doc('PATCH', `/encounters/${enc}`, { data: { complaint: { chief_complaint: 'hair fall', site: ['Scalp'] }, assessment: { diagnosis: 'Telogen effluvium', severity: 'Mild' } }, recommendations: tests.map((notes) => ({ kind: 'investigation', notes })), complete: true });
    assert.equal(done.body.status, 'awaiting_reports');
    return { pid, enc };
  };
  const orders = async (pid: string) => (await desk('GET', '/orders')).body.orders.filter((o: any) => o.patient.id === pid);
  const values = async (pid: string, enc: string, t: any, value: string) => {
    assert.equal((await desk('POST', '/lab-results', { patientId: pid, encounterId: enc, recommendationId: t.id, takenOn: today(), items: [{ test: t.name, value }] })).status, 200);
    assert.equal((await desk('POST', '/orders/received', { ids: [t.id] })).status, 200);
  };
  const encStatus = async (enc: string) => (await doc('GET', `/encounters/${enc}`)).body.status;

  // 1. one report in: the desk sends what is in; the rest becomes its own order and the consultation stays open for it
  const a = await consult('Flow Partial', ['TSH', 'Vitamin D']);
  let [o] = await orders(a.pid); assert.ok(o.held);
  await values(a.pid, a.enc, o.tests.find((t: any) => t.name === 'TSH'), '6.8');
  assert.equal((await orders(a.pid))[0].state, 'partial');
  assert.equal((await desk('POST', '/orders/split', { ids: [o.tests.find((t: any) => t.name === 'Vitamin D').id] })).status, 200);
  const [tsh, vitD] = (await orders(a.pid)).sort((x: any, y: any) => x.orderNo - y.orderNo);
  assert.equal(tsh.state, 'ready'); assert.equal(vitD.state, 'pending');
  const r1 = await doc('POST', '/orders/review', { encounterId: a.enc, orderNo: tsh.orderNo, outcome: 'normal' });
  assert.equal(r1.body.closed, false, 'Vitamin D is still to come');
  assert.equal(await encStatus(a.enc), 'awaiting_reports');
  // the last report reviewed as normal: the consultation closes
  await values(a.pid, a.enc, (await orders(a.pid)).find((x: any) => x.orderNo === vitD.orderNo).tests[0], '40');
  const r2 = await doc('POST', '/orders/review', { encounterId: a.enc, orderNo: vitD.orderNo, outcome: 'normal' });
  assert.equal(r2.body.closed, true); assert.equal(await encStatus(a.enc), 'completed');

  // 2. reviewed in the consultation: Keep open for the rest reviews what is in; Complete closes the rest too
  //    (paper reports seen in person); the desk can still add that report afterwards
  const b = await consult('Flow In Consult', ['CBC', 'LFT']);
  [o] = await orders(b.pid);
  await values(b.pid, b.enc, o.tests.find((t: any) => t.name === 'CBC'), 'Hb 9.1');
  const pad = async (extra: object) => { const e = (await doc('GET', `/encounters/${b.enc}`)).body; return doc('PATCH', `/encounters/${b.enc}`, { data: e.data, prescription: e.prescription, recommendations: e.recommendations, ...extra }); }; // as the pad does: open tests are sent back with their ids
  assert.equal((await pad({ reviewed: true })).status, 200, 'Keep open for the rest');
  [o] = await orders(b.pid);
  assert.equal(o.state, 'partial', 'LFT still to come');
  assert.ok(o.tests.find((t: any) => t.name === 'CBC').reviewedAt, 'CBC reviewed'); assert.equal(o.tests.find((t: any) => t.name === 'LFT').reviewedAt, null);
  assert.equal(await encStatus(b.enc), 'awaiting_reports');
  assert.equal((await pad({ complete: true })).status, 200, 'Complete');
  [o] = await orders(b.pid);
  assert.equal(o.state, 'closed', 'the doctor saw LFT on paper'); assert.equal(await encStatus(b.enc), 'completed');
  await values(b.pid, b.enc, o.tests.find((t: any) => t.name === 'LFT'), 'SGPT 30');
  [o] = await orders(b.pid);
  assert.equal(o.state, 'closed', 'a report added later does not reopen it'); assert.ok(o.tests.find((t: any) => t.name === 'LFT').values.length);

  // 3. back with the reports: added at check-in, the doctor reopens the same consultation, and Complete is the review
  const c = await consult('Flow Back', ['Serum ferritin']);
  [o] = await orders(c.pid);
  const back = await desk('POST', '/visits', { patientId: c.pid, feeCategoryCode: cat.code, details: { reportsEncounterId: c.enc, complaint: 'Back with reports' }, idempotencyKey: `back-${Date.now()}` });
  assert.equal(back.status, 200, JSON.stringify(back.body));
  await values(c.pid, c.enc, o.tests[0], '12');
  const opened = (await doc('POST', `/visits/${back.body.id}/encounter`)).body;
  assert.equal(opened.id, c.enc, 'the same consultation');
  assert.equal((await doc('PATCH', `/encounters/${c.enc}`, { data: opened.data, prescription: opened.prescription, recommendations: opened.recommendations.map((r: any) => ({ id: r.id, kind: r.kind, notes: r.notes })), complete: true })).status, 200);
  const closed = (await orders(c.pid))[0];
  assert.equal(closed.state, 'closed'); assert.equal(closed.outcome, 'seen');
  assert.equal(await encStatus(c.enc), 'completed');

  // 4. nothing about reports on Calls
  assert.ok(!(await desk('GET', '/followups')).body.rows.some((r: any) => r.kind === 'report'));
});

test('a test added after the reports keeps the consultation open, once, and it is not marked as seen', async () => {
  const doc = await as('owner@demo.clinic'); const desk = await as('reception@demo.clinic');
  const cfg = (await doc('GET', '/config')).body; const cat = cfg.feeCategories.find((c: any) => c.code === 'GEN') ?? cfg.feeCategories[0];
  const pid = (await desk('POST', '/patients?force=1', { fullName: 'Flow More Tests', phone: '9000010013' })).body.id;
  const v = await desk('POST', '/visits', { patientId: pid, feeCategoryCode: cat.code, details: {}, idempotencyKey: `more-${Date.now()}`, payment: cat.amountPaise > 0 ? { method: 'cash', amountPaise: cat.amountPaise } : undefined });
  const enc = (await doc('POST', `/visits/${v.body.id}/encounter`)).body.id;
  await doc('PATCH', `/encounters/${enc}`, { data: { complaint: { chief_complaint: 'hair fall', site: ['Scalp'] }, assessment: { diagnosis: 'Telogen effluvium', severity: 'Mild' } }, recommendations: [{ kind: 'investigation', notes: 'CBC' }], complete: true });
  const e = (await doc('GET', `/encounters/${enc}`)).body;
  const save = (complete: boolean) => doc('PATCH', `/encounters/${enc}`, { data: e.data, prescription: e.prescription, recommendations: [...e.recommendations, { kind: 'investigation', notes: 'Serum ferritin', orderNo: 1 }], complete });
  await save(false); // the pad autosaves, still without an id for the new line
  const r = await save(true);
  assert.equal(r.body.status, 'awaiting_reports');
  assert.equal(r.body.recommendations.filter((x: any) => x.kind === 'investigation').length, 2, 'not doubled');
  const orders = (await desk('GET', '/orders')).body.orders.filter((o: any) => o.patient.id === pid);
  const added = orders.find((o: any) => o.tests[0].name === 'Serum ferritin');
  assert.equal(added.state, 'pending'); assert.equal(added.tests[0].reviewedAt, null); assert.ok(added.held);
  // next time round nothing is new: Complete closes it
  const again = (await doc('GET', `/encounters/${enc}`)).body;
  const done = await doc('PATCH', `/encounters/${enc}`, { data: again.data, prescription: again.prescription, recommendations: again.recommendations, complete: true });
  assert.equal(done.body.status, 'completed');
});
