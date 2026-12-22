import { useEffect } from 'react';
import { qc } from './api';

/* The server says "something was saved" and the lists on screen are asked for again at once, in place of asking every 5 seconds.
 * While the connection is down, everything goes back to its own refresh time. */
const LIVE = new Set(['frontdesk', 'calendar', 'calendar-requests', 'bookings', 'psessions', 'orders', 'followups', 'pharmacy', 'stock', 'chats', 'lab-tests', 'admin-lab-tests', 'procedure-plans', 'discount-asks', 'owner-summary']);
let connected = false;
const refresh = () => qc.invalidateQueries({ predicate: (q) => LIVE.has(String(q.queryKey[0])) });
/** refetchInterval for a live list: its own time when there is no live connection, a slow safety check when there is. */
export const pollEvery = (ms: number) => () => (connected ? Math.max(ms, 60_000) : ms);

export function useLive(on: boolean) {
  useEffect(() => {
    if (!on || typeof EventSource === 'undefined') return;
    let es: EventSource | null = null;
    const stop = () => { es?.close(); es = null; connected = false; };
    const start = () => {
      if (es || document.hidden) return;
      es = new EventSource('/api/live');
      es.onopen = () => { connected = true; refresh(); }; // whatever was saved while it was away
      es.onmessage = refresh;
      es.onerror = () => { if (connected) { connected = false; refresh(); } }; // the browser reconnects by itself; meanwhile lists refresh on their own time
    };
    // a hidden tab holds no connection (a browser allows about six to one address)
    const seen = () => (document.hidden ? stop() : start());
    start(); document.addEventListener('visibilitychange', seen);
    return () => { document.removeEventListener('visibilitychange', seen); stop(); };
  }, [on]);
}
