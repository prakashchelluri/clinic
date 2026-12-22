import { useSyncExternalStore } from 'react';
import { useQuery } from '@tanstack/react-query';
import { get, post, errText } from './api';
import { Icon, LoadError, Modal, money, toast } from './ui';
import { printReceipt } from './invoices';
import { printInvoice } from './billing';

/** The one thing shown after any money is taken or a bill is made, on every screen: what came in, and the invoice to print.
 *  It stays until closed, and lives in the app shell so closing the screen that took the money does not take it away. */
export type Paid = {
  receiptNo?: string | null;
  /** for when no receipt was made (paid from the advance, or nothing taken): the invoices and the headline */
  bills?: { id: string; invoiceNo: string }[];
  title?: string;
  /** anything else the desk should know: what stays due, the token */
  /** a paper of another kind (a pharmacy bill), printed by the screen that made it */
  print?: { label: string; run: () => void };
  note?: string;
};
let current: Paid | null = null; const subs = new Set<() => void>();
const set = (p: Paid | null) => { current = p; subs.forEach((f) => f()); };
export const showPaid = (p: Paid) => set(p);

const MODE: Record<string, string> = { cash: 'Cash', upi: 'UPI', card: 'Card', bank: 'Bank', emi: 'EMI', advance: 'Advance' };

export function PaidHost() {
  const p = useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => current);
  return p ? <PaidDialog key={p.receiptNo ?? p.title} p={p} /> : null;
}

function PaidDialog({ p }: { p: Paid }) {
  const no = p.receiptNo;
  const q = useQuery({ queryKey: ['receipt', no], queryFn: () => get(`/receipts/${encodeURIComponent(no!)}`), enabled: !!no });
  const r: any = q.data;
  const bills: { id: string; invoiceNo: string }[] = r?.bills ?? p.bills ?? [];
  // money with no invoice is an advance: there is nothing to invoice until it is used on an item
  const title = p.title ?? (r ? `${money(r.totalPaise)} ${bills.length ? 'received' : 'advance received'}` : 'Payment received');
  const uniq = (xs: string[]) => [...new Set(xs)];
  const sub = r ? [r.patient.fullName, uniq(r.lines.map((l: any) => MODE[l.method] ?? l.method)).join(' + '), uniq(r.lines.map((l: any) => String(l.description).replace(/^\S+ · /, ''))).join(', ')].join(' · ') : '';
  const close = () => set(null);
  const send = async () => { try { await post(`/receipts/${no}/send`, {}); toast('Receipt sent on WhatsApp'); } catch (e) { toast(errText(e), 'err'); } };
  return (
    <Modal title={title} subtitle={sub || undefined} onClose={close} width="max-w-md">
      <div className="flex flex-col gap-2">
        {p.note && !(r && !bills.length) && <div className="text-sm text-muted">{p.note}</div>}
        {q.isError && !r && <LoadError what="this receipt's invoice" onRetry={() => q.refetch()} className="!py-2" />}
        {p.print && <button autoFocus type="button" className="btn btn-primary justify-center" onClick={p.print.run}><Icon name="print" className="h-4 w-4" />{p.print.label}</button>}
        {bills.map((b) => <div key={b.id} className="text-sm font-semibold">Invoice {b.invoiceNo}</div>)}
        {bills.map((b, i) => <button key={b.id} autoFocus={i === 0} type="button" className={`btn justify-center ${i === 0 ? 'btn-primary' : ''}`} onClick={() => printInvoice(b.id)}><Icon name="print" className="h-4 w-4" />Print invoice{bills.length > 1 ? ` ${b.invoiceNo}` : ''}</button>)}
        {no && <div className="flex gap-2 [&>.btn]:flex-1 [&>.btn]:justify-center">
          <button type="button" autoFocus={!bills.length} className="btn" onClick={() => printReceipt(no)}>Print receipt</button>
          <button type="button" className="btn" onClick={send}>WhatsApp receipt</button>
        </div>}
        <button type="button" className="btn btn-ghost justify-center" onClick={close}>Done</button>
      </div>
    </Modal>
  );
}
