import type { ServerResponse } from 'node:http';

/* Live updates: every open screen holds one quiet connection, and gets a short "something was saved" after any save in its clinic.
 * No data travels here: the screen then asks for its lists the usual way, with the usual permission checks.
 * ponytail: one server process, like writes.ts; a second process needs a shared channel (Postgres LISTEN/NOTIFY). The slow refresh still covers it. */
const open = new Map<string, Set<ServerResponse>>();
const due = new Map<string, NodeJS.Timeout>();
export function listen(tenantId: string, res: ServerResponse) {
  const set = open.get(tenantId) ?? new Set(); set.add(res); open.set(tenantId, set);
  res.write('retry: 5000\n\n: open\n\n');
  const beat = setInterval(() => res.write(': \n\n'), 25_000); beat.unref(); // proxies close a connection that says nothing
  res.on('close', () => { clearInterval(beat); set.delete(res); if (!set.size) open.delete(tenantId); });
}
/** After a save. No tenant (the patient's own link, WhatsApp): every clinic looks again. At most one message a second per clinic. */
export function announce(tenantId: string | undefined) {
  for (const t of tenantId ? [tenantId] : open.keys()) {
    if (!open.has(t) || due.has(t)) continue;
    const timer = setTimeout(() => { due.delete(t); open.get(t)?.forEach((r) => r.write('data: saved\n\n')); }, 1000); timer.unref(); due.set(t, timer);
  }
}
export function closeAll() { open.forEach((s) => s.forEach((r) => r.end())); due.forEach((t) => clearTimeout(t)); due.clear(); }
