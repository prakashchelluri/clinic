import { test } from 'node:test';
import assert from 'node:assert/strict';
import { awayText, freeCount, placeOf, spanLabel } from '../web/src/calFree.js';

const m = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const win = (s: string, e: string, free: number, extra: object = {}) => ({ startTime: s, endTime: e, free, ...extra });

test('free count skips hours already over and closed hours', () => {
  const now = m('13:30');
  const gone = (end: string) => m(end) <= now;
  const ws = [win('10:00', '11:00', 8), win('13:00', '14:00', 3), win('14:00', '15:00', 4), win('15:00', '16:00', 5, { effectiveCapacity: 0, reductions: [{ kind: 'leave' }] }), win('16:00', '17:00', -2)];
  assert.equal(freeCount(ws, gone), 7); // 3 + 4; past 10-11, closed 3-4 and over-full 4-5 add nothing
  assert.equal(freeCount(ws, () => true), 0);
});

test('hour labels cross noon correctly', () => {
  assert.equal(spanLabel(m('09:00'), m('10:00')), '9–10 am');
  assert.equal(spanLabel(m('11:00'), m('12:00')), '11 am–12 pm');
  assert.equal(spanLabel(m('12:00'), m('13:00')), '12–1 pm');
  assert.equal(spanLabel(m('13:30'), m('14:30')), '1:30–2:30 pm');
});

test('an hour: free places, then one extra for staff allowed to add it, then full', () => {
  assert.equal(placeOf(1, true), 'free'); assert.equal(placeOf(0, true), 'extra'); assert.equal(placeOf(0, false), 'full'); assert.equal(placeOf(-1, true), 'full');
  assert.equal(placeOf(1, true, 2), 'extra'); assert.equal(placeOf(0, true, 2), 'full'); // a visit type that takes two places
});

test('an hour with no doctor says what happens next', () => {
  const work: [number, number][] = [[m('10:00'), m('13:00')], [m('16:00'), m('20:00')]];
  assert.equal(awayText(work, m('13:00'), m('12:00')).title, 'Back at 4 pm');
  assert.equal(awayText(work, m('09:00'), m('08:00')).title, 'In from 10 am');
  assert.deepEqual(awayText([[m('10:00'), m('14:00')]], m('16:00'), m('17:00')), { icon: 'finished', title: 'Finished for the day', sub: 'Was in till 2 pm' });
  assert.equal(awayText([[m('10:00'), m('14:00')]], m('16:00'), m('11:00')).title, 'Finishes at 2 pm'); // still here: not "finished"
  assert.equal(awayText([[m('10:00'), m('14:00')]], m('16:00'), -1).title, 'Finishes at 2 pm'); // tomorrow
  assert.equal(awayText([[m('10:00'), m('14:00')], [m('15:00'), m('15:45')]], m('14:00'), m('11:00')).title, 'Back at 3 pm'); // a procedure brings the doctor back
  assert.equal(awayText([], m('10:00'), m('11:00')).title, 'Off today');
  assert.equal(awayText([], m('10:00'), -1).title, 'Day off');
});
