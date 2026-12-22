// Which ordered tests the desk can collect, which block, and why.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { orderedTests, blockedTests, testState } from '../web/src/testPricing.js';

const now = Date.parse('2026-12-22T10:00:00Z');
const rec = (notes: string, at = '2026-12-22T09:00:00Z', status = 'open') => ({ kind: 'investigation', notes, status, createdAt: at });
const lab = (id: string, name: string, pricePaise: number | null, more = {}) => ({ id, name, aliases: [] as string[], billedHere: true, active: true, pricePaise, ...more });
const p = { tests: [lab('1', 'CBC', 35000), lab('2', 'HbA1c', 60000), lab('3', 'TSH', null), lab('4', 'ANA', null, { billedHere: false }), lab('5', 'Serum ferritin', 40000, { aliases: ['Ferritin'] })], charges: [] as any[], now };
const bill = (name: string, at: string, status = 'due') => ({ description: `Test: ${name}`, status, createdAt: at });

test('priced is ready, unpriced and unlisted block with their reason, cancelled orders are ignored', () => {
  const all = orderedTests([rec('cbc'), rec('TSH'), rec('Serum zinc'), rec('LFT', undefined, 'cancelled')], p);
  assert.deepEqual(all.map((s) => s.status), ['ready', 'unpriced', 'unlisted']);
  assert.equal(all[0].paise, 35000);
  assert.equal(blockedTests(all)!.text, '2 of 3 tests cannot be billed: TSH (missing price), Serum zinc (not in the test list)');
  assert.equal(blockedTests(all)!.none, false);
  assert.equal(blockedTests(orderedTests([rec('TSH')], p))!.text, '1 of 1 test missing price: TSH');
  assert.equal(blockedTests(orderedTests([rec('TSH')], p))!.none, true);
});

test('another name is the same test; capitals and spaces do not matter; an outside test blocks nothing', () => {
  assert.equal(testState('ferritin', undefined, p).key, 'Serum ferritin');
  assert.equal(testState('serum   FERRITIN', undefined, p).status, 'ready');
  assert.equal(testState('ANA', undefined, p).status, 'outside');
  assert.equal(orderedTests([rec('Ferritin'), rec('Serum ferritin')], p).length, 1);
  assert.equal(testState('Ferritin', undefined, { ...p, charges: [bill('Serum ferritin', '2026-12-20T10:00:00Z')] }).status, 'billed');
});

test('billed: after the order or within 30 days; a repeat months later is offered again', () => {
  const at = (orderedAt: string, charges: any[]) => testState('CBC', { createdAt: orderedAt }, { ...p, charges }).status;
  assert.equal(at('2026-12-22T09:00:00Z', [bill('CBC', '2026-12-22T09:30:00Z')]), 'billed');
  assert.equal(at('2026-09-01T09:00:00Z', [bill('CBC', '2026-09-01T10:00:00Z', 'paid')]), 'billed', 'an old order that was paid stays paid');
  assert.equal(at('2026-12-22T09:00:00Z', [bill('CBC', '2026-09-01T10:00:00Z', 'paid')]), 'ready', 'ordered again after three months');
  assert.equal(at('2026-12-22T09:00:00Z', [bill('CBC', '2026-12-10T10:00:00Z')]), 'billed', 'the server would refuse');
  assert.equal(at('2026-12-22T09:00:00Z', [bill('CBC', '2026-12-22T09:30:00Z', 'cancelled')]), 'ready');
});

test('a clinic with no test prices, or a person who sees none, gets no warnings', () => {
  for (const tests of [[], p.tests.map((x) => ({ ...x, pricePaise: null }))]) assert.equal(testState('TSH', undefined, { ...p, tests }).status, 'quiet');
});
