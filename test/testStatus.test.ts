// Which ordered tests the desk can collect, which block, and why.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { orderedTests, blockedTests, testState } from '../web/src/testPricing.js';

const now = Date.parse('2026-12-22T10:00:00Z');
const rec = (notes: string, at = '2026-12-22T09:00:00Z', status = 'open') => ({ kind: 'investigation', notes, status, createdAt: at });
const p = { prices: { CBC: 35000, HbA1c: 60000 }, listed: ['CBC', 'HbA1c', 'TSH'], charges: [] as any[], now };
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

test('billed: after the order or within 30 days; a repeat months later is offered again', () => {
  const at = (orderedAt: string, charges: any[]) => testState('CBC', orderedAt, { ...p, charges }).status;
  assert.equal(at('2026-12-22T09:00:00Z', [bill('CBC', '2026-12-22T09:30:00Z')]), 'billed');
  assert.equal(at('2026-09-01T09:00:00Z', [bill('CBC', '2026-09-01T10:00:00Z', 'paid')]), 'billed', 'an old order that was paid stays paid');
  assert.equal(at('2026-12-22T09:00:00Z', [bill('CBC', '2026-09-01T10:00:00Z', 'paid')]), 'ready', 'ordered again after three months');
  assert.equal(at('2026-12-22T09:00:00Z', [bill('CBC', '2026-12-10T10:00:00Z')]), 'billed', 'the server would refuse');
  assert.equal(at('2026-12-22T09:00:00Z', [bill('CBC', '2026-12-22T09:30:00Z', 'cancelled')]), 'ready');
});

test('a clinic with no test prices, or a person who sees none, gets no warnings', () => {
  for (const prices of [{}, undefined]) assert.equal(testState('TSH', undefined, { ...p, prices }).status, 'quiet');
});
