import { test } from 'node:test';
import assert from 'node:assert/strict';
import { awayText, freeCount, hourRows, placeOf, spanLabel } from '../web/src/calFree.js';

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

test('an hour with no doctor: a time only when the doctor comes back that day', () => {
  const work: [number, number][] = [[m('10:00'), m('13:00')], [m('16:00'), m('20:00')]];
  assert.equal(awayText(work, m('13:00')), 'Until 4 pm');
  assert.equal(awayText(work, m('09:00')), 'Until 10 am');
  assert.equal(awayText([[m('10:00'), m('14:00')]], m('16:00')), ''); // the evening after a morning clinic
  assert.equal(awayText([[m('10:00'), m('14:00')], [m('15:00'), m('15:45')]], m('14:00')), 'Until 3 pm'); // a procedure brings the doctor back
  assert.equal(awayText([], m('10:00')), 'All day');
});

test('procedure hours: a break is one line, never free hours', () => {
  const day: [number, number][] = [[m('10:00'), m('13:00')], [m('16:00'), m('18:00')]]; const hrs = [9, 10, 11, 12, 13, 14, 15, 16, 17, 18];
  const h = (...xs: number[]) => xs.map((x) => ({ h: x })); const none = () => false;
  assert.deepEqual(hourRows(hrs, [day], none), [...h(10, 11, 12), { from: m('13:00'), to: m('16:00') }, ...h(16, 17)]); // the closed hours at both ends go
  assert.deepEqual(hourRows(hrs, [day, []], (x) => x === 14), [...h(10, 11, 12), { from: m('13:00'), to: m('14:00') }, { h: 14 }, { from: m('15:00'), to: m('16:00') }, ...h(16, 17)]); // a session booked in the break keeps its hour
  assert.deepEqual(hourRows(hrs, [day, [[m('10:00'), m('18:00')]]], none), h(10, 11, 12, 13, 14, 15, 16, 17)); // someone works through it on another day
  assert.deepEqual(hourRows(hrs, [day], (x) => x === 9), [...h(9, 10, 11, 12), { from: m('13:00'), to: m('16:00') }, ...h(16, 17)]);
  assert.deepEqual(hourRows([12, 13, 14, 15], [[[m('12:00'), m('13:30')], [m('15:30'), m('16:00')]]], none), [...h(12, 13), { from: m('13:30'), to: m('15:30') }, { h: 15 }]);
  assert.deepEqual(hourRows([10, 11], [[]], none), h(10, 11)); // nobody in all day
});
