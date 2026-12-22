// The owner's stock loss, pharmacy margin and out-of-stock figures, and who may see them.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';

process.env.NODE_ENV = 'test';
process.env.PGLITE_DIR = './data/test-pglite-ownerstock';
process.env.COOKIE_SECRET = 'test-secret';
rmSync(process.env.PGLITE_DIR, { recursive: true, force: true });

const { migrate, applyRls, db } = await import('../src/db/index.js');
const { seedIfEmpty } = await import('../src/db/seed.js');
const { buildApp } = await import('../src/app.js');
const S = await import('../src/db/schema.js');
const { eq } = await import('drizzle-orm');

let app: Awaited<ReturnType<typeof buildApp>>;
const login = async (email: string) => (await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email, password: 'demo1234', tenant: 'sahitya' } })).cookies.find((c) => c.name === 'cc_session')!.value;
before(async () => { await migrate(); await applyRls(); await seedIfEmpty(); app = await buildApp(); });
after(async () => { await app.close(); });
const as = (c: string) => async (method: 'GET' | 'POST', url: string, payload?: unknown) => { const r = await app.inject({ method, url: '/api' + url, cookies: { cc_session: c }, payload: payload as any }); return { status: r.statusCode, body: r.body ? r.json() : null }; };

test('stock loss, margin with a return and a missing cost, out of stock, and who may read them', async () => {
  const O = as(await login('owner@demo.clinic')); const P = as(await login('pharmacy@demo.clinic')); const R = as(await login('reception@demo.clinic'));
  const [{ tenantId: t }] = await db.select({ tenantId: S.medicine.tenantId }).from(S.medicine).limit(1);
  const [u] = await db.select().from(S.appUser).where(eq(S.appUser.email, 'owner@demo.clinic'));
  const base = (await O('GET', '/finance')).body; const today = base.today;
  const before = (await O('GET', '/owner/summary')).body;

  const med = async (name: string, tenantId = t) => (await db.insert(S.medicine).values({ tenantId, name, mrpPaise: 11200, gstBp: 1200 }).returning())[0];
  const batch = async (medicineId: string, batchNo: string, costPaise: number, expiry = '2030-12-31', qty = 20, tenantId = t) =>
    (await db.insert(S.stockBatch).values({ tenantId, medicineId, batchNo, expiry, qty, costPaise, mrpPaise: 11200 }).returning())[0];
  const move = (b: any, change: number, kind: string, note: string, extra: object = {}) =>
    db.insert(S.stockMove).values({ tenantId: b.tenantId, batchId: b.id, medicineId: b.medicineId, change, balance: 0, kind, note, by: u.id, byName: u.name, ...extra });

  // losses
  const a = await med('Loss A'); const good = await batch(a.id, 'LA1', 5000); const old = await batch(a.id, 'LA0', 1000, '2020-01-31');
  await move(good, -2, 'adjust', 'Damaged in the fridge');      // ₹100
  await move(old, -3, 'adjust', 'Removed from the shelf');       // expired by date, ₹30
  await move(good, -1, 'count', 'Counted short');                // ₹50
  await move(good, 4, 'count', 'Counted over');                  // surplus ₹200, apart
  await move(good, -5, 'vendor_return', 'Sent back');            // not a loss
  await move(good, -5, 'adjust', 'Long ago', { createdAt: '2020-03-01T06:00:00Z' }); // another period
  const [other] = await db.insert(S.tenant).values({ ...(await db.select().from(S.tenant).where(eq(S.tenant.id, t)))[0], id: undefined, slug: 'other-clinic', name: 'Other' } as any).returning();
  const om = await med('Theirs', other.id); await move(await batch(om.id, 'X1', 90000, '2030-12-31', 5, other.id), -5, 'adjust', 'Damaged');

  const f = await O('GET', `/finance?from=${today}&to=${today}`);
  const loss = f.body.stockLoss;
  assert.equal(loss.other, 10000); assert.equal(loss.expired, 3000); assert.equal(loss.shortage, 5000); assert.equal(loss.added, 20000);
  assert.equal(loss.totalPaise, 18000, 'write-offs and shortages, the surplus not netted');
  assert.equal(loss.rows.length, 4, 'no vendor return, other day or other clinic');
  assert.deepEqual(loss.rows.map((r: any) => r.medicine), ['Loss A', 'Loss A', 'Loss A', 'Loss A']);

  // margin: 3 sold at ₹112 with 12% GST, one returned: ₹200 without GST, cost 2 x ₹60; the line with no cost is left out
  const c = await med('Costed'); await batch(c.id, 'C1', 6000); const n = await med('No Cost'); await batch(n.id, 'N1', 0);
  const sale = await P('POST', '/pharmacy/sale', { walkIn: { fullName: 'Margin Buyer', phone: '9000000003' }, items: [{ medicineId: c.id, qty: 3 }, { medicineId: n.id, qty: 1 }], method: 'cash' });
  assert.equal(sale.status, 200, JSON.stringify(sale.body));
  const ret = await P('POST', `/pharmacy/sale/${sale.body.id}/return`, { lines: [{ line: 0, qty: 1 }], reason: 'Patient brought it back', method: 'cash', restock: true });
  assert.equal(ret.status, 200, JSON.stringify(ret.body));
  const s = (await O('GET', '/owner/summary')).body;
  assert.equal(s.margin.today.marginPaise - before.margin.today.marginPaise, 20000 - 12000);
  assert.equal(s.margin.today.uncostedLines - before.margin.today.uncostedLines, 1);
  const ph = (await O('GET', `/finance?from=${today}&to=${today}`)).body.pharmacy;
  assert.equal(ph.marginPaise, s.margin.today.marginPaise, 'Accounts and the Clinic page show the same margin');

  // out of stock: only expired stock counts as none; a medicine nobody asked for, or an inactive one, is not listed
  const gone = await med('Only Expired'); const gb = await batch(gone.id, 'G1', 100, '2020-01-31', 7); await move(gb, -1, 'sale', 'Sold');
  const idle = await med('Never Wanted');
  const off = await med('Switched Off'); await move(await batch(off.id, 'O1', 100, '2030-12-31', 0), -1, 'sale', 'Sold'); await db.update(S.medicine).set({ active: false }).where(eq(S.medicine.id, off.id));
  const out = (await O('GET', '/owner/summary')).body.outOfStock.map((m: any) => m.name);
  assert.ok(out.includes('Only Expired')); assert.ok(!out.includes(idle.name) && !out.includes(off.name) && !out.includes('Costed'));

  assert.equal((await R('GET', '/finance')).status, 403);
  assert.equal((await P('GET', '/finance')).status, 403);
  assert.equal((await R('GET', '/owner/summary')).status, 403);
});
