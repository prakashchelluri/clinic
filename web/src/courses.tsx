import { Select } from './controls';
import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useOutletContext } from 'react-router';
import { get, post, qc, errText, NO_WHATSAPP } from './api';
import { can } from './App';
import { fmtTime, Drawer, Chip, Icon, MoneyInput, Section, money, toPaise, toast, fmtDate, LoadError } from './ui';
import { Stale } from './table';
import { TakePayment, CollectButton, treatmentOf } from './takePayment';
import { InvoiceView, printInvoice } from './billing';
import { openPrint } from './printPreview';
import { docPaper, headHtml, pageHtml } from './paperHtml';
import { ScheduleModal } from './pages/Worklist';
import { stdTotal } from './procedureSettings';

const REFUND_MODES: ['cash' | 'upi' | 'card' | 'bank', string][] = [['cash', 'Cash'], ['upi', 'UPI'], ['card', 'Card'], ['bank', 'Bank']];
const refresh = () => ['bills', 'courses', 'timeline', 'frontdesk', 'daily', 'payments-awaiting', 'worklist'].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
export const useCourses = (patientId: string) => useQuery({ queryKey: ['courses', patientId], queryFn: () => get(`/courses?patientId=${patientId}`) });

const day = (d: string) => new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
const MODE: Record<string, string> = { cash: 'Cash', upi: 'UPI', card: 'Card', bank: 'Bank', emi: 'EMI', advance: 'Advance' };
const SESSION: Record<string, string> = { confirmed: 'Booked', in_progress: 'In progress', completed: 'Done', missed: "Didn't come", postponed: 'Postponed' };

/** Where the treatment stands: its money (with the invoices to print) and its sessions. Nothing that is zero is shown. */
function Standing({ canWrite, c, courses, patientId, patientName, onView, onBook, onMove }: { canWrite: boolean; c: any; courses: any[]; patientId: string; patientName: string; onView: (id: string) => void; onBook: () => void; onMove: (s: any) => void }) {
  const owing = c.duePaise + c.uninvoicedPaise; const whole = treatmentOf(c.recommendationId, courses)!;
  const [status, tone] = !c.invoiced ? ['Not invoiced', ''] : !owing ? ['Paid in full', 'sage'] : c.paidPaise ? ['Part paid', 'amber'] : ['Not paid', 'amber'];
  const Line = ({ k, v, strong, cls = '' }: { k: string; v: string; strong?: boolean; cls?: string }) => <div className={`flex justify-between gap-3 py-1 ${strong ? 'mt-1 border-t border-line pt-2 font-semibold' : ''}`}><span className="font-normal text-muted">{k}</span><span className={`tabular-nums ${cls}`}>{v}</span></div>;
  const off = c.discountPaise + c.discountCreditPaise;
  const sessions: any[] = c.sessions ?? []; const at = (n: number) => sessions.filter((x) => x.sittingNo === n).at(-1);
  const rows = Array.from({ length: c.sittings }, (_, i) => ({ n: i + 1, s: at(i + 1) }));
  const nextEmpty = sessions.some((x) => x.state === 'confirmed' || x.state === 'in_progress') ? 0 : rows.find((r) => !r.s || r.s.state === 'missed' || r.s.state === 'postponed')?.n;
  return (
    <>
      <section className="rounded-xl border border-line px-4 py-3 text-sm" aria-label="Payment">
        <div className="mb-1 flex items-center justify-between"><b>Payment</b><Chip tone={tone as any}>{status}</Chip></div>
        <Line k="Price" v={money(c.invoicedPaise + c.uninvoicedPaise)} />
        {off > 0 && <Line k="Discount" v={`−${money(off)}`} />}
        {c.refundedOffPaise > 0 && <Line k="Refunded" v={`−${money(c.refundedOffPaise)}`} />}
        {c.removedPaise > 0 && <Line k="Sessions removed" v={`−${money(c.removedPaise)}`} />}
        {c.paidPaise > 0 && <Line k="Paid" v={money(c.paidPaise)} strong={!owing} />}
        {owing > 0 && <Line k="Due" v={money(owing)} strong cls="text-amber" />}
        {c.expired && <div className="pt-1 text-[13px] text-rose">Expired on {day(c.validUntil)}: sessions not done can only be refunded</div>}
        {c.waitingOffPaise > 0 && <div className="pt-1 text-[12.5px] text-muted">{money(c.waitingOffPaise)} of it is a discount awaiting approval</div>}
        {whole.group.length > 1 && whole.collectPaise > 0 && <div className="pt-1 text-[12.5px] text-muted">The {c.packageName} package is billed whole: {whole.group.length} procedures together</div>}
        <CollectButton patientId={patientId} patientName={patientName} recommendationId={c.recommendationId} amountPaise={whole.collectPaise} className="btn btn-primary mt-2 w-full justify-center" />
        {(c.invoices ?? []).map((b: any) => <div key={b.id} className="mt-3 flex items-center gap-3 border-t border-line pt-3">
          <div className="min-w-0 flex-1"><button type="button" className="font-semibold text-clay hover:underline" onClick={() => onView(b.id)}>{b.invoiceNo}</button><div className="text-[12.5px] text-muted">{[day(b.at), b.methods.map((m: string) => MODE[m] ?? m).join(' + ')].filter(Boolean).join(' · ')}</div></div>
          <button type="button" className="btn btn-sm" onClick={() => printInvoice(b.id)}><Icon name="print" className="h-4 w-4" />Print invoice</button></div>)}
      </section>
      <section className="rounded-xl border border-line px-4 py-3 text-sm" aria-label="Sessions">
        <div className="mb-1 flex items-center justify-between"><b>Sessions</b><span className="text-[12.5px] text-muted">{c.doneSittings} of {c.sittings} done</span></div>
        {rows.map(({ n, s }) => <div key={n} className="flex items-center gap-3 border-t border-line py-2.5">
          <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-paper-2 text-xs font-semibold">{n}</span>
          <div className="min-w-0 flex-1"><div className="font-medium">{s ? `${day(s.day)} · ${fmtTime(s.startTime)}` : 'Not booked yet'}</div>{s && <div className="text-[12.5px] text-muted">{SESSION[s.state] ?? s.state}</div>}</div>
          {canWrite && s?.state === 'confirmed' && <button type="button" className="btn btn-sm" onClick={() => onMove(s)}>Reschedule</button>}
          {canWrite && n === nextEmpty && !c.expired && <button type="button" className="btn btn-sm" onClick={onBook}>Book session {n}</button>}
        </div>)}
      </section>
      <div className="text-[12.5px] text-muted">{c.priceSource === 'doctor' ? `Price set by ${c.priceBy ?? 'the doctor'}` : c.priceSource === 'estimate' ? 'Price from the accepted estimate' : c.priceSource === 'package' ? `Share of the ${c.packageName ?? 'clinic'} package price` : 'Standard price'}. Agreed by the patient on {day(c.createdAt)}{c.agreedBy ? `, recorded by ${c.agreedBy}` : ''}.{c.validUntil && !c.expired ? ` Valid till ${day(c.validUntil)}.` : ''}</div>
    </>
  );
}

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
/** The estimate the patient takes home: what, how many sessions, the price and discount, terms, how long it holds and a place to sign. */
export function quoteHtml(r: any) {
  const paper = docPaper(r.clinic.print, 'invoice');
  return pageHtml(paper, `Estimate ${r.number}`, 'body{font:14px system-ui,sans-serif;margin:24px;color:#17191A}h1{font-size:18px;margin:0}table{width:100%;border-collapse:collapse;margin-top:12px}td{padding:6px 0;border-bottom:1px solid #ddd}.r{text-align:right}.s{color:#625F59;font-size:12px}', `
      ${headHtml(paper, r.clinic.name, r.clinic.print, [r.gstin && 'GSTIN ' + r.gstin])}
      <p><b>Estimate ${esc(r.number)}</b>${r.version > 1 ? ` · version ${esc(r.version)}` : ''} · ${esc(fmtDate(r.at))}<br><span class="s">For ${esc(r.patient.fullName)} · prepared by ${esc(r.preparedBy)}</span></p>
      <table><tr><td>${esc(r.procedure)}: ${esc(r.sittings)} sessions</td><td class="r">${esc(money(r.totalPaise + r.discountPaise))}</td></tr>${r.discountPaise ? `<tr><td>Discount</td><td class="r">−${esc(money(r.discountPaise))}</td></tr>` : ''}${r.extras.map((x: any) => `<tr><td>${esc(x.name)}</td><td class="r">${esc(money(x.pricePaise))}</td></tr>`).join('')}
      <tr><td><b>Total</b></td><td class="r"><b>${esc(money(r.grandTotalPaise))}</b></td></tr></table>
      <p class="s">${esc(r.taxNote)}. Valid until ${esc(fmtDate(r.validUntil))}. Consultation and medicines are charged separately.</p>
      ${r.terms ? `<p class="s" style="white-space:pre-line"><b>Terms:</b> ${esc(r.terms)}</p>` : ''}
      <p style="margin-top:56px;display:flex;justify-content:space-between" class="s"><span>Patient signature and date</span><span>For ${esc(r.clinic.name)}</span></p>${paper.footer ? `<p class="s">${esc(paper.footer)}</p>` : ''}`);
}
export async function printQuote(id: string) {
  try {
    const r: any = await get(`/quotes/${id}/print`);
    // shown in the app's print preview, like the prescription and bills; Print there prints only the quote
    openPrint({ title: `Estimate ${r.number}`, html: quoteHtml(r) });
  } catch (e) { toast(errText(e), 'err'); }
}

/** A procedure plan's money in one place for the desk: the fixed price (list or a clinic package), the quote, booking, and invoicing the whole treatment.
 *  Nobody types a price here: a reduction is a discount on the bill, where above the clinic limit it waits for approval. */
export function CourseDialog({ rec, patientId, patientName, onClose, payNow }: { rec: { id: string; procedureId: string; procedure?: string; sittings?: number; amountPaise?: number | null; package?: { name: string; pricePaise: number; listPaise: number } | null; patient?: any }; patientId: string; patientName: string; onClose: () => void; payNow?: boolean }) {
  const [booking, setBooking] = useState(false); const [moving, setMoving] = useState<any>(null); const [collecting, setCollecting] = useState<string | null>(null); const [viewing, setViewing] = useState<string | null>(null); const [paying, setPaying] = useState(!!payNow); // book a new sitting, or move the one booked
  const { cfg, perms } = useOutletContext<any>(); const canWrite = can(perms, 'worklist.write'); // a doctor reads this; the desk agrees the price and books
  const cs = useCourses(patientId); const c = (cs.data ?? []).find((x: any) => x.recommendationId === rec.id);
  const proc = cfg?.procedures?.find((p: any) => p.id === rec.procedureId);
  const sittings = rec.sittings ?? 1; const custom = rec.amountPaise && rec.amountPaise > 0 ? rec.amountPaise : 0; // the doctor's own price, for all sittings
  const list = custom || stdTotal(proc, sittings);
  const [days, setDays] = useState(15); const pk = rec.package;
  const [typed, setTyped] = useState(''); const noPrice = !list && !pk; // no doctor price and none on the list: reception records the price quoted
  const setPrice = useMutation({ mutationFn: () => post('/courses/price', { recommendationId: rec.id, amountPaise: Math.round(Number(typed) * 100) }), onSuccess: () => { toast('Price saved. A discount is given on the bill.'); onClose(); }, onError: (e) => toast(errText(e), 'err') });
  const qs = useQuery({ queryKey: ['quotes', rec.id], queryFn: () => get(`/quotes?recommendationId=${rec.id}`) }); const quotes: any[] = qs.data ?? [];
  // the patient agrees the price (reception records it): this fixes the course at that price, before the first sitting is booked
  // the discount typed on the estimate, in rupees or per cent; above the clinic limit only an approver may
  const [off, setOff] = useState(''); const [offUnit, setOffUnit] = useState<'rs' | 'pct'>('pct'); const [how, setHow] = useState('in_person'); const [signed, setSigned] = useState<File | null>(null);
  const offPaise = !Number(off) ? 0 : offUnit === 'pct' ? Math.round((list * Number(off)) / 100 / 100) * 100 : Math.round(Number(off) * 100);
  const cap = Number(cfg?.tenant?.settings?.discountCapPct ?? 10); const mayDiscount = can(perms, 'discount.give') || can(perms, 'discount.approve');
  const offBad = offPaise >= list ? 'The discount must be less than the price.' : (offPaise / list) * 100 > cap && !can(perms, 'discount.approve') ? `Above the ${cap}% limit: someone who can approve discounts has to make this estimate.` : '';
  const open = quotes[0]?.state === 'open' && !pk ? quotes[0] : null; // an estimate waiting for the patient's yes
  // the patient agrees (reception records it): an open estimate is accepted at its final amount; with none, the price is fixed as it stands
  const agree = useMutation({
    mutationFn: async () => {
      if (!open) return post('/courses', { recommendationId: rec.id });
      let documentId: string | undefined;
      if (signed) documentId = (await post('/documents', { patientId, kind: 'estimate', title: `Signed estimate ${open.number}`, mime: signed.type, dataBase64: await new Promise<string>((done, fail) => { const f = new FileReader(); f.onload = () => done(String(f.result).split(',')[1]); f.onerror = fail; f.readAsDataURL(signed); }) }) as any).id;
      return post(`/quotes/${open.id}/accept`, { how, documentId });
    },
    onSuccess: () => { refresh(); qc.invalidateQueries({ queryKey: ['quotes', rec.id] }); toast(pk ? `Recorded: the patient agreed the ${pk.name} package (${money(pk.pricePaise)}). Book the first session.` : `Recorded: the patient agreed ${money(open ? open.totalPaise : list)}. Book the first session.`); }, onError: (e) => toast(errText(e), 'err') });
  const declineQuote = useMutation({ mutationFn: () => post(`/quotes/${open!.id}/decline`, {}), onSuccess: () => { qc.invalidateQueries({ queryKey: ['quotes', rec.id] }); toast('Marked declined', 'info'); }, onError: (e) => toast(errText(e), 'err') });
  const makeQuote = useMutation({ mutationFn: (send: 'whatsapp' | 'print') => post('/quotes', { recommendationId: rec.id, validDays: days, send, ...(offPaise ? { discountPaise: offPaise } : {}) }),
    onSuccess: (r: any, send) => { qc.invalidateQueries({ queryKey: ['quotes', rec.id] }); setOff(''); if (r.whatsapp === 'opted_out') { toast(`Estimate ${r.number} saved. ${NO_WHATSAPP}`, 'info', { label: 'Print', run: () => printQuote(r.id) }); return; }
      toast(send === 'whatsapp' ? `Estimate ${r.number} is on its way` : `Estimate ${r.number} ready`); if (send === 'print') printQuote(r.id); },
    onError: (e: any) => toast(e?.body?.code === 'NO_PHONE' ? 'This patient has no phone number for WhatsApp' : errText(e), 'err') });
  if (booking || moving) return <ScheduleModal rec={{ ...rec, patient: rec.patient ?? { id: patientId, fullName: patientName } }} sitting={moving ?? undefined} onClose={() => { setBooking(false); setMoving(null); refresh(); ['psessions', 'timeline', 'calendar'].forEach((k) => qc.invalidateQueries({ queryKey: [k] })); }} />;
  if (collecting) return <TakePayment patientId={patientId} patientName={patientName} onlyBill={collecting} onClose={() => { setCollecting(null); refresh(); }} />;
  if (viewing) return <InvoiceView id={viewing} onClose={() => setViewing(null)} onCollect={(b) => { setViewing(null); setCollecting(b.id); }} />;
  if (paying) return <TakePayment patientId={patientId} patientName={patientName} ahead={{ recommendationId: rec.id }} onClose={() => { setPaying(false); refresh(); if (payNow) onClose(); }} />;
  return (
    <Drawer title={rec.procedure ?? 'Procedure'} subtitle={`${patientName} · ${c?.sittings ?? sittings} sessions planned`} onClose={onClose} width="max-w-lg">
      {cs.isError && cs.data && <Stale className="mb-3" onRetry={() => cs.refetch()} />}
      {!cs.data ? (cs.isError ? <LoadError what="this procedure" onRetry={() => cs.refetch()} /> : <div className="text-sm text-muted">Loading…</div>) : !c && !canWrite ? <div className="text-sm text-muted">The price is not agreed with the patient yet. Reception records it.</div> : !c ? (
        <div className="space-y-4">
          {noPrice ? <div className="rounded-xl border border-line p-3 space-y-2">
            <div className="text-sm"><b>No price yet.</b> The doctor did not set one and the price list has none. Enter the price for all {sittings} sessions.</div>
            <div className="flex items-center gap-2"><span className="text-muted">₹</span><input className="input w-40" inputMode="numeric" placeholder="Price" value={typed} onChange={(e) => setTyped(e.target.value.replace(/\D/g, ''))} /><button className="btn btn-primary btn-sm" disabled={!Number(typed) || Number(typed) < 1 || setPrice.isPending} onClick={() => setPrice.mutate()}>Save price</button></div>
            <div className="text-xs text-muted">A lower price for the patient is a discount on the bill; above the clinic's limit it needs approval.</div>
          </div> : <>
          <div className="text-sm">Price: <b>{money(list)}</b> for {sittings} sessions{pk ? <>, its share of the <b>{pk.name}</b> package ({money(pk.pricePaise)} for all its procedures, full price {money(pk.listPaise)}). Agreeing records the whole package.</> : custom ? <>, <b>set by the doctor</b>.</> : ` (${money(proc?.pricePaise ?? 0)} each), the standard price.`}</div>
          <div className="rounded-xl border border-line p-3 space-y-2">
            <div className="flex flex-wrap items-center gap-2 text-sm"><b>Estimate</b>{quotes[0] ? <Chip tone={quotes[0].state === 'open' ? 'sky' : quotes[0].state === 'expired' ? 'rose' : ''}>{quotes[0].number} · {money(quotes[0].totalPaise)} · {({ open: 'Shared', agreed: 'Accepted', declined: 'Declined', expired: 'Expired', replaced: 'Replaced' } as Record<string, string>)[quotes[0].state] ?? quotes[0].state}{quotes[0].state === 'open' ? ` · valid to ${fmtDate(quotes[0].validUntil)}` : ''}</Chip> : <span className="text-muted">{qs.isError ? '—' : 'None made yet'}</span>}
              {quotes[0] && <button type="button" className="btn btn-ghost btn-sm" onClick={() => printQuote(quotes[0].id)}><Icon name="print" className="h-3.5 w-3.5" />Print</button>}</div>
            {qs.isError && <LoadError what="the estimates made so far" onRetry={() => qs.refetch()} className="!py-2" />}
            {quotes[0]?.state === 'expired' && <div className="text-xs text-rose">This estimate has run out. Call the patient or make a new one.</div>}
            {mayDiscount && !pk && <div><span className="label">Discount</span><div className="flex items-center gap-1.5"><input aria-label="Discount" className="input !w-28" inputMode="decimal" placeholder="0" value={off} onChange={(e) => setOff(e.target.value.replace(/[^\d.]/g, '').replace(/(\..*)\./g, '$1'))} />{([['pct', '%'], ['rs', '₹']] as const).map(([v, l]) => <button key={v} type="button" aria-pressed={offUnit === v} className={`toggle-opt !py-1 ${offUnit === v ? 'on' : ''}`} onClick={() => setOffUnit(v)}>{l}</button>)}<span className="text-sm">{offPaise ? <>Final <b>{money(Math.max(0, list - offPaise))}</b></> : null}</span></div>{offBad && offPaise > 0 && <div className="mt-1 text-xs text-rose">{offBad}</div>}</div>}
            <div className="flex flex-wrap items-center gap-1.5 text-sm"><span className="text-muted">Valid for</span>{[7, 15, 30].map((n) => <button key={n} type="button" className={`toggle-opt !py-1 ${days === n ? 'on' : ''}`} onClick={() => setDays(n)}>{n} days</button>)}</div>
            <div className="flex flex-wrap gap-2"><button className="btn btn-sm btn-primary" disabled={makeQuote.isPending || (offPaise > 0 && !!offBad)} onClick={() => makeQuote.mutate('print')}>Generate estimate</button><button className="btn btn-sm" disabled={makeQuote.isPending || (offPaise > 0 && !!offBad)} onClick={() => makeQuote.mutate('whatsapp')}>Send on WhatsApp</button></div>
          </div>
          {open && <div className="rounded-xl border border-line p-3 space-y-2 text-sm">
            <b>Patient accepted</b>
            <div className="flex flex-wrap items-center gap-2"><label htmlFor="acc-how" className="text-muted">How</label><Select id="acc-how" className="input !w-auto" value={how} onChange={(e) => setHow(e.target.value)}><option value="in_person">In person</option><option value="signed">Signed the estimate</option><option value="phone">On the phone</option><option value="whatsapp">On WhatsApp</option></Select>
              <button type="button" className="btn btn-ghost btn-sm" disabled={declineQuote.isPending} onClick={() => declineQuote.mutate()}>Patient declined</button></div>
            {how === 'signed' && <div><label className="label" htmlFor="acc-file">Photo of the signed paper (optional)</label><input id="acc-file" type="file" accept="image/*" onChange={(e) => setSigned(e.target.files?.[0] ?? null)} /></div>}
          </div>}
          </>}
          <div className="modal-foot"><button className="btn btn-ghost mr-auto" onClick={onClose}>Close</button>{!noPrice && <button className="btn btn-primary" disabled={agree.isPending} onClick={() => agree.mutate()}><Icon name="check" />{pk ? `Patient agrees to the package (${money(pk.pricePaise)})` : `Patient agrees to ${money(open ? open.totalPaise : list)}`}</button>}</div>
        </div>
      ) : (
        <div className="space-y-4">
          <Standing canWrite={canWrite} c={c} courses={cs.data} patientId={patientId} patientName={patientName} onView={setViewing} onBook={() => setBooking(true)} onMove={setMoving} />
          <div className="modal-foot"><button className="btn btn-ghost" onClick={onClose}>Close</button></div>
        </div>
      )}
    </Drawer>
  );
}

/** On the patient record: each course and where it stands. */
export function CoursesCard({ patientId, patientName }: { patientId: string; patientName: string }) {
  const { cfg } = useOutletContext<any>(); const cs = useCourses(patientId); const [open, setOpen] = useState<any>(null);
  const courses: any[] = cs.data ?? [];
  if (cs.isError && !cs.data) return <Section title="Courses" delay={150}><LoadError what="the courses" onRetry={() => cs.refetch()} /></Section>;
  if (!courses.length) return null;
  return (
    <Section title="Courses" delay={150}>
      {cs.isError && <Stale onRetry={() => cs.refetch()} />}
      {courses.map((c) => { const name = cfg?.procedures?.find((p: any) => p.id === c.procedureId)?.name;
        return <div key={c.id} className="row"><div className="min-w-0 flex-1"><div className="text-sm font-medium">{name ?? 'Procedure'}{c.packageName && <span className="ml-1.5 text-xs font-normal text-clay-ink">{c.packageName} package</span>}{c.expired && <span className="ml-1.5 text-xs font-normal text-rose">Expired</span>}</div><div className="text-xs text-muted">{c.doneSittings} of {c.sittings} done · {c.invoiced ? `${money(c.stillToPayPaise)} still to pay` : 'not invoiced yet'}</div></div>
          <button className="btn btn-sm" onClick={() => setOpen({ id: c.recommendationId, procedureId: c.procedureId, procedure: name, sittings: c.sittings })}>Open</button></div>; })}
      {open && <CourseDialog rec={open} patientId={patientId} patientName={patientName} onClose={() => setOpen(null)} />}
    </Section>
  );
}
