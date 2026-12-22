import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useNavigate, useOutletContext, useSearchParams } from 'react-router';
import { get, post, qc, today, errText } from '../api';
import { chime, makeOnceWatcher } from '../chime';
import { can } from '../App';
import { Avatar, Chip, Drawer, Floating, Icon, LoadError, Skeleton, toast, fmtDate, fmtTime } from '../ui';
import { BookForm } from './Booking';
import { ChangeMyDay, DAY_CHANGES, type ChangeKind } from '../dayChange';
import { joinList } from '../encounterDetail';
import { ageText } from '../rxLine';
import { ProcReview, useApprovals } from '../procReview';
import { DiscountAsks, useDiscountAsks } from '../takePayment';
import { DaySchedule } from './frontDeskSchedule';
import { AppointmentDrawer } from '../apptDrawer';
import { ArrivalSheet } from './FrontDesk';
import { JourneyPanel } from './frontDeskJourney';
import { pollEvery } from '../live';
import { Stale } from '../stale';
import { useDeskKeys } from '../deskKeys';
import '../frontdesk.css';

const minsSince = (iso: string) => Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
/** a wait as people say it: 12m, 3h 51m */
const dur = (m: number) => (m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${m % 60}m`);
const hhmm = (iso: string) => fmtTime(iso);
const nowHHMM = () => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date());
const addDay = (d: string, n: number) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
/** "10:00–13:00, 16:00–20:00" from back-to-back windows. */
/** Allergies first, then the conditions recorded once on the patient (diabetes, BP, thyroid…). */
const medical = (p: any, cfg: any): string => [p?.allergies ? `Allergic to ${p.allergies}` : null,
  ...(cfg?.historyCategories ?? []).flatMap((c: any) => (Array.isArray(p?.history?.[c.key]) ? p.history[c.key].map((x: any) => x.name) : []))].filter(Boolean).join(' · ');
const complaintOf = (v: any) => v?.details?.reportsEncounterId ? 'Back with reports' : v?.details?.complaints?.map((c: any) => c.text).filter(Boolean).join(', ') || v?.details?.complaint || '';
const lastVisitOf = (tl: any) => { const e = (tl?.encounters ?? []).find((x: any) => x.status === 'completed'); if (!e) return ''; const dx = joinList(e.data?.assessment?.diagnosis) || joinList(e.data?.complaint?.chief_complaint); const rx = (e.prescription ?? []).map((i: any) => i.name).slice(0, 3).join(', '); return [fmtDate(e.createdAt), dx, rx].filter(Boolean).join(' · '); };

/** Someone picked on the calendar: a patient who is here (visit), for the side drawer. */
type Item = { key: string; label: string; patientId?: string; visit?: any; proc?: any; hour: string };

/** The doctor's dashboard: the calendar on the left (their own; every doctor's for the owner), and on the right the next patient,
 *  the results to review, what else needs them, and tomorrow. No money. */
export function Today() {
  const { me, perms, cfg } = useOutletContext<any>();
  const nav = useNavigate();
  // the junior doctor sees every patient and can assess anyone waiting, sent by the desk or not
  const junior = (me.roles ?? []).includes('assistant') && !(me.roles ?? []).some((r: string) => r === 'doctor' || r === 'owner');
  const doc: string | null = junior ? null : me.practitionerId ?? null;
  const docName = cfg?.practitioners?.find((p: any) => p.id === doc)?.name ?? me.name;
  const tmr = addDay(today(), 1);
  const fd = useQuery({ queryKey: ['frontdesk', 'today-doc'], queryFn: () => get('/frontdesk'), refetchInterval: pollEvery(5000) });
  const cal = useQuery({ queryKey: ['calendar', today(), doc ?? 'all'], queryFn: () => get(`/calendar?day=${today()}${doc ? `&practitionerId=${doc}` : ''}`), refetchInterval: pollEvery(30000) });
  // the owner's check on the desk: the same review rows the Calls page lists, so both numbers agree; other doctors don't see it
  const fus = useQuery({ queryKey: ['followups', 'reviews'], queryFn: () => get('/followups?tab=reviews'), enabled: can(perms, 'finance.read') && can(perms, 'worklist.read') });
  const allProcs = useQuery({ queryKey: ['psessions', 'day', today()], queryFn: () => get(`/procedure-sessions?day=${today()}&active=1`), refetchInterval: pollEvery(30000), enabled: can(perms, 'worklist.read') });
  const ordq = useQuery({ queryKey: ['orders'], queryFn: () => get('/orders'), refetchInterval: pollEvery(30000), enabled: !!doc && can(perms, 'document.read') });
  const secq = useQuery({ queryKey: ['security'], queryFn: () => get('/security'), enabled: (me.roles ?? []).includes('owner'), refetchInterval: 60000 });
  const open = useMutation({ mutationFn: (visitId: string) => post(`/visits/${visitId}/encounter`), onSuccess: (e: any) => nav(`/encounter/${e.id}`, { viewTransition: true }), onError: (e) => toast(errText(e), 'err') });
  const take = useMutation({ mutationFn: (id: string) => post(`/procedure-sessions/${id}/assign`, { practitionerId: doc }), onSuccess: () => { ['calendar', 'psessions'].forEach((k) => qc.invalidateQueries({ queryKey: [k] })); toast('The session is yours'); }, onError: (e) => toast(errText(e), 'err') });
  const [change, setChange] = useState<{ kind: ChangeKind; day?: string } | null>(null);
  const dayBtn = useRef<HTMLButtonElement>(null);
  const [dayMenu, setDayMenu] = useState(false); // My day: running late, change my day, not coming tomorrow
  // sittings the coordinator sent for this doctor's approval
  const approvals = useApprovals(!!doc); const [reviewing, setReviewing] = useState(false);
  const toApprove: number = approvals.data?.pending ?? 0;
  const discountAsks = useDiscountAsks(can(perms, 'discount.approve')); const asksN: number = discountAsks.data?.length ?? 0; // discounts above the limit wait for whoever approves them
  const [picked, setPicked] = useState<Item | null>(null);
  const [apptId, setApptId] = useState<string | null>(null); // a booking opened from the calendar
  const [booking, setBooking] = useState<any>(null); // a free place clicked on the calendar
  const [arrive, setArrive] = useState<null | { patientId?: string; appointmentId?: string; name?: string; back?: boolean }>(null); // the doctor checks a booked patient in themself
  // Check in from the header or from a patient's profile (?arrive): the same check-in, on this view
  const [sp, setSp] = useSearchParams();
  useEffect(() => { if (sp.get('arrive') && can(perms, 'visit.write')) { setArrive(sp.get('patient') ? { patientId: sp.get('patient')!, name: sp.get('pname') ?? undefined, back: !!sp.get('back') } : {}); setSp({}, { replace: true }); } }, [sp]);
  const seeAll = (me.roles ?? []).includes('owner') || !doc; // a doctor sees their own calendar; the owner sees everyone's

  const d = fd.data; const c = cal.data;
  const visits: any[] = (d?.visits ?? []).filter((v: any) => !doc || !v.practitionerId || v.practitionerId === doc);
  // Everyone inside the room, in the order they were sent in: the first is with you, the rest sit inside and wait.
  const inRoom = visits.filter((v) => v.status === 'in_consult').sort((a, b) => String(a.details?.calledAt ?? a.arrivedAt).localeCompare(String(b.details?.calledAt ?? b.arrivedAt)));
  // The line: screened patients first, then the rest; never someone who is with the junior right now. With screening required, only screened patients.
  const screening: 'off' | 'first' | 'required' = cfg?.tenant?.settings?.screening ?? 'off';
  // sent to me for screening (a senior can be sent one too); the rest are only counted
  const mine = (v: any) => v.status === 'intake' && (v.details?.screenWith ? v.details.screenWith === me.userId : junior);
  const toScreen = visits.filter(mine);
  const withJunior = visits.filter((v) => v.status === 'intake' && !mine(v));
  const unscreened = visits.filter((v) => v.status === 'waiting');
  const screened = visits.filter((v) => v.status === 'screened');
  // the junior's line: who still needs assessing first
  const waiting = junior ? [...unscreened, ...screened] : [...screened, ...(screening === 'required' ? [] : unscreened)];
  const next = waiting[0];
  // Reception sent someone in: the pad is not open yet, so say so once, with a chime.
  const notOpened = (v: any) => v.details?.calledBy === 'desk' && !v.details?.doctorOpenedAt;
  const sentIn = junior ? [] : inRoom.filter(notOpened);
  const heard = useRef(makeOnceWatcher<string>());
  useEffect(() => { heard.current(sentIn.map((v) => v.id), () => chime('call')); }, [sentIn.map((v) => v.id).join(',')]);
  const nextTl = useQuery({ queryKey: ['timeline', next?.patient?.id], queryFn: () => get(`/patients/${next.patient.id}/timeline`), enabled: !!next });
  useDeskKeys({ F2: can(perms, 'visit.write') && { run: () => setArrive({}) }, F4: can(perms, 'appointment.write') && { run: () => setSp({ book: '1' }) } });
  const sideQs = [fus, allProcs, ordq, approvals, discountAsks, secq];
  const missing = sideQs.filter((x) => x.isError && !x.data);
  const stale = [fd, cal, ...sideQs].filter((x) => x.isError && x.data);
  const failed = [fd, cal].filter((x) => x.isError && !x.data);
  if (failed.length) return <LoadError what="your day" className="card !py-10" onRetry={() => failed.forEach((x) => void x.refetch())} />;
  if (!d || !c) return <div className="space-y-4"><Skeleton rows={2} /><Skeleton rows={8} /></div>;

  const now = nowHHMM();
  const blocks: any[] = c.blocks ?? [];
  const late = blocks.find((b) => b.kind === 'late');
  const breakNow = blocks.find((b) => b.kind === 'break' && b.startTime <= now && now < b.endTime);
  const away = blocks.find((b) => b.kind === 'leave');

  // --- counts for the header ---
  // test orders whose every report is in: the doctor reviews each once (names of the tests only, values open in the review)
  // the patient is here with these reports: the doctor goes over them in the consultation, not from this list
  const hereWith = new Set(((d?.visits ?? []) as any[]).filter((v) => v.details?.reportsEncounterId && v.status !== 'done' && v.status !== 'left').map((v) => v.details.reportsEncounterId));
  const readyOrders = ((ordq.data?.orders ?? []) as any[]).filter((o) => o.state === 'ready' && !hereWith.has(o.encounterId));
  // out-of-range results: a count and the test names only, never the values
  const OUT = ['low', 'high', 'abnormal'];
  const outTests = (o: any): string[] => (o.tests ?? []).filter((t: any) => (t.values ?? []).some((v: any) => OUT.includes(v.flag ?? ''))).map((t: any) => t.name);
  const abnormalCount = readyOrders.reduce((n, o) => n + outTests(o).length, 0);
  // --- also waiting on the doctor ---
  const drafts = visits.filter((v) => v.encounterStatus === 'draft' && !['in_consult', 'waiting', 'screened', 'intake'].includes(v.status)); // a screened patient has a draft from screening: they are in the line, not an unfinished note
  const overdue = (fus.data?.rows ?? []).filter((r: any) => r.dueOn && r.dueOn < today() && !r.waiting);
  const noDoc = (allProcs.data ?? []).filter((p: any) => ['confirmed', 'in_progress'].includes(p.state) && !p.practitionerId);
  const stopped: any[] = secq.data?.security?.ipLock?.enabled ? secq.data.stopped : [];
  const otherCount = stopped.length + drafts.length + noDoc.length + (overdue.length ? 1 : 0) + (toApprove ? 1 : 0) + asksN;

  const canChange = !!doc;
  const nextMed = medical(nextTl.data?.patient, cfg);

  return (
    <div className="fd-doc space-y-4">
      <h1 className="sr-only">Calendar</h1>
      {stale.length > 0 && <Stale className="" onRetry={() => stale.forEach((x) => void x.refetch())} />}

      <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-[minmax(0,1fr)_400px]">
        {/* the calendar: my own, or every doctor's for the owner; Today by the hour or the Week */}
        <div className="order-2 min-w-0 xl:order-1">
          <DaySchedule today={today()} visitsToday={seeAll ? d.visits ?? [] : visits} doctors={(d.doctors ?? []).filter((x: any) => seeAll || x.id === doc)} rooms={seeAll ? (cfg?.rooms ?? []).filter((r: any) => r.active !== false) : []}
            selectedId={picked?.visit?.id ?? null} nextIds={new Set(next ? [next.id] : [])} procsInDoc
            kindOf={(v) => v.status === 'left' ? 'noshow' : v.status === 'in_consult' ? 'doctor' : v.status === 'intake' ? 'intake' : v.status === 'done' ? 'done' : 'waiting'}
            onVisit={(id, tapped) => { const v = (d.visits ?? []).find((x: any) => x.id === id) ?? tapped; if (v) setPicked({ key: v.id, label: v.patient.fullName, patientId: v.patient.id, visit: v, hour: '' }); }} onOpenAppt={setApptId} onBook={can(perms, 'appointment.write') ? setBooking : undefined} canOverbook={can(perms, 'appointment.overbook')}
            tools={canChange && <>{[late, breakNow, away].filter(Boolean).map((b: any) => <Chip key={b.id} tone="amber">{b.note}</Chip>)}
              <span className="relative"><button type="button" ref={dayBtn} className="btn btn-sm" aria-haspopup="menu" aria-expanded={dayMenu} onClick={() => setDayMenu(!dayMenu)}><Icon name="clock" className="h-3.5 w-3.5" />My day<Icon name="chevR" className="h-3.5 w-3.5 rotate-90 text-muted" /></button>
                <Floating anchor={dayBtn} open={dayMenu} onClose={() => setDayMenu(false)} align="left">
                  <div className="menu-list" role="menu">
                    {DAY_CHANGES.map((o) => <span key={o.k} className="contents">{o.k === 'away' && <span className="my-1 block border-t border-line" />}
                      <button role="menuitem" onClick={() => { setDayMenu(false); setChange({ kind: o.k, day: o.k === 'away' ? tmr : undefined }); }}><Icon name={o.icon} className="h-4 w-4 text-muted" />{o.title}{o.k === 'away' ? '…' : ''}</button></span>)}
                  </div></Floating></span></>} />
        </div>

        <div className="order-1 flex min-w-0 flex-col gap-4 xl:order-2">
          {/* the room and the line (option B): who is with you on a tinted band, then everyone waiting as numbered rows,
              the first with its last visit and the one Start button; a long wait turns amber */}
          <section className="card !p-0 overflow-hidden anim-fade-up" aria-label="Action">
            {inRoom.map((v, i) => { const fresh = notOpened(v); const since = v.details?.calledAt ?? v.arrivedAt; return (
              <div key={v.id} className={`flex items-center gap-3 px-4 py-3 ${i === 0 ? 'bg-clay-soft' : 'border-t border-line'}`} role={fresh ? 'alert' : undefined}>
                <Avatar name={v.patient.fullName} size={`h-9 w-9 text-[12px] ${i === 0 ? '!bg-clay !text-white' : ''}`} />
                <div className="min-w-0 flex-1">
                  <div className={`text-[12px] font-medium ${i === 0 ? 'text-clay-ink' : 'text-muted'}`}>{junior ? 'With the doctor' : i === 0 ? 'With you' : 'Inside'}{since ? ` · ${dur(minsSince(since))}` : ''}</div>
                  <div className="flex items-center gap-2 truncate text-[15px] font-semibold">{v.patient.fullName}{fresh && <Chip tone="amber">sent in {dur(minsSince(v.details.calledAt))} ago</Chip>}</div>
                </div>
                {can(perms, 'encounter.intake') && <button className={`btn btn-sm ${fresh || i === 0 ? 'btn-primary' : ''}`} disabled={open.isPending} onClick={() => open.mutate(v.id)}>{fresh ? 'Open' : 'Continue'}</button>}
              </div>); })}
            {toScreen.map((v) => (
              <div key={v.id} className="flex items-center gap-3 border-t border-line bg-clay-soft px-4 py-3">
                <div className="min-w-0 flex-1"><div className="text-[12px] font-medium text-clay-ink">For assessment · {v.opNumber}</div><div className="truncate text-[15px] font-semibold">{v.patient.fullName}</div></div>
                {can(perms, 'encounter.intake') && <button className="btn btn-sm btn-primary" disabled={open.isPending} onClick={() => open.mutate(v.id)}>Assess</button>}
              </div>))}
            <div className="flex items-center gap-2 px-4 pb-1.5 pt-3 text-[12.5px] font-semibold text-muted">Waiting{waiting.length ? ` · ${waiting.length}` : ''}
              {withJunior.length > 0 && <span className="ml-auto font-normal">{withJunior.length} with the junior doctor</span>}</div>
            {waiting.length === 0 && <div className="px-4 pb-4 text-sm text-muted">{screening === 'required' && unscreened.length ? `${unscreened.length} waiting for screening.` : 'No patients waiting for you.'}</div>}
            {waiting.slice(0, junior ? undefined : 6).map((v, i) => { const m = minsSince(v.arrivedAt); const first = i === 0;
              const sub = [v.opNumber, complaintOf(v) || (first ? (nextTl.isLoading ? '…' : !nextTl.data ? v.category : lastVisitOf(nextTl.data) ? `Last: ${lastVisitOf(nextTl.data)}` : 'First visit') : v.category)].filter(Boolean).join(' · ');
              return (
              <div key={v.id} className="flex items-center gap-3 border-t border-line px-4 py-2.5">
                <span className="grid h-6 w-6 shrink-0 place-items-center rounded-[5px] bg-paper-2 text-[12px] font-semibold text-ink-2">{i + 1}</span>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[14px] font-semibold">{v.patient.fullName} <span className="font-normal text-muted">{ageText(v.patient) ? `${ageText(v.patient)} ${v.patient.sex ?? ''}`.trim() : ''}</span></div>
                  <div className="truncate text-[12.5px] text-muted" title={sub}>{sub}</div>
                  {first && nextMed && <div className="truncate text-[12.5px] font-medium text-rose">{nextMed}</div>}
                  {first && nextTl.isError && !nextTl.data && <div className="text-[12.5px] font-medium text-rose" role="alert">Couldn't load allergies and last visit. <button type="button" className="underline" onClick={() => nextTl.refetch()}>Retry</button></div>}
                </div>
                <Chip tone={m >= 30 ? 'amber' : ''}>{dur(m)}</Chip>
                {(first || junior) && can(perms, 'encounter.intake') && <button className={`btn btn-sm ${first && (junior ? v.status === 'waiting' : !inRoom.length) ? 'btn-primary' : ''}`} disabled={open.isPending} onClick={() => open.mutate(v.id)}>{!junior ? 'Start' : v.status === 'screened' ? 'Edit' : 'Assess'}</button>}
              </div>); })}
            {!junior && waiting.length > 6 && <div className="border-t border-line px-4 py-2 text-[12.5px] text-muted">+{waiting.length - 6} more waiting</div>}
            {readyOrders.length > 0 && <>
              <div className="flex items-center gap-2 border-t border-line px-4 pb-1.5 pt-3 text-[12.5px] font-semibold text-muted">Results to review · {readyOrders.length}{abnormalCount > 0 && <span className="ml-auto font-normal text-rose">{abnormalCount} out of range</span>}</div>
              {readyOrders.map((o: any) => { const out = outTests(o); return <div key={o.key} className="flex items-center gap-3 border-t border-line px-4 py-2.5"><div className="min-w-0 flex-1"><div className="truncate text-[14px] font-semibold">{o.patient.fullName}</div><div className="truncate text-[12.5px] text-muted">{o.tests.map((t: any) => t.name).join(', ')}</div>{out.length > 0 && <div className="truncate text-[12.5px] text-rose">out of range: {out.join(', ')}</div>}</div><button className="btn btn-sm" onClick={() => nav(o.held ? `/encounter/${o.encounterId}?review=1` : `/tests?open=${encodeURIComponent(o.key)}`)}>Review</button></div>; })}</>}
            {missing.length > 0 && <LoadError what="everything that needs you" className="border-t border-line !py-3" onRetry={() => missing.forEach((x) => void x.refetch())} />}
            {otherCount > 0 && <>
              <div className="border-t border-line px-4 pb-1.5 pt-3 text-[12.5px] font-semibold text-muted">Needs your attention · {otherCount}</div>
              {asksN > 0 && <DiscountAsks />}
              {toApprove > 0 && <Attn title={`${toApprove} procedure session${toApprove === 1 ? '' : 's'} to approve`} sub={`From the coordinator${approvals.data?.weeks?.length ? ` · week of ${new Date(approvals.data.weeks[0] + 'T00:00:00Z').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' })}` : ''}`} action="Review" onClick={() => setReviewing(true)} />}
              {drafts.map((v: any) => <Attn key={v.id} title={v.patient.fullName} sub={`Arrived ${hhmm(v.arrivedAt)} · consultation notes pending`} action="Complete" onClick={() => open.mutate(v.id)} />)}
              {noDoc.map((p: any) => <Attn key={p.id} title={p.patient.fullName} sub={`${p.procedure ?? 'Procedure'} ${fmtTime(p.startTime)} has no doctor`} action={doc ? 'Take it' : 'Open'} onClick={() => doc ? take.mutate(p.id) : nav(`/worklist?tab=today&day=${today()}`)} />)}
              {overdue.length > 0 && <Attn title={`${overdue.length} follow-up${overdue.length === 1 ? '' : 's'} overdue`} sub="On the desk's Follow-ups list" action="See" onClick={() => nav('/calls?tab=overdue')} />}
              {stopped.map((x: any) => <Attn key={x.id} title={`${x.name} was stopped`} sub={`New internet address ${x.ip}: at the clinic? allow it`} action="Open" onClick={() => nav('/settings?tab=privacy')} />)}</>}
          </section>
        </div>
      </div>
      {/* a patient of the day: the same journey drawer reception sees, with the doctor's one button on top */}
      {picked?.visit && (() => { const v = (d.visits ?? []).find((x: any) => x.id === picked.visit.id) ?? picked.visit; const busy = open.isPending; const go = () => open.mutate(v.id); const ok = can(perms, 'encounter.intake');
        const btn = !ok ? null : mine(v) ? 'Assess' : ['waiting', 'screened'].includes(v.status) ? (junior ? 'Assess' : 'Start consultation') : v.status === 'in_consult' ? 'Back to the prescription' : v.status === 'done' && v.encounterStatus === 'draft' ? 'Complete consultation notes' : null;
        return <JourneyPanel key={v.id} v={v} screening={screening} inLine={waiting.findIndex((x) => x.id === v.id) + 1} canDesk={false} arrangeSlot={null} canSend={() => ({ ok: false, why: '' })} onSendIn={() => {}} onClose={() => setPicked(null)}
          action={btn && <button className="btn btn-primary justify-center" disabled={busy} onClick={go}>{btn}</button>} />; })()}
      {booking && <Drawer title="Book" subtitle={`${booking.day === today() ? 'Today' : new Date(booking.day + 'T00:00:00').toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })} · ${fmtTime(booking.startTime)}–${fmtTime(booking.endTime)}${(d.doctors ?? []).find((x: any) => x.id === booking.practitionerId) ? ` · ${(d.doctors ?? []).find((x: any) => x.id === booking.practitionerId).name}` : ''}`} onClose={() => setBooking(null)} width="max-w-md">
        <BookForm session={booking} arriveEarly={cfg?.tenant?.settings?.scheduling?.arriveEarlyMinutes ?? 30} onDone={() => { ['calendar', 'frontdesk'].forEach((k) => qc.invalidateQueries({ queryKey: [k] })); setBooking(null); }} /></Drawer>}
      {apptId && <AppointmentDrawer id={apptId} cfg={cfg} canWrite={can(perms, 'appointment.write')} onClose={() => setApptId(null)}
        onArrive={can(perms, 'visit.write') ? (a) => { setApptId(null); setArrive({ patientId: a.patient.id ?? a.patientId, appointmentId: a.id, name: a.patient.fullName }); } : undefined} />}
      {arrive && <ArrivalSheet init={arrive} cfg={cfg} perms={perms} todayAppts={(d.appointments ?? []).filter((a: any) => ['booked', 'confirmed'].includes(a.status))}
        waitingByDoctor={Object.fromEntries((d.doctors ?? []).map((x: any) => [x.id, (d.visits ?? []).filter((v: any) => ['waiting', 'intake', 'screened'].includes(v.status) && v.practitionerId === x.id).length]))}
        onClose={() => { setArrive(null); ['frontdesk', 'calendar'].forEach((k) => qc.invalidateQueries({ queryKey: [k] })); }} />}
      {reviewing && <ProcReview onClose={() => setReviewing(false)} />}
      {change && doc && <ChangeMyDay practitionerId={doc} name={docName} initialKind={change.kind} initialDay={change.day} onClose={() => setChange(null)} />}
    </div>
  );
}


function Attn({ title, sub, action, onClick }: { title: string; sub: string; action: string; onClick: () => void }) {
  return (
    <div className="flex items-center gap-3 border-t border-line px-4 py-2.5">
      <div className="min-w-0 flex-1"><div className="truncate text-[14px] font-semibold">{title}</div><div className="truncate text-[12.5px] text-muted">{sub}</div></div>
      <button className="btn btn-sm" onClick={onClick}>{action}</button>
    </div>
  );
}
