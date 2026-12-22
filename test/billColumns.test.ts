// The invoice table adds up on every row (billed − discount − refunded − removed = paid + due), a discount approved after the invoice counts
// as a discount and not a refund, and what a session says is to collect is what the invoice is made for (a package: all its procedures).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';

process.env.NODE_ENV = 'test';
process.env.PGLITE_DIR = './data/test-pglite-billcolumns';
process.env.COOKIE_SECRET = 'test-secret';
rmSync(process.env.PGLITE_DIR, { recursive: true, force: true });
const { migrate, applyRls } = await import('../src/db/index.js');
const { seedIfEmpty } = await import('../src/db/seed.js');
const { buildApp } = await import('../src/app.js');

let app: Awaited<ReturnType<typeof buildApp>>;
const as = async (email: string) => {
  const c = (await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email, password: 'demo1234', tenant: 'sahitya' } })).cookies.find((x) => x.name === 'cc_session')!.value;
  return async (method: 'GET' | 'POST' | 'PATCH', url: string, payload?: unknown) => { const r = await app.inject({ method, url: '/api' + url, cookies: { cc_session: c }, payload: payload as any }); return { status: r.statusCode, body: r.json() as any }; };
};
const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
before(async () => { await migrate(); await applyRls(); await seedIfEmpty(); app = await buildApp(); });
after(async () => { await app.close(); });

async function seen(owner: any, desk: any, fullName: string, phone: string) {
  const p = (await desk('POST', '/patients', { fullName, phone })).body;
  const v = (await owner('POST', '/visits', { patientId: p.id, feeCategoryCode: 'GEN', payment: { method: 'cash', amountPaise: 30000 } })).body;
  const e = (await owner('POST', `/visits/${v.id}/encounter`, {})).body;
  await owner('PATCH', `/encounters/${e.id}`, { data: { complaint: { chief_complaint: ['Acne'] }, assessment: { diagnosis: [{ name: 'Acne' }] } }, complete: true, recommendations: [] });
  return p;
}
const addsUp = (b: any) => assert.equal(b.listPaise - b.totalDiscountPaise - b.refundedOffPaise - b.removedPaise, b.paidPaise + b.duePaise, `${b.invoiceNo} adds up`);

test('every row adds up; an approved discount is a discount, a refund is a refund', async () => {
  const owner = await as('owner@demo.clinic'); const desk = await as('reception@demo.clinic');
  const peel = (await owner('GET', '/config')).body.procedures.find((x: any) => x.name === 'Chemical peel'); const list = peel.pricePaise * 4;
  const p = await seen(owner, desk, 'Column Sums', '9848031001');
  const [r] = (await desk('POST', '/procedure-plans/add', { patientId: p.id, procedureId: peel.id, sittings: 4, noExpiry: true })).body;
  const half = Math.round(list / 2 / 100) * 100;
  // half off is above the clinic's limit: it waits, and is not a discount yet
  const inv = await desk('POST', '/bills', { patientId: p.id, idempotencyKey: 'billcolumns-0001', reason: 'long-time patient', lines: [{ recommendationId: r.id, discountPaise: half }], parts: [{ method: 'cash', amountPaise: 50000 }] });
  assert.equal(inv.status, 200, JSON.stringify(inv.body));
  const row = async () => { const a = (await desk('GET', `/patients/${p.id}/account`)).body; a.bills.forEach(addsUp); assert.equal(a.billTotals.listPaise, a.bills.reduce((s: number, b: any) => s + b.listPaise, 0)); return a.bills.find((b: any) => /peel/i.test(b.items[0])); };
  let b = await row(); assert.equal(b.listPaise, list); assert.equal(b.totalDiscountPaise, 0); assert.equal(b.waitingOffPaise, half); assert.equal(b.payments.length, 1);
  const course = async () => (await desk('GET', `/courses?patientId=${p.id}`)).body[0];
  assert.equal((await course()).waitingOffPaise, half, 'the desk is told not to collect it yet');
  const ask = (await owner('GET', '/discount-asks')).body.find((x: any) => x.patientId === p.id);
  assert.equal((await owner('POST', `/discount-asks/${ask.id}/decide`, { action: 'approve' })).status, 200);
  b = await row(); assert.equal(b.totalDiscountPaise, half, 'approved later: a discount'); assert.equal(b.refundedOffPaise, 0); assert.equal(b.removedPaise, 0);
  assert.equal((await course()).waitingOffPaise, 0);
  // money back for part of it: only that is a refund
  const rf = await owner('POST', `/bills/${b.id}/refund`, { idempotencyKey: 'billcolumns-refund-1', reason: 'reaction, stopped', lower: true, lines: [{ chargeId: b.lines[0].id, amountPaise: 20000, offPaise: 20000 }], parts: [{ method: 'cash', amountPaise: 20000 }] });
  assert.equal(rf.status, 200, JSON.stringify(rf.body));
  b = await row(); assert.equal(b.totalDiscountPaise, half); assert.equal(b.refundedOffPaise, 20000); assert.equal(b.paidPaise, 30000);
});

test('what a session says is to collect is what the invoice is for, a package included', async () => {
  const owner = await as('owner@demo.clinic'); const desk = await as('reception@demo.clinic');
  const cfg = (await owner('GET', '/config')).body; const doc = cfg.practitioners.find((x: any) => x.name === 'Dr. Main Doctor').id;
  const peel = cfg.procedures.find((x: any) => x.name === 'Chemical peel'); const hyd = cfg.procedures.find((x: any) => x.name === 'Hydrafacial');
  assert.equal((await owner('PATCH', '/admin/clinic', { settings: { packages: [{ id: 'glow', name: 'Glow', items: [{ procedureId: hyd.id, sittings: 2, intervalDays: 30 }, { procedureId: peel.id, sittings: 2, intervalDays: 14 }], pricePaise: 1000000, validMonths: 6 }] } })).status, 200);
  const p = await seen(owner, desk, 'Column Package', '9848031002');
  const recs = (await desk('POST', '/procedure-plans/add', { patientId: p.id, packageId: 'glow' })).body;
  const s = await desk('POST', '/procedure-sessions', { practitionerId: doc, recommendationId: recs[0].id, day: today, startTime: '10:00', minutes: 30, force: true });
  assert.equal(s.status, 200, JSON.stringify(s.body));
  const says = async () => (await desk('GET', `/procedure-sessions/${s.body.id}`)).body.money;
  assert.deepEqual(await says(), { kind: 'on_done', amountPaise: 1000000 }, 'before the price is agreed');
  assert.equal((await desk('POST', '/courses', { recommendationId: recs[0].id })).status, 200);
  assert.deepEqual(await says(), { kind: 'on_done', amountPaise: 1000000 }, 'and after');
  assert.equal((await desk('POST', '/bills', { patientId: p.id, idempotencyKey: 'billcolumns-0002', lines: [{ recommendationId: recs[0].id }], parts: [] })).body.code, 'A_PACKAGE_IS_INVOICED_WHOLE');
  const ok = await desk('POST', '/bills', { patientId: p.id, idempotencyKey: 'billcolumns-0003', lines: recs.map((r: any) => ({ recommendationId: r.id })), parts: [{ method: 'cash', amountPaise: 1000000 }] });
  assert.equal(ok.body.payablePaise, 1000000, JSON.stringify(ok.body)); assert.equal((await says()).kind, 'paid');
});
