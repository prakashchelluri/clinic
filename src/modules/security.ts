import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { and, eq, gte, lt, desc, sql, inArray } from 'drizzle-orm';
import { tenant, appUser, auditLog, patient, clientError } from '../db/schema.js';
import { route } from '../lib/route.js';
import { HttpError } from '../lib/auth.js';
import { securityOf, validIp, ipAllowed, writeAudit, cleanIp, throttleOnce } from '../lib/audit.js';
import { scrub, scrubPage } from '../lib/scrub.js';
import { listen } from '../lib/live.js';

// superadmin counts only on the CUBOTT platform; inside a clinic it is just a name nobody can be given
const platformAdmin = (req: FastifyRequest) => req.ctx.tenantKind === 'platform' && req.ctx.roles.includes('superadmin');
const isOwner = (req: FastifyRequest) => req.ctx.roles.includes('owner') || platformAdmin(req);
const canAudit = (req: FastifyRequest) => req.ctx.roles.some((r) => r === 'owner' || r === 'admin') || platformAdmin(req);
const ROLES = ['owner', 'admin', 'doctor', 'receptionist', 'assistant', 'coordinator', 'pharmacist'];

const Addr = z.object({ label: z.string().trim().min(1).max(60), from: z.string().trim().refine(validIp, 'BAD_IP'), to: z.string().trim().refine(validIp, 'BAD_IP').nullish() });
const SecurityIn = z.object({
  ipLock: z.object({ enabled: z.boolean(), allowed: z.array(Addr).max(50), anywhere: z.array(z.string().uuid()).max(200), ignored: z.array(z.string().max(45)).max(500).default([]) }),
  idleMinutes: z.union([z.literal(0), z.literal(10), z.literal(30), z.literal(60)]),
  phoneRoles: z.array(z.string().max(40)).max(40), listRoles: z.array(z.string().max(40)).max(40),
  away: z.boolean().optional(), // the owner says this computer is not at the clinic (turning the lock on from home)
});

const ProblemIn = z.object({ kind: z.enum(['crash', 'slow']), page: z.string().max(300), message: z.string().max(1000), stack: z.string().max(4000).optional(), ms: z.number().int().min(0).max(600_000).optional() });

export function securityRoutes(app: FastifyInstance) {
  /** One quiet connection per open screen: says only that something was saved (lib/live.ts). Signing in is checked like any request. */
  app.get('/live', (req, reply) => {
    reply.hijack();
    reply.raw.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive', 'x-accel-buffering': 'no' });
    listen(req.ctx.tenantId, reply.raw);
  });
  /** A screen broke or crawled in someone's browser. Kept 30 days, scrubbed again here, the same problem once in ten minutes per person. */
  route(app, 'post', '/client-errors', null, async (req, tx) => {
    req.audited = true;
    const b = ProblemIn.parse(req.body); const t = req.ctx.tenantId; const page = scrubPage(b.page); const message = scrub(b.message).slice(0, 300);
    if (!throttleOnce(`problem|${req.ctx.userId}|${b.kind}|${page}|${message}`, 10 * 60_000)) return { ok: true };
    await tx.delete(clientError).where(and(eq(clientError.tenantId, t), lt(clientError.createdAt, sql`now() - interval '30 days'`)));
    await tx.insert(clientError).values({ tenantId: t, kind: b.kind, page, message, stack: b.stack ? scrub(b.stack).slice(0, 2000) : null, ms: b.ms ?? null, role: req.ctx.role, browser: String(req.headers['user-agent'] ?? '').slice(0, 200) });
    return { ok: true };
  });
  /** The same problem is one line, with how often and when last. */
  route(app, 'get', '/client-errors', null, async (req, tx) => {
    if (!canAudit(req)) throw new HttpError(403, 'FORBIDDEN:owner');
    const rows = await tx.select({ kind: clientError.kind, page: clientError.page, message: clientError.message, times: sql<number>`count(*)::int`, lastAt: sql<string>`max(${clientError.createdAt})`, slowestMs: sql<number | null>`max(${clientError.ms})::int`, roles: sql<string[]>`array_agg(distinct ${clientError.role})` })
      .from(clientError).where(eq(clientError.tenantId, req.ctx.tenantId)).groupBy(clientError.kind, clientError.page, clientError.message).orderBy(sql`max(${clientError.createdAt}) desc`).limit(200);
    return { rows };
  });
  /** Privacy & access: settings, this computer's address, team members, and staff who were stopped from new addresses. Owner only. */
  route(app, 'get', '/security', null, async (req, tx) => {
    if (!isOwner(req)) throw new HttpError(403, 'FORBIDDEN:owner');
    const t = req.ctx.tenantId;
    const ten = await tx.select({ settings: tenant.settings }).from(tenant).where(eq(tenant.id, t)).then((r) => r[0]);
    const sec = securityOf(ten.settings);
    const users = await tx.select({ id: appUser.id, name: appUser.name, roles: appUser.roles, role: appUser.role }).from(appUser).where(and(eq(appUser.tenantId, t), eq(appUser.active, true)));
    // Latest stop per person and address in the last 14 days, unless that address is now allowed or the owner ignored it.
    const stops = await tx.select().from(auditLog).where(and(eq(auditLog.tenantId, t), eq(auditLog.action, 'signin.stopped'), gte(auditLog.at, sql`now() - interval '14 days'`))).orderBy(desc(auditLog.at)).limit(300);
    const seen = new Set<string>(); const stopped: any[] = [];
    for (const s of stops) {
      const key = `${s.userId}|${s.ip}`; if (seen.has(key) || !s.ip) continue; seen.add(key);
      if (ipAllowed(s.ip, sec.ipLock.allowed) || sec.ipLock.ignored.includes(s.ip)) continue;
      stopped.push({ id: s.id, at: s.at, userId: s.userId, name: s.userName, role: s.role, ip: s.ip });
    }
    return { security: sec, myIp: req.ctx.ip, myIpAllowed: ipAllowed(req.ctx.ip!, sec.ipLock.allowed), users: users.map((u) => ({ id: u.id, name: u.name, roles: u.roles?.length ? u.roles : [u.role] })), stopped, roles: ROLES };
  });

  route(app, 'put', '/security', null, async (req, tx) => {
    if (!isOwner(req)) throw new HttpError(403, 'FORBIDDEN:owner');
    const b = SecurityIn.parse(req.body); const t = req.ctx.tenantId;
    // Turning the lock on with no address would stop every member of staff at once.
    if (b.ipLock.enabled && !b.ipLock.allowed.length) throw new HttpError(409, 'ADD_AN_ADDRESS');
    for (const a of b.ipLock.allowed) if (a.to && (!/^\d+\.\d+\.\d+\.\d+$/.test(a.from) || !/^\d+\.\d+\.\d+\.\d+$/.test(a.to))) throw new HttpError(400, 'RANGE_IPV4_ONLY');
    const cur = await tx.select({ settings: tenant.settings }).from(tenant).where(eq(tenant.id, t)).then((r) => r[0]);
    const before = securityOf(cur.settings); req.auditBefore = before;
    const { away, ...rest } = b;
    const next = { ...rest, ipLock: { ...b.ipLock, allowed: b.ipLock.allowed.map((a) => ({ label: a.label, from: cleanIp(a.from), to: a.to ? cleanIp(a.to) : null })) },
      phoneRoles: b.phoneRoles.filter((r) => r !== 'owner'), listRoles: [...new Set(['owner', ...b.listRoles])] };
    // Never lock out the computer making the change. Taking this computer's own address off the list is refused outright (it is a clinic computer);
    // turning the lock on from an address not on the list needs "I am away from the clinic", since staff on this computer would be stopped at once.
    const ip = req.ctx.ip;
    if (ip && next.ipLock.enabled && !ipAllowed(ip, next.ipLock.allowed)) {
      if (ipAllowed(ip, before.ipLock.allowed)) throw new HttpError(409, 'WOULD_LOCK_THIS_COMPUTER', { ip });
      if (!before.ipLock.enabled && !away) throw new HttpError(409, 'THIS_COMPUTER_NOT_LISTED', { ip });
    }
    await tx.update(tenant).set({ settings: sql`${tenant.settings} || ${JSON.stringify({ security: next })}::jsonb` }).where(eq(tenant.id, t));
    return next;
  });

  /** The audit log, newest first. Owner and admin. */
  route(app, 'get', '/audit', null, async (req, tx) => {
    if (!canAudit(req)) throw new HttpError(403, 'FORBIDDEN:audit');
    const q = z.object({ days: z.coerce.number().int().min(1).max(366).default(1), userId: z.string().uuid().optional(), kind: z.enum(['money', 'change', 'cancel', 'view', 'print', 'signin', 'settings']).optional(),
      patientId: z.string().uuid().optional(), unusual: z.coerce.boolean().optional(), before: z.coerce.number().int().optional() }).parse(req.query);
    const t = req.ctx.tenantId;
    const rows = await tx.select({ a: auditLog, patient: patient.fullName, patientNo: patient.patientNo }).from(auditLog).leftJoin(patient, eq(patient.id, auditLog.patientId))
      .where(and(eq(auditLog.tenantId, t), gte(auditLog.at, sql`now() - make_interval(days => ${q.days})`),
        ...(q.userId ? [eq(auditLog.userId, q.userId)] : []), ...(q.kind ? [eq(auditLog.kind, q.kind)] : []), ...(q.patientId ? [eq(auditLog.patientId, q.patientId)] : []),
        ...(q.unusual ? [eq(auditLog.unusual, true)] : []), ...(q.before ? [sql`${auditLog.id} < ${q.before}`] : [])))
      .orderBy(desc(auditLog.id)).limit(200);
    return rows.map((r) => ({ ...r.a, patient: r.patient, patientNo: r.patientNo }));
  });

  /** Things only the browser knows about: a list printed or downloaded. Recorded for everyone; lists are refused for roles the owner has not allowed. */
  route(app, 'post', '/audit/event', null, async (req, tx) => {
    const b = z.object({ kind: z.literal('print'), what: z.string().trim().min(2).max(120), count: z.number().int().min(0).max(100000).optional() }).parse(req.body);
    if (!req.privacy?.canExport) throw new HttpError(403, 'LISTS_OWNER_ONLY');
    req.audited = true;
    await writeAudit(tx, req.ctx, { kind: 'print', action: 'list.exported', summary: `${b.what}${b.count !== undefined ? ` · ${b.count} patients` : ''}`, unusual: true });
    return { ok: true };
  });

  /** "Seen by" on a patient's record: who touched it, most recent first. Owner and admin. */
  route(app, 'get', '/patients/:id/seen-by', null, async (req, tx) => {
    if (!canAudit(req)) throw new HttpError(403, 'FORBIDDEN:audit');
    const id = z.string().uuid().parse((req.params as any).id);
    const rows = await tx.select({ userId: auditLog.userId, name: auditLog.userName, role: auditLog.role, at: sql<string>`max(${auditLog.at})`, unusual: sql<boolean>`bool_or(${auditLog.unusual})`, what: sql<string>`(array_agg(${auditLog.summary} order by ${auditLog.at} desc))[1]` })
      .from(auditLog).where(and(eq(auditLog.tenantId, req.ctx.tenantId), eq(auditLog.patientId, id), inArray(auditLog.kind, ['view', 'change', 'money', 'cancel', 'print'])))
      .groupBy(auditLog.userId, auditLog.userName, auditLog.role).orderBy(sql`max(${auditLog.at}) desc`).limit(20);
    return rows;
  });
}
