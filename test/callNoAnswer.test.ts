// A No-answer call stays on the call list (same due day) and counts its attempts, so the next person can try again.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';

process.env.NODE_ENV = 'test';
process.env.PGLITE_DIR = './data/test-pglite-call-no-answer';
process.env.COOKIE_SECRET = 'test-secret';
delete process.env.WHATSAPP_TOKEN;
rmSync(process.env.PGLITE_DIR, { recursive: true, force: true });

const { migrate, applyRls, db } = await import('../src/db/index.js');
const { seedIfEmpty } = await import('../src/db/seed.js');
const { buildApp } = await import('../src/app.js');
const { recommendation, visit } = await import('../src/db/schema.js');
const { eq } = await import('drizzle-orm');

let app: Awaited<ReturnType<typeof buildApp>>;
type Call = (method: 'GET' | 'POST', url: string, payload?: unknown) => Promise<{ status: number; body: any }>;
async function as(email: string): Promise<Call> {
  const r = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email, password: 'demo1234', tenant: 'sahitya' } });
  const cookie = r.cookies.find((c) => c.name === 'cc_session')!.value;
  return (method, url, payload) => app.inject({ method, url: '/api' + url, payload: payload as any, cookies: { cc_session: cookie } }).then((res) => ({ status: res.statusCode, body: res.body ? res.json() : null }));
}
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());

before(async () => { await migrate(); await applyRls(); await seedIfEmpty(); app = await buildApp(); });
after(async () => { await app.close(); });

test('no answer twice: the review stays on the list, same due day, 2 attempts, and in the menu count', async () => {
  const owner = await as('owner@demo.clinic'); const desk = await as('reception@demo.clinic');
  const cfg = (await owner('GET', '/config')).body; const tenantId = cfg.tenant.id; const cat = cfg.feeCategories[0];
  const pid = (await desk('POST', '/patients?force=1', { fullName: 'No Answer Twice', phone: '9000010009' })).body.id as string;
  const v = (await desk('POST', '/visits', { patientId: pid, feeCategoryCode: cat.code, details: {}, idempotencyKey: `na-${Date.now()}`, payment: cat.amountPaise > 0 ? { method: 'cash', amountPaise: cat.amountPaise } : undefined })).body;
  const enc = (await owner('POST', `/visits/${v.id}/encounter`)).body;
  const [rec] = await db.insert(recommendation).values({ tenantId, patientId: pid, encounterId: enc.id, kind: 'followup', dueOn: today() }).returning();
  const row = async () => (await desk('GET', '/followups?tab=all')).body.rows.find((r: any) => r.refId === rec.id);
  const count = async () => (await desk('GET', '/followups/menu-counts')).body.calls as number;
  assert.ok(await row()); const before = await count();
  for (let i = 0; i < 2; i++) assert.equal((await desk('POST', '/followups/log', { kind: 'review', refId: rec.id, patientId: pid, outcome: 'no_answer' })).status, 200);
  const r = await row();
  assert.ok(r, 'still listed after no answer');
  assert.equal(r.dueOn, today());
  assert.equal(r.lastCall.outcome, 'no_answer');
  assert.equal(r.lastCall.callbackOn, null);
  assert.equal(r.lastCall.attempts, 2);
  // the latest call log per row: who rang, what came of it, and when (the Last contact column)
  assert.ok(r.lastCall.by, 'who called'); assert.ok(r.lastCall.at, 'when');
  assert.equal(r.history.length, 2);
  // Call later cannot be set to a day that has passed
  const yesterday = new Date(Date.parse(today()) - 864e5).toISOString().slice(0, 10);
  const past = await desk('POST', '/followups/log', { kind: 'review', refId: rec.id, patientId: pid, outcome: 'call_later', callbackOn: yesterday });
  assert.equal(past.status, 400); assert.equal(past.body.code, 'DATE_IN_THE_PAST');
  assert.equal(await count(), before, 'the menu badge still counts it');
});

test('a review leaves the Calls list once the patient has a visit booked, however it was booked', async () => {
  const owner = await as('owner@demo.clinic'); const desk = await as('reception@demo.clinic');
  const cfg = (await owner('GET', '/config')).body; const tenantId = cfg.tenant.id; const cat = cfg.feeCategories[0];
  const pid = (await desk('POST', '/patients?force=1', { fullName: 'Booked Elsewhere', phone: '9848011223' })).body.id as string;
  const v = (await desk('POST', '/visits', { patientId: pid, feeCategoryCode: cat.code, details: {}, idempotencyKey: `be-${Date.now()}`, payment: cat.amountPaise > 0 ? { method: 'cash', amountPaise: cat.amountPaise } : undefined })).body;
  const enc = (await owner('POST', `/visits/${v.id}/encounter`)).body;
  const [rec] = await db.insert(recommendation).values({ tenantId, patientId: pid, encounterId: enc.id, kind: 'followup', dueOn: today() }).returning();
  await db.update(visit).set({ status: 'done' }).where(eq(visit.id, v.id)); // seen and gone home
  const listed = async () => !!(await desk('GET', '/followups?tab=all')).body.rows.find((r: any) => r.refId === rec.id);
  assert.ok(await listed(), 'due today: on the list');
  // booked from the Calendar, not from the Calls row
  const doc = cfg.practitioners[0].id; let w: any = null;
  for (let n = 1; n < 9 && !w; n++) { const d = new Date(Date.now() + n * 86400000).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }); w = (await desk('GET', `/sessions?day=${d}&practitionerId=${doc}`)).body.find((x: any) => x.free > 0); }
  assert.ok(w, 'a free window this week');
  const bk = await desk('POST', '/appointments', { sessionId: w.id, patientId: pid }); assert.equal(bk.status, 200, JSON.stringify(bk.body));
  assert.equal(await listed(), false, 'already coming in: nobody needs to call');
});
