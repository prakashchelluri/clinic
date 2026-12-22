// The counter and Inventory: barcodes, the earlier batch that was skipped, server paging, and swapping a brand with the doctor's approval.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';

process.env.NODE_ENV = 'test';
process.env.PGLITE_DIR = './data/test-pglite-pharmacy-ux';
process.env.UPLOAD_DIR = './data/test-uploads-pharmacy-ux';
process.env.COOKIE_SECRET = 'test-secret';
rmSync(process.env.PGLITE_DIR, { recursive: true, force: true });

const { migrate, applyRls, db } = await import('../src/db/index.js');
const { seedIfEmpty } = await import('../src/db/seed.js');
const { buildApp } = await import('../src/app.js');
const S = await import('../src/db/schema.js');
const { skippedBatch, expiresSoon } = await import('../src/lib/stockRules.js');
const { sameMedicine } = await import('../src/lib/sameMedicine.js');
const { eq, and } = await import('drizzle-orm');

let app: Awaited<ReturnType<typeof buildApp>>;
before(async () => { await migrate(); await applyRls(); await seedIfEmpty(); app = await buildApp(); });
after(async () => { await app.close(); });
const as = async (email: string) => {
  const c = (await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email, password: 'demo1234', tenant: 'sahitya' } })).cookies.find((x) => x.name === 'cc_session')!.value;
  return (method: 'GET' | 'POST' | 'PATCH', url: string, payload?: unknown) => app.inject({ method, url: '/api' + url, cookies: { cc_session: c }, payload: payload as any });
};
const ym = (months: number) => { const d = new Date(); d.setUTCMonth(d.getUTCMonth() + months); return d.toISOString().slice(0, 7); };

test('skippedBatch: only an earlier batch that still has stock and can be sold', () => {
  const bs = [{ id: 'old', expiry: '2020-01-31', qty: 5 }, { id: 'empty', expiry: '2027-01-31', qty: 0 }, { id: 'first', expiry: '2027-02-28', qty: 2 }, { id: 'later', expiry: '2028-01-31', qty: 9 }];
  assert.equal(skippedBatch(bs, 'later', '2026-12-22')?.id, 'first');
  assert.equal(skippedBatch(bs, 'first', '2026-12-22'), null);
  assert.equal(expiresSoon('2027-03-22', '2026-12-22'), true, '90 days');
  assert.equal(expiresSoon('2027-03-23', '2026-12-22'), false);
});

test('sameMedicine: molecule, strength and form must agree where known', () => {
  const a = { name: 'Doxt 100 mg', generic: 'Doxycycline', form: 'cap', packSize: 10 };
  assert.ok(sameMedicine(a, { name: 'Doxy-1', generic: ' doxycycline ', form: 'cap', strength: '100mg', packSize: 10 }));
  assert.ok(sameMedicine({ name: 'A', generic: 'Amoxicillin + Clavulanate' }, { name: 'B', generic: 'clavulanate and amoxicillin' }));
  assert.ok(!sameMedicine(a, { ...a, name: 'Doxt 200 mg' }), 'another strength');
  assert.ok(!sameMedicine(a, { ...a, form: 'tab' }), 'another form');
  assert.ok(!sameMedicine(a, { ...a, packSize: 15 }), 'another strip size');
  assert.ok(!sameMedicine({ name: 'X' }, { name: 'Y' }), 'no molecule, no match');
});

test('barcode, paging and the Not checked filter', async () => {
  const P = await as('pharmacy@demo.clinic');
  // the seed has medicines but an empty shelf: put a few on it
  const meds = (await P('GET', '/pharmacy/medicines')).json().slice(0, 4);
  assert.equal((await P('POST', '/stock/receipts', { lines: meds.map((m: any, k: number) => ({ medicineId: m.id, qty: 5 + k, ratePaise: 5000, batchNo: `S${k}`, expiry: ym(k ? 18 : 1) })) })).statusCode, 200);
  const all = (await P('GET', '/stock')).json();
  assert.ok(all.items.length > 3 && all.tiles && Array.isArray(all.batches) && Array.isArray(all.reviews), 'the plain list keeps its shape');
  const figs = (await P('GET', '/stock/figures')).json();
  assert.equal(figs.items, undefined); assert.deepEqual(figs.tiles, all.tiles);

  const med = all.items.find((i: any) => i.onHand > 0);
  await db.update(S.medicine).set({ barcode: '8901234567890' }).where(eq(S.medicine.id, med.id));
  assert.equal((await P('GET', '/pharmacy/medicines')).json().find((m: any) => m.barcode === '8901234567890')?.id, med.id);
  const hit = (await P('GET', '/stock/list?q=8901234567890')).json();
  assert.deepEqual([hit.total, hit.rows[0].id], [1, med.id]);

  const p1 = (await P('GET', '/stock/list?size=2&page=1')).json(); const p2 = (await P('GET', '/stock/list?size=2&page=2')).json();
  assert.equal(p1.total, all.items.length); assert.equal(p1.rows.length, 2); assert.notEqual(p1.rows[0].id, p2.rows[0].id);
  assert.equal((await P('GET', '/stock/list?size=2&page=999')).json().rows.length > 0, true, 'a page past the end is the last page');
  assert.equal((await P('GET', '/stock/list?size=2&all=1')).json().rows.length, all.items.length, 'the export gets every row');
  const desc = (await P('GET', '/stock/list?sort=onhand&dir=desc&all=1')).json().rows.map((r: any) => r.onHand);
  assert.deepEqual(desc, [...desc].sort((a, b) => b - a));
  const low = (await P('GET', '/stock/list?show=low&all=1')).json();
  assert.equal(low.total, all.tiles.low);

  await db.update(S.medicine).set({ generic: null, allergyClass: null, noAllergyGroup: false }).where(eq(S.medicine.id, med.id));
  const unchecked = async () => (await P('GET', '/stock/list?show=unchecked&all=1')).json().rows.some((r: any) => r.id === med.id);
  assert.equal(await unchecked(), true);
  await db.update(S.medicine).set({ noAllergyGroup: true }).where(eq(S.medicine.id, med.id));
  assert.equal(await unchecked(), false);

  const b = (await P('GET', '/stock/batches?show=all&all=1')).json();
  assert.equal(b.total, all.batches.length);
  assert.equal((await P('GET', '/stock/batches?show=all&size=1')).json().rows.length, 1);
  assert.equal((await P('GET', '/stock/batches?all=1')).json().total, all.tiles.flaggedBatches, 'expired and expiring by default');
  assert.ok((await P('GET', '/stock/batches?show=all&q=8901234567890&all=1')).json().rows.every((r: any) => r.medicineId === med.id));
});

test('another brand of the prescribed medicine needs the doctor’s approval', async () => {
  const P = await as('pharmacy@demo.clinic');
  const [t] = await db.select({ id: S.tenant.id }).from(S.tenant).where(eq(S.tenant.slug, 'sahitya'));
  const mk = async (name: string, generic: string) => (await db.insert(S.medicine).values({ tenantId: t.id, name, generic, form: 'cap', packSize: 10, mrpPaise: 10000, scheduleClass: 'H' }).returning())[0];
  const asked = await mk('Brand A 100 mg', 'Testcycline'), other = await mk('Brand B 100 mg', 'testcycline'), wrong = await mk('Brand C 100 mg', 'Something else');
  const rec = await P('POST', '/stock/receipts', { lines: [other, wrong].map((m) => ({ medicineId: m.id, qty: 20, ratePaise: 5000, batchNo: 'B1', expiry: ym(18) })) });
  assert.equal(rec.statusCode, 200, rec.body);

  const [doc] = await db.select().from(S.practitioner).where(eq(S.practitioner.tenantId, t.id)).limit(1);
  const [pt] = await db.insert(S.patient).values({ tenantId: t.id, patientNo: 'P-UX1', fullName: 'Ux Test', phone: '9000000002' }).returning();
  const [br] = await db.select().from(S.branch).where(eq(S.branch.tenantId, t.id)).limit(1);
  const [fee] = await db.select().from(S.feeCategory).where(eq(S.feeCategory.tenantId, t.id)).limit(1);
  const [form] = await db.select().from(S.formDefinition).limit(1);
  const [v] = await db.insert(S.visit).values({ tenantId: t.id, branchId: br.id, feeCategoryId: fee.id, patientId: pt.id, practitionerId: doc.id, day: new Date().toISOString().slice(0, 10), opNumber: 'OP-UX1', status: 'completed', queuePosition: 1 } as any).returning();
  const [enc] = await db.insert(S.encounter).values({ tenantId: t.id, patientId: pt.id, visitId: v.id, practitionerId: doc.id, formDefinitionId: form.id, status: 'completed' } as any).returning();
  const [rx] = await db.insert(S.prescriptionItem).values({ tenantId: t.id, encounterId: enc.id, medicineId: asked.id, name: asked.name, qty: 20, durationDays: 10, sortOrder: 0 } as any).returning();

  const sale = (medicineId: string, extra: object = {}) => ({ patientId: pt.id, encounterId: enc.id, method: 'cash', items: [{ medicineId, qty: 2, prescriptionItemId: rx.id, ...extra }] });
  assert.equal((await P('POST', '/pharmacy/sale', sale(other.id))).json().code, 'SUBSTITUTE_NOT_APPROVED');
  assert.equal((await P('POST', '/pharmacy/sale', sale(wrong.id, { substituteApprovedBy: 'Dr Rao' }))).json().code, 'NOT_ON_THIS_RX', 'approval never allows another molecule');
  const ok = await P('POST', '/pharmacy/sale', sale(other.id, { substituteApprovedBy: 'Dr Rao' }));
  assert.equal(ok.statusCode, 200, ok.body);
  assert.deepEqual(ok.json().items[0].substitute, { prescribed: asked.name, approvedBy: 'Dr Rao' });
  const [after1] = await db.select().from(S.prescriptionItem).where(eq(S.prescriptionItem.id, rx.id));
  assert.equal(after1.issuedQty, 2, 'counted against the prescribed line');
  const log = await db.select().from(S.auditLog).where(and(eq(S.auditLog.tenantId, t.id), eq(S.auditLog.action, 'pharmacy.substituted')));
  assert.equal(log.length, 1); assert.match(log[0].summary, /Brand B.*Brand A.*Dr Rao/);
});
