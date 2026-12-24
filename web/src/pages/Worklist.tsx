import { DateInput, Select } from '../controls';
import { useEffect, useState } from 'react';
import { useQuery, useMutation } from '@tanstack/react-query';
import { useOutletContext, useSearchParams } from 'react-router';
import { get, post, qc, today, errText } from '../api';
import { can } from '../App';
import { pollEvery } from '../live';
import { Stale } from '../stale';
import { ProcToday } from './ProcToday';
import { ProcWeek } from './ProcWeek';
import { CourseList, clashLabel } from '../procBoard';
import { performersOf } from '../procBlocks';
import { Drawer, Chip, Icon, LoadError, PageHeader, SearchInput, Skeleton, Tabs, fmtDate, fmtTime, toast } from '../ui';

type View = 'today' | 'week' | 'courses';
/** Sessions still to send for approval, and the first week that has them. */
export type ToSend = { n: number; week: string | null } | undefined;
export const toSendHint = (x: ToSend) => (x?.n ? `${x.n} session${x.n === 1 ? '' : 's'} waiting to be sent for approval` : undefined);
/** Procedures: Sessions (a day by the hour, or the week the coordinator plans and sends to the doctors) and Treatment plans, every course on one board. */
export function Worklist() {
  const [sp, setSp] = useSearchParams(); const { perms } = useOutletContext<any>(); const canSend = can(perms, 'worklist.write');
  // the Week button counts the sessions still to send for the doctor's approval (the desk and the coordinator)
  const mc = useQuery({ queryKey: ['followups', 'menu'], queryFn: () => get('/followups/menu-counts'), enabled: canSend, refetchInterval: pollEvery(30000) });
  const tab = sp.get('tab');
  // older links: schedule = today, plans = week (Pending schedules), board = courses
  const view: View = tab === 'week' || tab === 'plans' ? 'week' : tab === 'courses' || tab === 'board' ? 'courses' : 'today';
  const toSend = canSend ? mc.data?.toSend : undefined;
  const setView = (v: View) => setSp((p) => { p.set('tab', v); return p; }, { replace: true });
  return (
    <div>
      <PageHeader title="Procedures" />
      <Tabs<View> top className="mb-3" value={view === 'week' ? 'today' : view} onChange={setView} options={[{ value: 'today', label: 'Sessions' }, { value: 'courses', label: 'Treatment plans' }]} />
      {view === 'today' ? <ProcToday toSend={toSend} /> : view === 'week' ? <ProcWeek toSend={toSend} /> : <CourseList />}
    </div>
  );
}
/** Pick a day; the server lists rooms with the right capability and the free slots; conflicts are explained, override is explicit. */
export function ScheduleModal({ rec, sitting, at, onClose, cfg: cfgP }: { rec: any; sitting?: any; at?: { day: string; roomId: string; startTime: string }; onClose: () => void; /** when opened outside a page (the + menu) */ cfg?: any }) {
  const ctx = useOutletContext<any>(); const cfg = cfgP ?? ctx?.cfg;
  const proc = cfg.procedures.find((p: any) => p.id === rec.procedureId);
  const [day, setDay] = useState(at ? at.day : sitting ? (sitting.day >= today() ? sitting.day : today()) : rec.dueOn && rec.dueOn >= today() ? rec.dueOn : today());
  const [reason, setReason] = useState('');
  const toM = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  const [minutesTouched, setMinutesTouched] = useState(false);
  const [minutes, setMinutesRaw] = useState<number>(sitting ? Math.max(5, toM(sitting.endTime) - toM(sitting.startTime) - (proc?.bufferMinutes ?? 0)) : proc?.typicalMinutes ?? 30);
  const setMinutes = (m: number) => { setMinutesRaw(m); setMinutesTouched(true); };
  // every session has a doctor, who approves it; the course's doctor is picked first (the server says who that is)
  const [doc, setDocRaw] = useState<string>(sitting?.practitionerId ?? (rec as any).practitionerId ?? proc?.practitionerId ?? '');
  const [docTouched, setDocTouched] = useState(false);
  const setDoc = (d: string) => { setDocRaw(d); setDocTouched(true); setReviewer(''); };
  const docs = cfg.practitioners.filter((p: any) => p.active !== false);
  const people = performersOf(docs, cfg.technicians, rec.procedureId);
  const tech = !!people.find((p: any) => p.id === doc)?.tech;
  const [reviewer, setReviewer] = useState<string>(sitting?.supervisorId ?? '');
  const [pick, setPick] = useState<{ roomId: string; startTime: string } | null>(at ? { roomId: at.roomId, startTime: at.startTime } : null); // a free room-hour tapped on the schedule
  const [manual, setManual] = useState({ startTime: '', roomId: '' });
  const [conf, setConf] = useState<any[] | null>(null);
  const slots =useQuery({ queryKey: ['slots', rec.procedureId, day, doc, minutes], queryFn: () => get(`/procedure-sessions/slots?day=${day}&procedureId=${rec.procedureId}&minutes=${minutes}${doc ? `&practitionerId=${doc}` : ''}${rec.id ? `&recommendationId=${rec.id}` : ''}`), enabled: !!rec.procedureId });
  useEffect(() => { if (!doc && !docTouched && slots.data?.courseDoctorId) { setDocRaw(slots.data.courseDoctorId); setReviewer(slots.data.reviewerId ?? ''); } }, [slots.data?.courseDoctorId]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = useMutation({
    mutationFn: (force: boolean) => post(sitting ? `/procedure-sessions/${sitting.id}/reschedule` : '/procedure-sessions', { ...(sitting ? { reason: reason.trim() || undefined } : { recommendationId: rec.id }), day, startTime: pick?.startTime ?? manual.startTime, minutes, ...(!sitting && !minutesTouched ? { autoMinutes: true } : {}), roomId: pick?.roomId ?? manual.roomId ?? null, practitionerId: doc || null, ...(tech ? { supervisorId: reviewer || null } : {}), force }),
    onSuccess: (r: any) => { toast(`${sitting ? 'Moved to' : 'Scheduled'} ${day} ${fmtTime(r.startTime)}`); onClose(); },
    onError: (e: any) => { if (e?.body?.code === 'CONFLICT') setConf(e.body.conflicts); else toast(errText(e), 'err'); },
  });
  const byRoom: Record<string, any[]> = {};
  for (const s of slots.data?.slots ?? []) (byRoom[s.room] ??= []).push(s);
  const existing = useQuery({ queryKey: ['psessions', rec.id], queryFn: () => get(`/procedure-sessions?recommendationId=${rec.id}`) });
  return (
    <Drawer title={`${sitting ? 'Reschedule' : 'Schedule'} · ${proc?.name ?? 'procedure'}`} subtitle={`${[rec.patient.fullName, rec.patient.phone].filter(Boolean).join(' · ')}${rec.sittings ? ` · ${rec.sittings} ${rec.sittings === 1 ? 'session' : 'sessions'} planned` : ''}${slots.data?.requiredCapability ? ` · needs a room with “${slots.data.requiredCapability}”` : ''}`} onClose={onClose} width="max-w-3xl">
      <div className="space-y-4">
        {(existing.data ?? []).length > 0 && <div className="text-xs text-muted flex flex-wrap gap-1.5 items-center">Previous sessions: {existing.data.map((s: any) => <Chip key={s.id} tone={s.state === 'completed' ? 'sage' : s.state === 'confirmed' ? 'sky' : ''}>{fmtDate(s.day)} · {({ confirmed: 'Booked', in_progress: 'In room', completed: 'Done', missed: 'No-show', cancelled: 'Cancelled', postponed: 'Postponed' } as Record<string, string>)[s.state] ?? s.state}</Chip>)}</div>}
        <div className="grid grid-cols-3 gap-3">
          <div><label className="label">Day</label><DateInput className="input" min={today()} value={day} onChange={(e) => { if (!e.target.value) return; setDay(e.target.value < today() ? today() : e.target.value); setPick(null); }} /></div>
          <div><label className="label">Duration (min)</label><div className="flex gap-1 flex-wrap">{[15, 30, 45, 60, 90, 120].map((m) => <button key={m} className={`toggle-opt ${minutes === m ? 'on' : ''}`} onClick={() => { setMinutes(m); setPick(null); }}>{m}</button>)}</div></div>
          <div><label className="label" htmlFor="sc-by">Done by</label><Select id="sc-by" className="input" value={doc} onChange={(e) => { setDoc(e.target.value); setPick(null); }}>{!doc && <option value="">Pick who does it</option>}{people.map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select>
            {tech && <><label className="label mt-2" htmlFor="sc-rev">Doctor to review (optional)</label><Select id="sc-rev" className="input" value={reviewer} onChange={(e) => setReviewer(e.target.value)}><option value="">No one</option>{docs.map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select></>}</div>
        </div>
        {(() => { const dm = rec.doctorMinutes ?? proc?.sessions?.[(existing.data ?? []).filter((s: any) => s.state !== 'cancelled').length]?.doctorMinutes; return dm ? <div className="text-xs text-muted">The doctor is needed for about {dm} min of this session, from its start; the doctor can still be booked for the rest of it.</div> : null; })()}
        <div>
          <label className="label">Free slots by room</label>
          {slots.isError && slots.data && <Stale onRetry={() => slots.refetch()} />}
          {slots.isError && !slots.data ? <LoadError what="the free slots" onRetry={() => slots.refetch()} /> : slots.isLoading ? <Skeleton rows={2} /> : Object.keys(byRoom).length === 0 ? <div className="text-sm text-muted">No free slot in a suitable room on this day. Try another day or duration, or set a time manually below.</div> : (
            <div className="space-y-2">{Object.entries(byRoom).map(([room, list]) => (
              <div key={room} className="flex items-start gap-3"><div className="w-40 shrink-0 text-sm font-medium pt-1.5">{room}</div>
                <div className="flex flex-wrap gap-1">{list.map((s: any) => <button key={s.roomId + s.startTime} className={`toggle-opt ${pick?.roomId === s.roomId && pick?.startTime === s.startTime ? 'on' : ''}`} onClick={() => { setPick({ roomId: s.roomId, startTime: s.startTime }); setConf(null); }}>{s.startTime}</button>)}</div></div>))}</div>
          )}
        </div>
        {sitting && <div><label className="label" htmlFor="rs-why">Reason (optional)</label><input id="rs-why" className="input" maxLength={200} placeholder="e.g. patient asked for another day" value={reason} onChange={(e) => setReason(e.target.value)} /></div>}
        <details className="text-sm"><summary className="cursor-pointer text-muted">Set time and room manually</summary>
          <div className="flex gap-2 mt-2 items-center"><input type="time" className="input !w-auto" value={manual.startTime} onChange={(e) => { setManual({ ...manual, startTime: e.target.value }); setPick(null); }} /><Select className="input !w-auto" value={manual.roomId} onChange={(e) => setManual({ ...manual, roomId: e.target.value })}><option value="">No room</option>{cfg.rooms.map((r: any) => <option key={r.id} value={r.id}>{r.name}</option>)}</Select></div></details>
        {conf && <div className="rounded-xl bg-amber-soft text-amber text-sm p-3 anim-fade-up"><div className="font-medium mb-1">This slot clashes:</div>{conf.map((c, i) => <div key={i}>• {clashLabel(c.kind)}: {c.who} ({fmtTime(c.startTime)}–{fmtTime(c.endTime)})</div>)}{conf.some((c) => ['patient', 'leave', 'other'].includes(c.kind)) ? <div className="mt-1 font-medium">Pick another time.</div> : <button className="btn btn-sm mt-2" onClick={() => save.mutate(true)}>Book anyway</button>}</div>}
        <div className="modal-foot"><button className="btn btn-ghost" onClick={onClose}>Cancel</button><button className="btn btn-primary" disabled={save.isPending || !doc || (!pick && !manual.startTime)} onClick={() => save.mutate(false)}><Icon name="check" />Book {new Date(day + 'T00:00:00Z').toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })}{(pick?.startTime ?? manual.startTime) ? `, ${fmtTime(pick?.startTime ?? manual.startTime)}` : ''}</button></div>
      </div>
    </Drawer>
  );
}

/** + New › Schedule procedure, from any page: find the patient, pick one of their prescribed procedures, then book the sitting
 *  in the usual drawer. Lists every procedure still to finish, the ones with no sitting booked first. */
export function ScheduleProcedure({ cfg, onClose, at, head }: { cfg: any; onClose: () => void; /** a room's hour picked on the calendar */ at?: { day: string; roomId: string; startTime: string }; /** above the search (the room drawer's switch) */ head?: React.ReactNode }) {
  const [q, setQ] = useState(''); const [pick, setPick] = useState<any>(null);
  const plans = useQuery({ queryKey: ['worklist', 'procedure'], queryFn: () => get('/worklist?kind=procedure') });
  const f = q.trim().toLowerCase(); const digits = f.replace(/\s/g, '');
  const open: any[] = (plans.data ?? []).filter((r: any) => !['done', 'cancelled'].includes(r.status) && (!r.sittings || (r.done ?? 0) < r.sittings))
    .filter((r: any) => !f || r.patient.fullName.toLowerCase().includes(f) || (r.patient.phone ?? '').includes(digits) || (r.patient.patientNo ?? '').toLowerCase().includes(f) || (r.procedure ?? '').toLowerCase().includes(f))
    .sort((a: any, b: any) => Number(!!a.next) - Number(!!b.next) || String(a.dueOn ?? '').localeCompare(String(b.dueOn ?? '')));
  const day = (d: string) => new Date(d + 'T00:00:00').toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
  if (pick) return <ScheduleModal cfg={cfg} rec={pick} at={at} onClose={() => { setPick(null); ['psessions', 'worklist', 'calendar', 'pcounts'].forEach((k) => qc.invalidateQueries({ queryKey: [k] })); onClose(); }} />;
  return (
    <Drawer title="Schedule procedure" subtitle="Find the patient, then pick the procedure the doctor prescribed" onClose={onClose} width="max-w-lg">
      <div className="space-y-3">{head}
        <SearchInput autoFocus className="w-full" placeholder="Patient name, phone or P-number" value={q} onChange={setQ} />
        {plans.isError && plans.data && <Stale className="" onRetry={() => plans.refetch()} />}
        {plans.isError && !plans.data ? <LoadError what="the prescribed procedures" onRetry={() => plans.refetch()} /> : plans.isLoading ? <Skeleton rows={3} /> : open.length === 0 ? <div className="py-6 text-center text-base text-muted">{f ? 'No prescribed procedure for this patient.' : 'No prescribed procedures are waiting.'}<div className="mt-1 text-sm">The doctor prescribes procedures on the consultation pad.</div></div>
          : <div className="overflow-hidden rounded-2xl border border-line">{open.slice(0, 40).map((r: any) => (
            <button key={r.id} type="button" className="flex w-full items-center gap-3 border-t border-line px-3.5 py-3 text-left first:border-t-0 hover:bg-surface-2" onClick={() => setPick(r)}>
              <span className="min-w-0 flex-1"><b className="block truncate text-base font-semibold">{r.patient.fullName}</b>
                <span className="block truncate text-xs text-muted">{[r.patient.patientNo, r.patient.phone].filter(Boolean).join(' · ')}</span>
                <span className="block truncate text-sm">{r.procedure ?? 'Procedure'} · session {(r.done ?? 0) + 1}{r.sittings ? ` of ${r.sittings}` : ''}<span className="text-muted"> · {r.next ? `next booked ${day(r.next.day)}` : 'not booked'}</span></span></span>
              <span className="btn btn-sm shrink-0">{r.next ? 'Book another' : 'Book'}</span>
            </button>))}</div>}
        {open.length > 40 && <div className="text-xs text-muted">Showing 40 of {open.length}. Type a name to narrow it.</div>}
      </div>
    </Drawer>
  );
}
