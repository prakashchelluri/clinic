import { DateInput } from '../controls';
import { useRef, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useNavigate, useOutletContext, useSearchParams } from 'react-router';
import { get, post, patch, qc, today, errText } from '../api';
import { can } from '../App';
import { Chip, Drawer, Floating, Icon, MoreMenu, PageHeader, fmtDate, fmtTime, money, toast, ask } from '../ui';
import { pollEvery } from '../live';
import { DataTable, type Col } from '../table';
import { ScheduleModal } from './Worklist';
import { CourseDialog } from '../courses';

type Out = 'booked' | 'call_later' | 'no_answer' | 'not_interested' | 'confirmed' | 'will_confirm' | 'date_agreed' | 'later';
const OUT: Record<Out, string> = { booked: 'Booked', call_later: 'Call back', no_answer: 'No answer', not_interested: 'Not interested', confirmed: 'Confirmed', will_confirm: 'Will confirm', date_agreed: 'Date agreed', later: 'Later' };
/** What the patient said. "Book now" books; the rest move the follow-up to a stage with its next call day. */
const OUTCOMES: { label: string; out: Out | 'book'; note?: string }[] = [
  { label: 'Book now', out: 'book' }, { label: 'Date agreed', out: 'date_agreed' }, { label: 'Will confirm', out: 'will_confirm' }, { label: 'Call back', out: 'call_later' }, { label: 'No answer', out: 'no_answer' }, { label: 'Later (lead)', out: 'later' },
  // the closing ones take the patient off the list, each with its reason
  { label: 'Declined', out: 'not_interested' }, { label: 'Treated elsewhere', out: 'not_interested', note: 'Treated elsewhere' }, { label: 'Moved away', out: 'not_interested', note: 'Moved away' }, { label: 'Wrong number', out: 'not_interested', note: 'Wrong number' },
];
/** A booked sitting's confirm call: the patient says yes, does not pick up, wants another day (Move), or is not coming (the sitting is postponed). */
const CONFIRM_OUTCOMES: { label: string; out: Out | 'move'; note?: string }[] = [
  { label: 'Confirmed', out: 'confirmed' }, { label: 'No answer', out: 'no_answer' }, { label: 'Call back', out: 'call_later' }, { label: 'Wants another day', out: 'move' }, { label: 'Not coming', out: 'not_interested' },
];
/** Money owed on a treatment: the call is only about when it will be paid; it leaves the list once paid. */
const BALANCE_OUTCOMES: { label: string; out: Out }[] = [{ label: 'Will pay later', out: 'call_later' }, { label: 'No answer', out: 'no_answer' }];
const STAGES: [string, string][] = [['to_contact', 'To contact'], ['call_back', 'Call back'], ['will_confirm', 'Will confirm'], ['date_agreed', 'Date agreed'], ['scheduled', 'Scheduled'], ['didnt_come', "Didn't come"], ['later', 'Later (leads)'], ['closed', 'Not interested']];
const STAGE_LABEL = Object.fromEntries(STAGES) as Record<string, string>;
/** The four tabs (a row is in exactly one) and the Filters panel */
const TAB_LIST: [string, string][] = [['today', 'Call today'], ['overdue', 'Overdue'], ['waiting', 'Upcoming'], ['closed', 'Later & closed']];
type Range = { p: string; from: string; to: string };
type Flt = { reason: string[]; last: string[]; presc: Range; next: Range };
const NO_RANGE: Range = { p: 'any', from: '', to: '' };
const NO_FILTER: Flt = { reason: [], last: [], presc: NO_RANGE, next: NO_RANGE };
const REASONS: [string, string][] = [['review', 'Review visit'], ['missed', "Didn't come"], ['payment', 'Payment due'], ['proc', 'Procedure session']];
const LAST: [string, string][] = [['none', 'Not called yet'], ['no_answer', 'No answer'], ['call_later', 'Call back'], ['will_confirm', 'Will confirm'], ['date_agreed', 'Date agreed']];
const reasonKey = (r: any) => r.kind === 'review' ? 'review' : r.kind === 'balance' ? 'payment' : r.kind.startsWith('missed') ? 'missed' : 'proc';
const isConfirm = (r: any) => r.kind === 'confirm_week' || r.kind === 'confirm_day';
const PROC = ['schedule', 'advised', 'missed_sitting'];
const typeOf = (r: any) => r.kind === 'balance' ? 'payment' : isProc(r) ? 'proc' : 'consult';
const TYPE_LABEL: Record<string, string> = { proc: 'Procedure', consult: 'Consultation', payment: 'Payment' };
/** Consultation or procedure: what the call is about */
const isProc = (r: any) => PROC.includes(r.kind) || isConfirm(r);
/** The reason, short: the table's one line */
/** A phone number that dials: on a phone or tablet it opens the dialer; elsewhere the link does nothing harmful. */
const PhoneLink = ({ phone }: { phone: string }) => <a href={`tel:${phone.replace(/[^\d+]/g, '')}`} className="whitespace-nowrap font-medium tabular-nums text-ink-2 hover:underline" onClick={(e) => e.stopPropagation()}>{phone}</a>;
const reason = (r: any): string => (r.items?.length > 1 ? `Book ${r.items.length}${r.advised ? ` of ${r.advised.total}` : ''} procedures` : undefined) ?? ({ review: 'Review visit', missed_visit: "Didn't come", missed_sitting: "Didn't come", advised: 'Advised', confirm_week: 'Confirm · week before', confirm_day: 'Confirm · day before', balance: 'Payment due' } as Record<string, string>)[r.kind]
  ?? (/to book/.test(r.what) ? 'Book next session' : 'Book first session');
const refresh = () => ['followups', 'worklist', 'bookings', 'orders'].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));

const days = (d: string) => Math.round((Date.parse(d) - Date.parse(today())) / 864e5);
const shift = (d: string, n: number) => { const x = new Date(d + 'T00:00:00'); x.setDate(x.getDate() + n); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };
/** The day a row is to be called: the call-back day the patient asked for, else when it fell due; no date = now. */
const callOn = (r: any): string => r.lastCall?.callbackOn ?? r.dueOn ?? today();
/** No next call to show: closed, or parked without a day. */
const noCall = (r: any) => r.stage === 'closed' || (r.stage === 'later' && !r.lastCall?.callbackOn);
const advisedDay = (r: any): string => String(r.detail?.advisedOn ?? '').slice(0, 10);
/** The day the patient named, or the day the session is booked on */
const agreedDay = (r: any): string => r.sitting?.day ?? (r.stage === 'date_agreed' ? r.lastCall?.agreedOn ?? '' : '');
/** "10 Nov, 11:42 am": when a call was made */
const when = (at: string) => `${fmtDate(at.slice(0, 10))}, ${fmtTime(at.replace(' ', 'T').replace(/([+-]\d{2})$/, '$1:00'))}`;
/** Notes saved before the wording changed read the new way */
const fixNote = (n: string) => n.replace('Done elsewhere', 'Treated elsewhere');
const overdue = (n: number) => `${n} day${n === 1 ? '' : 's'} overdue`;
/** "Ravi · No answer · 2 days ago": who rang last, what came of it, and when */
const lastContact = (r: any): string => {
  const c = r.lastCall; if (!c) return 'Not called yet';
  const n = -days(c.at.slice(0, 10));
  return [String(c.by).split(' (')[0].split(' ')[0], OUT[c.outcome as Out] ?? c.outcome, n <= 0 ? 'today' : n === 1 ? 'yesterday' : `${n} days ago`].join(' · ');
};
/** On hover over the call status: when the last call was and who made it ("Last call 3:40 pm by Lakshmi") */
const lastCallTip = (r: any) => {
  const c = r.lastCall; if (!c) return undefined;
  const t = new Date(c.at.replace(' ', 'T').replace(/([+-]\d{2})$/, '$1:00'));
  return `Last call ${t.toDateString() === new Date().toDateString() ? fmtTime(t.toISOString()) : when(c.at)} by ${String(c.by).split(' (')[0]}`;
};

/** Follow-ups: everyone to ring, where each one stands. A row opens the call in the side drawer. */
export function Calls() {
  const { perms } = useOutletContext<any>(); const nav = useNavigate();
  const [sp, setSp] = useSearchParams();
  const tab = (TAB_LIST.map((t) => t[0]) as string[]).find((x) => x === sp.get('tab')) ?? 'today';
  const setTab = (v: string) => { const p = new URLSearchParams(sp); if (v === 'today') p.delete('tab'); else p.set('tab', v); p.delete('p'); setSp(p, { replace: true }); };
  const [f, setF] = useState<Flt>(NO_FILTER); const [pop, setPop] = useState(false); const filterBtn = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState<string | null>(null); const [start, setStart] = useState<Out | undefined>(); // the outcome the row menu preselects
  const [sitting, setSitting] = useState<any>(null);
  const [estimate, setEstimate] = useState<any>(null); // a prescribed procedure the patient wants the price of
  const [moving, setMoving] = useState<any>(null); // a confirm row whose sitting the patient wants on another day
  const q = useQuery({ queryKey: ['followups', 'all'], queryFn: () => get('/followups?tab=all'), refetchInterval: pollEvery(30000) });
  const all: any[] = q.data?.rows ?? [];
  const canWrite = can(perms, 'worklist.write');
  const canBook = can(perms, 'appointment.write');

  const now = today();
  // the filters in the Filters panel; every tab uses them
  const inRange = (d: string, g: Range, week: [string, string]) => g.p === 'any' || (g.p === 'pick' && !g.from && !g.to) || (!!d && (g.p === 'today' ? d === now : g.p === 'week' ? d >= week[0] && d <= week[1] : g.p === 'month' ? d.slice(0, 7) === now.slice(0, 7) : (!g.from || d >= g.from) && (!g.to || d <= g.to)));
  const passes = (r: any) => (!f.reason.length || f.reason.includes(reasonKey(r))) && (!f.last.length || f.last.includes(r.lastCall?.outcome ?? 'none'))
    && inRange(advisedDay(r), f.presc, [shift(now, -6), now]) && (f.next.p === 'any' || (!noCall(r) && inRange(callOn(r), f.next, [now, shift(now, 7)])));
  // four tabs that never overlap: a row is in exactly one
  const bucket = (r: any): string => {
    if (noCall(r) || r.stage === 'closed' || (r.stage === 'later' && r.waiting)) return 'closed';
    const d = callOn(r); return d > now ? 'waiting' : d === now || advisedDay(r) === now ? 'today' : 'overdue';
  };
  const fit = all.filter(passes);
  const rows = fit.filter((r) => bucket(r) === tab);
  const nFilters = (f.reason.length ? 1 : 0) + (f.last.length ? 1 : 0) + (f.presc.p !== 'any' ? 1 : 0) + (f.next.p !== 'any' ? 1 : 0);
  const rangeText = (g: Range, names: Record<string, string>) => g.p === 'pick' ? [g.from && `from ${fmtDate(g.from)}`, g.to && `to ${fmtDate(g.to)}`].filter(Boolean).join(' ') || 'Pick dates' : names[g.p];

  const log = (r: any, outcome: Out, extra: object = {}) => post('/followups/log', { kind: r.kind, refId: r.refId, patientId: r.patient.id, outcome, ...extra });
  // several rows at once: each gets its own No answer, as if logged one by one
  const many = useMutation({
    mutationFn: async ({ list, send }: { list: any[]; send: boolean }) => { let sent = 0; for (const r of list) for (const [i, it] of (r.items ?? [r]).entries()) { const x: any = await log(it, 'no_answer', { sendMessage: send && i === 0 }); if (x.messaged) sent++; } return { n: list.length, sent }; },
    onSuccess: ({ n, sent }) => { refresh(); toast(`Logged ${n} call${n === 1 ? '' : 's'} as no answer${sent ? `; ${sent} message${sent === 1 ? '' : 's'} on the way` : ''}`); },
    onError: (e) => { refresh(); toast(errText(e), 'err'); },
  });
  const confirmed = useMutation({ mutationFn: (r: any) => log(r, 'confirmed'), onSuccess: () => { refresh(); toast('Confirmed'); }, onError: (e) => { refresh(); toast(errText(e), 'err'); } });

  /** Book: a sitting for a procedure plan, a visit (pre-filled) for everything else. Booking takes the row off the list. */
  const bookable = (r: any) => isConfirm(r) || r.kind === 'balance' || r.stage === 'closed' ? false : (PROC.includes(r.kind) ? canWrite && !!r.recId && !!r.procedureId : canBook);
  const book = (r: any) => {
    if (PROC.includes(r.kind)) { setSitting({ id: r.recId, procedureId: r.procedureId, sittings: r.sittings, dueOn: r.lastCall?.agreedOn ?? r.dueOn, patient: r.patient }); return; }
    const p = new URLSearchParams(sp); p.set('book', '1'); p.set('patient', r.patient.id); p.set('pname', r.patient.fullName);
    if (r.kind === 'review') p.set('rec', r.refId);
    const d = r.lastCall?.agreedOn ?? r.dueOn; if (d && d >= today()) p.set('day', d);
    setSp(p);
  };

  const columns: Col<any>[] = [
    // the name opens the patient's profile
    // the name opens the patient's profile; the number has its own column and dials on a phone or tablet
    { key: 'name', label: 'Patient', fixed: true, sort: (r) => r.patient.fullName.toLowerCase(), csv: (r) => `${r.patient.fullName} · ${r.patient.phone ?? ''}`, cell: (r) => <span className="block"><button type="button" className="text-left font-semibold text-clay hover:underline" onClick={(e) => { e.stopPropagation(); nav(`/patients/${r.patient.id}`); }}>{r.patient.fullName}</button>
      </span> },
    { key: 'phone', label: 'Phone', csv: (r) => r.patient.phone ?? '', cell: (r) => r.patient.phone ? <PhoneLink phone={r.patient.phone} /> : <span className="text-muted">No phone</span> },
    { key: 'reason', label: 'Reason', sort: (r) => reason(r), csv: (r) => `${reason(r)}: ${r.what}`, cell: (r) => { const more = r.items?.length > 1 ? r.items.map((i: any) => i.what.split(' · ')[0]).join(', ') : r.what;
      return <span className="block max-w-[320px]"><span className="whitespace-nowrap font-medium">{reason(r)}</span>{more && more !== reason(r) && more !== 'Review' && <span className="block truncate text-[12.5px] text-muted" title={more}>{more}</span>}</span>; } },
    { key: 'last', label: 'Last call', sort: (r) => r.lastCall?.at ?? '', csv: (r) => lastContact(r), cell: (r) => <span title={lastCallTip(r)} className={`whitespace-nowrap text-ink-2 ${r.lastCall ? 'cursor-help' : ''}`}>{lastContact(r)}{r.lastCall?.attempts > 1 ? <span className="text-muted"> · {r.lastCall.attempts} tries</span> : null}</span> },
    { key: 'stage', label: 'Stage', align: 'center', sort: (r) => STAGES.findIndex(([k]) => k === r.stage), csv: (r) => `${STAGE_LABEL[r.stage] ?? ''} · ${lastContact(r)}`, cell: (r) => <span title={lastCallTip(r)} className={`whitespace-nowrap ${r.lastCall ? 'cursor-help' : ''}`}>{STAGE_LABEL[r.stage] ?? ''}{r.lastCall?.outcome === 'no_answer' ? <span className="text-muted"> · no answer</span> : null}</span> },
    { key: 'due', label: 'Next call', fixed: true, sort: (r) => noCall(r) ? '9999' : callOn(r), csv: (r) => noCall(r) ? '' : callOn(r), cell: (r) => {
      if (noCall(r)) return <span className="text-muted">—</span>;
      const d = callOn(r); const n = days(d);
      return <span className="whitespace-nowrap"><b className="font-semibold">{n === 0 ? 'Today' : n === 1 ? 'Tomorrow' : fmtDate(d)}</b>{n < 0 && <span className="text-[12.5px] font-medium text-rose"> · {overdue(-n)}</span>}</span>;
    } },
    { key: 'agreed', label: 'Agreed date', sort: (r) => agreedDay(r), csv: (r) => agreedDay(r), cell: (r) => <span className="whitespace-nowrap">{agreedDay(r) ? `${fmtDate(agreedDay(r))}${r.sitting ? `, ${fmtTime(r.sitting.startTime)}` : ''}` : <span className="text-muted">—</span>}</span> },
    { key: 'presc', label: 'Prescribed on', sort: (r) => advisedDay(r), csv: (r) => advisedDay(r), cell: (r) => <span className="whitespace-nowrap">{advisedDay(r) ? advisedDay(r) === now ? 'Today' : fmtDate(advisedDay(r)) : <span className="text-muted">—</span>}</span> },
    { key: 'type', label: 'Type', align: 'center', sort: (r) => typeOf(r), csv: (r) => TYPE_LABEL[typeOf(r)], cell: (r) => <Chip tone={typeOf(r) === 'proc' ? 'sage' : typeOf(r) === 'payment' ? 'rose' : 'clay'}>{TYPE_LABEL[typeOf(r)]}</Chip> },
    { key: 'act', label: '', fixed: true, align: 'right', className: 'dt-act', cell: (r) => (
      // one clear action: Log call opens the drawer with every outcome; the everyday ones are also in the menu
      <span className="inline-flex items-center justify-end gap-1.5 whitespace-nowrap">
      {canWrite && r.stage !== 'closed' && <button type="button" className="btn btn-sm" onClick={() => { setStart(undefined); setOpen(r.key); }}>Log call</button>}
      <MoreMenu label={`More actions for ${r.patient.fullName}`} items={[
        { label: 'Mark as no answer', hidden: !canWrite || r.stage === 'closed', onClick: () => many.mutate({ list: [r], send: false }) },
        { label: 'Confirmed', hidden: !canWrite || !isConfirm(r) || r.stage === 'closed', onClick: () => confirmed.mutate(r) },
        { label: 'Book appointment', hidden: !bookable(r), onClick: () => (r.items?.length > 1 ? setOpen(r.key) : book(r)) },
        { label: 'Wants another day…', hidden: !canWrite || !isConfirm(r) || r.stage === 'closed', onClick: () => setMoving(r) },
        { label: 'Call back…', hidden: !canWrite || r.stage === 'closed', onClick: () => { setStart('call_later'); setOpen(r.key); } },
        { label: isConfirm(r) ? 'Not coming…' : 'Close with a reason…', hidden: !canWrite || r.stage === 'closed' || r.kind === 'balance', onClick: () => { setStart('not_interested'); setOpen(r.key); } },
        { label: 'Copy phone number', hidden: !r.patient.phone, onClick: () => navigator.clipboard?.writeText(r.patient.phone).then(() => toast('Number copied'), () => toast('Could not copy', 'err')) },
      ]} /></span>) },
  ];

  const tabs = TAB_LIST.map(([value, label]) => ({ value, label, count: fit.filter((r) => bucket(r) === value).length }));
  const toggle = (a: string[], k: string) => (a.includes(k) ? a.filter((x) => x !== k) : [...a, k]);
  const names = (list: [string, string][], keys: string[]) => keys.map((k) => list.find((x) => x[0] === k)?.[1]).join(', ');
  const chip = (label: string, clear: () => void) => <span key={label} className="dt-tok set"><button type="button" onClick={() => setPop(true)}>{label}</button><button type="button" className="x" aria-label={`Remove: ${label}`} onClick={clear}>×</button></span>;
  const picker = (label: string, g: Range, set: (g: Range) => void, opts: [string, string][], max?: string) => <div>
    <div className="mb-1.5 text-[12.5px] font-semibold text-ink-2">{label}</div>
    <div className="flex flex-wrap gap-1.5">{opts.map(([k, l]) => <button key={k} type="button" className={`toggle-opt ${g.p === k ? 'on' : ''}`} aria-pressed={g.p === k} onClick={() => set({ ...g, p: k })}>{l}</button>)}</div>
    {g.p === 'pick' && <div className="mt-2 flex items-center gap-2 text-[12.5px] text-muted"><DateInput aria-label={`${label}, from`} className="input !w-36 !py-1" max={g.to || max} value={g.from} onChange={(e) => set({ ...g, from: e.target.value })} />to<DateInput aria-label={`${label}, to`} className="input !w-36 !py-1" min={g.from} max={max} value={g.to} onChange={(e) => set({ ...g, to: e.target.value })} /></div>}
  </div>;
  const bar = <>
    <button ref={filterBtn} type="button" className={`dt-ghost ${nFilters ? '!border-clay-line !bg-clay-soft !text-clay-ink' : ''}`} aria-haspopup="dialog" aria-expanded={pop} onClick={() => setPop(!pop)}>
      <Icon name="filter" className="h-3.5 w-3.5 opacity-70" />Filters{nFilters > 0 && <b className="ml-1 rounded-full bg-clay px-1.5 text-[11.5px] text-white">{nFilters}</b>}</button>
    <Floating anchor={filterBtn} open={pop} onClose={() => setPop(false)} align="left" width={440}>
      <div role="dialog" aria-label="Filters" className="space-y-4 p-4">
        <div><div className="mb-1.5 text-[12.5px] font-semibold text-ink-2">Reason</div>
          <div className="flex flex-wrap gap-1.5">{REASONS.map(([k, l]) => <button key={k} type="button" className={`toggle-opt ${f.reason.includes(k) ? 'on' : ''}`} aria-pressed={f.reason.includes(k)} onClick={() => setF({ ...f, reason: toggle(f.reason, k) })}>{l}</button>)}</div></div>
        <div><div className="mb-1.5 text-[12.5px] font-semibold text-ink-2">Last call</div>
          <div className="flex flex-wrap gap-1.5">{LAST.map(([k, l]) => <button key={k} type="button" className={`toggle-opt ${f.last.includes(k) ? 'on' : ''}`} aria-pressed={f.last.includes(k)} onClick={() => setF({ ...f, last: toggle(f.last, k) })}>{l}</button>)}</div></div>
        {picker('Prescribed on', f.presc, (g) => setF({ ...f, presc: g }), [['any', 'Any'], ['today', 'Today'], ['week', 'Last 7 days'], ['month', 'This month'], ['pick', 'Pick dates…']], now)}
        {picker('Next call', f.next, (g) => setF({ ...f, next: g }), [['any', 'Any'], ['today', 'Today'], ['week', 'Next 7 days'], ['pick', 'Pick dates…']])}
        <div className="flex items-center justify-between border-t border-line pt-3"><button type="button" className="dt-link" disabled={!nFilters} onClick={() => setF(NO_FILTER)}>Clear</button>
          <button type="button" className="btn btn-primary" onClick={() => setPop(false)}>Show {rows.length} follow-up{rows.length === 1 ? '' : 's'}</button></div>
      </div>
    </Floating>
    {f.reason.length > 0 && chip(`Reason: ${names(REASONS, f.reason)}`, () => setF({ ...f, reason: [] }))}
    {f.last.length > 0 && chip(`Last call: ${names(LAST, f.last)}`, () => setF({ ...f, last: [] }))}
    {f.presc.p !== 'any' && chip(`Prescribed: ${rangeText(f.presc, { today: 'today', week: 'last 7 days', month: 'this month' })}`, () => setF({ ...f, presc: NO_RANGE }))}
    {f.next.p !== 'any' && chip(`Next call: ${rangeText(f.next, { today: 'today', week: 'next 7 days' })}`, () => setF({ ...f, next: NO_RANGE }))}
    {nFilters > 0 && <button type="button" className="dt-link" onClick={() => setF(NO_FILTER)}>Clear all</button>}
  </>;
  const cols = columns.filter((c) => (c.key !== 'stage' && c.key !== 'agreed') || tab === 'waiting');
  const EMPTY: Record<string, [string, string]> = { today: ['Nothing to call today', 'No calls are due and nothing was prescribed today.'], overdue: ['No overdue calls', 'Every call due before today is done.'], waiting: ['Nothing coming up', 'Calls set for a later day show here: patients who said they will confirm, or named a date.'], closed: ['Nothing here', 'Patients put off for later, and closed ones of the last 90 days, show here.'] };
  const row = all.find((r) => r.key === open) ?? null;

  return (
    <div>
      <PageHeader title="Follow-ups" />
      <DataTable label="Follow-ups"
        id="followups4" exportName={`follow-ups-${now}`} rows={rows} rowKey={(r) => r.key} columns={cols} hiddenByDefault={['presc', 'type']}
        tabs={tabs} tab={tab} onTab={setTab}
        loading={q.isLoading} error={q.error} onRetry={() => q.refetch()} empty={{ title: EMPTY[tab][0], hint: EMPTY[tab][1] }}
        toolbar={bar} onRow={(r) => { setStart(undefined); setOpen(r.key); }} selected={open}
        search={{ placeholder: 'Search by name, phone or patient ID', text: (r) => [r.patient.fullName, r.patient.phone, r.patient.patientNo] }}
        sort={{ key: 'due', dir: tab === 'overdue' ? -1 : 1 }}
        bulk={canWrite && tab !== 'closed' ? (list, clear) => <>
          <button type="button" className="dt-ghost" disabled={many.isPending} onClick={() => many.mutate({ list, send: true }, { onSuccess: clear })}><Icon name="message" className="h-3.5 w-3.5" />No answer, send a message</button>
          <button type="button" className="dt-ghost" disabled={many.isPending} onClick={() => many.mutate({ list, send: false }, { onSuccess: clear })}>No answer</button>
        </> : undefined}
      />
      <div className="mt-2 flex items-center gap-3 px-1 text-[12.5px] text-muted">
        <span>{rows.length} follow-up{rows.length === 1 ? '' : 's'}</span>
      </div>
      {row && <CallDrawer key={row.key + (start ?? '')} row={row} start={start} fees={can(perms, 'fees.see')} canWrite={canWrite && row.stage !== 'closed'} onEstimate={(it: any) => { setOpen(null); setEstimate(it); }} onBook={!(row.items?.length > 1) && bookable(row) ? () => book(row) : undefined} onBookItem={(it: any) => { setOpen(null); book(it); }} onMove={isConfirm(row) && canWrite ? () => setMoving(row) : undefined} onProfile={() => nav(`/patients/${row.patient.id}`)} onClose={() => setOpen(null)} />}
      {moving && <ScheduleModal rec={{ id: moving.recId, procedureId: moving.procedureId, sittings: moving.sittings, patient: moving.patient }} sitting={moving.sitting} onClose={() => { setMoving(null); refresh(); qc.invalidateQueries({ queryKey: ['calendar'] }); }} />}
      {estimate && <CourseDialog rec={{ id: estimate.recId, procedureId: estimate.procedureId, procedure: estimate.detail?.procedure ?? undefined, sittings: estimate.sittings, amountPaise: estimate.detail?.amountPaise, package: estimate.detail?.package, patient: estimate.patient }} patientId={estimate.patient.id} patientName={estimate.patient.fullName} onClose={() => { setEstimate(null); refresh(); }} />}
      {sitting && <ScheduleModal rec={sitting} onClose={() => { setSitting(null); refresh(); qc.invalidateQueries({ queryKey: ['calendar'] }); }} />}
    </div>
  );
}

/** One call in the side drawer: the reason in full, every call so far (date, time, who), and what happened on this one. */
export function CallDrawer({ row, start, noDecline, fees, canWrite, onBook, onBookItem, onEstimate, onMove, onProfile, onClose }: { onEstimate: (item: any) => void; row: any; start?: Out; noDecline?: boolean; fees: boolean; canWrite: boolean; onBook?: () => void; onBookItem: (item: any) => void; onMove?: () => void; onProfile: () => void; onClose: () => void }) {
  const list: { label: string; out: Out | 'book' | 'move'; note?: string }[] = row.kind === 'balance' ? BALANCE_OUTCOMES : isConfirm(row) ? CONFIRM_OUTCOMES : noDecline ? OUTCOMES.filter((y) => y.out !== 'not_interested') : OUTCOMES;
  const [pick, setPick] = useState<number>(() => Math.max(0, list.findIndex((o) => o.out === (start ?? (isConfirm(row) ? 'confirmed' : 'call_later')))));
  const o = list[pick]; const outcome = o.out;
  const [date, setDate] = useState(''); const [agreed, setAgreed] = useState(''); const [note, setNote] = useState(''); const [send, setSend] = useState(true);
  const go = useMutation({
    mutationFn: async (confirmClosedDay?: boolean) => {
      // not coming to a booked sitting: postpone it first (frees the room and the doctor), then log the call
      if (isConfirm(row) && outcome === 'not_interested') await patch(`/procedure-sessions/${row.sitting.id}`, { state: 'postponed', reason: `Not coming: ${[o.note, note.trim()].filter(Boolean).join(' · ')}` });
      // several procedures in the row: the one call is logged on each
      let r: any; for (const [i, it] of (row.items ?? [row]).entries()) r = await post('/followups/log', { kind: it.kind, refId: it.refId, patientId: row.patient.id, outcome, note: [o.note, note.trim()].filter(Boolean).join(' · ') || undefined, callbackOn: outcome === 'call_later' || ((outcome === 'will_confirm' || outcome === 'later') && date) ? date : undefined, agreedOn: outcome === 'date_agreed' ? agreed : undefined, sendMessage: outcome === 'no_answer' && !o.note && i === 0 ? send : undefined, confirmClosedDay });
      return r;
    },
    onSuccess: (r: any) => { refresh(); toast(r.messaged ? 'Saved. A short message is on its way' : 'Saved'); onClose(); },
    onError: async (e: any) => { if (e?.body?.code === 'CLOSED_DAY' && await ask({ title: 'Use this date?', body: `${fmtDate(date)} is a Sunday and the clinic may be closed.`, confirmLabel: 'Use this date' })) go.mutate(true); else toast(errText(e), 'err'); },
  });
  const bad = outcome === 'book' || outcome === 'move' || (outcome === 'call_later' && !date) || (!!date && date < today()) || (outcome === 'date_agreed' && (!agreed || agreed < today())) || (outcome === 'not_interested' && !o.note && note.trim().length < 3);
  const d = callOn(row); const n = days(d); const x = row.detail ?? {}; const items: any[] = row.items?.length > 1 ? row.items : [];
  const facts: [string, string][] = [
    ...(items.length ? [] : [[isProc(row) ? 'Procedure' : 'For', row.what] as [string, string]]),
    ...(x.by || x.advisedOn ? [['Advised by', [x.by, x.advisedOn && fmtDate(String(x.advisedOn).slice(0, 10))].filter(Boolean).join(' · ')] as [string, string]] : []),
...(!items.length && (x.gapDays || (fees && x.amountPaise)) ? [['Plan', [x.gapDays && `Every ${x.gapDays} days`, fees && x.amountPaise && money(x.amountPaise)].filter(Boolean).join(' · ')] as [string, string]] : []),
  ];
  const history: any[] = row.history ?? [];
  return (
    <Drawer title={<button type="button" className="text-left text-clay hover:underline" onClick={onProfile}>{row.patient.fullName}</button>} subtitle={row.patient.phone ? <PhoneLink phone={row.patient.phone} /> : 'No phone'} onClose={onClose} width="max-w-md">
      <div className="space-y-5">
        <section className="space-y-2">
          <div className="flex items-center gap-2"><Chip tone={typeOf(row) === 'proc' ? 'sage' : typeOf(row) === 'payment' ? 'rose' : 'clay'}>{TYPE_LABEL[typeOf(row)]}</Chip><span className="text-[12.5px] text-muted">{STAGE_LABEL[row.stage]}</span>
            {!noCall(row) && <span className={`ml-auto text-[12.5px] font-medium ${n < 0 ? 'text-rose' : 'text-muted'}`}>Call {n === 0 ? 'today' : n === 1 ? 'tomorrow' : fmtDate(d)}{n < 0 ? ` · ${overdue(-n)}` : ''}</span>}</div>
          {!!agreedDay(row) && !row.sitting && <div className="text-[13px]">Patient named <b>{fmtDate(agreedDay(row))}</b>. Call two days before to fix the time.</div>}
          {canWrite && !items.length && row.kind === 'advised' && row.procedureId && <button type="button" className="btn btn-sm btn-primary" onClick={() => onEstimate(row)}><Icon name="rupee" className="h-3.5 w-3.5" />Generate estimate</button>}
          <div className="text-[15px] font-semibold">{reason(row)}</div>
          {row.advised && <div className="text-[13px] text-muted">{row.advised.total} procedures were advised in all; {row.advised.settled > 0 ? `${row.advised.settled} already scheduled or done, ` : ''}{items.length || 1} still to book.</div>}
          <dl className="grid grid-cols-[100px_1fr] gap-x-3 gap-y-1.5 text-[13px]">{facts.flatMap(([k, v]) => [<dt key={`t${k}`} className="text-muted">{k}</dt>, <dd key={`d${k}`}>{v}</dd>])}</dl>
          {items.length > 0 && <div className="divide-y divide-line rounded-[8px] border border-line">{items.map((it) => <div key={it.key} className="flex items-center gap-3 px-3 py-2 text-[13px]">
            <span className="min-w-0 flex-1">{it.what}{fees && it.detail?.amountPaise ? <span className="text-muted"> · {money(it.detail.amountPaise)}</span> : null}</span>
            {canWrite && it.kind === 'advised' && it.procedureId && <button type="button" className="btn btn-sm" onClick={() => onEstimate(it)}>Estimate</button>}
            {canWrite && it.recId && it.procedureId && <button type="button" className="btn btn-sm" onClick={() => onBookItem(it)}><Icon name="calendar" className="h-3.5 w-3.5" />Book</button>}</div>)}</div>}
        </section>
        <section className="space-y-2">
          <div className="text-[13px] font-semibold text-ink-2">Call history · {history.length}</div>
          {history.length === 0 ? <div className="text-[13px] text-muted">Not called yet.</div>
            : <div className="divide-y divide-line rounded-[8px] border border-line">{history.map((c, i) => <div key={i} className="flex gap-3 px-3 py-2 text-[13px]">
              <span className="w-[118px] shrink-0 whitespace-nowrap text-muted">{when(c.at)}</span>
              <span className="min-w-0 flex-1">{OUT[c.outcome as Out] ?? c.outcome}{c.callbackOn ? ` · call back ${fmtDate(c.callbackOn)}` : ''}{c.note ? ` · ${fixNote(c.note)}` : ''}</span>
              <span className="shrink-0 text-muted">{String(c.by).split(' (')[0]}</span></div>)}</div>}
        </section>
        {canWrite && <section className="space-y-3">
          <div className="text-[13px] font-semibold text-ink-2">Call outcome</div>
          <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="How did the call go">{list.map((y, i) => (y.out !== 'book' || onBook) && (y.out !== 'move' || onMove) && <button key={y.label} type="button" role="radio" aria-checked={pick === i} className={`toggle-opt ${pick === i ? 'on' : ''}`} onClick={() => setPick(i)}>{y.label}</button>)}</div>
          {outcome === 'date_agreed' && <div><label className="label" htmlFor="ag">Date the patient named</label><DateInput id="ag" min={today()} className="input !w-auto" value={agreed} onChange={(e) => setAgreed(e.target.value)} /><div className="mt-1 text-xs text-muted">The call to fix the time comes up two days before.</div></div>}
          {(outcome === 'call_later' || outcome === 'will_confirm' || outcome === 'later') && <div><label className="label" htmlFor="cb">{outcome === 'call_later' ? 'Call back on' : outcome === 'later' ? 'Call again on (optional)' : 'Call again on (3 days if left empty)'}</label>
            <div className="flex flex-wrap items-center gap-1.5">
              {([['Tomorrow', 1], ['Next week', 7], ['Next month', 30]] as const).map(([l, k]) => { const v = shift(today(), k); return <button key={l} type="button" className={`toggle-opt ${date === v ? 'on' : ''}`} aria-pressed={date === v} onClick={() => setDate(v)}>{l}</button>; })}
              <DateInput id="cb" min={today()} className="input !w-auto" value={date} onChange={(e) => setDate(e.target.value)} /></div>
              {date && date < today() && <div className="mt-1 text-xs text-rose" role="alert">Pick today or a later date</div>}</div>}
          {outcome === 'no_answer' && !o.note && row.patient.phone && <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="accent-clay" checked={send} onChange={(e) => setSend(e.target.checked)} />Send a short message with the clinic number</label>}
          {outcome === 'book' && <div className="text-sm text-muted">Book the visit or session; that takes the patient off the list.</div>}
          {outcome === 'move' && <div className="text-sm text-muted">Pick the new day and time; the patient is called again before it.</div>}
          {outcome !== 'book' && outcome !== 'move' && <div><label className="label" htmlFor="nt">{outcome === 'not_interested' && !o.note ? 'Why (required)' : 'Note (optional)'}</label><input id="nt" className="input" maxLength={180} value={note} onChange={(e) => setNote(e.target.value)} /></div>}
        </section>}
        {canWrite && <div className="modal-foot"><button className="btn btn-ghost" onClick={onClose}>Cancel</button>
          {outcome === 'move' ? <button className="btn btn-primary" onClick={() => { onClose(); onMove?.(); }}><Icon name="calendar" />Move</button>
            : outcome === 'book' ? <button className="btn btn-primary" onClick={() => { onClose(); onBook?.(); }}><Icon name="calendar" />Book appointment</button>
            : <button className="btn btn-primary" disabled={bad || go.isPending} onClick={() => go.mutate(undefined)}><Icon name="check" />Save call</button>}</div>}
      </div>
    </Drawer>
  );
}
