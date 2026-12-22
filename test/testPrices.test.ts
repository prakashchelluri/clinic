// A test the doctor ordered is billed at its price in Settings › Lab tests: once per patient, part payment leaves the rest due.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
process.env.NODE_ENV = 'test'; process.env.PGLITE_DIR = './data/test-pglite-testprices'; process.env.COOKIE_SECRET = 'test-secret';
rmSync(process.env.PGLITE_DIR, { recursive: true, force: true });
const { migrate, applyRls } = await import('../src/db/index.js');
const { seedIfEmpty } = await import('../src/db/seed.js');
const { buildApp } = await import('../src/app.js');
let app: Awaited<ReturnType<typeof buildApp>>;
const as = async (email: string) => {
  const c = (await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email, password: 'demo1234', tenant: 'sahitya' } })).cookies.find((x) => x.name === 'cc_session')!.value;
  return (method: 'GET' | 'POST' | 'PATCH', url: string, payload?: unknown) => app.inject({ method, url: '/api' + url, cookies: { cc_session: c }, payload: payload as any });
};
before(async () => { await migrate(); await applyRls(); await seedIfEmpty(); app = await buildApp(); });
after(async () => { await app.close(); });

test('a priced test is billed once, part paid leaves the rest due; unpriced and bad prices are refused', async () => {
  const owner = await as('owner@demo.clinic'); const reception = await as('reception@demo.clinic');
  assert.equal((await owner('PATCH', '/admin/clinic', { settings: { labTestPrices: { CBC: -5 } } })).statusCode, 400, 'a negative price is refused');
  assert.equal((await owner('PATCH', '/admin/clinic', { settings: { labTestPrices: { CBC: 35000, HbA1c: 60000 } } })).statusCode, 200);
  const p = (await reception('POST', '/patients', { fullName: 'Test Pay', phone: '9848066888' })).json();
  const bill = (lines: any[], parts: any[] = []) => reception('POST', '/bills', { patientId: p.id, idempotencyKey: crypto.randomUUID(), lines, parts });
  assert.equal((await bill([{ testName: 'Lipid profile' }])).json().code, 'NO_PRICE_ON_THE_PRICE_LIST');
  const r = await bill([{ testName: 'cbc' }], [{ method: 'cash', amountPaise: 10000 }]);
  assert.equal(r.statusCode, 200, r.body);
  const tl = (await owner('GET', `/patients/${p.id}/timeline`)).json();
  const ch = tl.charges.filter((c: any) => c.description === 'Test: CBC');
  assert.equal(ch.length, 1); assert.equal(ch[0].amountPaise, 35000); assert.equal(ch[0].status, 'due', 'part paid: the rest is due');
  assert.equal((await bill([{ testName: 'CBC' }])).json().code, 'TEST_ALREADY_BILLED');
  // saving replaces the price list: a cleared or renamed test is no longer priced
  await owner('PATCH', '/admin/clinic', { settings: { labTestPrices: { HbA1c: 60000 } } });
  assert.deepEqual((await owner('GET', '/config')).json().tenant.settings.labTestPrices, { HbA1c: 60000 });
  // the junior doctor sees no prices
  const jr = await as('assistant@demo.clinic');
  assert.equal((await jr('GET', '/config')).json().tenant.settings.labTestPrices, undefined);
});
