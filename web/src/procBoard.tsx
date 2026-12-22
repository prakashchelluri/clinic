import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate, useOutletContext } from 'react-router';
import { get, qc, today } from './api';
import { can } from './App';
import { Drawer, Empty, Icon, LoadError as Failed, PageSearchBox, Skeleton, TableScroll, fmtDate, fmtTime, money, usePageSearch } from './ui';
import { FlagChips } from './flags';
import { ScheduleModal } from './pages/Worklist';
import { CourseDialog } from './courses';
import { pollEvery } from './live';
import { Stale } from './stale';

/** A failed request is not an empty day: say so, with Retry. */
export const LoadError = ({ onRetry }: { onRetry: () => void }) => <Failed className="card" onRetry={onRetry} />;
/** Clash kinds from the server, in plain words. */
const CLASH: Record<string, string> = { room: 'Room in use', doctor: 'Already busy', off_hours: 'Outside working hours', room_blocked: 'Room closed', break: 'Doctor on break', leave: 'Doctor on leave', other: 'Doctor not available', patient: 'This patient already has a session' };
export const clashLabel = (k: string) => CLASH[k] ?? k;

type Stage = 'behind' | 'due' | 'booked' | 'advised' | 'finished';
const FILTERS: [Stage | 'all', string][] = [['all', 'All'], ['behind', 'Overdue'], ['booked', 'Booked'], ['finished', 'Completed']];
/** What each filter means: the same tests the server uses to put a plan there. */
const MEANS: Record<string, string> = { behind: 'A session was missed, or the next one was due before today, and none is booked.', due: 'Sessions left, no date booked yet, and not overdue.', booked: 'The next session has a date.', advised: 'Advised by the doctor; no price agreed and no session booked yet.', finished: 'Every session is done.' };
const ORDER: Stage[] = ['behind', 'due', 'booked', 'advised', 'finished'];
const day = (d: string) => new Date(d + 'T00:00:00Z').toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
const daysLate = (d: string) => Math.round((Date.parse(today()) - Date.parse(d)) / 864e5);
const refresh = () => ['procedure-plans', 'worklist', 'psessions', 'courses'].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));

/** Where the course stands, in two lines: what, then why. */
function standing(p: any): { t: string; sub: string; tone: string } {
  const n = p.next?.sittingNo ?? p.doneSittings + 1;
  if (p.stage === 'finished') return { t: p.finishedOn ? `Completed ${fmtDate(p.finishedOn)}` : 'Completed', sub: `All ${p.sittings} sessions done`, tone: 'text-muted' };
  if (p.stage === 'booked') return { t: `${day(p.next.day)}, ${fmtTime(p.next.startTime)}`, sub: `Session ${n} · ${p.next.approval === 'draft' ? 'Not sent for approval' : p.next.approval !== 'approved' ? 'Approval pending' : p.next.confirmed ? 'Approved · Confirmed' : 'Approved · Not confirmed'}`, tone: 'text-sage' };
  if (p.stage === 'advised') {
    const q = p.quote; const cold = q?.state === 'expired';
    return { t: cold ? 'Went quiet' : 'Not started', sub: `Advised ${fmtDate(p.advisedOn.slice(0, 10))}${q ? ` · quote ${cold ? 'expired' : 'valid to'} ${fmtDate(q.validUntil)}` : ' · no quote yet'}`, tone: cold ? 'text-rose' : 'text-amber' };
  }
  if (p.stage === 'behind') return p.missed ? { t: `Missed ${day(p.missed.day)}`, sub: `Session ${p.missed.sittingNo ?? n} · not rebooked`, tone: 'text-rose' } : { t: `${daysLate(p.dueOn)} day${daysLate(p.dueOn) === 1 ? '' : 's'} overdue`, sub: `Was due ${fmtDate(p.dueOn)} · not booked`, tone: 'text-rose' };
  return { t: p.dueOn ? `Due ${day(p.dueOn)}` : 'Not booked', sub: `Session ${n} · not booked yet`, tone: 'text-amber' };
}
/** What each kind of price means, for the tooltip. */
const PRICE_HELP: Record<string, string> = { 'Standard price': "The clinic's price list rate, before any discount.", 'Custom price': "A price the doctor set for this patient, instead of the price list.", 'Package price': 'The patient\'s share of a package price (the package is sold at one discounted price).' };
/** The money on one line: due first, or Paid in full, or the total price before anything is paid. Null when the user cannot see fees. */
function moneyLine(p: any): [string, string, string?] | null {
  if (p.listPaise == null) return null;
  if (p.totalPaise == null) { const k = p.package ? 'Package price' : p.amountPaise ? 'Custom price' : 'Standard price'; return [`${money(p.listPaise)} total`, p.stage === 'advised' ? k : k + ', paid per session', PRICE_HELP[k]]; }
  return p.stillToPayPaise ? [`${money(p.stillToPayPaise)} due`, `${money(p.paidPaise ?? 0)} paid of ${money(p.totalPaise)} total`] : ['Paid in full', `${money(p.totalPaise)} total`];
}
const Dots = ({ p }: { p: any }) => (
  <span className="inline-flex flex-wrap items-center gap-1" aria-label={`${p.doneSittings} of ${p.sittings} done`}>
    {Array.from({ length: p.sittings }, (_, i) => <i key={i} className={`inline-block h-2.5 w-2.5 rounded-full ${i < p.doneSittings ? 'bg-sage' : i === p.doneSittings && p.next ? 'ring-2 ring-inset ring-sage' : 'ring-[1.5px] ring-inset ring-line'}`} />)}
  </span>
);
const SIT: Record<string, [string, string]> = { done: ['Done', 'bg-sage text-white'], confirmed: ['Booked', 'ring-2 ring-inset ring-sage text-sage'], in_progress: ['In the room', 'ring-2 ring-inset ring-sage text-sage'], missed: ['No-show', 'ring-2 ring-inset ring-rose text-rose'], planned: ['Not booked', 'ring-[1.5px] ring-inset ring-line text-muted'], cancelled: ['Not booked', 'ring-[1.5px] ring-inset ring-line text-muted'], postponed: ['Postponed', 'ring-[1.5px] ring-inset ring-line text-muted'] };

/** Every procedure course in one list: filter by where it stands, a row opens the course on the right. */
export function CourseList() {
  const nav = useNavigate(); const { perms } = useOutletContext<any>();
  const [f, setF] = useState<Stage | 'all'>('all'); const [sel, setSel] = useState<string | null>(null);
  const [act, setAct] = useState<'schedule' | 'course' | 'pay' | null>(null);
  const [q] = usePageSearch('Search by name, phone or patient ID');
  const r = useQuery({ queryKey: ['procedure-plans'], queryFn: () => get('/procedure-plans'), refetchInterval: pollEvery(30000) });
  if (r.isError && !r.data) return <Failed what="the courses" className="card" onRetry={() => r.refetch()} />;
  if (!r.data) return <Skeleton rows={6} />;
  // a plan with nothing booked yet is a follow-up, not a treatment in progress
  const all: any[] = (r.data.plans as any[]).filter((p) => p.stage !== 'advised' && p.stage !== 'due').sort((a, b) => ORDER.indexOf(a.stage) - ORDER.indexOf(b.stage) || String(a.next?.day ?? a.dueOn ?? '').localeCompare(String(b.next?.day ?? b.dueOn ?? '')));
  const needle = q.trim().toLowerCase();
  const found = needle ? all.filter((p) => `${p.patient.fullName} ${p.patient.phone ?? ''} ${p.procedure}`.toLowerCase().includes(needle)) : all;
  const rows = found.filter((p) => f === 'all' || p.stage === f);
  const showMoney = all.some((p) => p.listPaise != null);
  const d = all.find((p) => p.id === sel);
  // one primary next step on a row that needs one: a missed or unbooked session first, else money owed
  const go = (e: React.MouseEvent, p: any, a: 'schedule' | 'pay') => { e.stopPropagation(); setSel(p.id); setAct(a); };
  const step = (p: any) => {
    if ((p.stage === 'behind' || p.stage === 'due') && can(perms, 'worklist.write')) return <button className="btn btn-sm btn-primary" onClick={(e) => go(e, p, 'schedule')}>{p.missed ? 'Reschedule' : 'Book next session'}</button>;
    if (p.stage !== 'advised' && p.totalPaise != null && p.stillToPayPaise > 0) return <button className="btn btn-sm btn-primary" onClick={(e) => go(e, p, 'pay')}>Collect payment</button>;
    return null;
  };
  if (!all.length) return <div className="card"><Empty icon="check" title="No procedure courses yet" hint="They appear here when the doctor advises a procedure." /></div>;
  return (
    <div className="space-y-3">
      {r.isError && <Stale className="" onRetry={() => r.refetch()} />}
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Show courses">
        <PageSearchBox placeholder="Search by name, phone or patient ID" className="order-last ml-auto !h-9 w-full sm:w-[300px]" />
        {FILTERS.map(([k, t]) => { const n = k === 'all' ? found.length : found.filter((p) => p.stage === k).length;
          return <button key={k} title={MEANS[k]} className={`toggle-opt ${f === k ? 'on' : ''}`} aria-pressed={f === k} onClick={() => { setF(k); setSel(null); }}>{t} <b className="ml-1">{n}</b></button>; })}
      </div>
      <div className="text-[12.5px] text-muted">{f === 'all' ? 'Overdue: a session was missed or its date has passed. Procedures not yet booked are on Follow-ups.' : MEANS[f]}</div>
      <TableScroll label="Treatment plans" className="card !p-0">
        <table className="w-full text-sm">
          <thead><tr className="bg-surface-2 text-left text-[11px] font-bold uppercase tracking-wider text-muted"><th className="px-4 py-2.5">Patient</th><th className="px-4">Procedure</th><th className="px-4">Progress</th><th className="px-4 text-center">Next session</th>{showMoney && <th className="px-4">Payment</th>}<th className="px-4">Done by</th><th className="px-4"><span className="sr-only">Next step</span></th></tr></thead>
          <tbody>
            {rows.map((p) => { const s = standing(p); const m = moneyLine(p);
              return (
                <tr key={p.id} className={`cursor-pointer border-t border-line/60 hover:bg-surface-2 ${sel === p.id ? '!bg-sage-soft' : ''}`} onClick={() => setSel(p.id)}>
                  <td className="px-4 py-3"><button className="text-left font-bold" onClick={(e) => { e.stopPropagation(); setSel(p.id); }}>{p.patient.fullName}</button> <FlagChips flags={p.patient.flags} /><div className="text-xs text-muted">{p.patient.phone ?? p.patient.patientNo}</div></td>
                  <td className="px-4">{p.procedure}<div className="text-xs text-muted">{p.sittings} session{p.sittings === 1 ? '' : 's'}{p.gapDays ? ` · every ${p.gapDays} days` : ''}</div></td>
                  <td className="px-4"><Dots p={p} /><div className="text-xs text-muted">{p.doneSittings} of {p.sittings} done</div></td>
                  <td className="px-4 text-center"><b className={s.tone}>{s.t}</b><div className="text-xs text-muted">{s.sub}</div></td>
                  {showMoney && <td className="px-4" title={m?.[2]}>{m?.[0]}<div className="text-xs text-muted">{m?.[1]}{m?.[2] && <span aria-hidden> ⓘ</span>}</div></td>}
                  <td className="px-4">{p.doctor ?? '—'}</td>
                  <td className="px-4 text-right">{step(p)}</td>
                </tr>); })}
            {!rows.length && <tr><td colSpan={7} className="px-4 py-10 text-center text-sm text-muted">No treatment plans here{needle ? ` for “${q.trim()}”` : ''}.</td></tr>}
          </tbody>
        </table>
      </TableScroll>
      {d && !act && <CourseSide p={d} canBook={can(perms, 'worklist.write')} onClose={() => setSel(null)} onSchedule={() => setAct('schedule')} onCourse={() => setAct('course')} onPay={() => setAct('pay')} onRecord={() => nav(`/patients/${d.patient.id}`)} />}
      {d && act === 'schedule' && <ScheduleModal rec={{ id: d.id, procedureId: d.procedureId, sittings: d.sittings, dueOn: d.dueOn, patient: d.patient }} sitting={d.next ?? undefined} onClose={() => { setAct(null); refresh(); }} />}
      {d && (act === 'course' || act === 'pay') && <CourseDialog payNow={act === 'pay'} rec={{ id: d.id, procedureId: d.procedureId, procedure: d.procedure, sittings: d.sittings, amountPaise: d.amountPaise, package: d.package, patient: d.patient }} patientId={d.patient.id} patientName={d.patient.fullName} onClose={() => { setAct(null); refresh(); }} />}
    </div>
  );
}

/** One course on the right: where it stands, each sitting, the money, and the one or two things to do next. */
function CourseSide({ p, canBook, onClose, onSchedule, onCourse, onPay, onRecord }: { p: any; canBook: boolean; onClose: () => void; onSchedule: () => void; onCourse: () => void; onPay: () => void; onRecord: () => void }) {
  const s = standing(p); const open = p.stage !== 'finished';
  return (
    <Drawer title={p.patient.fullName} subtitle={`${p.procedure} · ${p.sittings} sessions${p.gapDays ? `, every ${p.gapDays} days` : ''}${p.doctor ? ` · ${p.doctor}` : ''}`} width="max-w-md" onClose={onClose}>
    <div className="flex flex-1 flex-col gap-4">
      <div className="rounded-xl bg-surface-2 px-4 py-3"><b className={s.tone}>{s.t}</b><div className="text-xs text-muted">{s.sub}</div></div>
      <div>
        <b className="text-sm">Sessions</b>
        {p.ledger.map((l: any) => { const [label, cls] = SIT[l.state] ?? [l.state, '']; const isNext = p.next && l.n === (p.next.sittingNo ?? p.doneSittings + 1) && l.state !== 'done';
          const what = isNext ? `Booked ${day(p.next.day)}, ${fmtTime(p.next.startTime)}` : l.day && l.state !== 'planned' && l.state !== 'cancelled' ? `${label} ${fmtDate(l.day)}` : l.n === p.doneSittings + 1 && open && p.stage !== 'advised' ? 'Due, not booked' : 'Not booked';
          return <div key={l.n} className="grid grid-cols-[26px_minmax(0,1fr)_auto] items-center gap-2.5 border-t border-line/60 py-2 text-sm">
            <span className={`grid h-[22px] w-[22px] place-items-center rounded-full text-[11px] font-bold ${isNext ? SIT.confirmed[1] : cls}`}>{l.n}</span>
            <span>{what}{l.did ? <span className="block text-xs text-muted">{l.did}</span> : null}</span>
            <span className="text-xs text-muted">{l.paid ? (l.prepaid ? 'prepaid' : 'paid') : l.state === 'done' && l.amountPaise ? `${money(l.amountPaise)} due` : ''}</span>
          </div>; })}
      </div>
      {p.totalPaise != null && <div className="grid grid-cols-3 gap-2 text-xs text-muted">
        {[['Total', p.totalPaise], ['Paid', p.paidPaise ?? 0], ['Due', p.stillToPayPaise ?? 0]].map(([k, v]) => <div key={k} className="rounded-xl bg-surface-2 px-3 py-2.5">{k}<b className="block text-base text-ink">{money(v)}</b></div>)}
      </div>}
      {p.stage === 'advised' && p.quote && <div className="text-xs text-muted">Estimate {p.quote.number}, {p.quote.state === 'expired' ? 'expired' : 'valid to'} {fmtDate(p.quote.validUntil)}</div>}
      <div className="flex flex-wrap gap-2 border-t border-line/60 pt-4">
        {p.stage === 'advised' ? <button className="btn btn-sm btn-primary" onClick={onCourse}>Estimate and payment</button>
          : open && canBook ? <button className="btn btn-sm btn-primary" onClick={onSchedule}>{p.next ? 'Move session' : `Schedule session ${p.doneSittings + 1}`}</button> : null}
        {p.stage !== 'advised' && (p.totalPaise == null ? open : p.stillToPayPaise > 0) && <button className="btn btn-sm" onClick={p.totalPaise == null ? onCourse : onPay}>{p.totalPaise == null ? 'Price & payments' : 'Collect payment'}</button>}
        <button className="btn btn-sm" onClick={onRecord}><Icon name="eye" />View profile</button>
      </div>
    </div>
    </Drawer>
  );
}
