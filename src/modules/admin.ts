import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { and, eq, or, desc, sql } from 'drizzle-orm';
import { tenant, appUser, practitioner, service, feeCategory, medicine, procedureCatalog, room, formDefinition, branch, type FormSchema } from '../db/schema.js';
import { route } from '../lib/route.js';
import { randomBytes } from 'node:crypto';
import { db } from '../db/index.js';
import { putFile, getFile } from '../lib/storage.js';
import { originOf } from '../lib/booking.js';
import { emit, sent } from '../lib/core.js';
import { writeAudit, feeSummary } from '../lib/audit.js';
import jsonLogic from 'json-logic-js';
import { PackagesIn } from '../lib/packages.js';
import { DEFAULT_ROLES, PERMISSIONS, hashPassword, HttpError, can, rolesFor, isKnownPerm, expandPerms, BUILTIN_NAMES } from '../lib/auth.js';
import { validGstin } from '../lib/gstin.js';

const DEFAULT_ROLES_FOR = (k: string) => DEFAULT_ROLES[k] ?? [];
const Name = z.string().trim().min(1).max(100);
const clinicRoles = async (tx: any, tenantId: string) => rolesFor((await tx.select().from(tenant).where(eq(tenant.id, tenantId)).then((r: any) => r[0]))?.settings);

const mm = (max: number) => z.number().int().min(0).max(max);
const margins = z.object({ top: mm(100), bottom: mm(100), left: mm(40), right: mm(40) }).strict();
const head = z.enum(['app', 'image', 'preprinted']);
const line = z.string().trim().max(200);
// money papers: a letterhead or pre-printed sheet only makes sense on A4 or A5
const docIn = (sizes: [string, ...string[]]) => z.object({ size: z.enum(sizes), head, margins,
  show: z.object({ logo: z.boolean(), patient: z.boolean(), signature: z.boolean(), receivedBy: z.boolean(), notTaken: z.boolean() }).strict(),
  footer: line, pharmacyTitle: line, pharmacyFooter: line }).strict().refine((v) => v.head === 'app' || v.size === 'A4' || v.size === 'A5', 'LETTERHEAD_NEEDS_A4_OR_A5');
const PaperIn = z.object({
  rx: z.object({ size: z.enum(['A4', 'A5']), head, margins, show: z.object({ doctor: z.boolean(), signature: z.boolean(), contact: z.boolean(), address: z.boolean() }).strict() }).strict().optional(),
  invoice: docIn(['auto', 'A4', 'A5']).optional(), bill: docIn(['auto', '80mm', '58mm', 'A4', 'A5']).optional(),
}).strict();
const PAPERS = ['rx', 'invoice', 'bill'] as const;

/** Clinic settings: everything the owner changes without a developer. */
export function adminRoutes(app: FastifyInstance) {
  route(app, 'patch', '/admin/clinic', 'config.write', async (req, tx) => {
    const body = z.object({ name: Name.optional(), settings: z.record(z.string(), z.any()).optional() }).parse(req.body);
    // how each paper prints; strict, so the letterhead picture cannot be typed in as an address
    if (body.settings?.print?.paper !== undefined) body.settings.print.paper = PaperIn.parse(body.settings.print.paper);
    if (body.settings?.photos?.areas !== undefined) body.settings.photos.areas = z.array(z.string().trim().min(1).max(40)).min(1).max(40).parse(body.settings.photos.areas);
    if (body.settings?.packages !== undefined) body.settings.packages = PackagesIn.parse(body.settings.packages); // bundles of procedures at one price
    if (body.settings?.calendarTextSize !== undefined) body.settings.calendarTextSize = z.enum(['small', 'normal', 'large']).parse(body.settings.calendarTextSize);
    // off: no junior step. first: the junior screens whoever is waiting, the doctor takes screened patients first. required: the doctor sees only screened patients.
    if (body.settings?.screening !== undefined) body.settings.screening = z.enum(['off', 'first', 'required']).parse(body.settings.screening);
    // vitals: the clinic's own (key v_…) and which vitals are taken, in order
    if (body.settings?.vitalFields !== undefined) body.settings.vitalFields = z.array(z.object({ key: z.string().regex(/^v_[a-z0-9_]{1,24}$/), label: z.string().trim().min(1).max(30), unit: z.string().trim().max(12), type: z.enum(['number', 'text']) })).max(12)
      .refine((xs) => new Set(xs.map((x) => x.key)).size === xs.length, 'DUPLICATE_VITAL').parse(body.settings.vitalFields);
    if (body.settings?.vitals !== undefined) body.settings.vitals = z.array(z.string().regex(/^[a-z][a-z0-9_]{1,30}$/)).max(24).parse(body.settings.vitals);
    if (body.settings?.reports !== undefined) body.settings.reports = z.object({ freeDays: z.number().int().min(0).max(365) }).parse(body.settings.reports);
    // UPI ID for the pharmacy's payment QR (name@bank); empty clears it
    if (body.settings?.upiId !== undefined) body.settings.upiId = z.string().trim().regex(/^([a-zA-Z0-9._-]{2,64}@[a-zA-Z0-9]{2,64})?$/, 'UPI_ID_FORMAT').parse(body.settings.upiId) || null;
    // GSTIN: 15 letters and digits; empty clears it (the clinic then issues a bill of supply, no CGST/SGST)
    if (body.settings?.gstin !== undefined) body.settings.gstin = z.string().trim().toUpperCase().refine((g) => !g || validGstin(g), 'GSTIN_FORMAT').parse(body.settings.gstin ?? '') || null; // format and check character
    // what patients read when their own language is not set
    if (body.settings?.messages?.language !== undefined) body.settings.messages.language = z.enum(['en', 'te', 'hi']).parse(body.settings.messages.language);
    if (body.settings && 'display' in body.settings) throw new HttpError(400, 'DISPLAY_TOKEN_IS_GENERATED');
    // the tests a doctor picks from, and what an expense can be for: short lists of names, no repeats
    const NameList = (max: number, len: number) => z.array(z.string().trim().min(1).max(len)).min(1).max(max).refine((xs) => new Set(xs.map((x) => x.toLowerCase())).size === xs.length, 'DUPLICATE_NAME');
    // lab tests are rows of their own (/admin/lab-tests): a write to the old lists would be silently lost
    if (body.settings && ('labTests' in body.settings || 'labTestPrices' in body.settings)) throw new HttpError(400, 'USE_LAB_TESTS');
    if (body.settings?.expenseCategories !== undefined) body.settings.expenseCategories = NameList(40, 40).parse(body.settings.expenseCategories);
    if (body.settings?.discountCapPct !== undefined) body.settings.discountCapPct = z.number().int().min(0).max(100).parse(body.settings.discountCapPct);
    if (body.settings?.payDueSession !== undefined) body.settings.payDueSession = z.number().int().min(1).max(20).parse(body.settings.payDueSession);
    if (body.settings?.estimateTerms !== undefined) body.settings.estimateTerms = z.string().trim().max(1000).parse(body.settings.estimateTerms);
    if (body.settings && 'security' in body.settings) throw new HttpError(403, 'FORBIDDEN:owner');
    // roles change only through /admin/roles, which checks that nobody hands out what they do not hold themselves
    if (body.settings && ('roles' in body.settings || 'roleNames' in body.settings)) throw new HttpError(400, 'USE_ROLES_SETTINGS');
    // pictures change only by uploading them (/admin/clinic/logo, /admin/practitioners/:id/signature), never as a typed address
    if (body.settings && ('signatures' in body.settings || 'staffPhotos' in body.settings || (body.settings.print && 'logoUrl' in body.settings.print))) throw new HttpError(400, 'UPLOAD_THE_PICTURE'); // privacy settings change only through /security (owner)
    const cur = await tx.select().from(tenant).where(eq(tenant.id, req.ctx.tenantId)).then((r) => r[0]);
    req.auditBefore = { name: cur.name, settings: Object.fromEntries(Object.keys(body.settings ?? {}).map((k) => [k, (cur.settings as any)?.[k]])) };
    const next = body.settings ? deepMerge(cur.settings, body.settings) : null;
    const [row] = await tx.update(tenant).set({ ...(body.name ? { name: body.name } : {}), ...(next ? { settings: next } : {}) }).where(eq(tenant.id, req.ctx.tenantId)).returning();
    await emit(tx, req.ctx, 'clinic.updated', 'tenant', row.id, body);
    return { id: row.id, name: row.name, settings: row.settings };
  });

  /** The waiting-room display: a link with its own token, made once, shown in Settings. Regenerating it signs the old screen out. */
  route(app, 'get', '/admin/display', 'config.write', async (req, tx) => {
    const cur = await tx.select().from(tenant).where(eq(tenant.id, req.ctx.tenantId)).then((r) => r[0]);
    const regen = (req.query as any).regen === '1';
    let token = (cur.settings as any)?.display?.token as string | undefined;
    if (!token || regen) {
      token = randomBytes(12).toString('base64url');
      await tx.update(tenant).set({ settings: { ...cur.settings, display: { token } } }).where(eq(tenant.id, cur.id));
      await emit(tx, req.ctx, 'display.link_made', 'tenant', cur.id, { regen });
    }
    return { url: `${originOf(req)}/display/${cur.slug}/${token}` };
  });

  // --- users: one person, several roles (owner + doctor is the common case) ---
  const UserIn = z.object({ name: Name, email: z.string().trim().email().max(200), password: z.string().min(8).max(200).optional(), roles: z.array(z.string().min(1)).min(1), practitionerId: z.string().uuid().nullable().optional(), active: z.boolean().optional() });
  route(app, 'post', '/admin/users', 'user.write', async (req, tx) => {
    const body = UserIn.parse(req.body); await checkRoles(tx, req.ctx.tenantId, body.roles);
    if (body.roles.includes('owner') && !req.ctx.roles.includes('owner')) throw new HttpError(403, 'OWNER_ONLY_GRANT');
    await mayAssign(req, tx, body.roles);
    // No password given: the app makes one, shows it once, and the person picks their own at first sign-in.
    const generated = body.password ? null : firstPassword();
    const [row] = await tx.insert(appUser).values({ tenantId: req.ctx.tenantId, name: body.name, email: body.email.toLowerCase(), passwordHash: hashPassword(body.password ?? generated!), role: body.roles[0], roles: body.roles, practitionerId: body.practitionerId ?? null, mustChangePassword: !!generated }).returning();
    await emit(tx, req.ctx, 'user.created', 'user', row.id, { roles: body.roles });
    return { ...pub(row), ...(generated ? { firstPassword: generated } : {}) };
  });
  /** Owner or admin resets a staff member's password: a new one is shown once, and they must pick their own at next sign-in. Only an owner resets an owner. */
  route(app, 'post', '/admin/users/:id/reset-password', 'user.write', async (req, tx) => {
    const id = (req.params as any).id;
    const cur = await tx.select().from(appUser).where(and(eq(appUser.id, id), eq(appUser.tenantId, req.ctx.tenantId))).then((r) => r[0]);
    if (!cur) throw new HttpError(404, 'NOT_FOUND');
    if (id === req.ctx.userId) throw new HttpError(400, 'USE_CHANGE_MY_PASSWORD');
    if ((cur.roles?.length ? cur.roles : [cur.role]).includes('owner') && !req.ctx.roles.includes('owner')) throw new HttpError(403, 'OWNER_ONLY_EDIT');
    const pw = firstPassword();
    await tx.update(appUser).set({ passwordHash: hashPassword(pw), mustChangePassword: true }).where(eq(appUser.id, id));
    await writeAudit(tx, req.ctx, { kind: 'settings', action: 'user.password_reset', summary: `Reset the password of ${cur.name}`, entity: 'users', entityId: id }); req.audited = true;
    return { firstPassword: pw };
  });
  route(app, 'patch', '/admin/users/:id', 'user.write', async (req, tx) => {
    const body = sent(UserIn.partial().parse(req.body), req.body); const id = (req.params as any).id; if (body.roles) await checkRoles(tx, req.ctx.tenantId, body.roles);
    if (id === req.ctx.userId && body.active === false) throw new HttpError(400, 'CANNOT_DEACTIVATE_SELF');
    const cur = await tx.select().from(appUser).where(and(eq(appUser.id, id), eq(appUser.tenantId, req.ctx.tenantId))).then((r) => r[0]);
    if (!cur) throw new HttpError(404, 'NOT_FOUND');
    // The owner role: only an owner hands it out or takes it away, only an owner changes an owner's sign-in, and the clinic always keeps one active owner.
    const iAmOwner = req.ctx.roles.includes('owner'); const wasOwner = (cur.roles?.length ? cur.roles : [cur.role]).includes('owner'); const staysOwner = (body.roles ?? (cur.roles?.length ? cur.roles : [cur.role])).includes('owner');
    if (wasOwner !== staysOwner && !iAmOwner) throw new HttpError(403, 'OWNER_ONLY_GRANT');
    if (body.roles) { const had = cur.roles?.length ? cur.roles : [cur.role]; await mayAssign(req, tx, body.roles.filter((k) => !had.includes(k))); } // roles they already had stay as they are
    if (wasOwner && !iAmOwner && ((body.email !== undefined && body.email.toLowerCase() !== cur.email) || body.password || (body.active !== undefined && body.active !== cur.active))) throw new HttpError(403, 'OWNER_ONLY_EDIT');
    if (wasOwner && cur.active && (!staysOwner || body.active === false)) {
      const others = await tx.select({ id: appUser.id }).from(appUser).where(and(eq(appUser.tenantId, req.ctx.tenantId), eq(appUser.active, true), sql`${appUser.id} <> ${id}`, sql`'owner' = any(${appUser.roles})`)).limit(1);
      if (!others.length) throw new HttpError(409, 'LAST_OWNER');
    }
    const set: any = { ...body }; delete set.password; if (body.password) set.passwordHash = hashPassword(body.password); if (body.email) set.email = body.email.toLowerCase(); if (body.roles) set.role = body.roles[0];
    const [row] = await tx.update(appUser).set(set).where(and(eq(appUser.id, id), eq(appUser.tenantId, req.ctx.tenantId))).returning();
    if (!row) throw new HttpError(404, 'NOT_FOUND');
    await emit(tx, req.ctx, 'user.updated', 'user', row.id, { ...body, password: body.password ? '***' : undefined });
    return pub(row);
  });

  // --- roles: each clinic decides what every role can do, and can add its own ---
  async function checkRoles(tx: any, tenantId: string, keys: string[]) {
    const known = new Set((await clinicRoles(tx, tenantId)).map((r) => r.key));
    for (const k of keys) if (!known.has(k) || k === 'superadmin') throw new HttpError(400, 'UNKNOWN_ROLE', { role: k }); // superadmin is the platform's, never a clinic role
  }
  /** Giving someone a role is handing out its permissions: only roles whose every permission you hold yourself (so nobody, themselves included, is lifted above you). */
  async function mayAssign(req: any, tx: any, keys: string[]) {
    const all = await clinicRoles(tx, req.ctx.tenantId);
    for (const k of keys) { const r = all.find((x) => x.key === k); if (r) mayGrant(req, r.perms); }
  }
  route(app, 'get', '/admin/permissions', 'user.read', async () => PERMISSIONS);
  route(app, 'get', '/admin/roles', 'user.read', async (req, tx) => {
    const users = await tx.select({ roles: appUser.roles }).from(appUser).where(and(eq(appUser.tenantId, req.ctx.tenantId), eq(appUser.active, true)));
    return (await clinicRoles(tx, req.ctx.tenantId)).map((r) => ({ ...r, users: users.filter((u) => u.roles?.includes(r.key)).length, defaultPerms: r.builtin ? expandPerms(r.key === 'owner' ? ['*'] : DEFAULT_ROLES_FOR(r.key)) : null }));
  });
  const RolePerms = z.array(z.string()).max(100).refine((a) => a.every(isKnownPerm), 'UNKNOWN_PERMISSION');
  /** You can only hand out what you hold yourself, so an admin cannot promote a role (or themselves) beyond their own reach. */
  const mayGrant = (req: any, perms: string[]) => { for (const p of perms) if (!can(req.perms, p)) throw new HttpError(403, 'CANNOT_GRANT', { permission: p }); };
  route(app, 'post', '/admin/roles', 'config.write', async (req, tx) => {
    const body = z.object({ name: Name, perms: RolePerms }).parse(req.body); mayGrant(req, body.perms);
    const cur = await tx.select().from(tenant).where(eq(tenant.id, req.ctx.tenantId)).then((r) => r[0]);
    const base = body.name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'role'; let key = base; let i = 2;
    while (BUILTIN_NAMES[key] || key === 'superadmin' || cur.settings?.roles?.[key]) key = base + '_' + i++;
    await tx.update(tenant).set({ settings: { ...cur.settings, roles: { ...(cur.settings?.roles ?? {}), [key]: body.perms }, roleNames: { ...(cur.settings?.roleNames ?? {}), [key]: body.name } } }).where(eq(tenant.id, cur.id));
    await emit(tx, req.ctx, 'role.created', 'tenant', cur.id, { key, perms: body.perms });
    return { key };
  });
  route(app, 'patch', '/admin/roles/:key', 'config.write', async (req, tx) => {
    const key = (req.params as any).key as string; const body = z.object({ name: Name.optional(), perms: RolePerms.optional() }).parse(req.body);
    if (key === 'owner') throw new HttpError(400, 'OWNER_IS_FIXED');
    const cur = await tx.select().from(tenant).where(eq(tenant.id, req.ctx.tenantId)).then((r) => r[0]);
    if (!(await clinicRoles(tx, cur.id)).some((r) => r.key === key)) throw new HttpError(404, 'NOT_FOUND');
    const roles = { ...(cur.settings?.roles ?? {}) }; const roleNames = { ...(cur.settings?.roleNames ?? {}) };
    if (body.perms) {
      const before = new Set(expandPerms(roles[key] ?? DEFAULT_ROLES_FOR(key))); mayGrant(req, body.perms.filter((p) => !before.has(p)));
      roles[key] = body.perms;
    }
    if (body.name && !BUILTIN_NAMES[key]) roleNames[key] = body.name;
    await tx.update(tenant).set({ settings: { ...cur.settings, roles, roleNames } }).where(eq(tenant.id, cur.id));
    await emit(tx, req.ctx, 'role.updated', 'tenant', cur.id, { key, ...body });
    return { ok: true };
  });
  /** Custom role: delete (only if nobody holds it). Built-in role: reset to the standard permissions. */
  route(app, 'delete', '/admin/roles/:key', 'config.write', async (req, tx) => {
    const key = (req.params as any).key as string; if (key === 'owner') throw new HttpError(400, 'OWNER_IS_FIXED');
    const cur = await tx.select().from(tenant).where(eq(tenant.id, req.ctx.tenantId)).then((r) => r[0]);
    const roles = { ...(cur.settings?.roles ?? {}) }; const roleNames = { ...(cur.settings?.roleNames ?? {}) };
    if (!BUILTIN_NAMES[key]) {
      const held = await tx.select({ roles: appUser.roles }).from(appUser).where(and(eq(appUser.tenantId, cur.id), eq(appUser.active, true)));
      if (held.some((u) => u.roles?.includes(key))) throw new HttpError(409, 'ROLE_IN_USE');
      delete roleNames[key];
    } else { const before = new Set(expandPerms(roles[key] ?? DEFAULT_ROLES_FOR(key))); mayGrant(req, expandPerms(DEFAULT_ROLES_FOR(key)).filter((p) => !before.has(p))); } // a reset gives back the standard permissions: the same rule as granting them
    delete roles[key];
    await tx.update(tenant).set({ settings: { ...cur.settings, roles, roleNames } }).where(eq(tenant.id, cur.id));
    await emit(tx, req.ctx, 'role.removed', 'tenant', cur.id, { key });
    return { ok: true };
  });

  // --- practitioners ---
  const PracIn = z.object({ name: Name, regNo: z.string().optional().nullable(), qualification: z.string().optional().nullable(), specialtyId: z.string().uuid().optional().nullable(), active: z.boolean().optional(), kind: z.enum(['doctor', 'technician']).optional(), skills: z.array(z.string().uuid()).max(200).optional() });
  route(app, 'post', '/admin/practitioners', 'config.write', async (req, tx) => (await tx.insert(practitioner).values({ ...PracIn.parse(req.body), tenantId: req.ctx.tenantId }).returning())[0]);
  route(app, 'patch', '/admin/practitioners/:id', 'config.write', async (req, tx) => upd(tx, practitioner, req, sent(PracIn.partial().parse(req.body), req.body)));

  // --- rooms ---
  const RoomIn = z.object({ name: Name, capabilities: z.array(z.string().min(1)).default([]), branchId: z.string().uuid().optional(), active: z.boolean().optional() });
  route(app, 'post', '/admin/rooms', 'config.write', async (req, tx) => {
    const body = RoomIn.parse(req.body);
    const branchId = body.branchId ?? (await tx.select().from(branch).where(eq(branch.tenantId, req.ctx.tenantId)))[0].id;
    return (await tx.insert(room).values({ ...body, branchId, tenantId: req.ctx.tenantId }).returning())[0];
  });
  route(app, 'patch', '/admin/rooms/:id', 'config.write', async (req, tx) => upd(tx, room, req, sent(RoomIn.partial().parse(req.body), req.body)));

  /** Switched-off doctors, fees, procedures and rooms: /config sends only active ones, so Settings lists these to switch them back on. */
  route(app, 'get', '/admin/inactive', 'config.write', async (req, tx) => {
    const off = (tb: any) => tx.select().from(tb).where(and(eq(tb.tenantId, req.ctx.tenantId), eq(tb.active, false))) as Promise<any[]>;
    return { practitioners: await off(practitioner), feeCategories: await off(feeCategory), procedures: await off(procedureCatalog), rooms: await off(room) };
  });

  // --- fee categories ---
  const FeeIn = z.object({ code: z.string().min(1).max(8).toUpperCase(), name: Name, amountPaise: z.number().int().min(0).max(100000000), taxRateBp: z.number().int().min(0).optional(), priority: z.number().int().min(0).max(99).optional(), affectsCapacity: z.boolean().optional(), eligibility: z.any().optional().nullable(), eligibilityNote: z.string().optional().nullable(), active: z.boolean().optional() });
  route(app, 'post', '/admin/fee-categories', 'config.write', async (req, tx) => { const b = FeeIn.parse(req.body); checkRule(b.eligibility); return (await tx.insert(feeCategory).values({ ...b, tenantId: req.ctx.tenantId }).returning())[0]; });
  route(app, 'patch', '/admin/fee-categories/:id', 'config.write', async (req, tx) => {
    const b = sent(FeeIn.partial().parse(req.body), req.body); checkRule(b.eligibility); const row = await upd(tx, feeCategory, req, b);
    // the audit row names the fee and says old → new in rupees
    await writeAudit(tx, req.ctx, { kind: 'settings', action: 'PATCH /admin/fee-categories/:id', summary: feeSummary(row.name, (req.auditBefore as any)?.amountPaise, b.amountPaise), entity: 'admin', entityId: row.id, before: req.auditBefore, after: b });
    req.audited = true; return row;
  });

  // --- the clinic's logo and each doctor's signature: small pictures printed on prescriptions and bills ---
  // Stored like leaflets and served without a login (a patient's PDF or WhatsApp copy shows them); the file name carries a random part,
  // and a replaced or removed picture stops being served because its address no longer matches the clinic's settings.
  const PIC_EXT: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg' };
  const PicIn = z.object({ mime: z.enum(['image/png', 'image/jpeg']), dataBase64: z.string().min(1) });
  async function savePicture(req: any, name: string, b: z.infer<typeof PicIn>, maxMb = 1) {
    const bytes = Buffer.from(b.dataBase64.replace(/^data:[^;]+;base64,/, ''), 'base64');
    if (bytes.length > maxMb * 1024 * 1024) throw new HttpError(413, 'TOO_LARGE');
    const file = `${name}-${randomBytes(6).toString('hex')}.${PIC_EXT[b.mime]}`;
    await putFile(`${req.ctx.tenantId}/brand/${file}`, bytes, b.mime);
    return `${originOf(req)}/api/public/brand/${req.ctx.tenantId}/${file}`;
  }
  const setSettings = async (tx: any, req: any, fn: (s: any) => any) => {
    const cur = await tx.select().from(tenant).where(eq(tenant.id, req.ctx.tenantId)).for('update').then((r: any[]) => r[0]); // two people saving at once must not undo each other
    const settings = fn(structuredClone(cur.settings ?? {}));
    await tx.update(tenant).set({ settings }).where(eq(tenant.id, cur.id));
    return settings;
  };
  route(app, 'post', '/admin/clinic/logo', 'config.write', async (req, tx) => {
    const url = await savePicture(req, 'logo', PicIn.parse(req.body));
    await setSettings(tx, req, (s) => ({ ...s, print: { ...(s.print ?? {}), logoUrl: url } }));
    return { logoUrl: url };
  });
  route(app, 'delete', '/admin/clinic/logo', 'config.write', async (req, tx) => {
    await setSettings(tx, req, (s) => { const print = { ...(s.print ?? {}) }; delete print.logoUrl; return { ...s, print }; });
    return { logoUrl: null };
  });
  // the clinic's full-page letterheads, one for each kind of paper, printed behind the text
  for (const paper of PAPERS) {
    const setImage = (tx: any, req: any, url: string | null) => setSettings(tx, req, (s) => {
      const cur = { ...(s.print?.paper?.[paper] ?? {}) }; if (url) cur.imageUrl = url; else delete cur.imageUrl;
      return { ...s, print: { ...(s.print ?? {}), paper: { ...(s.print?.paper ?? {}), [paper]: cur } } };
    });
    route(app, 'post', `/admin/clinic/letterhead/${paper}`, 'config.write', async (req, tx) => {
      const url = await savePicture(req, 'letterhead', PicIn.parse(req.body), 3);
      await setImage(tx, req, url);
      return { imageUrl: url };
    });
    route(app, 'delete', `/admin/clinic/letterhead/${paper}`, 'config.write', async (req, tx) => { await setImage(tx, req, null); return { imageUrl: null }; });
  }
  route(app, 'post', '/admin/practitioners/:id/signature', 'config.write', async (req, tx) => {
    const id = (req.params as any).id; const b = PicIn.parse(req.body);
    const p = await tx.select({ id: practitioner.id }).from(practitioner).where(and(eq(practitioner.id, id), eq(practitioner.tenantId, req.ctx.tenantId))).then((r) => r[0]);
    if (!p) throw new HttpError(404, 'NOT_FOUND');
    const url = await savePicture(req, `sig-${id}`, b);
    await setSettings(tx, req, (s) => ({ ...s, signatures: { ...(s.signatures ?? {}), [id]: url } }));
    return { signatureUrl: url };
  });
  route(app, 'delete', '/admin/practitioners/:id/signature', 'config.write', async (req, tx) => {
    const id = (req.params as any).id;
    await setSettings(tx, req, (s) => { const signatures = { ...(s.signatures ?? {}) }; delete signatures[id]; return { ...s, signatures }; });
    return { signatureUrl: null };
  });
  /** A staff member's photo, for the screens inside the app only: unlike the pictures above it needs a sign-in to see. The id is a doctor's (or technician's)
   *  or, for someone who has no calendar, their account's; kept in settings.staffPhotos (settings.photos is the body areas) under the first of the two they have. */
  const personIds = async (tx: any, t: string, id: string): Promise<string[]> => {
    if (!z.string().uuid().safeParse(id).success) throw new HttpError(404, 'NOT_FOUND');
    const u = await tx.select({ id: appUser.id, prac: appUser.practitionerId }).from(appUser).where(and(eq(appUser.tenantId, t), or(eq(appUser.id, id), eq(appUser.practitionerId, id)))).then((r: any[]) => r[0]);
    const p = u ? null : await tx.select({ id: practitioner.id }).from(practitioner).where(and(eq(practitioner.id, id), eq(practitioner.tenantId, t))).then((r: any[]) => r[0]);
    if (!u && !p) throw new HttpError(404, 'NOT_FOUND');
    return u ? [u.prac, u.id].filter(Boolean) : [p.id];
  };
  const whose = (req: any): string => req.params.id ?? req.ctx.userId; // /me/photo has no id: always the person signed in
  const setPhoto = async (tx: any, req: any, url: string | null) => {
    const ids = await personIds(tx, req.ctx.tenantId, whose(req));
    await setSettings(tx, req, (s) => { const staffPhotos = { ...(s.staffPhotos ?? {}) }; ids.forEach((i) => delete staffPhotos[i]); if (url) staffPhotos[ids[0]] = url; return { ...s, staffPhotos }; });
    return { photoUrl: url };
  };
  for (const [base, perm] of [['/admin/people/:id', 'config.write'], ['/me', null]] as const) {
  route(app, 'post', `${base}/photo`, perm, async (req, tx) => {
    const b = PicIn.parse(req.body); await personIds(tx, req.ctx.tenantId, whose(req));
    const bytes = Buffer.from(b.dataBase64.replace(/^data:[^;]+;base64,/, ''), 'base64');
    if (bytes.length > 1024 * 1024) throw new HttpError(413, 'TOO_LARGE');
    const file = `${randomBytes(12).toString('hex')}.${PIC_EXT[b.mime]}`;
    await putFile(`${req.ctx.tenantId}/people/${file}`, bytes, b.mime);
    return setPhoto(tx, req, `/api/people/photo/${file}`);
  });
  route(app, 'delete', `${base}/photo`, perm, (req, tx) => setPhoto(tx, req, null));
  }
  app.get('/people/photo/:file', async (req, reply) => {
    const { file } = req.params as any;
    if (!/^[0-9a-f]{24}\.(png|jpg)$/.test(file)) throw new HttpError(404, 'NOT_FOUND');
    const ten = await db.select({ settings: tenant.settings }).from(tenant).where(eq(tenant.id, req.ctx.tenantId)).then((r) => r[0]);
    if (!Object.values((ten?.settings as any)?.staffPhotos ?? {}).includes(`/api/people/photo/${file}`)) throw new HttpError(404, 'NOT_FOUND');
    const bytes = await getFile(`${req.ctx.tenantId}/people/${file}`);
    if (!bytes) throw new HttpError(404, 'FILE_MISSING');
    return reply.type(file.endsWith('.png') ? 'image/png' : 'image/jpeg').header('cache-control', 'private, max-age=86400').send(bytes);
  });

  app.get('/public/brand/:tenant/:file', async (req, reply) => {
    const { tenant: tid, file } = req.params as any;
    if (!/^[0-9a-f-]{36}$/.test(tid) || !/^(logo|letterhead|sig-[0-9a-f-]{36})-[0-9a-f]{12}\.(png|jpg)$/.test(file)) throw new HttpError(404, 'NOT_FOUND');
    const ten = await db.select({ settings: tenant.settings }).from(tenant).where(eq(tenant.id, tid)).then((r) => r[0]);
    const s: any = ten?.settings ?? {}; const live = [s.print?.logoUrl, ...Object.values(s.print?.paper ?? {}).map((x: any) => x?.imageUrl), ...Object.values(s.signatures ?? {})].filter(Boolean) as string[];
    if (!live.some((u) => u.endsWith(`/${tid}/${file}`))) throw new HttpError(404, 'NOT_FOUND');
    const bytes = await getFile(`${tid}/brand/${file}`);
    if (!bytes) throw new HttpError(404, 'FILE_MISSING');
    return reply.type(file.endsWith('.png') ? 'image/png' : 'image/jpeg').header('cache-control', 'public, max-age=86400').send(bytes);
  });

  // --- consultation types: the fee charged at check-in and the visit type booked on the calendar, kept as one ---
  // The fee is the record; its visit type (service.fee_category_id) follows its name, fee and active, and holds the booking side.
  const BookIn = z.object({ bookable: z.boolean(), places: z.number().int().min(1).max(10).optional(), color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
    practitionerIds: z.array(z.string().uuid()).max(50).optional(), description: z.string().trim().max(300).optional().nullable() });
  const linkedService = (tx: any, t: string, feeId: string) => tx.select().from(service).where(and(eq(service.tenantId, t), eq(service.feeCategoryId, feeId))).orderBy(desc(service.active), service.sortOrder).then((r: any[]) => r[0] ?? null);
  async function syncBooking(tx: any, t: string, fee: any, b: z.infer<typeof BookIn> | undefined) {
    const cur = await linkedService(tx, t, fee.id);
    const bookable = b ? b.bookable : !!cur?.active;
    if (!cur && !bookable) return null;
    const set: any = { name: fee.name, pricePaise: fee.amountPaise, feeCategoryId: fee.id, active: bookable && fee.active !== false,
      ...(b?.places !== undefined ? { places: b.places } : {}), ...(b?.color ? { color: b.color } : {}), ...(b?.practitionerIds ? { practitionerIds: b.practitionerIds } : {}), ...(b && b.description !== undefined ? { description: b.description || null } : {}) };
    if (cur) return (await tx.update(service).set(set).where(eq(service.id, cur.id)).returning())[0];
    const n = await tx.select({ n: sql<number>`count(*)::int` }).from(service).where(eq(service.tenantId, t)).then((r: any[]) => r[0].n);
    return (await tx.insert(service).values({ ...set, tenantId: t, sortOrder: n, minutes: 60 }).returning())[0];
  }
  route(app, 'get', '/admin/consult-types', 'config.write', async (req, tx) => {
    const t = req.ctx.tenantId;
    const [fees, svcs] = await Promise.all([tx.select().from(feeCategory).where(eq(feeCategory.tenantId, t)).orderBy(feeCategory.code), tx.select().from(service).where(eq(service.tenantId, t)).orderBy(desc(service.active), service.sortOrder, service.name)]);
    // visit types not tied to any fee (made before the merge, "decide at check-in"): listed so the owner can tie each to one
    return { types: fees.map((f) => ({ ...f, booking: svcs.find((s) => s.feeCategoryId === f.id) ?? null })), unlinked: svcs.filter((s) => s.active && !fees.some((f) => f.id === s.feeCategoryId)) };
  });
  route(app, 'post', '/admin/consult-types', 'config.write', async (req, tx) => {
    const body = z.object({ fee: FeeIn, booking: BookIn.optional() }).parse(req.body); checkRule(body.fee.eligibility); const t = req.ctx.tenantId;
    if ((await tx.select({ id: feeCategory.id }).from(feeCategory).where(and(eq(feeCategory.tenantId, t), eq(feeCategory.code, body.fee.code))).limit(1)).length) throw new HttpError(409, 'DUPLICATE_CODE');
    const [fee] = await tx.insert(feeCategory).values({ ...body.fee, tenantId: t }).returning();
    return { ...fee, booking: await syncBooking(tx, t, fee, body.booking) };
  });
  route(app, 'patch', '/admin/consult-types/:id', 'config.write', async (req, tx) => {
    const body = z.object({ fee: FeeIn.omit({ code: true }).partial().default({}), booking: BookIn.optional() }).parse(req.body);
    const b = sent(body.fee, (req.body as any)?.fee); checkRule(b.eligibility);
    // only the booking side changed: nothing to write on the fee itself
    const fee = Object.keys(b).length ? await upd(tx, feeCategory, req, b) : await tx.select().from(feeCategory).where(and(eq(feeCategory.id, (req.params as any).id), eq(feeCategory.tenantId, req.ctx.tenantId))).then((r) => r[0]);
    if (!fee) throw new HttpError(404, 'NOT_FOUND');
    const booking = await syncBooking(tx, req.ctx.tenantId, fee, body.booking);
    await writeAudit(tx, req.ctx, { kind: 'settings', action: 'PATCH /admin/consult-types/:id', summary: feeSummary(fee.name, (req.auditBefore as any)?.amountPaise, b.amountPaise), entity: 'admin', entityId: fee.id, before: req.auditBefore, after: req.body as any });
    req.audited = true; return { ...fee, booking };
  });

  // --- medicines: kept in Inventory (stock.write) or by whoever runs Settings (config.write) ---
  const stockOrConfig = (req: any): undefined => { if (!can(req.perms, 'stock.write') && !can(req.perms, 'config.write')) throw new HttpError(403, 'FORBIDDEN:stock.write'); return undefined; };
  const DosingIn = z.object({ mg: z.number().positive().max(100000), per: z.number().positive().max(1000).optional(), mgPerKg: z.number().positive().max(1000), basis: z.enum(['dose', 'day']), maxMg: z.number().positive().max(100000).optional() });
  const MedIn = z.object({ name: Name, form: z.string().optional().nullable(), packSize: z.number().int().min(1).max(1000).optional(), reorderLevel: z.number().int().min(0).max(100000).optional(), strength: z.string().optional().nullable(), scheduleClass: z.string().optional().nullable(), mrpPaise: z.number().int().min(0).max(100000000).optional(), gstBp: z.number().int().min(0).max(2800).optional(), hsn: z.string().max(10).optional().nullable(), leafletUrl: z.string().trim().url().max(500).optional().nullable(), active: z.boolean().optional(), reason: z.string().trim().max(200).optional(), generic: z.string().trim().max(120).optional().nullable(), allergyClass: z.string().trim().max(60).optional().nullable(), noAllergyGroup: z.boolean().optional(), barcode: z.string().trim().max(64).nullable().optional().transform((v) => (v === undefined ? undefined : v || null)), defaults: z.object({ dose: z.string().optional(), route: z.string().optional(), frequency: z.string().optional(), durationDays: z.number().int().optional(), instructions: z.string().optional(), bottleMl: z.number().positive().max(5000).optional(), dosing: DosingIn.optional().nullable() }).optional().nullable() });
  /** The allergy check needs to know what is in it: a generic, a drug group, or a person saying there is no drug to check. */
  const needsGeneric = (m: { generic?: string | null; allergyClass?: string | null; noAllergyGroup?: boolean | null }) => { if (!m.generic?.trim() && !m.allergyClass?.trim() && !m.noAllergyGroup) throw new HttpError(400, 'NEEDS_GENERIC'); };
  const freeBarcode = async (tx: any, t: string, barcode: string | null | undefined, self?: string) => {
    if (!barcode) return;
    const other = (await tx.select({ id: medicine.id, name: medicine.name }).from(medicine).where(and(eq(medicine.tenantId, t), eq(medicine.barcode, barcode)))).find((m: any) => m.id !== self);
    if (other) throw new HttpError(409, 'DUPLICATE_BARCODE', { name: other.name });
  };
  route(app, 'post', '/admin/medicines', null, async (req, tx) => { stockOrConfig(req);
    const b = MedIn.parse(req.body);
    const dup = await tx.select({ id: medicine.id }).from(medicine).where(and(eq(medicine.tenantId, req.ctx.tenantId), sql`lower(${medicine.name}) = ${b.name.toLowerCase()}`, sql`coalesce(${medicine.strength},'') = ${b.strength ?? ''}`)).limit(1);
    if (dup.length) throw new HttpError(409, 'DUPLICATE', { what: 'medicine' });
    needsGeneric(b); await freeBarcode(tx, req.ctx.tenantId, b.barcode);
    return (await tx.insert(medicine).values({ ...b, tenantId: req.ctx.tenantId }).returning())[0];
  });
  // the doctor sets the dosing from the pad, without the right to change stock or prices
  route(app, 'patch', '/medicines/:id/dosing', 'encounter.complete', async (req, tx) => {
    const b = z.object({ dosing: DosingIn.nullable(), bottleMl: z.number().positive().max(5000).nullable().optional() }).parse(req.body);
    const at = and(eq(medicine.id, (req.params as any).id), eq(medicine.tenantId, req.ctx.tenantId));
    const [m] = await tx.select({ defaults: medicine.defaults }).from(medicine).where(at);
    if (!m) throw new HttpError(404, 'NOT_FOUND');
    const defaults: any = { ...(m.defaults ?? {}), dosing: b.dosing ?? undefined, ...(b.bottleMl !== undefined ? { bottleMl: b.bottleMl ?? undefined } : {}) };
    return (await tx.update(medicine).set({ defaults }).where(at).returning())[0];
  });
  /** Once prescribed, sold or stocked, a medicine stays what it is: another strength or form is a new medicine. */
  const medicineUsed = async (tx: any, t: string, id: string) => {
    const r: any = await tx.execute(sql`select exists(select 1 from prescription_item where tenant_id = ${t} and medicine_id = ${id})
      or exists(select 1 from stock_batch where tenant_id = ${t} and medicine_id = ${id})
      or exists(select 1 from pharmacy_sale s, jsonb_array_elements(s.items) i where s.tenant_id = ${t} and i->>'medicineId' = ${id}) as used`);
    return !!(r.rows ?? r)[0].used;
  };
  route(app, 'patch', '/admin/medicines/:id', null, async (req, tx) => { stockOrConfig(req);
    const { reason, ...set } = sent(MedIn.partial().parse(req.body), req.body);
    const t = req.ctx.tenantId; const id = (req.params as any).id;
    const cur = await tx.select().from(medicine).where(and(eq(medicine.id, id), eq(medicine.tenantId, t))).then((r) => r[0]);
    // asked only when what the check reads is being changed: an old record with a gap can still be repriced or marked inactive
    const changed = (k: 'name' | 'generic' | 'allergyClass' | 'noAllergyGroup') => set[k] !== undefined && String(set[k] || '').trim().toLowerCase() !== String((cur as any)?.[k] || '').trim().toLowerCase();
    if (cur && (['name', 'generic', 'allergyClass', 'noAllergyGroup'] as const).some(changed)) needsGeneric({ ...cur, ...set });
    if (cur && set.barcode !== cur.barcode) await freeBarcode(tx, t, set.barcode, id);
    if (cur && await medicineUsed(tx, t, id)) {
      const n = (x: string | null | undefined) => (x ?? '').trim().toLowerCase();
      // strength is often part of the name ("Doxycycline 100 mg"): a changed number or unit there is a strength change
      const dose = (x: string) => (x.toLowerCase().match(/\d+(\.\d+)?\s*(mcg|mg|g|ml|iu|%)?/g) ?? []).join('|').replace(/\s/g, '');
      if ((set.strength !== undefined && n(set.strength) !== n(cur.strength)) || (set.form !== undefined && n(set.form) !== n(cur.form)) || (set.name !== undefined && dose(set.name) !== dose(cur.name))) throw new HttpError(409, 'NEW_MEDICINE_NEEDED');
      // allergy checks use these, so a wrong one must be fixable, with why. Old prescriptions keep their copy.
      const fixed = (['generic', 'allergyClass'] as const).some((k) => set[k] !== undefined && !!n(cur[k]) && n(set[k]) !== n(cur[k]));
      if (fixed && (reason ?? '').length < 3) throw new HttpError(400, 'REASON_REQUIRED');
    }
    return upd(tx, medicine, req, set);
  });
  /** The "how to use" leaflet: a PDF or picture the patient gets on WhatsApp with the prescription. Stored like a document; served to the patient without a login. */
  const LEAFLET_EXT: Record<string, string> = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png' };
  route(app, 'post', '/admin/medicines/:id/leaflet', null, async (req, tx) => { stockOrConfig(req);
    const b = z.object({ mime: z.enum(['application/pdf', 'image/jpeg', 'image/png']), dataBase64: z.string().min(1) }).parse(req.body);
    const id = (req.params as any).id; const t = req.ctx.tenantId;
    const m = await tx.select({ id: medicine.id }).from(medicine).where(and(eq(medicine.id, id), eq(medicine.tenantId, t))).then((r) => r[0]);
    if (!m) throw new HttpError(404, 'NOT_FOUND');
    const bytes = Buffer.from(b.dataBase64.replace(/^data:[^;]+;base64,/, ''), 'base64');
    if (bytes.length > 5 * 1024 * 1024) throw new HttpError(413, 'TOO_LARGE');
    const ext = LEAFLET_EXT[b.mime];
    await putFile(`${t}/leaflets/${id}.${ext}`, bytes, b.mime);
    const leafletUrl = `${originOf(req)}/api/public/leaflet/${id}.${ext}`;
    const [row] = await tx.update(medicine).set({ leafletUrl }).where(eq(medicine.id, id)).returning();
    await emit(tx, req.ctx, 'medicine.leaflet_uploaded', 'medicine', id, { mime: b.mime, sizeBytes: bytes.length });
    return row;
  });
  app.get('/public/leaflet/:file', async (req, reply) => {
    const m = String((req.params as any).file).match(/^([0-9a-f-]{36})\.(pdf|jpg|png)$/);
    if (!m) throw new HttpError(404, 'NOT_FOUND');
    const med = await db.select({ tenantId: medicine.tenantId, name: medicine.name, leafletUrl: medicine.leafletUrl }).from(medicine).where(eq(medicine.id, m[1])).then((r) => r[0]);
    if (!med?.leafletUrl?.endsWith(`/${m[0]}`)) throw new HttpError(404, 'NOT_FOUND'); // a replaced or removed leaflet stops being served
    const file = await getFile(`${med.tenantId}/leaflets/${m[0]}`);
    if (!file) throw new HttpError(404, 'FILE_MISSING');
    const mime = m[2] === 'pdf' ? 'application/pdf' : m[2] === 'jpg' ? 'image/jpeg' : 'image/png';
    return reply.type(mime).header('cache-control', 'public, max-age=86400').header('content-disposition', `inline; filename="${med.name.replace(/[^\w. -]/g, '_')}.${m[2]}"`).send(file);
  });
  route(app, 'delete', '/admin/medicines/:id', null, async (req, tx) => { stockOrConfig(req); await tx.delete(medicine).where(and(eq(medicine.id, (req.params as any).id), eq(medicine.tenantId, req.ctx.tenantId))); return { ok: true }; });

  // --- procedures ---
  const ProcIn = z.object({ name: Name, typicalMinutes: z.number().int().min(5).optional(), bufferMinutes: z.number().int().min(0).optional(), requiresMainDoctor: z.boolean().optional(), requiresReview: z.boolean().optional(), requiredCapability: z.string().optional().nullable(), pricePaise: z.number().int().min(0).optional().nullable(), taxRateBp: z.number().int().min(0).optional(), typicalSittings: z.number().int().min(1).optional(), specialtyId: z.string().uuid().optional().nullable(), active: z.boolean().optional() });
  // a procedure with its sessions: each session's name, minutes, gap and note; the session count and first duration follow them.
  // Upfront: the total for all sessions, its share per session is kept as the session price (for a session added later).
  const More = z.object({ sessions: z.array(z.object({ name: z.string().trim().min(1).max(40), minutes: z.number().int().min(5).max(600), gapDays: z.number().int().min(0).max(365), note: z.string().trim().max(200).optional(), doctorMinutes: z.number().int().min(0).max(600).optional() })).min(1).max(60).optional(),
    performer: z.enum(['doctor', 'technician']).optional(),
    pricing: z.enum(['upfront', 'per_session']).optional(), totalPaise: z.number().int().min(0).nullable().optional(), practitionerId: z.string().uuid().nullable().optional(),
    validFor: z.number().int().min(1).max(60).nullable().optional(), validUnit: z.enum(['days', 'months']).nullable().optional(),
    consentText: z.string().trim().max(4000).nullable().optional().transform((v) => v || null), consentMonths: z.number().int().min(1).max(120).nullable().optional() });
  const procBody = (raw: any, partial: boolean) => {
    const b: any = { ...(partial ? ProcIn.partial() : ProcIn).parse(raw), ...More.parse(raw) };
    if (b.sessions) { b.typicalSittings = b.sessions.length; b.typicalMinutes = b.sessions[0].minutes; }
    if (b.pricing === 'upfront') { if (!b.totalPaise) throw new HttpError(400, 'UPFRONT_NEEDS_A_TOTAL'); b.pricePaise = Math.round(b.totalPaise / (b.typicalSittings ?? 1)); }
    if (b.pricing === 'per_session') b.totalPaise = null;
    if (b.validFor && !b.validUnit) b.validUnit = 'months';
    return b;
  };
  route(app, 'post', '/admin/procedures', 'config.write', async (req, tx) => (await tx.insert(procedureCatalog).values({ ...procBody(req.body, false), tenantId: req.ctx.tenantId }).returning())[0]);
  route(app, 'patch', '/admin/procedures/:id', 'config.write', async (req, tx) => {
    const b = procBody(req.body, true); const out: any = sent(b, req.body);
    for (const k of ['typicalSittings', 'typicalMinutes', 'pricePaise', 'totalPaise', 'validUnit']) if (b[k] !== undefined && (req.body as any)?.[k] === undefined) out[k] = b[k]; // what follows from the sessions and the pricing
    return upd(tx, procedureCatalog, req, out);
  });

  // --- visit types (services): what patients book ---
  const ServiceIn = z.object({ name: Name, description: z.string().trim().max(300).optional().nullable(), minutes: z.number().int().min(5).max(480).optional(),
    pricePaise: z.number().int().min(0).max(100000000).optional().nullable(), feeCategoryId: z.string().uuid().optional().nullable(), color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
    bufferMinutes: z.number().int().min(0).max(240).optional(), places: z.number().int().min(1).max(10).optional(), practitionerIds: z.array(z.string().uuid()).max(50).optional(),
    onlineBookable: z.boolean().optional(), sortOrder: z.number().int().min(0).max(1000).optional(), active: z.boolean().optional() });
  route(app, 'get', '/admin/services', 'config.write', async (req, tx) => tx.select().from(service).where(eq(service.tenantId, req.ctx.tenantId)).orderBy(service.sortOrder, service.name));
  route(app, 'post', '/admin/services', 'config.write', async (req, tx) => {
    const b = ServiceIn.parse(req.body);
    const [row] = await tx.insert(service).values({ ...b, tenantId: req.ctx.tenantId }).returning();
    await emit(tx, req.ctx, 'service.created', 'service', row.id, b); return row;
  });
  route(app, 'patch', '/admin/services/:id', 'config.write', async (req, tx) => {
    const b = sent(ServiceIn.partial().parse(req.body), req.body); const row = await upd(tx, service, req, b);
    await emit(tx, req.ctx, 'service.updated', 'service', row.id, b); return row;
  });

  // --- forms: saving creates a new version; completed encounters keep theirs ---
  const Field = z.object({ key: z.string().regex(/^[a-z0-9_]+$/), label: z.string().trim().min(1).max(80), type: z.enum(['text', 'textarea', 'number', 'select', 'multiselect', 'tags', 'diagnoses', 'duration', 'date', 'checkbox', 'chips']), required: z.boolean().optional(), options: z.array(z.string().trim().min(1).max(80)).max(40).optional(), unit: z.string().max(20).optional(), placeholder: z.string().max(120).optional(),
    help: z.string().max(200).optional(), width: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]).optional(), carry: z.boolean().optional() });
  const Schema = z.object({ sections: z.array(z.object({ key: z.string().regex(/^[a-z0-9_]+$/), title: z.string().trim().min(1).max(60), fields: z.array(Field).max(60) })).min(1).max(12),
    products: z.array(z.object({ medicineId: z.string().uuid(), name: z.string().min(1), qty: z.number().int().min(1).max(999) })).max(20).optional() })
    .refine((s) => new Set(s.sections.flatMap((x) => x.fields.map((f) => f.key))).size === s.sections.reduce((n, x) => n + x.fields.length, 0), { message: 'Two fields have the same key' });
  /** A procedure's own form (Before / During / After and its usual products), latest version; null when it has none yet. */
  route(app, 'get', '/admin/procedures/:id/form', 'config.write', async (req, tx) => {
    const t = req.ctx.tenantId; const id = (req.params as any).id;
    const row = await tx.select().from(formDefinition).where(and(eq(formDefinition.tenantId, t), eq(formDefinition.key, `procedure:${id}`), eq(formDefinition.active, true))).orderBy(desc(formDefinition.version)).then((r) => r[0]);
    return row ? { id: row.id, version: row.version, schema: row.schema, savedAt: row.createdAt } : { id: null, version: 0, schema: null, savedAt: null };
  });
  route(app, 'post', '/admin/forms/:key', 'config.write', async (req, tx) => {
    const key = (req.params as any).key as string; const schema = Schema.parse(req.body) as FormSchema; const t = req.ctx.tenantId;
    if (key.startsWith('procedure:')) {
      const pid = key.slice('procedure:'.length);
      const ok = z.string().uuid().safeParse(pid).success && await tx.select({ id: procedureCatalog.id }).from(procedureCatalog).where(and(eq(procedureCatalog.id, pid), eq(procedureCatalog.tenantId, t))).then((r) => !!r[0]);
      if (!ok) throw new HttpError(404, 'NOT_FOUND');
    } else if (!['encounter', 'intake'].includes(key)) throw new HttpError(400, 'UNKNOWN_FORM');
    const cur = await tx.select().from(formDefinition).where(and(eq(formDefinition.tenantId, t), eq(formDefinition.key, key))).orderBy(desc(formDefinition.version)).then((r) => r[0]);
    if (cur) await tx.update(formDefinition).set({ active: false }).where(and(eq(formDefinition.tenantId, t), eq(formDefinition.key, key)));
    const [row] = await tx.insert(formDefinition).values({ tenantId: t, key, specialtyId: cur?.specialtyId ?? null, version: (cur?.version ?? 0) + 1, schema }).returning();
    await emit(tx, req.ctx, 'form.published', 'form_definition', row.id, { key, version: row.version });
    return row;
  });
}

async function upd(tx: any, table: any, req: any, set: any) {
  // The audit log shows what each changed field was before.
  const cur = await tx.select().from(table).where(and(eq(table.id, req.params.id), eq(table.tenantId, req.ctx.tenantId))).then((r: any[]) => r[0]);
  if (cur) req.auditBefore = Object.fromEntries(Object.keys(set).map((k) => [k, cur[k]]));
  const [row] = await tx.update(table).set(set).where(and(eq(table.id, req.params.id), eq(table.tenantId, req.ctx.tenantId))).returning();
  if (!row) throw new HttpError(404, 'NOT_FOUND');
  return row;
}
const pub = (u: any) => ({ id: u.id, name: u.name, email: u.email, role: u.role, roles: u.roles, practitionerId: u.practitionerId, active: u.active, mustChangePassword: u.mustChangePassword });
/** A first or reset password, read out or sent to the person once: no 0/O or 1/l/I to mix up. */
const ALPHA = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const firstPassword = () => Array.from(randomBytes(10), (b) => ALPHA[b % ALPHA.length]).join('');
function deepMerge(a: any, b: any): any {
  if (!a || typeof a !== 'object' || Array.isArray(b) || typeof b !== 'object') return b;
  const out = { ...a }; for (const k of Object.keys(b)) out[k] = deepMerge(a[k], b[k]); return out;
}

/** A fee rule must be valid JSONLogic that evaluates, so one typo can never break check-in for everyone. */
function checkRule(rule: unknown) {
  if (rule == null) return;
  try { jsonLogic.apply(rule as any, { days_since_last_paid_consult: 0, has_open_procedure_course: false, patient: { referralCard: false } }); }
  catch (e: any) { throw new HttpError(400, 'BAD_RULE', { message: String(e?.message ?? e) }); }
}
