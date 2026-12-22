import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate, useOutletContext } from 'react-router';
import { get, today } from '../api';
import { can } from '../App';
import { Drawer, Icon, LoadError, Skeleton, money } from '../ui';
import { pollEvery } from '../live';
import { DiscountAsks, useDiscountAsks } from '../takePayment';
import '../frontdesk.css';

const dayLabel = (d: string) => new Date(d + 'T00:00:00Z').toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
const k = (p: number) => (Math.abs(p) >= 100000 ? `${(p / 100000).toFixed(1)}k` : String(Math.round(p / 100)));
const signed = (p: number) => (p < 0 ? '−' + money(-p) : money(p));
const SECTIONS: [string, string][] = [['consultation', 'Consultations'], ['procedure', 'Procedures'], ['pharmacy', 'Pharmacy'], ['other', 'Advances & other'], ['refunds', 'Refunds given back']];
type Need = { key: string; red?: boolean; title: string; where: string; body: React.ReactNode; act: string; to: string };

/**
 * The owner's page: yesterday and today without a click, and the few things only the owner should look at.
 * Today stays the doctor's landing page; this is one tap away. Same figures as End of day and Reports.
 */
export function Clinic() {
  const { perms } = useOutletContext<any>();
  const nav = useNavigate();
  const t = today();
  const sum = useQuery({ queryKey: ['owner-summary'], queryFn: () => get('/owner/summary'), refetchInterval: pollEvery(60000) });
  const fd = useQuery({ queryKey: ['frontdesk', t], queryFn: () => get(`/frontdesk?day=${t}`), refetchInterval: pollEvery(30000) });
  const procs = useQuery({ queryKey: ['psessions', 'day', t, 'owner'], queryFn: () => get(`/procedure-sessions?day=${t}&active=1`), refetchInterval: pollEvery(60000), enabled: can(perms, 'worklist.read') });
  const stock = useQuery({ queryKey: ['stock'], queryFn: () => get('/stock'), refetchInterval: pollEvery(60000), enabled: can(perms, 'stock.read') });
  const dash = useQuery({ queryKey: ['analytics', t, t, ''], queryFn: () => get(`/reports/analytics?from=${t}&to=${t}`), refetchInterval: 60000 });
  const asks = useDiscountAsks(can(perms, 'discount.approve')); const askN: number = asks.data?.length ?? 0;
  const [open, setOpen] = useState<Need | null>(null);
  useEffect(() => { const h = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(null); }; window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h); }, []);

  const s = sum.data;
  if (sum.isError && !s) return <div className="fd-sheet"><LoadError what="the clinic figures" onRetry={() => sum.refetch()} /></div>;
  if (!s) return <div className="space-y-4"><Skeleton rows={3} /><Skeleton rows={4} /></div>;

  const failed = [sum, fd, procs, stock, dash, asks].filter((q) => q.isError);
  const stale = failed.filter((q) => q.data !== undefined);
  const lost = (q: { isError: boolean; data: unknown }) => q.isError && q.data === undefined; // never loaded: no figure, not a nought
  const retry = () => failed.forEach((q) => q.refetch());
  const visits: any[] = fd.data?.visits ?? [];
  const waiting = visits.filter((v) => ['waiting', 'intake', 'screened'].includes(v.status));
  const longest = waiting.length ? Math.max(0, ...waiting.map((v) => Math.round((Date.now() - new Date(v.arrivedAt).getTime()) / 60000))) : 0; // never below 0 (a clock ahead of the server)
  const ps: any[] = procs.data ?? [];
  const reviews: any[] = stock.data?.reviews ?? [];
  const expired: number = stock.data?.tiles?.expired ?? 0;
  const out: any[] = s.outOfStock ?? [];
  const mode = (m: any) => `${k(m.cash)} · ${k(m.upi)} · ${k(m.card)}`;
  const table = (m: any) => (
    <div className="grid grid-cols-[minmax(0,1.3fr)_repeat(3,minmax(0,1fr))] text-[13.5px] font-semibold tabular-nums">
      {['', 'Cash', 'UPI', 'Card'].map((h) => <span key={h} className={`pb-1.5 text-[12px] text-muted ${h ? 'text-right' : ''}`}>{h}</span>)}
      {[...SECTIONS.filter(([key]) => (m[key]?.total ?? 0) !== 0), ['total', 'Total'] as [string, string]].map(([key, label]) => [
        <span key={key} className={`border-t border-line py-2 ${key === 'total' ? 'font-bold' : 'font-medium'}`}>{label}</span>,
        ...['cash', 'upi', 'card'].map((x) => <span key={key + x} className={`border-t border-line py-2 text-right ${key === 'total' ? 'font-bold' : ''}`}>{money(m[key][x])}</span>)])}
    </div>);

  // only what needs the owner, each with the one place to deal with it
  const needs: Need[] = [
    ...(askN ? [{ key: 'disc', red: true, title: `${askN} discount${askN === 1 ? '' : 's'} above the limit to approve`, where: 'Today', act: 'Open Today', to: '/', body: <div className="-mx-1"><DiscountAsks /></div> }] : []),
    // one day: its money table; several: one row, each day listed in the drawer
    ...(s.unclosed.length === 1 ? s.unclosed.map((u: any): Need => ({ key: `day${u.day}`, red: true, title: `${dayLabel(u.day)} was never closed`, where: 'End of day', act: 'Open End of day', to: `/reports?day=${u.day}&view=eod`,
      body: <>{table(u.money)}<p className="text-[13px] text-muted">Payments for this day stay open until it is closed. Counting the cash and the diary is on the End of day screen.</p></> }))
      : s.unclosed.length > 1 ? [{ key: 'days', red: true, title: `${s.unclosed.length} days were never closed`, where: 'End of day', act: 'Open the oldest', to: `/reports?day=${s.unclosed[0].day}&view=eod`,
        body: <><div>{s.unclosed.map((u: any) => <div key={u.day} className="flex justify-between gap-3 border-t border-line py-2.5 text-[14px] font-semibold tabular-nums"><span>{dayLabel(u.day)}</span><span className="font-medium text-muted">{money(u.money.total.total)} taken</span></div>)}</div>
          <p className="text-[13px] text-muted">Payments for these days stay open until each is closed. Counting the cash and the diary is on the End of day screen.</p></> }] : []),
    ...(reviews.length ? [{ key: 'stock', title: `${reviews.length} deliver${reviews.length === 1 ? 'y differs' : 'ies differ'} from the bill`, where: 'Inventory', act: 'Check deliveries', to: '/inventory',
      body: <div>{reviews.map((r: any) => <div key={r.id} className="flex justify-between gap-3 border-t border-line py-2.5 text-[14px] font-semibold"><span>{r.vendor ?? 'Vendor'}{r.billNo ? ` · bill ${r.billNo}` : ''}</span><span className="text-[13px] font-medium text-muted">{r.lines?.length ?? 0} line{r.lines?.length === 1 ? '' : 's'} to check</span></div>)}</div> }] : []),
    ...(expired > 0 ? [{ key: 'exp', title: `${expired} expired still on the shelf`, where: 'Inventory', act: 'Take them off', to: '/inventory?tab=batches', body: <p className="text-[14px]">They can no longer be sold. Taking them off writes them off the stock.</p> }] : []),
    ...(out.length && can(perms, 'stock.read') ? [{ key: 'out', title: `${out.length} medicine${out.length === 1 ? '' : 's'} out of stock`, where: 'Inventory', act: 'Open Inventory', to: '/inventory?tab=stock&show=out',
      body: <><p className="text-[13px] text-muted">Sold or prescribed in the last 60 days, with nothing unexpired on the shelf.</p><div>{out.map((m: any) => <div key={m.id} className="border-t border-line py-2 text-[14px] font-semibold">{m.name}</div>)}</div></> }] : []),
    ...(s.emi.n ? [{ key: 'emi', title: `${money(s.emi.totalPaise)} EMI not yet paid by the lender`, where: 'Accounts', act: 'Open Accounts', to: '/accounts?tab=due', body: <p className="text-[14px]">{s.emi.n} EMI payment{s.emi.n === 1 ? '' : 's'} counted as received, waiting for the lender to settle.</p> }] : []),
    ...(s.dues.totalPaise ? [{ key: 'due', title: `${money(s.dues.totalPaise)} still due from ${s.dues.patients} patient${s.dues.patients === 1 ? '' : 's'}`, where: 'Accounts', act: 'Open Accounts', to: '/accounts?tab=due', body: <p className="text-[14px]">Consultations, sessions or other charges billed and not yet paid.{s.dues.waitingPaise ? ` ${money(s.dues.waitingPaise)} of it is discounts awaiting approval.` : ''}</p> }] : []),
  ];
  const yc = s.yesterday.closed;
  const max = Math.max(1, ...s.week.map((w: any) => w.totalPaise));
  const tiles: any[] = dash.data?.overview?.perDoctor ?? [];
  const left = s.margin.today.uncostedLines, leftY = s.margin.yesterday.uncostedLines;
  const noCost = (n: number) => `${n} sold line${n === 1 ? '' : 's'} with no cost recorded left out of the margin.`;
  const needsFailed = lost(stock) || lost(asks);

  return (
    <div className="space-y-4">
      <h1 className="sr-only">Clinic</h1>
      {stale.length > 0 && <div role="alert" className="flex flex-wrap items-center gap-2 rounded-[10px] bg-amber-soft px-4 py-2 text-[13px] font-semibold text-amber">Couldn't refresh some figures. What you see may be out of date.<button type="button" className="btn btn-sm" onClick={retry}>Retry</button></div>}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.15fr)]">
        <section className="fd-sheet p-5 anim-fade-up">
          <div className="text-[11.5px] font-bold uppercase tracking-wider text-muted">Yesterday · {dayLabel(s.yesterday.day)}</div>
          <div className="my-2 text-[30px] font-bold tabular-nums">{money(s.yesterday.money.total.total)}</div>
          {SECTIONS.filter(([key]) => (s.yesterday.money[key]?.total ?? 0) !== 0).map(([key, label]) => <Row key={key} a={label} b={money(s.yesterday.money[key].total)} />)}
          <Row a="Cash · UPI · Card" b={mode(s.yesterday.money.total)} />
          <Row a="Pharmacy margin" b={signed(s.margin.yesterday.marginPaise)} />
          {leftY > 0 && <div className="text-[12px] text-muted">{noCost(leftY)}</div>}
          <div className="mt-2 text-[13px] text-muted">{yc ? `Closed by ${yc.by}${yc.cashDiffPaise ? ` · cash ${money(Math.abs(yc.cashDiffPaise))} ${yc.cashDiffPaise < 0 ? 'short' : 'over'}${yc.notes?.cash ? `: “${yc.notes.cash}”` : ''}` : ' · cash matched'}` : <span className="font-semibold text-rose">Not closed yet</span>}</div>
        </section>
        <section className="fd-sheet p-5 anim-fade-up">
          <div className="text-[11.5px] font-bold uppercase tracking-wider text-muted">Today so far</div>
          <div className="my-2 text-[30px] font-bold tabular-nums">{money(s.todayMoney.total.total)}</div>
          <Row a="Patients" b={lost(fd) ? "— Couldn't load" : `${visits.length} · ${waiting.length} waiting`} />
          {can(perms, 'worklist.read') && <Row a="Procedures" b={lost(procs) ? "— Couldn't load" : `${ps.filter((p) => p.state === 'completed').length} of ${ps.length} done`} />}
          <Row a="Pharmacy" b={money(s.todayMoney.pharmacy.total)} />
          <Row a="Pharmacy margin" b={signed(s.margin.today.marginPaise)} />
          {left > 0 && <div className="text-[12px] text-muted">{noCost(left)}</div>}
          {s.todayMoney.refunds?.total ? <Row a="Refunds" b={`−${money(-s.todayMoney.refunds.total)}`} /> : null}
          <Row a="Longest wait now" b={lost(fd) ? "— Couldn't load" : waiting.length ? `${longest} min` : '—'} />
        </section>
        <section className="fd-sheet overflow-hidden anim-fade-up">
          <div className="flex items-baseline gap-2 px-5 pb-2 pt-4"><b className="text-[15px]">Needs you</b>{needs.length > 0 && <span className="text-[13px] text-muted">{needs.length}</span>}</div>
          {needsFailed && <LoadError what="stock and approvals" onRetry={retry} className="border-t border-line" />}
          {needs.length === 0 ? !needsFailed && <div className="px-5 pb-5 text-[13.5px] text-muted">All clear.</div> : needs.map((n) => (
            <button key={n.key} type="button" className={`flex w-full items-center gap-3 border-t border-line px-5 py-3 text-left hover:bg-surface-2 ${open?.key === n.key ? 'bg-surface-2' : ''}`} onClick={() => setOpen(n)}>
              <b className={`text-[14px] ${n.red ? 'text-rose' : ''}`}>{n.title}</b><span className="ml-auto shrink-0 text-[12.5px] text-muted">{n.where}</span></button>))}
        </section>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <section className="fd-sheet p-5 anim-fade-up">
          <div className="flex items-baseline gap-2"><b className="text-[15px]">This week, collected</b><span className="text-[12.5px] text-muted">the same figure as End of day</span></div>
          <div className="mt-4 grid h-[140px] items-end gap-3" style={{ gridTemplateColumns: `repeat(${Math.max(6, s.week.length)}, minmax(0, 1fr))` }} role="img" aria-label={`Collected this week: ${s.week.map((w: any) => `${dayLabel(w.day)} ${money(w.totalPaise)}`).join(', ')}`}>
            {s.week.map((w: any) => <span key={w.day} className="flex h-full flex-col items-center justify-end gap-1.5">
              <b className="text-[12px] tabular-nums">{w.totalPaise ? k(w.totalPaise) : ''}</b>
              <i className={`block w-full max-w-[52px] rounded-t-[7px] rounded-b-[3px] ${w.day === t ? 'bg-clay' : 'bg-line-2'}`} style={{ height: `${Math.round((w.totalPaise / max) * 100)}%` }} />
              <span className="text-[12px] text-muted">{new Date(w.day + 'T00:00:00Z').toLocaleDateString('en-IN', { weekday: 'short', timeZone: 'UTC' })}</span></span>)}
          </div>
        </section>
        <section className="fd-sheet p-5 anim-fade-up">
          <b className="text-[15px]">Doctors today</b>
          {lost(dash) || lost(fd) ? <LoadError what="the doctors' figures" onRetry={retry} /> : <>
          <div className="mt-2 grid grid-cols-[minmax(0,1fr)_64px_72px_110px] gap-x-3 text-[13.5px] tabular-nums">
            {['Doctor', 'Completed', 'Waiting', 'Collected'].map((h, i) => <span key={h} className={`pb-1.5 text-[11.5px] font-bold uppercase tracking-wider text-muted ${i === 3 ? 'text-right' : ''}`}>{h}</span>)}
            {tiles.map((d) => [
              <b key={d.id} className="truncate border-t border-line py-2.5">{d.name}</b>,
              <span key={d.id + 's'} className="border-t border-line py-2.5">{visits.filter((v) => v.practitionerId === d.id && v.status === 'done').length}</span>,
              <span key={d.id + 'w'} className="border-t border-line py-2.5">{waiting.filter((v) => v.practitionerId === d.id).length}</span>,
              <span key={d.id + 'b'} className="border-t border-line py-2.5 text-right">{d.collectedPaise !== null ? money(d.collectedPaise) : '—'}</span>])}
          </div>
          <div className="mt-2 text-[12.5px] text-muted">Collected is money received for each doctor's consultations, less refunds, plus each treatment session they did at its share of the course price, once the patient has paid for it. Pharmacy and money kept as advance are not split by doctor.</div>
          </>}
        </section>
      </div>

      {open && <Drawer title={needs.find((n) => n.key === open.key)?.title ?? 'All done here'} width="max-w-md" onClose={() => setOpen(null)}>
        <div className="flex flex-1 flex-col gap-4">
          {open.body}
          <div className="mt-auto flex gap-2 border-t border-line pt-3.5"><button className="btn btn-primary" onClick={() => nav(open.to)}>{open.act}</button><button className="btn" onClick={() => setOpen(null)}>Later</button></div>
        </div>
      </Drawer>}
    </div>
  );
}

function Row({ a, b }: { a: string; b: string }) {
  return <div className="flex justify-between gap-3 border-t border-line py-1.5 text-[14px] font-semibold tabular-nums"><span className="font-medium text-muted">{a}</span><span>{b}</span></div>;
}
