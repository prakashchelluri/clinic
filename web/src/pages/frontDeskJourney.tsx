import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useNavigate, useOutletContext } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { dialable, get } from '../api';
import { can } from '../App';
import { TakePayment } from '../takePayment';
import { openPrint } from '../printPreview';
import { FlagChips } from '../flags';
import { Chip, Drawer, Floating, Icon, LoadError, Num, money, fmtTime, slotText } from '../ui';
import { ReportDialog, type Order } from './TestReports';
import '../frontdesk.css';

/** The front desk as each patient's journey: Check-in → Initial screening → Doctor → Tests & procedures → Reports → Done. */

const hhmm = (iso: string) => fmtTime(iso);
const minsSince = (iso: string) => Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
const live = (r: any) => r.status !== 'cancelled';
const openRecs = (v: any) => (v.recommendations ?? []).filter((r: any) => r.status === 'open');
const recName = (r: any) => r.kind === 'procedure' ? `${r.procedure ?? 'Procedure'}${r.sittings ? ` × ${r.sittings}` : ''}` : r.kind === 'investigation' ? (r.notes || 'Test') : 'Review visit';
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
const CALL_OUTCOME: Record<string, string> = { booked: 'Booked', call_later: 'Asked to call back', no_answer: 'No answer', confirmed: 'Confirmed', not_interested: 'Declined' };
/** One procedure's standing for the desk: what was decided, when, and the next thing to do. */
const procState = (r: any) => {
  const last = [...(r.contactLog ?? [])].reverse()[0];
  const when = last?.at ? new Date(last.at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) : '';
  const logged = [when && `Logged ${when}`, last?.note].filter(Boolean).join(' · ');
  if (r.kind !== 'procedure') return { text: r.status === 'open' ? 'Pending' : 'Done', tone: 'text-muted', icon: r.status === 'open' ? 'amber' : 'sage', sub: '', action: '' };
  if (r.status === 'cancelled') return { text: last?.outcome === 'not_interested' ? 'Declined' : 'Cancelled', tone: 'text-rose', icon: 'rose', sub: logged, action: '' };
  if (r.nextSitting) { const s = r.nextSitting; const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
    return { text: `Session booked ${s.day === today ? 'today' : new Date(s.day + 'T00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}, ${slotText(s.startTime, s.endTime)}`, tone: 'text-sage', icon: 'sage', sub: '', action: '' }; }
  if (r.status === 'done') return { text: 'Completed', tone: 'text-sage', icon: 'sage', sub: '', action: '' };
  return { text: last ? (CALL_OUTCOME[last.outcome] ?? last.outcome) : 'Not booked yet', tone: 'text-amber', icon: 'amber', sub: logged, action: 'Open on profile' };
};

type Tone = 'sage' | 'amber' | 'sky' | 'rose' | '';
const TOK: Record<Tone, string> = { sage: 'bg-sage-soft text-sage', amber: 'bg-amber-soft text-amber', sky: 'bg-sky-soft text-sky', rose: 'bg-rose-soft text-rose', '': 'bg-paper-2 text-ink' };

/** How long a wait is fine; the ring on a token fills toward it and turns amber once it is passed. ponytail: one number for every clinic, a setting when a clinic asks. */
const WAIT_TARGET_MIN = 30;

/** Send in, with an arrow that walks through the door. */
export function SendIn({ ok, why, onClick, small = true }: { ok: boolean; why: string; onClick: () => void; small?: boolean }) {
  return <><button className={`fd-send btn ${small ? 'btn-sm' : ''} btn-primary`} disabled={!ok} title={why} onClick={onClick}>
    <span className="fd-door"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 12h12M11 6l6 6-6 6" /></svg></span>
    {!ok && why.startsWith('Room') ? 'Room full' : 'Send in'}</button>
    {!ok && why !== 'Send the patient in to the doctor' && <span className="self-center text-[12.5px] font-medium text-amber">{why}</span>}</>;
}

/** The stage tiles: one ink drop slides and stretches to the chosen stage; a count that goes up pulses once. */
export function StageStrip({ items, tab, onTab, extra }: { items: [string, string, number, boolean, React.ReactNode?][]; tab: string; onTab: (k: any) => void; extra?: React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null); const [drop, setDrop] = useState<{ x: number; w: number } | null>(null);
  useLayoutEffect(() => {
    const el = box.current?.querySelector<HTMLElement>(`[data-k="${tab}"]`);
    setDrop(el ? { x: el.offsetLeft, w: el.offsetWidth } : null);
  }, [tab, items.length]);
  const prev = useRef<Record<string, number>>({}); const [pulse, setPulse] = useState<Record<string, number>>({});
  const born = useRef(Date.now()); // counts that arrive while the page loads are not news
  useEffect(() => {
    const up: Record<string, number> = {}; const settled = Date.now() - born.current > 4000;
    for (const [k, , n] of items) { if (settled && prev.current[k] !== undefined && n > prev.current[k]) up[k] = Date.now(); prev.current[k] = n; }
    if (Object.keys(up).length) setPulse((p) => ({ ...p, ...up }));
  }, [items.map((i) => i[2]).join()]);
  return (
    <div ref={box} className="fd-tiles mb-3 no-print" role="tablist" aria-label="Stage">
      {drop && <i aria-hidden="true" className="fd-drop" style={{ width: drop.w, transform: `translateX(${drop.x}px)` }} />}
      {items.map(([k, l, n, hot, sub]) => (
        <button key={`${k}:${pulse[k] ?? 0}`} data-k={k} role="tab" aria-selected={tab === k} className={`fd-tile shrink-0 ${pulse[k] ? 'fd-pulse' : ''}`} onClick={() => onTab(k)}>
          <span className="fd-lbl">{l}</span>
          <span className={`text-[22px] font-extrabold leading-none tabular-nums ${hot && tab !== k ? 'text-clay' : ''}`}><Num value={n} /></span>{sub && <span className="fd-sub">{sub}</span>}</button>))}
      {extra}
    </div>);
}

type StepState = 'done' | 'now' | 'next' | 'skip';
function Step({ i = 0, state, title, meta, last, children }: { i?: number; state: StepState; title: string; meta?: string; last?: boolean; children?: React.ReactNode }) {
  const dot = state === 'done' ? 'bg-clay' : state === 'now' ? 'bg-surface shadow-[inset_0_0_0_4px_var(--color-amber)]' : 'bg-surface shadow-[inset_0_0_0_2px_var(--color-line-2)]';
  return (
    <li className="grid grid-cols-[22px_minmax(0,1fr)] gap-x-3.5">
      <div className="flex flex-col items-center" style={{ '--i': i } as React.CSSProperties}><i className={`fd-dot mt-[3px] h-3.5 w-3.5 shrink-0 rounded-full ${dot} ${state === 'skip' ? 'opacity-50' : ''}`} />{!last && <i className={`fd-rail min-h-[18px] w-0.5 flex-1 ${state === 'done' ? 'bg-clay' : 'bg-line'}`} />}</div>
      <div className={`min-w-0 ${last ? '' : 'pb-4'}`}>
        <div className={`flex flex-wrap items-baseline gap-x-2 text-[14px] font-bold ${state === 'next' || state === 'skip' ? 'text-muted' : ''}`}>{title}{meta && <span className="text-[12.5px] font-medium text-muted">{meta}</span>}</div>
        {children}
      </div>
    </li>);
}

/** One patient's day, top to bottom; the open tasks sit inside the step they belong to. */
export function JourneyPanel({ v, order, screening, inLine, arrangeSlot, canDesk, onSendIn, onToJunior, canSend, onClose, action, keyHint }: {
  /** show the desk's F9 on the bill button */ keyHint?: boolean; v: any; order?: any; screening: 'off' | 'first' | 'required'; inLine: number; arrangeSlot: ((part: 'tests' | 'procedures' | 'rest') => React.ReactNode) | null; canDesk: boolean; /** the doctor's one button (Start consultation…) */ action?: React.ReactNode;
  onSendIn: (id: string) => void; onToJunior?: (id: string) => void; canSend: (v: any) => { ok: boolean; why: string }; onClose: () => void;
}) {
  const nav = useNavigate();
  const [upload, setUpload] = useState<string | null>(null); // the test whose report is being added, right here in the drawer
  const d = v.details ?? {}; const left = v.status === 'left';
  const waiting = ['waiting', 'screened'].includes(v.status);
  const recs = (v.recommendations ?? []).filter(live); const open = openRecs(v);
  // a declined or cancelled procedure stays on the list, with why and when, so the desk sees what was decided
  const procs = (v.recommendations ?? []).filter((r: any) => r.kind === 'procedure' && (live(r) || (r.contactLog ?? []).length > 0));
  const reviews = recs.filter((r: any) => r.kind === 'followup');
  const tests = recs.filter((r: any) => r.kind === 'investigation');
  const complaints: string[] = String(d.complaint ?? '').split(',').map((x) => x.trim()).filter(Boolean);
  const seen = v.status === 'done' || !!v.completedAt;
  const held = v.encounterStatus === 'awaiting_reports';
  const closed = !!d.checkoutClosedAt || (seen && open.length === 0);
  const finished = left || (seen && closed && !held);

  // the step titles are the doctors' names; the meta keeps the role so a name alone still reads
  const junior = d.screenedBy ?? d.juniorBy;
  // the screening step is only there when there is something to say about it
  const screened = !!d.screenedAt || v.status === 'intake' || (v.status === 'waiting' && screening === 'required');
  const vit: [StepState, string] = v.status === 'intake' ? ['now', junior ? 'junior doctor · with them now' : 'with them now'] : d.screenedAt ? ['done', `${hhmm(d.screenedAt)}${junior ? ' · junior doctor' : ''}`] : ['next', 'junior doctor sees them first'];
  const toJunior = canDesk && onToJunior && v.status === 'waiting' ? <button className="btn btn-sm" onClick={() => onToJunior(v.id)}>Send to junior doctor</button> : null;
  const doc: [StepState, string] = left ? ['skip', 'left without seeing the doctor'] : seen ? ['done', [v.completedAt && hhmm(v.completedAt), v.doctor && 'doctor'].filter(Boolean).join(' · ')]
    : v.status === 'in_consult' ? ['now', `in the room${d.calledAt ? ` since ${hhmm(d.calledAt)} · ${minsSince(d.calledAt)} min` : ''}`] : ['next', `${v.doctor ? 'doctor' : 'no doctor picked'}${inLine ? ` · ${inLine === 1 ? 'next' : `${inLine}th in line`}` : ''}`];
  const openTests = open.filter((r: any) => r.kind === 'investigation').length;
  const openProcs = open.filter((r: any) => r.kind === 'procedure').length;
  const tst: [StepState, string] = held ? ['now', order ? `${order.got} of ${order.tests.length} reports in${order.got === order.tests.length ? ' · doctor to review' : ''}` : 'reports awaited']
    : !seen ? ['next', ''] : openTests ? ['now', `${openTests} pending`] : ['done', 'none pending'];
  const prc: [StepState, string] = !seen ? ['next', ''] : openProcs ? ['now', `${openProcs} pending`] : ['done', 'none pending'];
  // the desk's buttons, once the doctor has finished and something is still to be done or shown
  const arranged = !!arrangeSlot && seen && (open.length > 0 || procs.length > 0);
  const list = (rows: any[]) => <ul className="mt-1 space-y-2 text-[13px]">{rows.map((r: any) => { const p = procState(r);
    return <li key={r.id} className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <span className="flex min-w-0 flex-1 items-start gap-2"><i className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${p.icon === 'sage' ? 'bg-sage' : p.icon === 'rose' ? 'bg-rose' : p.icon === 'amber' ? 'bg-amber' : 'bg-line-2'}`} />
        <span className="min-w-0"><b className="text-ink">{recName(r)}</b><div className={`text-[12.5px] ${p.tone}`}>{p.text}</div>{p.sub && <div className="text-[12px] text-muted">{p.sub}</div>}</span></span>
      {p.action && canDesk && <button className="btn btn-sm" onClick={() => nav(`/patients/${v.patient.id}`)}>{p.action}</button>}
    </li>; })}</ul>;

  return (
    <Drawer onClose={onClose} width="max-w-md"
      title={<span className="flex flex-wrap items-center gap-2"><span className="rounded-lg bg-paper-2 px-2 py-0.5 text-[14px] font-extrabold tabular-nums">{v.opNumber}</span><button type="button" className="text-left hover:underline" onClick={() => nav(`/patients/${v.patient.id}`)}>{v.patient.fullName}</button><FlagChips flags={v.patient.flags} /></span>}
      subtitle={[[v.patient.ageYears, v.patient.sex].filter(Boolean).join(' '), v.patient.patientNo, v.patient.phone].filter(Boolean).join(' · ')}>
      <div className="flex flex-1 flex-col gap-4">

      {action}
      <PatientActions patientId={v.patient.id} name={v.patient.fullName} billKey={keyHint} />
      {/* what the patient came with, on its own; vitals live on the patient profile */}
      {complaints.length > 0 && <section><div className="mb-1.5 text-[12.5px] font-semibold text-muted">Complaints</div><div className="flex flex-wrap gap-1.5">{complaints.map((c) => <Chip key={c}>{c}</Chip>)}</div></section>}
      <ol className="m-0 list-none p-0">
        <Step i={0} state="done" title="Checked in" meta={`${hhmm(v.arrivedAt)} · ${v.category}`} />
        {screened && <Step i={1} state={vit[0]} title={junior ?? 'Junior doctor'} meta={vit[1]}>{toJunior && <div className="mt-2">{toJunior}</div>}</Step>}
        <Step i={2} state={doc[0]} title={v.doctor ?? 'Doctor'} meta={doc[1]}>
          {seen && v.rxCount > 0 && <div className="mt-0.5 text-[12.5px] text-muted">{plural(v.rxCount, 'medicine')} · the pharmacy has the Rx</div>}
          {canDesk && waiting && (() => { const c = canSend(v); return <div className="mt-2 flex flex-wrap gap-2"><SendIn ok={c.ok} why={c.why} onClick={() => onSendIn(v.id)} />{!screened && toJunior}</div>; })()}
        </Step>
        {tests.length > 0 && <Step i={3} state={tst[0]} title="Tests" meta={tst[1]}>
          {arranged && openTests > 0 && <div className="mt-2">{arrangeSlot('tests')}</div>}
          <div className="mt-1.5 space-y-1.5 text-[12.5px] text-muted">{tests.map((r: any) => { const t = order?.tests.find((x: any) => x.name === r.notes);
            return <div key={r.id} className="flex items-center gap-2"><span className="min-w-0 flex-1"><b className="text-ink">{recName(r)}</b>{t && held && <> · {t.receivedAt ? <b className="text-sage">Report in</b> : t.expectedOn ? `expected ${new Date(t.expectedOn).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}` : 'report pending'}</>}</span>
              {canDesk && held && t && !t.receivedAt && <button type="button" className="btn btn-sm shrink-0" onClick={() => setUpload(t.id)}><Icon name="plus" className="h-3.5 w-3.5" />Upload report</button>}</div>; })}
            {held && <div>The consultation stays open until the doctor sees the reports.</div>}</div>
          {upload && order && <ReportDialog order={order} testId={upload} onClose={() => setUpload(null)} />}
        </Step>}
        {(procs.length > 0 || (arranged && v.rxInjections > 0)) && <Step i={4} state={prc[0]} title="Procedures" meta={prc[1]}>
          {arranged ? <div className="mt-2">{arrangeSlot('procedures')}</div> : list(procs)}
        </Step>}
        <Step i={5} last state={finished ? 'done' : 'next'} title={left ? 'Left' : 'Done'} meta={finished ? (left ? 'did not see the doctor' : 'nothing left open') : held ? 'when the doctor has seen the reports' : ''}>
          {arranged ? <div className="mt-2">{arrangeSlot('rest')}</div> : reviews.length > 0 && list(reviews)}
        </Step>
      </ol>

      <div className="flex flex-wrap items-center gap-2 border-t border-line pt-3.5">
        <button className="btn btn-sm" onClick={() => nav(`/patients/${v.patient.id}`)}>Profile</button>
        {v.encounterId && !left && <button className="btn btn-sm" onClick={() => openPrint({ title: 'Prescription', rx: v.encounterId })}><Icon name="print" className="h-3.5 w-3.5" />Rx</button>}
        {v.due?.length > 0 && <Chip tone="rose">{money(v.due.reduce((x: number, c: any) => x + c.amountPaise - (c.paidPaise ?? 0), 0))} due</Chip>}
      </div>
      </div>
    </Drawer>);
}

/** The two things the desk does for any patient on the calendar without leaving the Dashboard: bill them, and type in a lab result that came in. */
export type MoreItem = { label: string; icon?: any; onClick: () => void; danger?: boolean; gapBefore?: boolean };
/** Under the main button: Create bill and Add lab results always shown, every other action of the drawer under More. */
export function PatientActions({ patientId, name, more = [], billKey }: { patientId: string; name: string; more?: MoreItem[]; billKey?: boolean }) {
  const [moreOpen, setMoreOpen] = useState(false); const moreBtn = useRef<HTMLButtonElement>(null);
  const { perms } = useOutletContext<any>() ?? {};
  const canBill = can(perms ?? [], 'payment.record'); const canLab = can(perms ?? [], 'document.write');
  const orders = useQuery<{ orders: Order[] }>({ queryKey: ['orders'], queryFn: () => get('/orders'), enabled: canLab });
  const [billing, setBilling] = useState(false); const [picking, setPicking] = useState(false); const [lab, setLab] = useState<{ o: Order; t: string } | null>(null);
  // the patient's tests still waiting for a result
  const waiting = (orders.data?.orders ?? []).filter((o) => o.patient.id === patientId).flatMap((o) => o.tests.filter((t) => !t.receivedAt && !t.reviewedAt).map((t) => ({ o, t })));
  if (!canBill && !canLab && !more.length) return null;
  const ordersFailed = orders.isError && !orders.data; // not the same as "no tests waiting"
  const addLab = () => waiting.length === 1 ? setLab({ o: waiting[0].o, t: waiting[0].t.id }) : setPicking(!picking);
  return (
    <div className="space-y-2">
      <div className="flex gap-2 [&>.btn]:flex-1">
        {canBill && <button type="button" className="btn justify-center" onClick={() => setBilling(true)}><Icon name="plus" className="h-3.5 w-3.5" />Create bill{billKey && <kbd className="kbd ml-1">F9</kbd>}</button>}
        {canLab && <button type="button" className="btn justify-center" disabled={!waiting.length} title={waiting.length || ordersFailed ? '' : 'No tests waiting for a result'} aria-expanded={waiting.length > 1 ? picking : undefined} onClick={addLab}><Icon name="plus" className="h-3.5 w-3.5" />Add lab results</button>}
        {more.length > 0 && <><button ref={moreBtn} type="button" className="btn !flex-none" aria-haspopup="menu" aria-expanded={moreOpen} onClick={() => setMoreOpen(!moreOpen)}>More<Icon name="chevR" className="h-3.5 w-3.5 rotate-90" /></button>
          <Floating anchor={moreBtn} open={moreOpen} onClose={() => setMoreOpen(false)} width={240}>
            <div role="menu" className="p-1.5">{more.map((m) => <div key={m.label}>{m.gapBefore && <div className="my-1.5 border-t border-line" />}
              <button type="button" role="menuitem" className={`flex w-full items-center gap-2.5 rounded-[8px] px-2.5 py-2 text-left text-[14px] hover:bg-paper-2 ${m.danger ? 'text-rose' : ''}`} onClick={() => { setMoreOpen(false); m.onClick(); }}>
                {m.icon && <Icon name={m.icon} className={`h-4 w-4 ${m.danger ? '' : 'text-muted'}`} />}{m.label}</button></div>)}</div>
          </Floating></>}
      </div>
      {canLab && ordersFailed && <LoadError what="the waiting tests" className="!py-1" onRetry={() => orders.refetch()} />}
      {picking && waiting.length > 1 && <div className="rounded-[10px] border border-line p-1">{waiting.map(({ o, t }) =>
        <button key={t.id} type="button" className="flex w-full items-center justify-between rounded-[8px] px-3 py-2 text-left text-[13.5px] hover:bg-surface-2" onClick={() => { setPicking(false); setLab({ o, t: t.id }); }}>
          <b className="font-semibold">{t.name}</b><span className="text-[12px] text-muted">{t.expectedOn ? `expected ${new Date(t.expectedOn).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}` : 'pending'}</span></button>)}</div>}
      {billing && <TakePayment patientId={patientId} patientName={name} onClose={() => setBilling(false)} />}
      {lab && <ReportDialog order={lab.o} testId={lab.t} onClose={() => setLab(null)} />}
    </div>);
}


