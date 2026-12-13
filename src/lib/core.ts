import { sql } from 'drizzle-orm';
import type { Tx } from '../db/index.js';
import { domainEvent } from '../db/schema.js';
import type { Ctx } from './auth.js';

/** "14:30" to "2:30 pm": every time a person reads is 12-hour. */
export const to12 = (t: string) => { const m = /^(\d{1,2}):(\d{2})/.exec(t); if (!m) return t; const h = Number(m[1]); return `${h % 12 || 12}:${m[2]} ${h < 12 ? 'am' : 'pm'}`; };

/** Allocate the next number for key+scope atomically (row-locked upsert). */
export async function nextNumber(tx: Tx, tenantId: string, key: string, scope: string): Promise<number> {
  const r: any = await tx.execute(sql`
    insert into numbering_sequence (tenant_id, key, scope, next_value) values (${tenantId}, ${key}, ${scope}, 2)
    on conflict (tenant_id, key, scope) do update set next_value = numbering_sequence.next_value + 1
    returning next_value - 1 as n`);
  const rows = r.rows ?? r;
  return Number(rows[0].n);
}

export async function emit(tx: Tx, ctx: Ctx, type: string, aggregate: string, aggregateId: string, payload: Record<string, unknown>) {
  await tx.insert(domainEvent).values({
    tenantId: ctx.tenantId, type, aggregate, aggregateId, payload,
    actor: { userId: ctx.userId, roles: ctx.roles, via: 'ui' },
  });
}

/** Today's date (YYYY-MM-DD) in the tenant's timezone. */
export function todayIn(tz: string, d = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}
/** The same day N months on (31 Jan + 1 month = 28/29 Feb). */
export function addMonths(day: string, n: number) {
  const [y, m, d] = day.split('-').map(Number); const last = new Date(Date.UTC(y, m - 1 + n + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + n, Math.min(d, last))).toISOString().slice(0, 10);
}
export function addDays(day: string, n: number) {
  const d = new Date(day + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10);
}
export function daysBetween(a: string, b: string) {
  return Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000);
}

/** The reason kept on a message that is not sent because the patient asked for no WhatsApp (patient.noWhatsapp). */
export const OPTED_OUT = 'patient asked for no WhatsApp messages';

/** A PATCH changes only what was sent. Newer zod re-applies schema defaults on .partial(), which would silently reset untouched fields, so keep just the keys in the request. */
export const sent = <T extends Record<string, any>>(parsed: T, raw: unknown): Partial<T> =>
  Object.fromEntries(Object.entries(parsed).filter(([k]) => raw && typeof raw === 'object' && k in (raw as object))) as Partial<T>;
