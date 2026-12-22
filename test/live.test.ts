// Live updates tell only the same clinic, only after a save; crash reports are stored without patient details and only the owner reads them.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';

process.env.NODE_ENV = 'test';
process.env.PGLITE_DIR = './data/test-pglite-live';
process.env.COOKIE_SECRET = 'test-secret';
rmSync(process.env.PGLITE_DIR, { recursive: true, force: true });

const { migrate, applyRls } = await import('../src/db/index.js');
const { seedIfEmpty } = await import('../src/db/seed.js');
const { buildApp } = await import('../src/app.js');

let app: Awaited<ReturnType<typeof buildApp>>; let base = '';
const login = async (email: string) => {
  const r = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email, password: 'demo1234', tenant: 'sahitya' } });
  return r.cookies.find((c) => c.name === 'cc_session')!.value;
};
const call = (cookie: string) => (method: 'GET' | 'POST', url: string, payload?: unknown) => app.inject({ method, url: '/api' + url, payload: payload as any, cookies: { cc_session: cookie } }).then((x) => ({ status: x.statusCode, body: x.body ? JSON.parse(x.body) : null }));
before(async () => { await migrate(); await applyRls(); await seedIfEmpty(); app = await buildApp(); base = await app.listen({ port: 0, host: '127.0.0.1' }); });
after(async () => { await app.close(); });

test('a save reaches an open screen; reading and a crash report do not; signed out is refused', async () => {
  assert.equal((await fetch(`${base}/api/live`)).status, 401);
  const cookie = await login('reception@demo.clinic'); const R = call(cookie);
  const stop = new AbortController();
  const res = await fetch(`${base}/api/live`, { headers: { cookie: `cc_session=${cookie}` }, signal: stop.signal });
  assert.match(res.headers.get('content-type')!, /event-stream/);
  let got = ''; const reader = res.body!.getReader(); const dec = new TextDecoder();
  void (async () => { try { for (;;) { const { value, done } = await reader.read(); if (done) return; got += dec.decode(value); } } catch { /* stopped */ } })();
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  await R('GET', '/followups/menu-counts'); await R('POST', '/client-errors', { kind: 'crash', page: '/x', message: 'boom' }); await wait(1300);
  assert.doesNotMatch(got, /data: saved/);
  await R('POST', '/patients', { fullName: 'Live Test', phone: '9848044402' }); await wait(1400);
  assert.match(got, /data: saved/); assert.doesNotMatch(got, /Live Test/, 'no data travels here');
  stop.abort();
});

test('crash reports: patient text removed, repeats held back, only owner and admin read them', async () => {
  const R = call(await login('reception@demo.clinic')); const O = call(await login('owner@demo.clinic'));
  const e = { kind: 'crash', page: '/patients/0b1c2d3e-1111-4222-8333-444455556666', message: 'Bad value "Ravi Kumar" 9876543210', stack: 'at x (a.js:1:2)' };
  assert.equal((await R('POST', '/client-errors', e)).status, 200); await R('POST', '/client-errors', e);
  assert.equal((await R('GET', '/client-errors')).status, 403);
  const row = (await O('GET', '/client-errors')).body.rows.find((r: any) => r.message.startsWith('Bad value'));
  assert.equal(row.times, 1); assert.equal(row.page, '/patients/:id'); assert.doesNotMatch(JSON.stringify(row), /Ravi|98765/);
  assert.equal((await R('POST', '/client-errors', { kind: 'other', page: '/', message: 'x' })).status, 400);
});
