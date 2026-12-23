import { DateInput } from '../controls';
import { useRef, useState, type DragEvent } from 'react';
import { useQuery, useMutation } from '@tanstack/react-query';
import { useNavigate, useOutletContext } from 'react-router';
import { can } from '../App';
import { ProcedureDrawer } from '../procDrawer';
import { get, patch, qc, errText, ApiError } from '../api';
import { photoOf, fmtTime, slotText, Floating, cap, DuoIcon, Icon, initials, InTopBar, LoadError, Segmented, Skeleton, TableScroll, Tabs, ask, toast } from '../ui';
import { pollEvery } from '../live';
import { Stale } from '../stale';
import { told } from '../apptDrawer';
import { RoomBooking } from '../roomBooking';
import { awayText, spanLabel, freeCount, placeOf, placeText } from '../calFree';

export type Kind = 'booked' | 'late' | 'waiting' | 'intake' | 'doctor' | 'tests' | 'done' | 'noshow' | 'cancelled';
const LABEL: Record<Kind, string> = { booked: 'Booked, not here yet', late: 'No-show', waiting: 'Waiting', intake: 'With the junior doctor', doctor: 'With the doctor', tests: 'Completed · tests & procedures pending', done: 'Completed', noshow: 'No-show', cancelled: 'Cancelled' };
const SITTING: Record<string, Kind> = { confirmed: 'booked', in_progress: 'doctor', completed: 'done', missed: 'noshow' };
/** Where a patient is, as an icon and its colour; a booked patient has none */
const MARK: Partial<Record<Kind, [icon: string, tone: string]>> = { waiting: ['clock', 'wait'], intake: ['clock', 'wait'], doctor: ['stetho', ''], tests: ['check', 'done'], done: ['check', 'done'], late: ['userX', 'miss'], noshow: ['userX', 'miss'], cancelled: ['x', 'gone'] };
const Mark = ({ k }: { k: Kind }) => { const m = MARK[k]; return m ? <Icon name={m[0]} className={`fd-st size-4 ${m[1]}`} /> : null; };
/** The key doubles as a filter: each entry and the cards it stands for. Pick one or more; none picked shows everyone. */
const KEY: { id: string; label: string; k?: Kind; match: (c: { k: Kind; proc?: boolean; warn?: boolean; next?: boolean }) => boolean }[] = [
  { id: 'here', label: 'Arrived', k: 'waiting', match: (c) => ['waiting', 'intake'].includes(c.k) || !!c.next },
  { id: 'doctor', label: 'With doctor', k: 'doctor', match: (c) => c.k === 'doctor' },
  { id: 'booked', label: 'Booked (no icon)', match: (c) => c.k === 'booked' },
  { id: 'done', label: 'Completed', k: 'done', match: (c) => c.k === 'done' || c.k === 'tests' },
  { id: 'missed', label: 'No-show', k: 'noshow', match: (c) => c.k === 'late' || c.k === 'noshow' },
  { id: 'proc', label: 'Procedure', match: (c) => !!c.proc },
  { id: 'pending', label: 'Tests or procedures pending', match: (c) => !!c.warn },
];
/** Each doctor's own colours (strong, light, light and waiting), by their place in the clinic's list, so hiding one never recolours another and everyone sees the same; .fd-tone makes the rest from these.
 *  All six are the same depth and paleness, so they sit together beside the navy. */
const DOC_TONE = [['#0C2550', '#EDF3FD', '#CFDEF8'], ['#4C2A86', '#F1EAFC', '#DCCDF7'], ['#0B5560', '#E4F4F5', '#BFE3E6'], ['#7A4B0A', '#FCF3DF', '#F5E0B4'], ['#3F5A1A', '#EFF5E1', '#D7E7B8'], ['#8A2F4B', '#FCECF0', '#F5CDD9']];
const toMin = (t: string) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
const hhmm = (iso: string) => { const d = new Date(iso); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
const shift = (day: string, n: number) => { const d = new Date(day + 'T00:00:00'); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const monday = (day: string) => shift(day, -((new Date(day + 'T00:00:00').getDay() + 6) % 7));
const dayName = (day: string) => new Date(day + 'T00:00:00').toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
/** "9–10 am", "12–1 pm", "11 am–12 pm": how the clinic says an hour */
const hourLabel = (a: string, b: string) => spanLabel(toMin(a), toMin(b));

/** Which calendars this computer shows: picked once, kept. Rooms are off unless asked for. */
function useShown(): [Record<string, any>, (k: string, on: boolean | string) => void] {
  const [s, setS] = useState<Record<string, any>>(() => { try { return JSON.parse(localStorage.getItem('fd.cals') ?? '{}'); } catch { return {}; } });
  return [s, (k, on) => { const n = { ...s, [k]: on }; setS(n); try { localStorage.setItem('fd.cals', JSON.stringify(n)); } catch { /* storage blocked */ } }];
}

type ChipP = { id: string; k: Kind; next?: boolean; tok?: string; name: string; tag: string; who: string; warn?: boolean; sel?: boolean; proc?: boolean; /** the procedure's name, after the patient */ sub?: string; /** more for the tooltip: the service, the time and room */ info?: string; /** a procedure's part of the hour: where it starts and how much it takes, 0–1 */ at?: [number, number]; /** a room booked for something else (meeting, cleaning …) */ book?: boolean; /** the doctor's colour, where the column is not the doctor's (a room, a technician) */ tone?: React.CSSProperties; onClick: () => void; drag?: (e: DragEvent) => void };
type Col = { key: string; /** whose hours these are; none for a room or a technician */ doc?: string; /** the round badge beside the name */ av?: React.ReactNode; /** the doctor's colour */ tone?: React.CSSProperties; head: React.ReactNode; day: string; ws: any[]; /** null: that day's check-ins are not loaded, the bookings carry the status */ visits: any[] | null; sits: any[]; room?: boolean; tech?: boolean; /** a room column's bookings that are not procedures */ books?: any[] };

/** The one calendar on the Dashboard, for the desk and for doctors. Today is a column per doctor (and per room when asked for), Week is a column
 *  per day; both are the same grid, a row per booking hour, and `list` shows the same people as table rows under the same bar.
 *  Patients are booked into an hour, not a minute, and seen in the order they arrive. A name opens the side drawer, "+ Book" books that hour.
 *  Look C: the colour says whose patient it is, the icon says where they are. Waiting has a line round it, with the doctor is solid, over (completed, no-show, cancelled) is paler.
 *  A procedure adds a syringe. Hours already over fold into one line; later hours are one line each until opened. */
export function DaySchedule({ today, visitsToday, doctors, rooms, selectedId, kindOf, nextIds, onVisit, onOpenAppt, onBook, canOverbook = false, tools, procsInDoc = false, list = false }: {
  today: string; visitsToday: any[]; doctors: any[]; rooms: any[]; selectedId: string | null; kindOf: (v: any) => Kind; nextIds: Set<string>;
  onVisit: (id: string, v: any) => void; onOpenAppt: (id: string) => void; onBook?: (w: any) => void; canOverbook?: boolean; tools?: React.ReactNode;
  /** a doctor's own calendar: their sittings sit in their column when the room's column is not shown */ procsInDoc?: boolean;
  /** the same people as rows of a table instead of the grid */ list?: boolean;
}) {
  const nav = useNavigate(); const { perms, cfg } = useOutletContext<any>() ?? {};
  const [roomAt, setRoomAt] = useState<{ at: { roomId: string; day: string; startTime: string; endTime: string }; booking?: any } | null>(null); // a room's hour or booking, in the side drawer
  const [procId, setProcId] = useState<string | null>(null); // a sitting opened from the calendar, in the side drawer
  const [day, setDay] = useState(today);
  const [mode, setMode] = useState<'day' | 'week'>('day'); const week = mode === 'week'; const step = week ? 7 : 1;
  const [shown, setShown] = useShown();
  const kindF = (shown.kind as unknown as 'all' | 'consult' | 'proc') || 'all'; // All / Consults / Procedures, kept on this computer
  const [keyF, setKeyF] = useState<Set<string>>(new Set()); // the key as a filter (this screen only)
  const [showPast, setShowPast] = useState(false); const [opened, setOpened] = useState<Set<string>>(new Set());
  const isToday = day === today; const from = monday(day);
  const showFree = shown.free !== false; // empty places in each hour, on unless switched off below the calendar
  const cal = useQuery({ queryKey: ['calendar', day, 'all'], queryFn: () => get(`/calendar?day=${day}`), refetchInterval: isToday ? pollEvery(15000) : false, enabled: !week });
  const range = useQuery({ queryKey: ['calendar', 'range', from, 'all'], queryFn: () => get(`/calendar/range?from=${from}&days=7`), refetchInterval: pollEvery(30000), enabled: week });
  const other = useQuery({ queryKey: ['frontdesk', day], queryFn: () => get(`/frontdesk?day=${day}`), enabled: !isToday && !week }); // another day's checked-in patients
  const docOn = (id: string) => shown[`d:${id}`] !== false; // doctors on unless switched off
  const roomOn = (id: string) => shown[`r:${id}`] ?? shown.rooms === true; // rooms off unless switched on (one by one; 'rooms' was the old all-rooms switch)
  // drag a booked name to another hour to move it
  const [over, setOver] = useState<string | null>(null);
  const move = useMutation({
    mutationFn: ({ appt, to, overbook }: any) => patch(`/appointments/${appt.id}`, { sessionId: to.id, overbook }),
    onSuccess: (r: any, { appt, to }: any) => { ['calendar', 'frontdesk', 'queue'].forEach((k) => qc.invalidateQueries({ queryKey: [k] })); toast(`${appt.name} moved to ${fmtTime(to.startTime)}. ${told(r?.whatsapp)}`); },
    onError: (e: any, vars: any) => {
      if (e instanceof ApiError && e.body?.code === 'WINDOW_FULL' && canOverbook && !vars.overbook && !e.body?.extraTaken) {
        ask({ title: `${fmtTime(vars.to.startTime)} is full`, body: `All places are taken. You can add one extra patient to this hour. Move ${vars.appt.name} there?`, confirmLabel: 'Move as extra' }).then((r) => { if (r) move.mutate({ ...vars, overbook: true }); });
        return;
      }
      toast(errText(e), 'err');
    },
  });
  const drop = (e: DragEvent, w: any) => { e.preventDefault(); setOver(null); try { const a = JSON.parse(e.dataTransfer.getData('application/x-appt')); if (a.sessionId !== w.id) move.mutate({ appt: a, to: w }); } catch { /* not ours */ } };

  const docList = doctors.map((d) => ({ key: `d:${d.id}`, label: d.name as string, status: d.status as string | null, on: docOn(d.id) }));
  const roomList = rooms.map((r) => ({ key: `r:${r.id}`, label: r.name as string, on: roomOn(r.id) }));
  const [weekDoc, setWeekDoc] = useState<string | null>(null); // Week shows one doctor's week at a time; a tab per shown doctor picks whose
  const [pickOpen, setPickOpen] = useState(false); const pickBtn = useRef<HTMLButtonElement>(null);
  const onR = roomList.filter((c) => c.on);
  // what the closed button says: up to two names, else counts, so the bar stays one line
  const n = (k: number, one: string) => `${k} ${one}${k === 1 ? '' : 's'}`;
  const tick = (c: { key: string; label: string; on: boolean }) => <label key={c.key} className="flex cursor-pointer items-center gap-2.5 rounded-xl px-2.5 py-2 text-sm hover:bg-paper-2"><input type="checkbox" className="accent-ink h-4 w-4" checked={c.on} onChange={(e) => setShown(c.key, e.target.checked)} />{c.label}</label>;
  const hidden = docList.filter((c) => !c.on).length;
  const bar = (
    <div className="fd-sch-bar">
      <button type="button" className="btn btn-icon !h-8 !w-8" aria-label={week ? 'Previous week' : 'Previous day'} onClick={() => setDay(shift(day, -step))}><Icon name="chevL" className="h-4 w-4" /></button>
      <DateInput className="fd-sch-date" aria-label="Pick a day" value={day} onChange={(e) => e.target.value && setDay(e.target.value)}>{week ? `${dayName(from)} – ${dayName(shift(from, 6))}` : isToday ? `Today · ${dayName(day)}` : dayName(day)}</DateInput>
      <button type="button" className="btn btn-icon !h-8 !w-8" aria-label={week ? 'Next week' : 'Next day'} onClick={() => setDay(shift(day, step))}><Icon name="chevR" className="h-4 w-4" /></button>
      <Segmented<'day' | 'week'> size="sm" value={mode} onChange={(m) => { setMode(m); if (m === 'day') setDay(today); }} options={[{ value: 'day', label: 'Day' }, { value: 'week', label: 'Week' }]} />
      {!week && !isToday && <button type="button" className="btn btn-sm" aria-label="Back to today" title="Back to today" onClick={() => setDay(today)}>Today</button>}
      {/* the doctors as pills: tap one to show or hide that doctor's column */}
      {docList.length > 0 && <div className="fd-sch-docs" role="group" aria-label="Doctors">{docList.map((c) => <button key={c.key} type="button" aria-pressed={c.on} title={c.on ? 'Shown · tap to hide' : 'Hidden · tap to show'} className={`toggle-opt !px-3 !py-1 ${c.on ? 'on' : ''}`} onClick={() => setShown(c.key, !c.on)}>{c.label}{c.status && <span className="ml-1.5 text-xs text-muted">· {c.status}</span>}</button>)}</div>}
      <span className="ml-auto" />
      {/* one Filter (v63): which visits, whose calendars, free slots; the button says what is narrowed */}
      <button ref={pickBtn} type="button" className="btn btn-sm max-w-[280px]" aria-haspopup="true" aria-expanded={pickOpen} onClick={() => setPickOpen(!pickOpen)}>
        <Icon name="filter" className="h-3.5 w-3.5 shrink-0 text-muted" /><span className="min-w-0 truncate">{[kindF === 'consult' ? 'Consults' : kindF === 'proc' ? 'Procedures' : null, onR.length ? (onR.length === 1 ? onR[0].label : n(onR.length, 'room')) : null, hidden ? `${n(hidden, 'doctor')} hidden` : null].filter(Boolean).join(' · ') || 'Filter'}</span>
        <Icon name="chevR" className="h-3.5 w-3.5 shrink-0 rotate-90 text-muted" /></button>
      <Floating anchor={pickBtn} open={pickOpen} onClose={() => setPickOpen(false)} width={260}>
        <div className="max-h-[60vh] overflow-y-auto p-1.5">
          <div className="px-2.5 pb-1 pt-1.5 text-xs font-medium text-muted">Visits</div>
          {([['all', 'All visits'], ['consult', 'Consults only'], ['proc', 'Procedures only']] as const).map(([v, l]) => <label key={v} className="flex cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-2 text-sm hover:bg-paper-2"><input type="radio" name="fd-kind" className="accent-ink h-4 w-4" checked={kindF === v} onChange={() => setShown('kind', v)} />{l}</label>)}
          {/* at laptop width the toolbar hides the doctor pills; the same switches are here */}
          {docList.length > 0 && <div><div className="mt-1 border-t border-line px-2.5 pb-1 pt-2.5 text-xs font-medium text-muted">Doctors</div>{docList.map((c) => tick({ ...c, label: c.status ? `${c.label} · ${c.status}` : c.label }))}</div>}
          {roomList.length > 0 && <><div className="mt-1 border-t border-line px-2.5 pb-1 pt-2.5 text-xs font-medium text-muted">Rooms</div>{roomList.map(tick)}</>}
          {onBook && <><div className="mt-1 border-t border-line" />{tick({ key: 'free', label: 'Show free slots', on: showFree })}</>}
        </div>
      </Floating>
      {tools}
    </div>);
  const keyRow = (
    <div className="fd-hkey" role="group" aria-label="Colour key: show only">
      {KEY.map((x) => { const on = keyF.has(x.id); return <button key={x.id} type="button" aria-pressed={on} className={`fd-key ${on ? 'on' : keyF.size ? 'off' : ''}`} title={on ? 'Showing these · tap to stop' : 'Show only these'}
        onClick={() => { const n = new Set(keyF); if (on) n.delete(x.id); else n.add(x.id); setKeyF(n); }}>
        {x.k ? <Mark k={x.k} /> : x.id === 'proc' ? <Icon name="syringe" className="fd-proc-ic h-4 w-4" /> : x.id === 'pending' ? <span className="fd-warn">!</span> : null}{x.label}</button>; })}
      {keyF.size > 0 && <button type="button" className="fd-key clear" onClick={() => setKeyF(new Set())}>Show all</button>}
    </div>);
  let docTabs: React.ReactNode = null; // set below once the week is loaded
  const source = week ? range : cal; const stale = source.isError && !!source.data;
  const sheet = (inner: React.ReactNode) => <div className="fd-sheet fd-sch overflow-clip"><InTopBar from={1366}>{bar}</InTopBar>{docTabs}
    {stale && <Stale className="m-2" onRetry={() => void source.refetch()} />}
    {!week && !isToday && other.isError && <LoadError what="who checked in that day" className="!py-2" onRetry={() => other.refetch()} />}
    {inner}
    {!list && keyRow}
    {procId && <ProcedureDrawer key={procId} id={procId} canAct={can(perms ?? [], 'worklist.write')} onClose={() => setProcId(null)} />}
    {roomAt && cfg && <RoomBooking key={roomAt.booking?.id ?? roomAt.at.roomId + roomAt.at.day + roomAt.at.startTime} cfg={cfg} at={roomAt.at} booking={roomAt.booking} onClose={() => setRoomAt(null)} />}</div>;
  const days: any[] | undefined = week ? range.data : cal.data && [cal.data];
  if (!days && source.isError) return sheet(<LoadError what="the calendar" onRetry={() => source.refetch()} />);
  if (!days || (!week && !isToday && other.isLoading)) return sheet(<div className="p-4"><Skeleton rows={4} /></div>);

  const now = new Date(); const nowM = now.getHours() * 60 + now.getMinutes();
  const gone = (d: string, end: string) => d < today || (d === today && toMin(end) <= nowM);
  const onDocs = doctors.filter((d) => docOn(d.id)); const docIds = new Set(onDocs.map((d) => d.id)); const onRooms = rooms.filter((r) => roomOn(r.id));
  const order: any[] = cfg?.practitioners ?? doctors; // the clinic's whole list: a doctor's own calendar holds only them, and must still be in their colour
  const toneOf = (id?: string | null) => { const i = order.findIndex((d) => d.id === id); if (i < 0) return undefined; const [d, m, w] = DOC_TONE[i % DOC_TONE.length]; return { '--d': d, '--m0': m, '--w0': w } as React.CSSProperties; };
  const face = (d: any) => { const src = photoOf(cfg, d.id); return src ? <img src={src} alt="" className="h-full w-full rounded-full object-cover" /> : initials(d.name); };
  const docNameOf = (id: string) => doctors.find((d) => d.id === id)?.name ?? '';
  const roomBooks = (D: any, id: string) => (D.blocks ?? []).filter((b: any) => b.roomId === id && !b.practitionerId);
  let cols: Col[]; let weekRoom: string | null = null; // Week on a room's tab: that room
  if (week) {
    // one week at a time: a tab per shown doctor, then a tab per shown room
    const tabs = [...onDocs.map((d) => ({ id: d.id, name: d.name as string, room: false })), ...onRooms.map((r) => ({ id: r.id, name: r.name as string, room: true }))];
    const wt = tabs.find((t) => t.id === weekDoc) ?? tabs[0]; weekRoom = wt?.room ? wt.id : null; const wIds = new Set(wt && !wt.room ? [wt.id] : []);
    if (tabs.length > 1) docTabs = <Tabs className="fd-wtabs" value={wt.id} onChange={setWeekDoc}
      options={tabs.map((t) => ({ value: t.id, label: t.name, count: days.reduce((n: number, D: any) => n + (t.room ? D.procedures.filter((p: any) => p.roomId === t.id).length + roomBooks(D, t.id).length : D.windows.filter((w: any) => w.practitionerId === t.id).reduce((m: number, w: any) => m + w.allocated, 0)), 0) }))} />;
    cols = days.filter((D, i) => i < 6 || D.windows.length).map((D) => ({ key: D.day, day: D.day, room: !!wt?.room, doc: wt?.room ? undefined : wt?.id, tone: wt?.room ? undefined : toneOf(wt?.id), // Sunday only when someone works it
      head: <button type="button" className="text-left" title="Open this day" onClick={() => { setDay(D.day); setMode('day'); }}><b>{new Date(D.day + 'T00:00:00').toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric' })}</b>{D.day === today && <span> Today</span>}</button>,
      ws: D.windows.filter((w: any) => wIds.has(w.practitionerId)), visits: D.day === today ? visitsToday.filter((v) => wIds.has(v.practitionerId)) : null,
      sits: D.procedures.filter((p: any) => wt?.room ? p.roomId === wt.id : procsInDoc && wIds.has(p.practitionerId)), books: wt?.room ? roomBooks(D, wt.id) : [] }));
  } else {
    const D = days[0]; const procs: any[] = D.procedures ?? []; const visits: any[] = isToday ? visitsToday : other.data?.visits ?? [];
    const roomCols: Col[] = [...onRooms, ...(onRooms.length && procs.some((p) => !p.roomId) ? [{ id: '__none', name: 'No room' }] : [])]
      .map((r) => ({ key: r.id, room: true, day, av: <Icon name="door" className="h-4 w-4" />, head: <b>{r.name}</b>, ws: [], visits: [], sits: procs.filter((p) => (p.roomId ?? '__none') === r.id), books: roomBooks(D, r.id) }));
    const inRoomCol = new Set(roomCols.map((c) => c.key));
    cols = [...onDocs.map((d): Col => ({ key: d.id, doc: d.id, av: face(d), tone: toneOf(d.id), day, head: <b>{d.name}</b>, ws: D.windows.filter((w: any) => w.practitionerId === d.id), visits: visits.filter((v) => v.practitionerId === d.id),
      sits: procsInDoc ? procs.filter((p) => p.practitionerId === d.id && !inRoomCol.has(p.roomId ?? '__none')) : [] })),
      // a technician gets a column on the days they have sessions, so those are never invisible
      ...(cfg?.technicians ?? []).map((t: any): Col => ({ key: t.id, av: face(t), day, head: <b>{t.name}</b>, tech: true, ws: [], visits: [], sits: procsInDoc ? procs.filter((p) => p.practitionerId === t.id && !inRoomCol.has(p.roomId ?? '__none')) : [] })).filter((c: Col) => c.sits.length), ...roomCols];
  }
  if (!cols.length) return sheet(<div className="py-10 text-center text-muted">Pick a doctor or room in Show to see the {week ? 'week' : 'day'}.</div>);

  // one row per booking hour (windows that start together share a row); sittings sit in the row their start falls in
  // a room column has the clinic's whole day: every doctor's booking hours that day, or 9 to 8 when nobody works it
  const roomShown = cols.some((c) => c.room);
  const allWs = roomShown ? [...cols.flatMap((c) => c.ws), ...days.flatMap((D: any) => D.windows ?? [])] : cols.flatMap((c) => c.ws);
  const rows = [...new Set(allWs.map((w) => w.startTime))].sort().map((s) => ({ start: s as string, end: allWs.find((w) => w.startTime === s)!.endTime as string }));
  if (roomShown && !rows.length) for (let h = 9; h < 20; h++) rows.push({ start: `${String(h).padStart(2, '0')}:00`, end: `${String(h + 1).padStart(2, '0')}:00` });
  // a sitting outside the booking hours gets clock-hour rows (9–10 holds both 9:00 and 9:30 sittings), trimmed where a booking hour already starts
  const fmtM = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  for (const p of cols.flatMap((c) => [...c.sits, ...(c.books ?? [])])) {
    const ps = toMin(p.startTime), pe = toMin(p.endTime);
    for (let h = Math.floor(ps / 60) * 60; h < pe; h += 60) {
      let a = h, b = h + 60;
      for (const r of [...rows].sort((x, y) => x.start.localeCompare(y.start))) { const rs = toMin(r.start), re = toMin(r.end); if (rs <= a && re > a) a = re; else if (rs > a && rs < b) b = rs; }
      if (a < b && ps < b && pe > a) rows.push({ start: fmtM(a), end: fmtM(b) });
    }
  }
  rows.sort((a, b) => a.start.localeCompare(b.start));
  if (!rows.length) return sheet(<div className="py-10 text-center text-muted">Nothing booked {week ? 'this week' : 'on this day'}.</div>);
  const rowOf = (t: string) => rows.find((r) => t >= r.start && t < r.end) ?? [...rows].reverse().find((r) => r.start <= t) ?? rows[0];

  // a checked-in patient sits in their booking's hour; a walk-in in the hour they arrived
  const homeOf = (v: any, ws: any[]) => ws.find((w) => w.appointments?.some((a: any) => a.id === v.appointmentId)) ?? ws.find((w) => w.startTime === rowOf(hhmm(v.arrivedAt))?.start);
  const visitChip = (v: any, d: string): ChipP => {
    const k = kindOf(v); const next = d === today && nextIds.has(v.id);
    const tag = k === 'intake' ? 'with junior' : v.details?.reportsEncounterId && !['done', 'noshow'].includes(k) ? 'reports' : ''; // the colour says the rest
    return { id: v.id, k, next, name: `${v.opNumber} · ${v.patient.fullName}`, tag, who: docNameOf(v.practitionerId), warn: k === 'tests', sel: selectedId === v.id, onClick: () => onVisit(v.id, v) }; // any day: the side drawer, never straight to the profile
  };
  const apptChip = (a: any, w: any, d: string): ChipP => {
    // 'arrived' only reaches here on days whose check-ins are not loaded: the booking's own visit status stands in
    const k: Kind = a.status === 'cancelled' ? 'cancelled' : a.status === 'no_show' || a.visitStatus === 'left' ? 'noshow' : a.status === 'arrived' ? (a.visitStatus === 'done' ? 'done' : a.visitStatus === 'in_consult' ? 'doctor' : 'waiting') : gone(d, w.endTime) ? 'late' : 'booked';
    const canDrag = !!onBook && k === 'booked' && ['booked', 'confirmed'].includes(a.status);
    return { id: a.id, k, name: a.name, tag: '', info: a.service ?? undefined, who: docNameOf(w.practitionerId), onClick: () => onOpenAppt(a.id),
      drag: canDrag ? (e) => { e.dataTransfer.setData('application/x-appt', JSON.stringify({ id: a.id, sessionId: w.id, name: a.name })); e.dataTransfer.effectAllowed = 'move'; } : undefined };
  };
  // a sitting whose hour has gone by without starting counts as didn't come
  // a sitting is drawn in every hour it runs into, as long as its share of that hour (45 min = three quarters, 2 hours = two full hours)
  const inRow = (p: any, r: { start: string; end: string }) => (list ? rowOf(p.startTime) === r : p.startTime < r.end && p.endTime > r.start);
  const share = (p: any, r: { start: string; end: string }): [number, number] => { const a = toMin(r.start), len = toMin(r.end) - a || 60; const s = Math.max(toMin(p.startTime), a), e = Math.min(toMin(p.endTime), toMin(r.end));
    return [(s - a) / len, Math.max(0.15, (e - s) / len)]; };
  const sitChip = (p: any, c: Col, r?: { start: string; end: string }): ChipP => { const base = SITTING[p.state] ?? 'booked'; const k: Kind = base === 'booked' && gone(c.day, rowOf(p.startTime)?.end ?? p.startTime) ? 'late' : base; return { id: p.id, k, proc: true, tone: toneOf(p.practitionerId), name: p.patient, sub: `${p.procedure ?? 'Procedure'} · ${slotText(p.startTime, p.endTime)}`, tag: '', info: [slotText(p.startTime, p.endTime), p.room].filter(Boolean).join(' · '), who: p.doctor ?? '', at: r && !list ? share(p, r) : undefined, onClick: () => setProcId(p.id) }; };
  const bookChip = (b: any, c: Col, r?: { start: string; end: string }): ChipP => ({ id: b.id, k: 'booked', book: true, name: b.purpose ?? b.note ?? 'Booked', sub: b.patient ?? (b.purpose ? b.note : undefined) ?? undefined, tag: '', info: `${fmtTime(b.startTime)}–${fmtTime(b.endTime)}`, who: '', at: r && !list ? share(b, r) : undefined,
    onClick: () => setRoomAt({ at: { roomId: b.roomId, day: c.day, startTime: b.startTime, endTime: b.endTime }, booking: b }) });
  // the key as a filter: Procedure narrows to procedures; the statuses add up (Completed + Didn't come shows both)
  const keyOk = (x: ChipP) => { if (!keyF.size) return true; if (x.book) return false; const st = KEY.filter((y) => y.id !== 'proc' && keyF.has(y.id)); return (!keyF.has('proc') || !!x.proc) && (!st.length || st.some((y) => y.match(x))); };
  /** who is in a column's hour: here first, then sittings, then booked */
  const cell = (c: Col, r: { start: string; end: string }) => {
    const wsAt = c.ws.filter((w) => w.startTime === r.start);
    const here = (c.visits ?? []).filter((v) => { const h = homeOf(v, c.ws.filter((w) => w.practitionerId === v.practitionerId)); return !!h && wsAt.includes(h); });
    const booked: ChipP[] = wsAt.flatMap((w) => (w.appointments ?? []).filter((a: any) => !c.visits || (a.status !== 'arrived' && !c.visits.some((v) => v.appointmentId === a.id))).map((a: any) => apptChip(a, w, c.day))).sort((x, y) => Number(x.k === 'cancelled') - Number(y.k === 'cancelled'));
    const chips = [...(c.books ?? []).filter((b) => inRow(b, r)).map((b) => bookChip(b, c, r)), ...c.sits.filter((p) => inRow(p, r)).map((p) => sitChip(p, c, r)), ...here.map((v) => visitChip(v, c.day)), ...booked];
    const keyed = chips.filter(keyOk);
    return { wsAt, n: chips.length, chips: kindF === 'all' ? keyed : keyed.filter((x) => x.book ? kindF !== 'proc' : (kindF === 'proc') === !!x.proc) };
  };

  if (list) {
    const items = cols.flatMap((c) => rows.flatMap((r) => cell(c, r).chips.map((p) => ({ ...p, day: c.day, r }))));
    if (!week) items.sort((a, b) => a.r.start.localeCompare(b.r.start)); // a day reads by the hour across doctors; a week reads day by day
    return sheet(!items.length ? <div className="py-10 text-center text-muted">No patients booked {week ? 'this week' : isToday ? 'today' : 'on this day'}.</div> : (
      <TableScroll label="Calendar list"><table className="fd-table">
        <thead><tr>{week && <th>Day</th>}<th>Time</th><th>Patient</th><th>With</th><th className="!text-center">Status</th></tr></thead>
        <tbody>{items.map((p) => (
          <tr key={p.day + p.id} className={`cursor-pointer ${selectedId === p.id ? 'bg-surface-2' : 'hover:bg-surface-2'}`} onClick={p.onClick}>
            {week && <td className="whitespace-nowrap">{dayName(p.day)}</td>}
            <td className="whitespace-nowrap text-muted">{hourLabel(p.r.start, p.r.end)}</td>
            <td><button type="button" className="text-left font-semibold hover:underline" >{p.name}</button>{p.tag && <span className="ml-2 text-xs text-muted">{p.tag}</span>}</td>
            <td>{p.who}</td>
            <td className={`text-center ${p.k === 'cancelled' ? 'text-muted' : ''}`}><span className="inline-flex items-center gap-1.5"><Mark k={p.k} />{p.warn && <span className="fd-warn">!</span>}{p.next ? 'Next' : LABEL[p.k]}</span></td>
          </tr>))}</tbody>
      </table></TableScroll>));
  }

  const nowRow = cols.some((c) => c.day === today) ? rows.findIndex((r) => toMin(r.start) <= nowM && nowM < toMin(r.end)) : -1;
  // Today only: an hour that is over and has nobody still here folds into one line; from two hours after now, an hour is one line until opened
  const calm = !week && isToday;
  const ACTIVE: Kind[] = ['waiting', 'intake', 'doctor', 'tests'];
  const chipsAt = (r: { start: string; end: string }) => cols.flatMap((c) => cell(c, r).chips);
  const folded = new Set(calm && !showPast ? rows.filter((r) => gone(day, r.end) && !chipsAt(r).some((x) => ACTIVE.includes(x.k))) : []);
  const pastSum = (() => { if (!calm) return ''; const all = rows.filter((r) => gone(day, r.end)).flatMap(chipsAt); const k = (...ks: Kind[]) => all.filter((x) => ks.includes(x.k)).length;
    return [k('done', 'tests') && `${k('done', 'tests')} completed`, k('late', 'noshow') && `${k('late', 'noshow')} didn't come`, k('cancelled') && `${k('cancelled')} cancelled`].filter(Boolean).join(' · ') || 'no patients'; })();
  const anchor = nowRow >= 0 ? nowRow : rows.findIndex((r) => toMin(r.start) > nowM);
  // an empty later hour is never folded: it shows its + Book places like any other hour
  const compact = (i: number, r: { start: string; end: string }) => calm && anchor >= 0 && i > anchor + 2 && !opened.has(r.start) && chipsAt(r).some((y) => y.k !== 'cancelled');
  // the doctor's own procedures that the column does not hold already: marked beside the OP places, and in an hour with no OP at all
  const dayProcs = (c: Col): any[] => (c.doc ? days.find((D: any) => D.day === c.day)?.procedures ?? [] : []).filter((p: any) => p.practitionerId === c.doc);
  const docSits = (c: Col, r: { start: string; end: string }): ChipP[] => (kindF === 'consult' ? [] : dayProcs(c).filter((p) => inRow(p, r) && !c.sits.includes(p)).map((p) => sitChip(p, c, r)).filter(keyOk));
  /** when the doctor is in the clinic that day: hours not closed (leave, away) and procedures not missed */
  const shutW = (w: any) => w.effectiveCapacity === 0 && !!w.reductions?.length;
  const workOf = (c: Col): [number, number][] => [...c.ws.filter((w) => !shutW(w)), ...dayProcs(c).filter((p) => !['cancelled', 'missed'].includes(p.state))].map((x) => [toMin(x.startTime), toMin(x.endTime)]);
  const isAway = (c: Col, r: { start: string; end: string }) => !!c.doc && !cell(c, r).n && !dayProcs(c).some((p) => inRow(p, r)) && !workOf(c).some(([s, e]) => s < toMin(r.end) && e > toMin(r.start));
  const lineOf = (r: { start: string; end: string }, c: Col) => { const x = [...docSits(c, r), ...cell(c, r).chips].filter((y) => y.k !== 'cancelled'); const pr = x.filter((y) => y.proc).length; const b = x.length - pr; const w1 = kindF === 'proc' || c.room || gone(c.day, r.end) ? null : c.ws.find((w) => w.startTime === r.start && !(w.effectiveCapacity === 0 && w.reductions?.length));
    return [b && `${b} booked`, pr && `${pr} procedure${pr === 1 ? '' : 's'}`, w1 && placeText(placeOf(w1.free, canOverbook), w1.free).replace('Full', 'full')].filter(Boolean).join(' · ') || (c.room || c.tech ? 'Free' : c.ws.some((w) => w.startTime === r.start) ? 'Full' : ''); };
  /** a room's hour: a line of time, each booking as wide as its time, the free time between them one + each; an overlap drops to a second line */
  const roomCell = (c: Col, r: { start: string; end: string }, key: string, nowC: string, chips: ChipP[]) => { const rid = week ? weekRoom : c.key; const canBook = !!onBook && cfg && rid !== '__none' && !gone(c.day, r.end);
                const a0 = toMin(r.start), L = toMin(r.end) - a0 || 60; const lanes: number[] = [];
                const placed = [...chips].sort((x, y) => (x.at?.[0] ?? 0) - (y.at?.[0] ?? 0)).map((x) => { const [st, n] = x.at ?? [0, 1]; let l = lanes.findIndex((e) => e <= st + 1e-6); if (l < 0) { l = lanes.length; lanes.push(0); } lanes[l] = st + n; return { x, l, st, n }; });
                const gaps: [number, number][] = []; let cur = 0; for (const q of placed) { if (q.st - cur > 0.04) gaps.push([cur, q.st]); cur = Math.max(cur, q.st + q.n); } if (1 - cur > 0.04) gaps.push([cur, 1]);
                const at = (f: number) => fmtM(Math.min(a0 + L, a0 + Math.round((f * L) / 5) * 5)); const nl = Math.max(1, lanes.length); const pos = (st: number, n: number, l = 0, all = false): React.CSSProperties => ({ left: `${st * 100}%`, width: `${n * 100}%`, top: all ? 0 : `${(l / nl) * 100}%`, height: all ? '100%' : `${100 / nl}%` });
                return <div key={key} className={`fd-hc fd-room fd-tone ${nowC}`} style={{ minHeight: nl * 44 }}>
                  {canBook && gaps.map(([g0, g1]) => <button key={g0} type="button" className="fd-pc fd-free" style={pos(g0, g1 - g0, 0, true)} aria-label={`Book ${at(g0)}–${at(g1)}`} onClick={() => setRoomAt({ at: { roomId: rid!, day: c.day, startTime: at(g0), endTime: at(g1) } })}><span aria-hidden>+</span><span className="fd-bk">Book</span></button>)}
                  {placed.map(({ x, l, st, n }) => <div key={x.id} style={pos(st, n, l)}><Chip {...x} at={undefined} /></div>)}</div>; }
  // a stretch inside the day that no doctor works (2–4 pm between 1–2 and 4–5): a labelled row instead of a silent skip
  const brk = (i: number) => { const p = rows[i - 1]; if (!p || folded.has(p) || !cols.some((c) => !c.room) || toMin(rows[i].start) - toMin(p.end) < 30) return [];
    return [<div key={`b${p.end}`} className="fd-break"><DuoIcon name="break" className="h-[22px] w-[22px]" />Break · {hourLabel(p.end, rows[i].start)}</div>]; };
  // hours in a row with no doctor are one block, said once: when they are back, or that they are done. 0 = covered by the block above
  const awayRows = new Map(cols.map((c) => { const m = new Map<number, number>(); let top = -1; rows.forEach((r, i) => { if (folded.has(r)) return; if (!isAway(c, r)) { top = -1; return; } if (top < 0 || brk(i).length) { top = i; m.set(i, 1); } else { m.set(top, m.get(top)! + 1); m.set(i, 0); } }); return [c.key, m] as const; }));
  const awayCell = (c: Col, i: number) => { const n = awayRows.get(c.key)!.get(i)!; if (!n) return null; const r = rows[i];
    const why = c.ws.find((w) => w.startTime === r.start && shutW(w))?.reductions[0].note; const sub = why && why !== 'Away' ? why : awayText(workOf(c), toMin(r.start));
    return <div key={c.key + r.start} className={`fd-hc fd-tone fd-away ${n > 1 ? 'tall' : ''} ${i === nowRow && c.day === today ? 'now' : ''}`} style={{ ...c.tone, gridRow: n > 1 ? `span ${n}` : undefined }}><div><DuoIcon name="away" className="" /><p><b>Unavailable</b>{sub && <small>{sub}</small>}</p></div></div>; };
  return sheet(<>
      <div>
        <div className="fd-hgrid" style={{ gridTemplateColumns: `88px repeat(${cols.length}, minmax(0, 1fr))` }}>
          {(week || cols.length > 1) && <><span className="fd-hh" />{cols.map((c) => { const open = !c.room && !week && cols.length > 1 && c.ws.length > 0; const free = open ? freeCount(c.ws, (end) => gone(c.day, end)) : 0; const booked = open ? c.ws.reduce((n: number, w: any) => n + (w.allocated ?? 0), 0) + (c.sits ?? []).filter((x: any) => x.state !== 'cancelled').length : 0; return <div key={c.key} className={`fd-hh ${week ? (c.day === today ? 'today' : '') : 'fd-tone'}`} style={week ? undefined : c.tone}>{c.av && <i className="fd-av" aria-hidden>{c.av}</i>}<div>{c.head}{open && <small className="fd-hcount">{booked} booked · {free} free</small>}</div></div>; })}</>}
          {calm && folded.size > 0 && <button type="button" className="fd-fold" style={{ gridColumn: '1 / -1' }} onClick={() => setShowPast(true)}><span>Earlier today · {pastSum}</span><span className="text-clay">Show earlier hours ({folded.size}) <Icon name="chevR" className="inline h-3.5 w-3.5" /></span></button>}
          {calm && showPast && <button type="button" className="fd-fold" style={{ gridColumn: '1 / -1' }} onClick={() => setShowPast(false)}><span>Earlier today · {pastSum}</span><span className="text-clay">Hide</span></button>}
          {rows.map((r, i) => folded.has(r) ? null : compact(i, r) ? [
            ...brk(i),
            <span key={`t${r.start}`} className="fd-ht">{hourLabel(r.start, r.end)}</span>,
            ...cols.map((c) => { if (c.room) return roomCell(c, r, `c${c.key}${r.start}`, '', cell(c, r).chips); if (awayRows.get(c.key)!.has(i)) return awayCell(c, i); const line = lineOf(r, c);
              return <button key={`c${c.key}${r.start}`} type="button" className="fd-hc fd-tone text-left" style={c.tone} title="Open this hour" onClick={() => setOpened(new Set(opened).add(r.start))}>{line && <span className="fd-pc fd-later">{line}</span>}</button>; }),
          ] : [
            ...brk(i),
            <span key={`t${r.start}`} className={`fd-ht ${i === nowRow ? 'now' : ''}`}>{hourLabel(r.start, r.end)}{i === nowRow && <small>Now</small>}</span>,
            ...cols.map((c) => { if (awayRows.get(c.key)!.has(i)) return awayCell(c, i);
              const { wsAt, chips } = cell(c, r); const nowC = i === nowRow && c.day === today ? 'now' : ''; const key = c.key + r.start;
              const flow = (xs: ChipP[]) => (xs.some((x) => x.at) ? '' : 'flow'); // no procedure keeps to its quarter: patients sit side by side and the free place takes the rest of the line
              const sits = docSits(c, r); const all = [...sits, ...chips]; // the doctor's procedures first (they never close the hour)
              if (c.room) return roomCell(c, r, key, nowC, chips);
              if (!wsAt.length) return <div key={key} className={`fd-hc fd-tone ${all.length ? '' : 'off'} ${nowC}`} style={c.tone}>{all.length > 0 && <div className={`fd-hchips ${flow(all)}`}>{all.map((p) => <Chip key={p.id} {...p} />)}</div>}</div>;
              // "+ Book" and drop need one doctor's hour; two windows of the same doctor and hour (never meant to happen) book into the freer one
              const past = gone(c.day, r.end); const sameHour = wsAt.every((w) => w.practitionerId === wsAt[0].practitionerId && w.startTime === wsAt[0].startTime && w.endTime === wsAt[0].endTime);
              const one = wsAt.length === 1 || sameHour ? [...wsAt].sort((a, b) => b.free - a.free)[0] : null;
              const shut = wsAt.every(shutW);
              const canDrop = !!onBook && !!one && !past && !shut;
              const red = shut ? wsAt[0].reductions[0] : null;
              const open = showFree && kindF !== 'proc' && !shut && !past && !!one && !!onBook; const place = placeOf(one?.free ?? 0, canOverbook); const left = open ? placeText(place, one!.free) : '';
              return (
                <div key={key} style={c.tone} className={`fd-hc fd-tone ${nowC} ${one && over === one.id ? 'drop' : ''} ${past && !all.length ? 'off' : ''}`}
                  onDragOver={canDrop ? (e) => { if (e.dataTransfer.types.includes('application/x-appt')) { e.preventDefault(); setOver(one!.id); } } : undefined}
                  onDragLeave={() => setOver(null)} onDrop={canDrop ? (e) => drop(e, one) : undefined}>
                  {red && <span className="fd-hcap">{red.note ?? 'Closed'}</span>}
                  {(all.length > 0 || open) && <div className={`fd-hchips ${flow(all)}`}>
                    {all.map((p) => <Chip key={p.id} {...p} />)}
                    {/* the free places of an hour all book the same hour: one button says how many are left, instead of a box for each */}
                    {open && place === 'full' && <div className="fd-full" title="All places and the one extra are taken">Full</div>}
                    {open && place !== 'full' && <button type="button" className={`fd-pc fd-free ${place}`} title={place === 'extra' ? `${hourLabel(r.start, r.end)} is full. You can add one extra patient` : `Book ${hourLabel(r.start, r.end)}`} aria-label={`Book ${hourLabel(r.start, r.end)}, ${place === 'extra' ? 'full, 1 extra left' : left}`} onClick={() => onBook!({ ...one, day: c.day })}><span aria-hidden>+</span><span className="fd-bk">Book</span><span className="fd-left">{left}</span></button>}
                  </div>}
                </div>);
            }),
          ])}
        </div>
      </div>
    </>);
}

/** an hour's row of four places is its four quarters: a sitting takes the quarters it runs in and patients fill the rest; a column too narrow for four gives it a line of its own, as long as its share */
const quarters = ([s, n]: [number, number]) => { const qs = Math.min(3, Math.floor(s * 4 + 0.01)); const qn = Math.max(1, Math.min(4 - qs, Math.round(n * 4)));
  return { '--qs': qs + 1, '--qn': qn, '--qo': `${s * 100}%`, '--qw': `${n * 100}%` } as React.CSSProperties; };

function Chip({ k, next = false, tok, name, tag, who, warn = false, sel = false, onClick, drag, proc = false, sub, info, at, book = false, tone }: ChipP) {
  if (book) return <button type="button" className={`fd-pc fd-k-room ${at ? 'qtr' : ''}`} style={at ? quarters(at) : undefined} title={[name, sub, info, 'Room booking'].filter(Boolean).join(' · ')} onClick={onClick}>
    <Icon name="door" className="h-3.5 w-3.5 shrink-0 text-muted" /><span className="truncate">{name}{sub && <span className="fd-sub"> · {sub}</span>}</span></button>;
  return <button type="button" className={`fd-pc fd-k-${k} ${next ? 'fd-k-next' : ''} ${tone ? 'fd-tone' : ''} ${at ? 'qtr' : ''} ${sel ? 'sel' : ''}`} style={{ ...tone, ...(at && quarters(at)) }} title={[name, sub, info, next ? 'Next' : LABEL[k], who, drag && 'drag to move'].filter(Boolean).join(' · ')} aria-pressed={sel} onClick={onClick} draggable={!!drag} onDragStart={drag}>
    {tok && <span className="tk">{tok}</span>}{proc && <Icon name="syringe" className="fd-proc-ic h-3.5 w-3.5 shrink-0" />}<span className="truncate">{name}{sub && <span className="fd-sub"> · {sub}</span>}</span>{warn && <span className="warn" aria-label="Pending">!</span>}{tag && <span className="tg">{cap(tag)}</span>}<Mark k={k} />{k !== 'booked' && <span className="sr-only">, {LABEL[k]}</span>}</button>;
}
