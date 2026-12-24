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

/** The small line under "Unavailable" in an hour with no doctor, from the day's working spans [start, end] in minutes (open hours and procedures);
 *  `from` is where the hour starts. A time only when the doctor comes back that day: when they left helps nobody. */
export function awayText(work: [number, number][], from: number): string {
  if (!work.length) return 'All day';
  const next = Math.min(...work.map(([s]) => s).filter((s) => s >= from)); // none left: Infinity
  return next === Infinity ? '' : `Until ${clock(next)} ${mer(next)}`;
}

/** A day's working spans [start, end] in minutes: is someone who does procedures in at that hour? */
export const worksAt = (work: [number, number][], h: number) => work.some(([s, e]) => s < h * 60 + 60 && e > h * 60);
/** The rows of the procedures grid, from each shown day's working spans. An hour with nobody in and nothing booked is no row of its own:
 *  between working hours those become one break line (from-to in minutes); before the first and after the last they go. Nobody in at all: every hour stays. */
export type HourRow = { h: number } | { from: number; to: number };
export function hourRows(hours: number[], days: [number, number][][], busy: (h: number) => boolean): HourRow[] {
  const open = hours.filter((h) => days.some((w) => worksAt(w, h)));
  if (!open.length) return hours.map((h) => ({ h }));
  const all = days.flat(); const kept = hours.filter((h) => open.includes(h) || busy(h));
  const out: HourRow[] = [];
  for (const h of hours) {
    if (h < kept[0] || h > kept[kept.length - 1]) continue;
    const between = h > open[0] && h < open[open.length - 1];
    if (kept.includes(h) || !between) { out.push({ h }); continue; }
    const last = out[out.length - 1];
    if ('from' in last) last.to = h * 60 + 60; // the break runs on
    else out.push({ from: open.includes(last.h) ? Math.max(...all.map(([, e]) => e).filter((e) => e <= h * 60)) : h * 60, to: h * 60 + 60 }); // from when the last one leaves (1:30, not 2)
  }
  for (const [i, r] of out.entries()) { const next = out[i + 1]; if ('from' in r && next && 'h' in next && open.includes(next.h)) r.to = Math.min(...all.map(([s]) => s).filter((s) => s >= r.to)); }
  return out;
}
