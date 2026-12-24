import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useNavigate, useOutletContext } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { dialable, get } from '../api';
import { can } from '../App';
import { TakePayment } from '../takePayment';
import { openPrint } from '../printPreview';
import { FlagChips } from '../flags';
import { Chip, Drawer, Icon, LoadError, MoreMenu, Num, money, fmtTime, slotText } from '../ui';
import { printReceipt } from '../invoices';
import { orderedTests } from '../testPricing';
import { useLabTests } from '../blockedTests';
import { ReportDialog, type Order } from './TestReports';
import '../frontdesk.css';

/** The front desk as each patient's journey: Check-in → Initial screening → Doctor → Tests & procedures → Reports → Done. */

const hhmm = (iso: string) => fmtTime(iso);
const minsSince = (iso: string) => Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
/** 8 min, 1 h 20 m: how long someone has waited */
export const waitText = (m: number) => (m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} m`);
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
          <span className={`text-2xl font-extrabold leading-none tabular-nums ${hot && tab !== k ? 'text-clay' : ''}`}><Num value={n} /></span>{sub && <span className="fd-sub">{sub}</span>}</button>))}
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
        <div className={`flex flex-wrap items-baseline gap-x-2 text-base font-bold ${state === 'next' || state === 'skip' ? 'text-muted' : ''}`}>{title}{meta && <span className="text-xs font-medium text-muted">{meta}</span>}</div>
        {children}
      </div>
    </li>);
}

const MAIN = 'btn btn-primary w-full justify-center !min-h-[46px] !text-base';
type PanelProps = { /** show the desk's F9 on the bill button */ keyHint?: boolean; v: any; order?: any; screening: 'off' | 'first' | 'required'; inLine: number; arrangeSlot: ((part: 'tests' | 'procedures' | 'rest') => React.ReactNode) | null; canDesk: boolean; /** the doctor's one button (Start consultation…) */ action?: React.ReactNode;
  onSendIn: (id: string) => void; /** who can screen; more than one: each is offered by name */ juniors?: { id: string; name: string }[]; onToJunior?: (id: string, junior?: { id: string; name: string }) => void; canSend: (v: any) => { ok: boolean; why: string }; onClose: () => void; onChangeDoctor?: (v: any) => void; onLeft?: (v: any) => void };

/** The receptionist's drawer: the same lines in the same places at every stage, each with its own button. */
function DeskPanel({ v, order, screening, inLine, arrangeSlot, onSendIn, onToJunior, juniors = [], canSend, onClose, keyHint, onChangeDoctor, onLeft }: PanelProps) {
  const nav = useNavigate();
  const { perms } = useOutletContext<any>() ?? {}; const canPay = can(perms ?? [], 'payment.record');
  const [upload, setUpload] = useState<string | null>(null); const [collecting, setCollecting] = useState<boolean | null>(null); // true: with the advised tests ticked
  const d = v.details ?? {}; const left = v.status === 'left';
  const waiting = ['waiting', 'screened'].includes(v.status);
  const seen = v.status === 'done' || !!v.completedAt; const held = v.encounterStatus === 'awaiting_reports';
  const recs = (v.recommendations ?? []).filter(live);
  const tests = recs.filter((r: any) => r.kind === 'investigation');
  const tl = useQuery({ queryKey: ['timeline', v.patient.id], queryFn: () => get(`/patients/${v.patient.id}/timeline`), enabled: canPay });
  const labTests = useLabTests();
  // this visit's charges, and anything else the patient still owes
  // a test or procedure paid at the desk has no visit on it: it counts when it is for this visit's advice, or was billed the same day after they came
  const sameDay = (iso: string) => new Date(iso) >= new Date(v.arrivedAt) && new Date(iso).toDateString() === new Date(v.arrivedAt).toDateString();
  const ofVisit = (c: any) => c.visitId ? c.visitId === v.id : recs.some((r: any) => r.id === c.recommendationId) || sameDay(c.createdAt);
  const charges: any[] = ((tl.data as any)?.charges ?? []).filter((c: any) => c.status !== 'cancelled' && (ofVisit(c) || c.status === 'due'));
  const owed: number = (tl.data as any)?.outstandingPaise ?? 0;
  const unbilled = tl.data && tests.length ? orderedTests(tests, { tests: labTests, charges: (tl.data as any).charges }).reduce((n, x) => n + (x.status === 'ready' ? x.paise! : 0), 0) : 0;
  const counts = (c: any) => c.status !== 'waived' && c.status !== 'refunded'; // money given up or given back is neither paid nor due
  const total = charges.filter(counts).reduce((n, c) => n + c.amountPaise - (c.creditedPaise ?? 0), 0) + unbilled; const due = owed + unbilled;
  const fee = charges.filter((c) => c.visitId === v.id);
  const feePaid = ((tl.data as any)?.payments ?? []).filter((p: any) => fee.some((c) => c.id === p.chargeId) && p.receiptNo);
  const chip: [string, 'amber' | 'sky' | 'sage' | ''] = left ? ['Left', ''] : v.status === 'in_consult' ? [`With doctor${d.calledAt ? ` ${minsSince(d.calledAt)} min` : ''}`, 'sky']
    : v.status === 'intake' ? ['With junior doctor', 'sky'] : seen ? [held ? 'Reports pending' : v.completedAt ? `Seen at ${hhmm(v.completedAt)}` : 'Seen', held ? 'amber' : 'sage'] : [`Waiting ${waitText(minsSince(v.arrivedAt))}`, 'amber'];
  const send = waiting ? canSend(v) : null;
  const printRx = () => openPrint({ title: 'Prescription', rx: v.encounterId });
  const main = send?.ok ? <button type="button" className={MAIN} onClick={() => onSendIn(v.id)}>Send in</button>
    : canPay && due > 0 ? <button type="button" className={MAIN} onClick={() => setCollecting(unbilled > 0)}>Collect {money(due)}</button>
      : seen && !held && v.encounterId && v.rxCount > 0 && !recs.some((r: any) => r.status === 'open') ? <button type="button" className={MAIN} onClick={printRx}>Print prescription</button> : null;
  const why = send && !send.ok && send.why !== 'Send the patient in to the doctor' ? send.why : v.status === 'in_consult' || v.status === 'intake' ? 'Nothing to do until the doctor finishes' : null;
  const collectIsMain = canPay && due > 0 && !send?.ok;
  return (
    <Drawer onClose={onClose} width="max-w-md"
      title={<span className="flex flex-wrap items-center gap-2"><span className="rounded-lg bg-paper-2 px-2 py-0.5 text-base font-extrabold tabular-nums">{v.opNumber}</span><span>{v.patient.fullName}</span><FlagChips flags={v.patient.flags} /></span>}
      subtitle={[v.patient.patientNo, [v.patient.ageYears, v.patient.sex].filter(Boolean).join(' '), v.patient.phone].filter(Boolean).join(' · ')}>
      <div className="flex flex-1 flex-col">
        <div className="mb-3 flex flex-wrap gap-1.5"><Chip tone={chip[1]}>{chip[0]}</Chip>{waiting && inLine > 0 && <Chip tone="sky">{inLine === 1 ? 'Next in line' : `${inLine} in line`}</Chip>}{v.status === 'screened' && <Chip tone="sage">Screened</Chip>}</div>
        {!seen && d.complaint && <DRow title="Came for" note={d.complaint} />}
        {!seen && !left && <DRow title={v.doctor ?? 'No doctor picked'} note={v.status === 'in_consult' && d.calledAt ? `Sent in at ${hhmm(d.calledAt)}` : screening === 'required' && v.status === 'waiting' ? 'Screening first' : null}>
          {waiting && onChangeDoctor && <button type="button" className="btn btn-sm" onClick={() => onChangeDoctor(v)}>Change</button>}</DRow>}
        {!seen && fee.length > 0 && <DRow title="Consultation fee" note={`${money(fee.reduce((n, c) => n + c.amountPaise, 0))} ${fee.some((c) => c.status === 'due') ? 'due' : fee.some((c) => c.status === 'paid') ? 'paid' : fee[0].status}`}>
          {feePaid[0] && <button type="button" className="btn btn-sm" onClick={() => printReceipt(feePaid[0].receiptNo)}>Receipt</button>}</DRow>}
        {arrangeSlot && seen && !left && <>{arrangeSlot('tests')}{arrangeSlot('procedures')}{arrangeSlot('rest')}</>}
        {held && order && order.tests.map((t: any) => <DRow key={t.id} title={t.name} note={t.receivedAt ? 'Report added' : 'Report not added yet'}>
          {!t.receivedAt && <button type="button" className="btn btn-sm" onClick={() => setUpload(t.id)}>Upload</button>}</DRow>)}
        {seen && v.encounterId && v.rxCount > 0 && <DRow title="Prescription" note={`${plural(v.rxCount, 'medicine')} · sent to pharmacy`}><button type="button" className="btn btn-sm" onClick={printRx}>Print</button></DRow>}
        {canPay && tl.isError && !tl.data && <LoadError what="what is due" onRetry={() => tl.refetch()} />}
        {canPay && total > 0 && <div className="grid grid-cols-3 gap-2 border-t border-line py-3">
          {([['Total', total, ''], ['Paid', total - due, 'text-sage'], ['Due', due, 'text-rose']] as const).filter(([l, n]) => l !== 'Due' || n > 0).map(([l, n, c]) => <div key={l}><div className="text-xs text-muted">{l}</div><div className={`text-lg font-bold tabular-nums ${c}`}>{money(n)}</div></div>)}</div>}
        <DrawerFoot patientId={v.patient.id} name={v.patient.fullName} billKey={keyHint} pay={!collectIsMain} main={main} why={why} onProfile={() => nav(`/patients/${v.patient.id}`)}
          more={[...(juniors.length > 1 ? juniors : [juniors[0]]).map((j) => ({ label: juniors.length > 1 ? `Screening: ${j!.name}` : 'Send for screening', hidden: !(onToJunior && v.status === 'waiting'), onClick: () => onToJunior?.(v.id, j) })),
            { label: 'Print prescription', hidden: !(v.encounterId && !left && !seen), onClick: printRx },
            { label: 'Left without consultation', danger: true, hidden: !(onLeft && waiting), onClick: () => { onLeft?.(v); onClose(); } }]} />
        {upload && order && <ReportDialog order={order} testId={upload} onClose={() => setUpload(null)} />}
        {collecting !== null && <TakePayment patientId={v.patient.id} patientName={v.patient.fullName} tickTests={collecting} onClose={() => setCollecting(null)} />}
      </div>
    </Drawer>);
}

/** One patient's day, top to bottom. The desk gets its own action drawer; the doctor keeps the steps. */
export function JourneyPanel(props: PanelProps) {
  return props.canDesk ? <DeskPanel {...props} /> : <Journey {...props} />;
}

function Journey({ v, order, screening, inLine, onClose, action }: PanelProps) {
  const nav = useNavigate();
  const d = v.details ?? {}; const left = v.status === 'left';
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
  const doc: [StepState, string] = left ? ['skip', 'left without seeing the doctor'] : seen ? ['done', [v.completedAt && hhmm(v.completedAt), v.doctor && 'doctor'].filter(Boolean).join(' · ')]
    : v.status === 'in_consult' ? ['now', `in the room${d.calledAt ? ` since ${hhmm(d.calledAt)} · ${minsSince(d.calledAt)} min` : ''}`] : ['next', `${v.doctor ? 'doctor' : 'no doctor picked'}${inLine ? ` · ${inLine === 1 ? 'next' : `${inLine}th in line`}` : ''}`];
  const openTests = open.filter((r: any) => r.kind === 'investigation').length;
  const openProcs = open.filter((r: any) => r.kind === 'procedure').length;
  const tst: [StepState, string] = held ? ['now', order ? `${order.got} of ${order.tests.length} reports in${order.got === order.tests.length ? ' · doctor to review' : ''}` : 'reports awaited']
    : !seen ? ['next', ''] : openTests ? ['now', `${openTests} pending`] : ['done', 'none pending'];
  const prc: [StepState, string] = !seen ? ['next', ''] : openProcs ? ['now', `${openProcs} pending`] : ['done', 'none pending'];
  const list = (rows: any[]) => <ul className="mt-1 space-y-2 text-sm">{rows.map((r: any) => { const p = procState(r);
    return <li key={r.id} className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <span className="flex min-w-0 flex-1 items-start gap-2"><i className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${p.icon === 'sage' ? 'bg-sage' : p.icon === 'rose' ? 'bg-rose' : p.icon === 'amber' ? 'bg-amber' : 'bg-line-2'}`} />
        <span className="min-w-0"><b className="text-ink">{recName(r)}</b><div className={`text-xs ${p.tone}`}>{p.text}</div>{p.sub && <div className="text-xs text-muted">{p.sub}</div>}</span></span>
    </li>; })}</ul>;

  return (
    <Drawer onClose={onClose} width="max-w-md"
      title={<span className="flex flex-wrap items-center gap-2"><span className="rounded-lg bg-paper-2 px-2 py-0.5 text-base font-extrabold tabular-nums">{v.opNumber}</span><button type="button" className="text-left hover:underline" onClick={() => nav(`/patients/${v.patient.id}`)}>{v.patient.fullName}</button><FlagChips flags={v.patient.flags} /></span>}
      subtitle={[[v.patient.ageYears, v.patient.sex].filter(Boolean).join(' '), v.patient.patientNo, v.patient.phone].filter(Boolean).join(' · ')}>
      <div className="flex flex-1 flex-col gap-4">

      {action}
      {/* what the patient came with, on its own; vitals live on the patient profile */}
      {complaints.length > 0 && <section><div className="mb-1.5 text-xs font-semibold text-muted">Complaints</div><div className="flex flex-wrap gap-1.5">{complaints.map((c) => <Chip key={c}>{c}</Chip>)}</div></section>}
      <ol className="m-0 list-none p-0">
        <Step i={0} state="done" title="Checked in" meta={`${hhmm(v.arrivedAt)} · ${v.category}`} />
        {screened && <Step i={1} state={vit[0]} title={junior ?? 'Junior doctor'} meta={vit[1]} />}
        <Step i={2} state={doc[0]} title={v.doctor ?? 'Doctor'} meta={doc[1]}>
          {seen && v.rxCount > 0 && <div className="mt-0.5 text-xs text-muted">{plural(v.rxCount, 'medicine')} · the pharmacy has the Rx</div>}
        </Step>
        {tests.length > 0 && <Step i={3} state={tst[0]} title="Tests" meta={tst[1]}>
          <div className="mt-1.5 space-y-1.5 text-xs text-muted">{tests.map((r: any) => { const t = order?.tests.find((x: any) => x.name === r.notes);
            return <div key={r.id} className="flex items-center gap-2"><span className="min-w-0 flex-1"><b className="text-ink">{recName(r)}</b>{t && held && <> · {t.receivedAt ? <b className="text-sage">Report in</b> : t.expectedOn ? `expected ${new Date(t.expectedOn).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}` : 'report pending'}</>}</span></div>; })}
            {held && <div>The consultation stays open until the doctor sees the reports.</div>}</div>
        </Step>}
        {procs.length > 0 && <Step i={4} state={prc[0]} title="Procedures" meta={prc[1]}>
          {list(procs)}
        </Step>}
        <Step i={5} last state={finished ? 'done' : 'next'} title={left ? 'Left' : 'Done'} meta={finished ? (left ? 'did not see the doctor' : 'nothing left open') : held ? 'when the doctor has seen the reports' : ''}>
          {reviews.length > 0 && list(reviews)}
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

/** One line of a patient's drawer: what it is, where it stands, and its own buttons. Any line can be done in any order. */
export function DRow({ title, note, tone = 'text-muted', children }: { title: React.ReactNode; note?: React.ReactNode; tone?: string; children?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-line py-3">
      <div className="min-w-0 grow basis-44"><div className="text-base font-semibold">{title}</div>{note && <div className={`text-xs ${tone}`}>{note}</div>}</div>
      {children && <div className="ml-auto flex flex-wrap items-center gap-2">{children}</div>}
    </div>);
}

/** The bottom of a patient's drawer, the same for every patient: the one main button (or why there is none), then
 *  Collect payment, Profile and More. */
export type MoreItem = { label: string; onClick: () => void; danger?: boolean; hidden?: boolean };
export function DrawerFoot({ patientId, name, main, why, more = [], billKey, pay = true, onProfile }: { patientId: string; name: string; main?: React.ReactNode; why?: React.ReactNode; more?: MoreItem[]; billKey?: boolean; /** false when the main button already collects */ pay?: boolean; onProfile: () => void }) {
  const { perms } = useOutletContext<any>() ?? {};
  const canBill = can(perms ?? [], 'payment.record'); const canLab = can(perms ?? [], 'document.write');
  const orders = useQuery<{ orders: Order[] }>({ queryKey: ['orders'], queryFn: () => get('/orders'), enabled: canLab });
  const [billing, setBilling] = useState(false); const [lab, setLab] = useState<{ o: Order; t: string } | null>(null);
  // the patient's tests still waiting for a result
  const waiting = (orders.data?.orders ?? []).filter((o) => o.patient.id === patientId).flatMap((o) => o.tests.filter((t) => !t.receivedAt && !t.reviewedAt).map((t) => ({ o, t })));
  return (
    <div className="sticky bottom-0 mt-auto space-y-2.5 border-t border-line bg-surface pb-1 pt-3.5">
      {why && <div className="text-center text-xs text-muted">{why}</div>}
      {main}
      {canLab && orders.isError && !orders.data && <LoadError what="the waiting tests" className="!py-1" onRetry={() => orders.refetch()} />}
      <div className="flex flex-wrap justify-center gap-2">
        {pay && canBill && <button type="button" className="btn btn-sm" onClick={() => setBilling(true)}>Collect payment{billKey && <kbd className="kbd ml-1">F9</kbd>}</button>}
        <button type="button" className="btn btn-sm" onClick={onProfile}>Profile</button>
        <MoreMenu text="More" items={[...waiting.map(({ o, t }) => ({ label: `Add result: ${t.name}`, onClick: () => setLab({ o, t: t.id }) })), ...more]} />
      </div>
      {billing && <TakePayment patientId={patientId} patientName={name} onClose={() => setBilling(false)} />}
      {lab && <ReportDialog order={lab.o} testId={lab.t} onClose={() => setLab(null)} />}
    </div>);
}
