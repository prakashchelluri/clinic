/** Pure calendar helpers (no React) so tests can run them. */
const mer = (m: number) => (m >= 720 && m < 1440 ? 'pm' : 'am');
const clock = (m: number) => { const h = Math.floor(m / 60) % 12 || 12; const mm = m % 60; return mm ? `${h}:${String(mm).padStart(2, '0')}` : `${h}`; };
/** An hour row in minutes: "9–10 am", "12–1 pm", "11 am–12 pm" (am/pm shown on both ends when they differ). */
export const spanLabel = (s: number, e: number) => (mer(s) === mer(e) ? `${clock(s)}–${clock(e)} ${mer(e)}` :`${clock(s)} ${mer(s)}–${clock(e)} ${mer(e)}`);

/** Places still bookable in a doctor's day: windows not already over and not shut by a closure, never below zero. This is what the "+" cells show. */
export function freeCount(ws: { endTime: string; free?: number; effectiveCapacity?: number; reductions?: unknown[] }[], isGone: (end: string) => boolean) {
  return ws.reduce((n, w) => n + (isGone(w.endTime) || (w.effectiveCapacity === 0 && w.reductions?.length) ? 0 : Math.max(0, w.free ?? 0)), 0);
}
