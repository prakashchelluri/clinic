import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import cookie from '@fastify/cookie';
import fastifyStatic from '@fastify/static';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { ZodError } from 'zod';
import { eq, and } from 'drizzle-orm';
import { db, withTenant } from './db/index.js';
import { tenant, appUser } from './db/schema.js';
import { type Ctx, permsFor, HttpError } from './lib/auth.js';
import { route } from './lib/route.js';
import { writes } from './lib/writes.js';
import { announce, closeAll } from './lib/live.js';
import { cleanIp, securityOf, privacyFor, ipExempt, ipAllowed, writeAudit, throttleOnce } from './lib/audit.js';
import { securityRoutes } from './modules/security.js';
import { identityRoutes } from './modules/identity.js';
import { patientRoutes } from './modules/patients.js';
import { schedulingRoutes } from './modules/scheduling.js';
import { visitRoutes } from './modules/visits.js';
import { clinicalRoutes } from './modules/clinical.js';
import { billingRoutes } from './modules/billing.js';
import { sampleRoutes } from './modules/sample.js';
import { documentRoutes } from './modules/documents.js';
import { templateRoutes } from './modules/templates.js';
import { padModuleRoutes } from './modules/padModules.js';
import { rxpadRoutes } from './modules/rxpad.js';
import { orderRoutes } from './modules/orders.js';
import { courseRoutes } from './modules/courses.js';
import { followupRoutes } from './modules/followups.js';
import { planRoutes } from './modules/plans.js';
import { planAdminRoutes } from './modules/planAdmin.js';
import { billRoutes } from './modules/bills.js';
import { labTestRoutes } from './modules/labTests.js';
import { invoiceRoutes } from './modules/invoices.js';
import { dayCloseRoutes } from './modules/dayclose.js';
import { reportFileRoutes } from './modules/reportFiles.js';
import { pharmacyRoutes } from './modules/pharmacy.js';
import { stockRoutes } from './modules/stock.js';
import { broadcastRoutes } from './modules/broadcasts.js';
import { adminRoutes } from './modules/admin.js';
import { procedureRoutes } from './modules/procedures.js';
import { platformRoutes } from './modules/platform.js';
import { overviewRoutes } from './modules/overview.js';
import { financeRoutes } from './modules/finance.js';
import { publicRoutes } from './modules/public.js';
import { chatRoutes } from './modules/chats.js';

declare module 'fastify' {
  interface FastifyRequest { ctx: Ctx; perms: string[]; privacy?: ReturnType<typeof privacyFor>; auditBefore?: unknown; audited?: boolean }
}

export async function buildApp() {
  // TRUST_PROXY: set when running behind a proxy (e.g. 1 for one hop) so the real client address is used; never trust a forwarded address otherwise.
  // Meta's webhook check carries the verify token in the address: keep it out of the logs
  const logger = process.env.NODE_ENV !== 'test' && { serializers: { req: (r: any) => ({ method: r.method, url: String(r.url).replace(/(hub[._]verify_token=)[^&]*/g, '$1[hidden]'), host: r.host, remoteAddress: r.ip, remotePort: r.socket?.remotePort }) } };
  const app = Fastify({ logger, bodyLimit: 15 * 1024 * 1024, trustProxy: process.env.TRUST_PROXY ? (/^\d+$/.test(process.env.TRUST_PROXY) ? Number(process.env.TRUST_PROXY) : process.env.TRUST_PROXY === 'true') as any : false });
  // the session cookie is signed with this: a known value would let anyone forge a sign-in, so production refuses to start without one
  if (process.env.NODE_ENV === 'production' && !process.env.COOKIE_SECRET) throw new Error('COOKIE_SECRET is not set');
  await app.register(cookie, { secret: process.env.COOKIE_SECRET ?? 'dev-secret-change-me' });

  app.setErrorHandler((err: any, _req, reply) => {
    if (err instanceof ZodError) return reply.code(400).send({ code: 'VALIDATION', errors: err.issues });
    if (err instanceof HttpError) return reply.code(err.status).send({ code: err.message, ...err.extra });
    // Database details never reach the browser: map the common cases, log the rest.
    const pg = err.cause?.code ?? err.code;
    if (pg === '23505') return reply.code(409).send({ code: 'DUPLICATE' });
    if (pg === '22P02') return reply.code(400).send({ code: 'BAD_ID' });
    if (pg === '23503') return reply.code(409).send({ code: 'IN_USE' });
    if (err.statusCode && err.statusCode < 500) return reply.code(err.statusCode).send({ code: 'BAD_REQUEST', message: err.message });
    app.log.error(err);
    return reply.code(500).send({ code: 'INTERNAL', message: 'Something went wrong on our side. Please try again.' });
  });

  app.addHook('onSend', async (_req, reply) => {
    reply.header('x-content-type-options', 'nosniff'); reply.header('x-frame-options', 'DENY'); reply.header('referrer-policy', 'same-origin');
    reply.header('permissions-policy', 'camera=(self), microphone=(), geolocation=()');
    reply.header('content-security-policy', "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; script-src 'self'; connect-src 'self'; frame-src blob:; frame-ancestors 'none'; base-uri 'self'; form-action 'self'");
    if (process.env.NODE_ENV === 'production') reply.header('strict-transport-security', 'max-age=15552000');
  });

  app.get('/api/health', async () => ({ ok: true }));

  // Auth: signed cookie carries {u: userId, t: tenantId}. The clinic and user rows are kept for a few seconds so every click does not pay
  // two database round trips first (about 2.5 s when the database was far away). Any write empties the cache, so deactivating someone,
  // changing roles or settings, or a new password still counts from the next request.
  const SESSION_TTL_MS = 30_000;
  const sessionCache = new Map<string, { at: number; ten: any; user: any }>();
  let sessionGen = 0;
  const sessionRows = async (t: string, u: string) => {
    const key = `${t}|${u}`; const hit = sessionCache.get(key);
    if (hit && Date.now() - hit.at < SESSION_TTL_MS) return hit;
    const gen = sessionGen;
    const [ten, user] = await Promise.all([
      db.select().from(tenant).where(eq(tenant.id, t)).then((r) => r[0]),
      withTenant(t, u, (tx) => tx.select().from(appUser).where(and(eq(appUser.id, u), eq(appUser.tenantId, t))).then((r) => r[0])),
    ]);
    const row = { at: Date.now(), ten, user };
    if (gen === sessionGen && ten && user) { if (sessionCache.size > 5000) sessionCache.clear(); sessionCache.set(key, row); } // a write landed meanwhile: do not keep what may be stale
    return row;
  };
  // onSend runs after the write's transaction has committed and before the answer leaves, so the next request already sees the change
  app.addHook('onSend', async (req, _reply, payload) => { if (req.method !== 'GET' && req.method !== 'HEAD' && req.url !== '/api/client-errors') { sessionGen++; sessionCache.clear(); writes.n++; if (_reply.statusCode < 400) announce(req.ctx?.tenantId); } return payload; });
  app.addHook('preClose', async () => closeAll()); // open live connections would hold the server up
  app.addHook('preHandler', async (req) => {
    if (!req.url.startsWith('/api/') || req.url.startsWith('/api/auth/login') || req.url.startsWith('/api/public/') || req.url === '/api/health') return;
    const raw = req.cookies.cc_session ? req.unsignCookie(req.cookies.cc_session) : null;
    if (!raw?.valid) throw new HttpError(401, 'UNAUTHENTICATED');
    const { u, t } = JSON.parse(raw.value);
    const { ten, user } = await sessionRows(t, u);
    if (!ten || !user?.active) throw new HttpError(401, 'UNAUTHENTICATED');
    const roles = user.roles?.length ? user.roles : [user.role];
    req.ctx = { tenantId: t, userId: u, role: user.role, roles, name: user.name, practitionerId: user.practitionerId, timezone: ten.timezone, tenantKind: ten.kind, ip: cleanIp(req.ip), mustChangePassword: user.mustChangePassword };
    req.perms = permsFor(roles, ten.settings?.roles);
    const sec = securityOf(ten.settings);
    req.privacy = privacyFor(req.ctx, sec);
    // Work only from the clinic: checked on every request, so a laptop taken home is stopped mid-session.
    if (sec.ipLock.enabled && !ipExempt(req.ctx, sec) && !ipAllowed(req.ctx.ip!, sec.ipLock.allowed) && !req.url.startsWith('/api/auth/logout')) {
      if (throttleOnce(`stop|${u}|${req.ctx.ip}`, 10 * 60_000)) await withTenant(t, u, (tx) => writeAudit(tx, req.ctx, { kind: 'signin', action: 'signin.stopped', summary: `Stopped: not on the clinic's internet (${req.ctx.ip})` }));
      throw new HttpError(403, 'IP_NOT_ALLOWED', { ip: req.ctx.ip });
    }
    // A first or reset password: nothing else works until the person picks their own.
    if (user.mustChangePassword && !/^\/api\/(me|me\/password|auth\/logout)(\?|$)/.test(req.url)) throw new HttpError(403, 'MUST_CHANGE_PASSWORD');
  });

  // Phone numbers are hidden in every answer for roles the owner has not ticked; the server still has them for WhatsApp and calls.
  app.addHook('onSend', async (req, _reply, payload) => {
    if (!req.privacy || req.privacy.seePhones || typeof payload !== 'string' || !req.url.startsWith('/api/') || req.url.startsWith('/api/me')) return payload;
    return payload.replace(/"(phone|toPhone)":"(\d{2})\d{5}(\d{3})"/g, '"$1":"$2••• ••$3"');
  });

  await app.register(async (api) => {
    identityRoutes(api); labTestRoutes(api); securityRoutes(api); patientRoutes(api); schedulingRoutes(api); visitRoutes(api); clinicalRoutes(api); billingRoutes(api); sampleRoutes(api); documentRoutes(api); templateRoutes(api); padModuleRoutes(api); rxpadRoutes(api); orderRoutes(api); courseRoutes(api); billRoutes(api); invoiceRoutes(api); followupRoutes(api); planRoutes(api); planAdminRoutes(api); dayCloseRoutes(api); reportFileRoutes(api); pharmacyRoutes(api); stockRoutes(api); broadcastRoutes(api); adminRoutes(api); procedureRoutes(api); platformRoutes(api); overviewRoutes(api); financeRoutes(api); publicRoutes(api); chatRoutes(api);
  }, { prefix: '/api' });

  // Serve the built PWA (web/dist) with SPA fallback.
  const dist = path.resolve('web/dist');
  if (existsSync(dist)) {
    await app.register(fastifyStatic, { root: dist, setHeaders: (res: any, p: string) => { const v = p.endsWith('.html') ? 'no-cache' : 'public, max-age=31536000, immutable'; if (typeof res.setHeader === 'function') res.setHeader('cache-control', v); else res.header('cache-control', v); } });
    app.setNotFoundHandler((req, reply) => req.url.startsWith('/api/') ? reply.code(404).send({ code: 'NOT_FOUND' }) : reply.header('cache-control', 'no-cache').sendFile('index.html'));
  }
  return app;
}
