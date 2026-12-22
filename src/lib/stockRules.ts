/** Stock rules both the browser and the server use. No imports: it runs in both. */
/** A batch this close to its expiry is "expiring soon", everywhere: the counter, Inventory and the owner's page. */
export const EXPIRY_SOON_DAYS = 90;
const day = (d: string) => Date.parse(`${d.slice(0, 10)}T00:00:00Z`);
export const daysBetween = (from: string, to: string) => Math.round((day(to) - day(from)) / 86_400_000);
export const expiresSoon = (expiry: string | null | undefined, today: string) => !!expiry && daysBetween(today, expiry) <= EXPIRY_SOON_DAYS;
/** The batch that should go first (earliest expiry with stock) when `chosen` is a later one; null when the choice is right. */
export function skippedBatch<B extends { id: string; expiry: string; qty: number }>(batches: B[], chosen: string | null | undefined, today: string): B | null {
  const c = batches.find((b) => b.id === chosen); if (!c) return null;
  const first = batches.filter((b) => b.qty > 0 && b.expiry >= today && b.expiry < c.expiry).sort((a, b) => (a.expiry < b.expiry ? -1 : 1))[0];
  return first ?? null;
}
