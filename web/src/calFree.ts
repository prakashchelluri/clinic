/** Pure calendar helpers (no React) so tests can run them. */
const mer = (m: number) => (m >= 720 && m < 1440 ? 'pm' : 'am');
const clock = (m: number) => { const h = Math.floor(m / 60) % 12 || 12; const mm = m % 60; return mm ? `${h}:${String(mm).padStart(2, '0')}` : `${h}`; };
/** An hour row in minutes: "9–10 am", "12–1 pm", "11 am–12 pm" (am/pm shown on both ends when they differ). */
export const spanLabel = (s: number, e: number) => (mer(s) === mer(e) ? `${clock(s)}–${clock(e)} ${mer(e)}` :`${clock(s)} ${mer(s)}–${clock(e)} ${mer(e)}`);

/** Places still bookable in a doctor's day: windows not already over and not shut by a closure, never below zero. This is what the "+" cells show. */
export function freeCount(ws: { endTime: string; free?: number; effectiveCapacity?: number; reductions?: unknown[] }[], isGone: (end: string) => boolean) {
  return ws.reduce((n, w) => n + (isGone(w.endTime) || (w.effectiveCapacity === 0 && w.reductions?.length) ? 0 : Math.max(0, w.free ?? 0)), 0);
}

/** The one rule for an hour, on every screen that books: free places first, then one extra patient (for staff allowed to add one), then full.
 *  The server (takePlace) enforces the same. `places` is how many the visit type takes. */
export type Place = 'free' | 'extra' | 'full';
export const placeOf = (free: number, canExtra: boolean, places = 1): Place => (free >= places ? 'free' : canExtra && free + 1 >= places ? 'extra' : 'full');
/** What an hour says about itself: "6 free", "1 extra left", "Full". */
export const placeText = (p: Place, free: number) => (p === 'free' ? `${free} free` : p === 'extra' ? '1 extra left' : 'Full');

/** What an hour says when its doctor is not there: what happens next, from the day's working spans [start, end] in minutes (open hours and procedures).
 *  `from` is where the hour starts; `now` is minutes into today, -1 for a day still to come, Infinity for one gone. */
export type Away = { icon: 'later' | 'finished' | 'off'; title: string; sub: string };
export function awayText(work: [number, number][], from: number, now: number): Away {
  const at = (m: number) => `${clock(m)} ${mer(m)}`;
  if (!work.length) return { icon: 'off', title: now >= 0 && now !== Infinity ? 'Off today' : 'Day off', sub: 'No booking hours' };
  const next = Math.min(...work.map(([s]) => s).filter((s) => s >= from)); // none left: Infinity
  if (next !== Infinity) return { icon: 'later', title: `${work.some(([s]) => s < from) ? 'Back at' : 'In from'} ${at(next)}`, sub: 'Not in' };
  const end = Math.max(...work.map(([, e]) => e));
  return now >= end ? { icon: 'finished', title: 'Finished for the day', sub: `Was in till ${at(end)}` } : { icon: 'finished', title: `Finishes at ${at(end)}`, sub: 'Not in after that' };
}
