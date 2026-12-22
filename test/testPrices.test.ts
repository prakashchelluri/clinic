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
  assert.equal((await owner('PATCH', '/admin/clinic', { settings: { labTestPrices: { CBC: 35000 } } })).json().code, 'USE_LAB_TESTS');
  const all = async () => (await owner('GET', '/admin/lab-tests')).json().tests as any[];
  const byName = async (n: string) => (await all()).find((x) => x.name === n);
  const set = async (n: string, body: object) => owner('PATCH', `/admin/lab-tests/${(await byName(n)).id}`, body);
  assert.ok(await byName('ESR'), 'everything the pad offers is in the list');
  assert.equal((await set('CBC', { pricePaise: -5 })).statusCode, 400, 'a negative price is refused');
  assert.equal((await set('CBC', { pricePaise: 35000 })).statusCode, 200);
  assert.equal((await set('HbA1c', { pricePaise: 60000 })).statusCode, 200);
  const p = (await reception('POST', '/patients', { fullName: 'Test Pay', phone: '9848066888' })).json();
  const bill = (lines: any[], parts: any[] = []) => reception('POST', '/bills', { patientId: p.id, idempotencyKey: crypto.randomUUID(), lines, parts });
  assert.equal((await bill([{ testName: 'Lipid profile' }])).json().code, 'NO_PRICE_ON_THE_PRICE_LIST');
  const r = await bill([{ testName: 'cbc' }], [{ method: 'cash', amountPaise: 10000 }]);
  assert.equal(r.statusCode, 200, r.body);
  const tl = (await owner('GET', `/patients/${p.id}/timeline`)).json();
  const ch = tl.charges.filter((c: any) => c.description === 'Test: CBC');
  assert.equal(ch.length, 1); assert.equal(ch[0].amountPaise, 35000); assert.equal(ch[0].status, 'due', 'part paid: the rest is due');
  assert.equal((await bill([{ testName: 'CBC' }])).json().code, 'TEST_ALREADY_BILLED');
  // a price shown on screen that has since changed is refused
  const p2 = (await reception('POST', '/patients', { fullName: 'Test Two', phone: '9848066889' })).json();
  const stale = await reception('POST', '/bills', { patientId: p2.id, idempotencyKey: crypto.randomUUID(), lines: [{ testName: 'HbA1c', pricePaise: 1000 }], parts: [] });
  assert.equal(stale.json().code, 'PRICE_CHANGED', stale.body);
  // renaming keeps the id and price; the old wording still bills the same test, so it cannot be billed twice
  const cbc = await byName('CBC');
  assert.equal((await set('CBC', { name: 'Complete blood count' })).statusCode, 200);
  assert.equal((await byName('Complete blood count')).id, cbc.id);
  assert.equal((await bill([{ testName: 'CBC' }])).json().code, 'TEST_ALREADY_BILLED');
  assert.equal((await owner('POST', '/admin/lab-tests', { name: '  cbc ' })).json().code, 'TEST_NAME_IN_USE');
  assert.equal((await owner('GET', `/patients/${p.id}/timeline`)).json().charges.find((c: any) => c.description === 'Test: CBC').amountPaise, 35000, 'the invoice keeps its wording');
  // clearing a price removes it; a test an outside lab does is not billed
  await set('Complete blood count', { pricePaise: null });
  assert.deepEqual((await owner('GET', '/config')).json().tenant.settings.labTestPrices, { HbA1c: 60000 });
  await set('HbA1c', { billedHere: false });
  assert.equal((await reception('POST', '/bills', { patientId: p2.id, idempotencyKey: crypto.randomUUID(), lines: [{ testName: 'HbA1c' }], parts: [] })).json().code, 'NO_PRICE_ON_THE_PRICE_LIST');
  assert.equal((await reception('PATCH', `/admin/lab-tests/${cbc.id}`, { pricePaise: 100 })).statusCode, 403, 'reception sets no price');
  // the junior doctor sees no prices
  const jr = await as('assistant@demo.clinic');
  assert.equal((await jr('GET', '/config')).json().tenant.settings.labTestPrices, undefined);
});
