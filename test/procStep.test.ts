import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nextStep } from '../web/src/procStep.js';

const base = { cancelled: false, completed: false, expired: false, priceAgreed: true, sessions: [] as any[], today: '2026-12-22', now: '12:00' };
const s = (sittingNo: number, state: string, day = '2027-01-05', more = {}) => ({ id: `s${sittingNo}`, sittingNo, state, day, endTime: '11:00', ...more });
const step = (o: object) => { const r = nextStep({ ...base, ...o }); return [r.kind, r.k]; };

test('next step of a procedure', () => {
  assert.deepEqual(step({ priceAgreed: false }), ['price', 1]);
  assert.deepEqual(step({ priceAgreed: null }), ['book', 1]); // fees hidden: never "price not agreed"
  assert.deepEqual(step({ sessions: [s(1, 'completed', '2026-12-01')] }), ['book', 2]);
  assert.deepEqual(step({ sessions: [s(1, 'missed', '2026-12-20')] }), ['missed', 1]); // not "book 2"
  assert.deepEqual(step({ sessions: [s(1, 'postponed')] }), ['missed', 1]);
  assert.deepEqual(step({ sessions: [s(1, 'confirmed', '2026-12-22')] }), ['missed', 1]); // today, time passed
  assert.deepEqual(step({ sessions: [s(1, 'confirmed', '2026-12-22', { endTime: '13:00' })] }), ['today', 1]);
  assert.deepEqual(step({ sessions: [s(1, 'in_progress', '2026-12-22')], expired: false }), ['inProgress', 1]);
  assert.deepEqual(step({ sessions: [s(1, 'confirmed', '2027-01-05', { approval: 'sent', practitionerId: 'd' })], myId: 'd' }), ['approve', 1]);
  assert.deepEqual(step({ sessions: [s(1, 'confirmed', '2027-01-05', { approval: 'sent', practitionerId: 'd' })] }), ['unconfirmed', 1]);
  assert.deepEqual(step({ sessions: [s(1, 'confirmed', '2027-01-05', { patientConfirmedAt: 'x' })] }), ['booked', 1]);
  assert.deepEqual(step({ completed: true, expired: true }), ['completed', 1]);
});
