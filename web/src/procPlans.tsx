import { useState } from 'react';
import { useNavigate, useOutletContext } from 'react-router';
import { useMutation, useQuery } from '@tanstack/react-query';
import { errText, get, post, qc, today } from './api';
import { valuesLine } from './procForm';
import { can } from './App';
import { Chip, Icon, LoadError, MoreMenu, fmtDate, fmtTime, money, toast } from './ui';
import { nextStep } from './procStep';
import { ScheduleModal } from './pages/Worklist';
import { CallDrawer } from './pages/Followups';
import { ProcedureDrawer } from './procDrawer';
import { CancelPlanDialog, EditPlanDrawer } from './planEdit';
import { sessionsOf } from './procedureSettings';
import { CollectButton, treatmentOf } from './takePayment';
import { joinList } from './encounterDetail';

type Stage = 'ongoing' | 'completed' | 'expired' | 'cancelled';
type Filter = Stage | 'noshow'; // 'noshow' cuts across the stages: any card with a session the patient did not come for
const STAGES: [Filter, string][] = [['ongoing', 'Ongoing'], ['noshow', 'No-show'], ['completed', 'Completed'], ['expired', 'Expired'], ['cancelled', 'Cancelled']];
const LIVE = (s: any) => s.state !== 'cancelled'; // a session on hold or missed is still this procedure's session
const STATE: Record<string, [string, string]> = { completed: ['Completed', 'sage'], in_progress: ['In progress', 'sky'], confirmed: ['Booked', 'sky'], missed: ['No-show', 'rose'], postponed: ['On hold', 'amber'] };
const nowTime = () => new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Kolkata' });
const shortDay = (d: string) => fmtDate(`${d}T00:00:00`);
/** "3–8", "4", "2, 5–8" */
const ranges = (ns: number[]) => ns.reduce((out: number[][], n) => { const last = out.at(-1); if (last && n === last[1] + 1) last[1] = n; else out.push([n, n]); return out; }, []).map(([a, b]) => (a === b ? `${a}` : `${a}–${b}`)).join(', ');

/** The patient's procedures: one card per procedure (or per package, its procedures together). Each card says the one thing to do next
 *  (see procStep.ts); everything else sits in its ⋯ menu, and the sessions open below it when asked for. */
export function ProcedurePlans({ patientId, patientName, patientPhone, plans, sessions, missed, calls, courses, procName, onOpen, encounters, onVisit }: { calls: any[]; missed: any[]; encounters: any[]; onVisit: (encounterId: string) => void; patientId: string; patientName: string; patientPhone?: string | null; plans: any[]; sessions: any[]; courses: any[]; procName: (r: any) => string; onOpen: (r: any) => void }) {
  const { perms, cfg, me } = useOutletContext<any>(); const nav = useNavigate();
  const [open, setOpen] = useState<string | null>(null); // a session's drawer
  const [shownSessions, setShownSessions] = useState<Record<string, boolean>>({});
  const [editing, setEditing] = useState<any[] | null>(null); const [cancelling, setCancelling] = useState<any[] | null>(null);
  const [calling, setCalling] = useState<{ r: any; g: any[] } | null>(null); // log what the patient said about a procedure not booked yet
  const [scheduling, setScheduling] = useState<{ r: any; sitting?: any } | null>(null); // book the next session, or move one
  const canWrite = can(perms, 'worklist.write'); const fees = can(perms, 'fees.see'); const manage = canWrite && fees;
  const sitsOf = (r: any) => sessions.filter((x) => x.recommendationId === r.id && LIVE(x));
  const doneOf = (r: any) => sitsOf(r).filter((x) => x.state === 'completed').length;
  const courseOf = (r: any) => courses.find((c) => c.recommendationId === r.id);
  // someone without fees gets no courses, so the plan's own date is what says it has run out
  const validUntilOf = (r: any): string | null => courseOf(r)?.validUntil ?? r.validUntil ?? null;
  const expiredOf = (r: any) => { const c = courseOf(r); return c ? !!c.expired : !!r.validUntil && r.validUntil < today(); };
  const stageOf = (r: any): Stage => {
    if (r.status === 'cancelled') return 'cancelled';
    if ((r.sittings && doneOf(r) >= r.sittings) || r.status === 'done') return 'completed';
    if (expiredOf(r)) return 'expired';
    return 'ongoing';
  };
  // a package's procedures are one card; anything else is a card of its own
  const groups = [...new Map(plans.map((r) => [r.package?.group ?? r.id, plans.filter((x) => (x.package?.group ?? x.id) === (r.package?.group ?? r.id))])).values()];
  const stageOfGroup = (rs: any[]): Stage => { const st = rs.map(stageOf); return st.every((s) => s === 'cancelled') ? 'cancelled' : st.includes('expired') ? 'expired' : st.every((s) => s === 'completed' || s === 'cancelled') ? 'completed' : 'ongoing'; };
  // booked, and its time went by without it starting, is a no-show too, before anyone marks it
  const gone = (s: any) => s.state === 'confirmed' && (s.day < today() || (s.day === today() && s.endTime <= nowTime()));
  const noShowsOf = (r: any) => sitsOf(r).filter((x) => x.state === 'missed' || (r.status !== 'cancelled' && gone(x))).sort((a, b) => a.sittingNo - b.sittingNo);
  const inFilter = (f: Filter) => groups.filter((g) => (f === 'noshow' ? g.some((r) => noShowsOf(r).length) : stageOfGroup(g) === f));
  const count = (f: Filter) => inFilter(f).length;
  const [tab, setTab] = useState<Filter>(() => STAGES.find(([k]) => count(k) > 0)?.[0] ?? 'ongoing');
  const shown = inFilter(tab);

  const confirm = useMutation({ mutationFn: (id: string) => post(`/procedure-sessions/${id}/confirm`, { confirmed: true }),
    onSuccess: () => { ['timeline', 'procedure-session', 'psessions', 'calendar', 'worklist'].forEach((k) => qc.invalidateQueries({ queryKey: [k] })); toast('Marked confirmed by the patient'); }, onError: (e) => toast(errText(e), 'err') });

  const defOf = (r: any, k: number) => { const p = cfg?.procedures?.find((x: any) => x.id === r.procedureId); return p?.sessions?.length ? sessionsOf(p)[k - 1] : undefined; };
  const stepOf = (r: any) => nextStep({ cancelled: r.status === 'cancelled', completed: stageOf(r) === 'completed', expired: stageOf(r) === 'expired',
    priceAgreed: fees ? !!courseOf(r) : null, sessions: sitsOf(r), today: today(), now: nowTime(), myId: me?.practitionerId });

  // the calls about it since the price was agreed and since its last session: older ones are about something already settled
  const callsOf = (r: any) => { const since = [courseOf(r)?.createdAt ?? '', ...sitsOf(r).map((x) => x.day)].sort().at(-1)!; return calls.filter((c) => c.refId === r.id && c.createdAt > since).sort((a, b) => b.createdAt.localeCompare(a.createdAt)); };
  const said = (c: any) => {
    const note = c.note ? ` · ${c.note}` : '';
    const what = c.outcome === 'call_later' && c.callbackOn ? `Call back on ${shortDay(c.callbackOn)}` : c.outcome === 'no_answer' ? 'No answer' : c.outcome === 'will_confirm' ? 'Patient will confirm' : c.outcome === 'date_agreed' && c.agreedOn ? `Patient named ${shortDay(c.agreedOn)}` : c.outcome === 'later' ? 'Patient wants it later' : 'Called';
    return `${what}${note} (${String(c.byName).split(' (')[0]}, ${shortDay(c.createdAt.slice(0, 10))})`;
  };

  /** The strip under a procedure: what comes next, in words, and the one button that does it (none when it is not this person's to do). */
  const step = (r: any, g: any[]) => {
    const { kind, k, session: s } = stepOf(r); const of = `Session ${k}`;
    const at = s ? `${s.day === today() ? 'today' : shortDay(s.day)}${s.startTime ? `, ${fmtTime(s.startTime)}` : ''}` : '';
    const btn = (label: string, onClick: () => void, primary = true) => ({ label, onClick, primary });
    const view = s ? btn('View session', () => setOpen(s.id), false) : undefined;
    let text = ''; let act: ReturnType<typeof btn> | undefined;
    if (kind === 'cancelled') { const x = [...(r.contactLog ?? [])].reverse().find((x: any) => x.outcome === 'Cancelled' || x.outcome === 'not_interested'); text = `${x?.outcome === 'not_interested' ? 'Not going ahead' : 'Cancelled'}${x?.note ? ` · ${x.note}` : ''}${x?.by ? ` (${String(x.by).split(' (')[0]}, ${shortDay(String(x.at).slice(0, 10))})` : ''}`; }
    else if (kind === 'completed') { const last = sitsOf(r).map((x) => x.day).sort().at(-1); text = `All sessions done${last ? ` · last on ${shortDay(last)}` : ''}`; }
    else if (kind === 'expired') { const till = validUntilOf(r); text = `Expired${till ? ` on ${shortDay(till)}` : ''} · ${Math.max(0, (r.sittings ?? 1) - doneOf(r))} sessions not used`; if (manage) act = btn('Extend validity', () => setEditing(g)); }
    else if (kind === 'inProgress') { text = `${of} is in progress`; act = btn('Open form', () => nav(`/procedure-sessions/${s!.id}`)); }
    else if (kind === 'today') { text = `${of} is ${at}`; act = canWrite ? btn('Start session', () => setOpen(s!.id)) : view; }
    else if (kind === 'missed') { text = s!.state === 'postponed' ? `${of} is on hold${s!.stateReason ? ` · ${s!.stateReason}` : ''}` : `${of}: patient did not come ${s!.day === today() ? 'today' : `on ${shortDay(s!.day)}`}`; act = canWrite ? btn('Reschedule', () => setScheduling({ r, sitting: s })) : view; }
    // a package has one price for all of it: its button is on the package's line, not on each procedure
    else if (kind === 'price') { text = r.package ? 'Waiting for the package price to be agreed' : canWrite ? 'Agree the price with the patient' : 'Price not agreed with the patient yet'; act = canWrite && !r.package ? btn('Agree price', () => onOpen(r)) : view; }
    else if (kind === 'book') { text = `${of} is not booked${r.dueOn ? ` · ${String(r.dueOn).slice(0, 10) < today() ? 'was due' : 'due about'} ${shortDay(String(r.dueOn).slice(0, 10))}` : ''}`; if (canWrite) act = btn(`Book session ${k}`, () => setScheduling({ r })); }
    else if (kind === 'change') { text = `${of}, ${at}: the doctor asked for a change`; act = canWrite ? btn('Reschedule', () => setScheduling({ r, sitting: s })) : view; }
    else if (kind === 'approve') { text = `${of}, ${at} needs your approval`; act = btn('Review', () => setOpen(s!.id)); }
    else if (kind === 'unconfirmed') { text = `${of}, ${at} · patient not confirmed${canWrite && patientPhone ? ` · ${patientPhone}` : ''}`; act = canWrite ? btn('Mark confirmed', () => confirm.mutate(s!.id)) : view; }
    else { text = `Next: ${of.toLowerCase()}, ${at}${(s as any)?.doctor ? ` · ${(s as any).doctor}` : ''}`; act = view; }
    const waiting = kind === 'price' || kind === 'book'; // waiting on the patient: say what they last said, and log the next call
    const last = waiting ? callsOf(r)[0] : undefined;
    if (last) text = said(last);
    return { text, act, kind, log: waiting && canWrite };
  };

  // money still to take for it, once the price is agreed (a package: on the package's own line, as it is billed whole)
  const collect = (r: any, quiet: boolean) => <CollectButton patientId={patientId} patientName={patientName} recommendationId={r.id} amountPaise={stageOf(r) === 'cancelled' ? 0 : treatmentOf(r.id, courses)?.collectPaise ?? 0} className={`btn btn-sm ${quiet ? '' : 'btn-primary'}`} />;
  const planItems = (g: any[]) => { const st = stageOfGroup(g); const what = g[0].package ? 'package' : 'procedure';
    return [{ label: `Edit ${what}`, hidden: !manage || st === 'cancelled', onClick: () => setEditing(g) }]; };
  // stops the whole procedure (or package), not one session: on the card itself, where it can be found
  const cancelAll = (g: any[]) => { const st = stageOfGroup(g); if (!manage || st === 'cancelled' || st === 'completed') return null;
    return <button type="button" className="btn btn-sm btn-ghost ml-auto text-rose" onClick={() => setCancelling(g)}>Cancel {g[0].package ? 'package' : 'procedure'}</button>; };

  const sessionList = (r: any) => {
    const live = sitsOf(r); const n = Math.max(r.sittings ?? 1, ...live.map((x) => x.sittingNo));
    const rows = Array.from({ length: n }, (_, i) => ({ k: i + 1, s: live.filter((x) => x.sittingNo === i + 1).sort((a, b) => String(b.day).localeCompare(String(a.day)))[0] }));
    const rest = rows.filter((x) => !x.s).map((x) => x.k);
    return (
      <ul className="divide-y divide-line/70 rounded-[10px] border border-line">
        {rows.filter((x) => x.s).map(({ k, s }) => {
          const [label, tone] = gone(s) ? STATE.missed : STATE[s.state] ?? [s.state, ''];
          return <li key={k}><button type="button" className="flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-surface-2" onClick={() => setOpen(s.id)}>
            <span className={`grid h-6 w-6 shrink-0 place-items-center rounded-full text-xs font-semibold ${s.state === 'completed' ? 'bg-sage text-white' : 'border border-line text-muted'}`}>{k}</span>
            <span className="min-w-0 flex-1"><span className="block text-[13.5px] font-medium">{defOf(r, k)?.name ?? `Session ${k}`}<span className="ml-2 font-normal text-muted">{shortDay(s.day)}{s.startTime ? `, ${fmtTime(s.startTime)}` : ''}{s.doctor ? ` · ${s.doctor}` : ''}{s.autoBooked && s.state === 'confirmed' && !s.patientConfirmedAt ? ' · booked by the plan' : ''}</span></span>
              {s.state === 'completed' && <SessionValues planId={r.id} sessionId={s.id} />}{s.notes && <span className="block truncate text-[12.5px] text-muted">{s.notes}</span>}</span>
            <Chip tone={tone as any}>{label}</Chip>
          </button></li>; })}
        {rest.length > 0 && <li className="px-3 py-2 text-[13px] text-muted">Session{rest.length > 1 ? 's' : ''} {ranges(rest)} · {r.status === 'cancelled' ? 'not done' : 'not booked'}</li>}
      </ul>);
  };

  /** One procedure: its name and progress, when and why it was prescribed, the next step, and its sessions when opened. */
  const procedure = (r: any, g: any[], sub: boolean) => {
    const c = courseOf(r); const e = encounters.find((x) => x.id === r.encounterId);
    const nth = r.procedureId ? plans.filter((x) => x.procedureId === r.procedureId && x.status !== 'cancelled' && String(x.createdAt) < String(r.createdAt)).length + 1 : 1;
    const doctor = cfg?.practitioners?.find((x: any) => x.id === e?.practitionerId)?.name;
    const done = doneOf(r); const total = r.sittings ?? 1; const till = validUntilOf(r);
    const { text, act, kind, log } = step(r, g); const seen = !!shownSessions[r.id];
    return (
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <b className={sub ? 'text-[14px]' : 'text-[15px]'}>{procName(r)}</b>
          {nth > 1 && r.status !== 'cancelled' && <Chip tone="amber">{`${nth}${nth === 2 ? 'nd' : nth === 3 ? 'rd' : 'th'} time`}</Chip>}
          <span className="ml-auto flex items-center gap-2 text-[13px] text-muted">{done} of {total} done
            <span className="h-1.5 w-24 overflow-hidden rounded-full bg-paper-2" aria-hidden><span className="block h-full rounded-full bg-sage" style={{ width: `${Math.min(100, (done / total) * 100)}%` }} /></span></span>
          <MoreMenu items={[{ label: 'Price & payments', hidden: !fees, onClick: () => onOpen(r) }, { label: 'View visit', hidden: !e, onClick: () => onVisit(e.id) }, ...(sub ? [] : planItems(g))]} />
        </div>
        <div className="flex flex-wrap items-center gap-x-1.5 text-[12.5px] text-muted">
          <span>{[`Prescribed ${fmtDate(r.createdAt)}`, doctor, joinList(e?.data?.assessment?.diagnosis), !sub && kind !== 'expired' && till && `valid till ${shortDay(till)}`].filter(Boolean).join(' · ')}</span>
          {fees && kind !== 'price' && !(kind === 'cancelled' && !c) && <><span aria-hidden>·</span><button type="button" className="font-semibold text-clay hover:underline" onClick={() => onOpen(r)}>{c ? (c.stillToPayPaise > 0 ? `${money(c.stillToPayPaise)} due` : 'Fully paid') : 'Price not agreed'}</button></>}
        </div>
        <div className="flex flex-wrap items-center gap-2 rounded-[10px] border border-line bg-surface-2 px-3 py-2">
          <span className="min-w-0 flex-1 text-[13.5px]">{text}</span>
          {!sub && collect(r, !!act?.primary)}
          {log && <button type="button" className="btn btn-sm" onClick={() => setCalling({ r, g })}>Log call</button>}
          {act && <button type="button" className={`btn btn-sm ${act.primary ? 'btn-primary' : ''}`} disabled={confirm.isPending} onClick={act.onClick}>{act.label}</button>}
        </div>
        {tab === 'noshow' && noShowsOf(r).map((x) => { const calls: any[] = missed.find((m) => m.refId === x.id)?.calls ?? [];
          return <div key={x.id} className="text-[12.5px] text-muted"><b className="font-semibold text-ink-2">Session {x.sittingNo} · {shortDay(x.day)}{x.startTime ? `, ${fmtTime(x.startTime)}` : ''}</b> · {calls.length ? calls.map((c) => `${fmtDate(c.createdAt)} ${c.byName}: ${c.outcome.replace('_', ' ')}${c.note ? ` (${c.note})` : ''}`).join(' · ') : 'No call logged yet'}</div>; })}
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className="btn btn-sm btn-ghost" aria-expanded={seen} onClick={() => setShownSessions((x) => ({ ...x, [r.id]: !seen }))}>
          <Icon name="up" className={`h-3.5 w-3.5 transition-transform ${seen ? '' : 'rotate-180'}`} />{seen ? 'Hide sessions' : total === 1 ? 'Show session' : `All ${total} sessions`}</button>
          {!sub && cancelAll(g)}
        </div>
        {seen && <>{sessionList(r)}<CompareSessions planId={r.id} /></>}
      </div>);
  };

  return (
    <section className="card-flat overflow-hidden anim-fade-up">
      <div className="flex flex-wrap items-center gap-1.5 border-b border-line/70 px-5 py-3">
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Show">{STAGES.map(([k, l]) => <button key={k} type="button" aria-pressed={tab === k} className={`toggle-opt ${tab === k ? 'on' : ''}`} onClick={() => setTab(k)}>{l} · {count(k)}</button>)}</div>
      </div>
      {shown.length === 0 ? <div className="px-5 py-6 text-sm text-muted">{!plans.length ? 'No procedures prescribed.' : tab === 'noshow' ? 'No no-shows.' : `Nothing ${tab}.`}</div>
        : shown.map((g) => { const pk = g[0].package;
          if (!pk) return <div key={g[0].id} className="border-b border-line/70 px-5 py-4 last:border-b-0">{procedure(g[0], g, false)}</div>;
          const done = g.reduce((s, r) => s + doneOf(r), 0); const total = g.reduce((s, r) => s + (r.sittings ?? 0), 0);
          const unpriced = canWrite ? g.find((r) => stepOf(r).kind === 'price') : undefined;
          const busy = !!unpriced || g.some((r) => step(r, g).act?.primary); // one filled button to a card
          const till = validUntilOf(g[0]);
          return (
            <div key={pk.group} className="space-y-3 border-b border-line/70 px-5 py-4 last:border-b-0">
              <div className="flex flex-wrap items-center gap-2"><Icon name="box" className="h-4 w-4 text-clay-ink" /><b className="text-[15px]">{pk.name}</b><span className="rounded bg-clay-soft px-1.5 text-[11px] font-semibold text-clay-ink">Package</span>
                <span className="text-[13px] text-muted">{g.length} procedure{g.length === 1 ? '' : 's'} · {done} of {total} sessions done{fees && pk.pricePaise ? ` · ${money(pk.pricePaise)}` : ''}{till ? ` · valid till ${shortDay(till)}` : !courseOf(g[0]) && !g[0].noExpiry ? ` · valid ${pk.validMonths} months from agreeing` : ''}</span>
                <span className="ml-auto flex items-center gap-1">{unpriced && <button type="button" className="btn btn-sm btn-primary" onClick={() => onOpen(unpriced)}>Agree price</button>}{collect(g[0], busy)}<MoreMenu items={planItems(g)} /></span></div>
              <div className="flex">{cancelAll(g)}</div>
              {g.map((r) => <div key={r.id} className="ml-2 border-l-2 border-clay-line pl-4">{procedure(r, g, true)}</div>)}
            </div>);
        })}
      {open && <ProcedureDrawer key={open} id={open} canAct={canWrite} onClose={() => setOpen(null)} />}
      {calling && (() => { const { r } = calling; const history = callsOf(r).map((c) => ({ at: c.createdAt, outcome: c.outcome, callbackOn: c.callbackOn, agreedOn: c.agreedOn, note: c.note, by: c.byName })); const e = encounters.find((x) => x.id === r.encounterId);
        const close = () => { setCalling(null); qc.invalidateQueries({ queryKey: ['timeline'] }); };
        const row = { kind: courseOf(r) ? 'schedule' : 'advised', refId: r.id, recId: r.id, procedureId: r.procedureId, patient: { id: patientId, fullName: patientName, phone: patientPhone }, what: procName(r), dueOn: r.dueOn, history, lastCall: history[0],
          stage: ({ call_later: 'call_back', will_confirm: 'will_confirm', date_agreed: 'date_agreed', later: 'later' } as Record<string, string>)[history[0]?.outcome ?? ''] ?? 'to_contact',
          detail: { advisedOn: r.createdAt, by: cfg?.practitioners?.find((x: any) => x.id === e?.practitionerId)?.name, gapDays: r.gapDays, amountPaise: r.amountPaise } };
        // declining closes the procedure: only before anything is agreed or booked, and never one part of a package (cancel those from the ⋯ menu)
        return <CallDrawer row={row} fees={fees} canWrite noDecline={!!r.package || !!courseOf(r) || sitsOf(r).length > 0} onClose={close} onProfile={close} onBookItem={() => {}} onEstimate={() => { close(); onOpen(r); }} />; })()}
      {scheduling && <ScheduleModal rec={{ id: scheduling.r.id, procedureId: scheduling.r.procedureId, sittings: scheduling.r.sittings, dueOn: scheduling.r.dueOn, patient: { id: patientId, fullName: patientName, phone: patientPhone } }} sitting={scheduling.sitting}
        onClose={() => { setScheduling(null); ['timeline', 'courses', 'psessions', 'calendar', 'worklist'].forEach((k) => qc.invalidateQueries({ queryKey: [k] })); }} />}
      {editing && <EditPlanDrawer key={editing[0].id} plans={editing} sessions={sessions} courses={courses} procName={procName} onClose={() => setEditing(null)} />}
      {cancelling && <CancelPlanDialog plans={cancelling} sessions={sessions} courses={courses} procName={procName} onClose={() => setCancelling(null)} />}
    </section>
  );
}

/** One plan's sessions with what each recorded, and the fields to read them by. Shared by every row of the plan (one fetch). */
const usePlanForm = (planId: string) => useQuery({ queryKey: ['plan-form', planId], queryFn: () => get(`/procedure-plans/${planId}/form-history`), staleTime: 30_000 });
const cell = (v: unknown) => (v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length) ? '' : v === true ? 'Yes' : v === false ? 'No' : Array.isArray(v) ? v.join(', ') : String(v));

/** "Fluence 18 J/cm² · Spot size 12 mm · Erythema Mild" under a done session. */
function SessionValues({ planId, sessionId }: { planId: string; sessionId: string }) {
  const h = usePlanForm(planId).data; const x = h?.sessions.find((y: any) => y.id === sessionId);
  const line = h && x ? valuesLine({ sections: [{ key: 'all', title: '', fields: h.fields }] }, x.outcome, 5) : '';
  return line ? <div className="truncate text-[12.5px] text-ink-2" title={line}>{line}</div> : null;
}

/** Sessions side by side, one column each; a value that changed from the session before is bold. */
function CompareSessions({ planId }: { planId: string }) {
  const [on, setOn] = useState(false); const q = usePlanForm(planId); const h = q.data;
  const done = (h?.sessions ?? []).filter((x: any) => x.outcome && Object.keys(x.outcome).length);
  if (q.isError && !h) return <LoadError what="the session records" className="!py-1" onRetry={() => q.refetch()} />;
  if (!h?.hasForm || done.length < 2) return null;
  const rows = h.fields.filter((f: any) => done.some((x: any) => cell(x.outcome[f.key])));
  return (
    <div className="pt-1">
      <button type="button" className="btn btn-sm" aria-expanded={on} onClick={() => setOn(!on)}><Icon name="list" className="h-3.5 w-3.5" />{on ? 'Hide comparison' : `Compare sessions · ${done.length}`}</button>
      {on && <div className="mt-2 overflow-x-auto rounded-[10px] border border-line">
        <table className="w-full min-w-[480px] border-collapse text-[13px]">
          <thead><tr className="bg-surface-2 text-left text-[12px] text-muted"><th className="px-3 py-2 font-medium">Field</th>{done.map((x: any) => <th key={x.id} className="px-3 py-2 font-medium">{x.sittingNo} · {fmtDate(x.day)}</th>)}</tr></thead>
          <tbody>
            {rows.map((f: any) => <tr key={f.key} className="border-t border-line/70"><td className="px-3 py-1.5 text-ink-2">{f.label}{f.unit && f.type === 'number' ? ` (${f.unit})` : ''}</td>
              {done.map((x: any, i: number) => { const v = cell(x.outcome[f.key]); const changed = i > 0 && v !== '' && v !== cell(done[i - 1].outcome[f.key]);
                return <td key={x.id} className={`px-3 py-1.5 ${changed ? 'font-semibold' : ''}`}>{v === '' ? <span className="text-muted">—</span> : v}</td>; })}</tr>)}
            {done.some((x: any) => x.products.length) && <tr className="border-t border-line/70"><td className="px-3 py-1.5 text-ink-2">Products</td>{done.map((x: any) => <td key={x.id} className="px-3 py-1.5">{x.products.join(', ') || <span className="text-muted">—</span>}</td>)}</tr>}
          </tbody>
        </table>
      </div>}
    </div>);
}
