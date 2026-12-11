// Read-only procedure availability check used while booking an OP visit.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';

process.env.NODE_ENV = 'test';
process.env.PGLITE_DIR = './data/test-pglite-procavail';
process.env.COOKIE_SECRET = 'test-secret';
rmSync(process.env.PGLITE_DIR, { recursive: true, force: true });

const { migrate, applyRls } = await import('../src/db/index.js');
const { seedIfEmpty } = await import('../src/db/seed.js');
const { buildApp } = await import('../src/app.js');

let app: Awaited<ReturnType<typeof buildApp>>;
const as = async (email: string) => {
  const c = (await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email, password: 'demo1234', tenant: 'sahitya' } })).cookies.find((x) => x.name === 'cc_session')!.value;
  return (method: 'GET' | 'POST' | 'DELETE', url: string, payload?: unknown) => app.inject({ method, url: '/api' + url, cookies: { cc_session: c }, payload: payload as any });
};
const dayAt = (n: number) => { const x = new Date(); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
before(async () => { await migrate(); await applyRls(); await seedIfEmpty(); app = await buildApp(); });
after(async () => { await app.close(); });

test('availability: free hours, a full day points to the next free days, other roles refused', async () => {
  const desk = await as('reception@demo.clinic'); const owner = await as('owner@demo.clinic'); const pharm = await as('pharmacy@demo.clinic');
  const cfg = (await owner('GET', '/config')).json();
  const peel = cfg.procedures.find((x: any) => x.name === 'Chemical peel');
  const day = dayAt(5);
  const open = await desk('GET', `/procedure-availability?day=${day}&procedureId=${peel.id}`);
  assert.equal(open.statusCode, 200, open.body);
  assert.ok(open.json().free.length > 0 && open.json().next.length === 0, 'an open day lists free hours');

  // block every room that can do it, all day: the day is full and the next free days come back
  const rooms = cfg.rooms.filter((r: any) => !peel.requiredCapability || r.capabilities.includes(peel.requiredCapability));
  for (const r of rooms) assert.equal((await desk('POST', '/calendar/blocks', { roomId: r.id, day, startTime: '08:00', endTime: '21:00', kind: 'other', purpose: 'Closed' })).statusCode, 200);
  const full = (await desk('GET', `/procedure-availability?day=${day}&procedureId=${peel.id}`)).json();
  assert.equal(full.free.length, 0);
  assert.equal(full.next.length, 3);
  assert.ok(full.next.every((n: any) => n.day > day && n.startTime));

  assert.equal((await pharm('GET', `/procedure-availability?day=${day}&procedureId=${peel.id}`)).statusCode, 403);
});
