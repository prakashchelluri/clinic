import { DateInput, Select } from '../controls';
import { useEffect, useRef, useState } from 'react';
import { useQuery, useMutation } from '@tanstack/react-query';
import { get, post, patch, qc, today, uuid, ApiError, errText, useConfig, useMe } from '../api';
import { can } from '../App';
import { placeOf, placeText } from '../calFree';
import { fmtTime, Drawer, Avatar, Chip, Empty, Icon, LoadError, Skeleton, toast, NumInput } from '../ui';
import { FlagChips } from '../flags';
import { normPhone, searchText, looksLikePhone } from '../phone';
import { told } from '../apptDrawer';
import { procHours } from '../procBlocks';
import { Stale } from '../stale';

const shift = (d: string, n: number) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const dayLabel = (d: string) => new Date(d + 'T00:00:00').toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });

/**
 * "New booking" from anywhere (sidebar pages open it with ?book=1): pick a time, then the patient.
 * It replaces the old Quick book page; clicking a window on the Calendar opens the same form directly.
 */
export function NewBooking({ cfg, me, initialPatient, initialDay, initialDoc, onClose, onDone }: { cfg: any; me: any; initialPatient?: { id: string; name: string }; initialDay?: string; initialDoc?: string; onClose: () => void; onDone: () => void }) {
  const docs: any[] = cfg?.practitioners ?? [];
  const [doc, setDoc] = useState<string>(initialDoc && docs.some((p) => p.id === initialDoc) ? initialDoc : me?.practitionerId ?? docs[0]?.id ?? '');
  const want = initialDay && /^\d{4}-\d{2}-\d{2}$/.test(initialDay) ? (initialDay < today() ? today() : initialDay) : null;
  const [day, setDay] = useState(want ?? today());
  // A review "around 23 Nov": open on that day; if the doctor has no free window then (holiday, leave, full), the first day after that has one.
  const [moved, setMoved] = useState<null | { from: string; to: string | null }>(null);
  useEffect(() => {
    if (!want) return; let off = false;
    (async () => {
      const now = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date());
      for (let i = 0; i < 30 && !off; i++) {
        const d = shift(want, i);
        const ws: any[] | null = await get(`/sessions?day=${d}${doc ? `&practitionerId=${doc}` : ''}`).catch(() => null);
        if (!ws) return; // could not look: never report "no free time"; the day's own list shows the failure
        if (ws.some((w) => w.free > 0 && (d > today() || w.endTime > now))) { if (!off) { setDay(d); setMoved(i ? { from: want, to: d } : null); } return; }
      }
      if (!off) setMoved({ from: want, to: null });
    })();
    return () => { off = true; };
  }, [doc]);
  const [win, setWin] = useState<any>(null); const canExtra = can(me?.perms, 'appointment.overbook');
  const ws = useQuery({ queryKey: ['sessions', day, doc], queryFn: () => get(`/sessions?day=${day}${doc ? `&practitionerId=${doc}` : ''}`), enabled: !!day });
  const now = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date());
  // Only hours still to come, and none where the doctor is away (leave, day off, gone early).
  const windows: any[] = (ws.data ?? []).filter((w: any) => (day > today() || w.endTime > now) && !(w.effectiveCapacity === 0 && (w.reductions ?? []).length));
  const pickDay = (d: string) => { if (d && d >= today()) { setDay(d); setWin(null); } };
  return (
    <Drawer title="New booking" subtitle={initialPatient ? `For ${initialPatient.name}` : 'Pick a time, then the patient'} onClose={onClose} width="max-w-xl">
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          {docs.length > 1 && <Select aria-label="Doctor" className="input !w-auto" value={doc} onChange={(e) => { setDoc(e.target.value); setWin(null); }}>{docs.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select>}
          <div className="flex items-center gap-1 card !p-1 !rounded-full">
            <button className="btn btn-ghost btn-icon" aria-label="Previous day" disabled={day <= today()} onClick={() => pickDay(shift(day, -1))}><Icon name="chevL" /></button>
            <DateInput aria-label="Day" min={today()} className="input !w-auto !border-0 !shadow-none !py-1.5 text-center" value={day} onChange={(e) => pickDay(e.target.value)} />
            <button className="btn btn-ghost btn-icon" aria-label="Next day" onClick={() => pickDay(shift(day, 1))}><Icon name="chevR" /></button>
          </div>
          <span className="text-sm text-muted">{dayLabel(day)}</span>
        </div>
        {moved && <div className="rounded-xl bg-amber-soft px-3.5 py-2.5 text-sm text-amber" role="status">{moved.to ? <>No free time on <b>{dayLabel(moved.from)}</b> (holiday, leave or full), so this opens on <b>{dayLabel(moved.to)}</b>, the next day with room.</> : <>No free time for this doctor in the 30 days from <b>{dayLabel(moved.from)}</b>. Try another doctor.</>}</div>}
        {ws.isError && ws.data && <Stale onRetry={() => ws.refetch()} />}
        {ws.isError && !ws.data ? <LoadError what="the free times" onRetry={() => ws.refetch()} /> : ws.isLoading ? <Skeleton rows={2} /> : windows.length === 0 ? <Empty icon="calendar" title="No time free this day" hint="Try the next day, or another doctor." /> : (
          <div role="radiogroup" aria-label="Time" className="grid grid-cols-3 gap-2 sm:grid-cols-4">
            {windows.map((w) => {
              const place = placeOf(w.free, canExtra); const tone = place === 'full' ? 'rose' : place === 'extra' || w.free <= 2 ? 'amber' : 'sage';
              return (
                <button key={w.id} role="radio" aria-checked={win?.id === w.id} disabled={place === 'full'} onClick={() => setWin(w)} className={`tap rounded-2xl border px-2 py-2.5 text-left transition-shadow ${win?.id === w.id ? 'border-ink bg-surface ring-1 ring-ink' : 'border-line bg-surface hover:bg-surface-2'} ${place === 'full' ? 'cursor-not-allowed opacity-50' : ''}`}>
                  <div className="font-semibold">{fmtTime(w.startTime)}</div>
                  <Chip tone={tone as any} className="mt-1 !text-xs">{placeText(place, w.free)}</Chip>
                  {(w.procedures ?? []).map((p: any) => <div key={p.startTime} className="mt-1 text-xs text-muted">Procedure {fmtTime(p.startTime)}–{fmtTime(p.endTime)}</div>)}
                </button>
              );
            })}
          </div>
        )}
        <ProcedureCheck day={day} procedures={cfg?.procedures ?? []} docs={docs} />
        {win && <BookForm key={win.id + (initialPatient?.id ?? '')} session={win} initialPatient={initialPatient} noCheck arriveEarly={cfg?.tenant.settings.scheduling?.arriveEarlyMinutes ?? 35} onDone={onDone} />}
      </div>
    </Drawer>
  );
}

/** Optional, read-only: is a procedure room free on the booking day (else the next free days). Holds and saves nothing. */
export function ProcedureCheck({ day, procedures, docs }: { day: string; procedures: any[]; docs: any[] }) {
  const [open, setOpen] = useState(false); const [pid, setPid] = useState('');
  const hrs = procHours([], docs); const from = hrs[0], to = hrs[hrs.length - 1] + 1; // the same hours the procedure grid shows
  const av = useQuery({ queryKey: ['proc-avail', day, pid, from, to], queryFn: () => get(`/procedure-availability?day=${day}&procedureId=${pid}&from=${from}&to=${to}`), enabled: open && !!pid });
  const a = av.data;
  return (
    <details className="rounded-xl border border-line px-3.5 py-2.5" onToggle={(e) => setOpen((e.target as HTMLDetailsElement).open)}>
      <summary className="cursor-pointer text-sm font-medium">Patient also wants a procedure</summary>
      <div className="mt-3 space-y-2.5">
        <Select aria-label="Procedure" className="input" value={pid} onChange={(e) => setPid(e.target.value)}>
          <option value="">Choose a procedure</option>{procedures.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </Select>
        {pid && av.isLoading && <Skeleton rows={1} />}
        {pid && av.isError && <div className="text-sm text-rose">Couldn’t check availability. Try again.</div>}
        {a && (a.note ? <div className="text-sm text-muted">{a.note}</div> : a.free.length ? (
          <div className="text-sm"><b>{dayLabel(day)}:</b> free hours for {a.procedure} ({a.minutes} min)
            <div className="mt-1.5 flex flex-wrap gap-1.5">{a.free.map((h: any) => <Chip key={h.startTime} tone="sage">{fmtTime(h.startTime)}</Chip>)}</div></div>
        ) : (
          <div className="text-sm"><b>Fully booked on {dayLabel(day)}.</b> {a.next.length ? <>Next free: {a.next.map((n: any) => `${dayLabel(n.day)} ${fmtTime(n.startTime)}`).join(', ')}.</> : 'Nothing free in the next 14 days.'}</div>
        ))}
        <div className="text-xs text-muted">Availability only. The doctor decides the procedure after the consultation.</div>
      </div>
    </details>
  );
}

/** "Meena R, F 34": name with sex and age, so family members on one phone can be told apart. */
export const whoLine = (p: any) => { const sa = [p.sex, p.ageYears].filter((x) => x != null && x !== '').join(' '); return sa ? `${p.fullName}, ${sa}` : p.fullName; };
/** Shown when a search fails: never "no patients", which would lead to a duplicate record. */
export const SEARCH_FAILED = 'Couldn’t search — check the internet';
/** Everyone already registered on a 10-digit mobile (families share one). */
export function useOnNumber(phone: string) {
  return useQuery({ queryKey: ['patients', 'phone', phone], queryFn: () => get(`/patients?q=${phone}`), enabled: /^\d{10}$/.test(phone), select: (r: any[]) => r.filter((p) => p.phone === phone) });
}
/** "Found on this number: Meena R, F 34 · Arjun R, M 8": pick one, or say it is someone new. Book stays off until one is chosen. */
export function OnNumber({ list, newOk, onPick, onNew }: { list: any[]; newOk: boolean; onPick: (p: any) => void; onNew: () => void }) {
  return (
    <div className="rounded-xl bg-amber-soft px-3 py-2.5 text-sm anim-fade-in" role="status">
      <div className="text-amber"><b>Found on this number:</b> {list.map(whoLine).join(' · ')}</div>
      <div className="mt-1.5 flex flex-wrap gap-1.5">
        {list.map((p) => <button key={p.id} type="button" className="toggle-opt !py-1" onClick={() => onPick(p)}>{whoLine(p)} <FlagChips flags={p.flags} /></button>)}
        <button type="button" aria-pressed={newOk} className={`toggle-opt !py-1 ${newOk ? 'on' : ''}`} onClick={onNew}>Someone new on this number</button>
      </div>
    </div>
  );
}

export function BookForm({ session: opened, arriveEarly, onDone, initialPatient, noCheck, onHour }: { /** the hour as it was when tapped */ session: any; /** open another hour of the same day from here (screens without their own list of times) */ onHour?: (w: any) => void; arriveEarly: number; onDone: () => void; initialPatient?: { id: string; name: string }; noCheck?: boolean }) {
  const cfg = useConfig().data; const canExtra = can(useMe().data?.perms, 'appointment.overbook');
  // the hour as it is now: a place taken at the other desk shows here before anyone types
  const hours = useQuery({ queryKey: ['sessions', opened.day, opened.practitionerId ?? ''], queryFn: () => get(`/sessions?day=${opened.day}${opened.practitionerId ? `&practitionerId=${opened.practitionerId}` : ''}`), refetchInterval: 15000 });
  const session = { ...opened, ...(hours.data ?? []).find((w: any) => w.id === opened.id) };
  const services: any[] = (cfg?.services ?? []).filter((s: any) => !s.practitionerIds?.length || !session.practitionerId || s.practitionerIds.includes(session.practitionerId));
  const [q, setQ] = useState(''); const [patientId, setPatientId] = useState<string | undefined>(initialPatient?.id); const [name, setName] = useState(initialPatient?.name ?? ''); const [phone, setPhone] = useState(''); const [note, setNote] = useState('');
  const [serviceId, setServiceId] = useState<string>(''); const svcId = serviceId || services[0]?.id || '';
  const need: number = services.find((s) => s.id === svcId)?.places ?? 1; const place = placeOf(session.free, canExtra, need); const seats = session.effectiveCapacity as number;
  const nowHM = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date());
  const others: any[] = (hours.data ?? []).filter((w: any) => w.id !== opened.id && w.free >= need && (w.day > today() || w.endTime > nowHM));
  const [repeat, setRepeat] = useState(false); const [everyWeeks, setEveryWeeks] = useState(2); const [count, setCount] = useState<number | string>(4);
  const [notify, setNotify] = useState(true);
  const [newOk, setNewOk] = useState(false); // "Someone new": chosen on purpose, not by typing a name and pressing Book
  const [err, setErr] = useState<any>(null);
  const qn = searchText(q);
  const search = useQuery({ queryKey: ['patients', qn], queryFn: () => get(`/patients?q=${encodeURIComponent(qn)}`), enabled: qn.length >= 3 && !patientId });
  const typedPhone = looksLikePhone(q) && /^\d{10}$/.test(qn) ? qn : '';
  const typedName = /\d/.test(q) ? '' : q.trim(); // a name typed in the search is the new patient's name: never asked twice
  const newPhone = typedPhone || phone;
  const newName = typedName || name.trim();
  const onNum = useOnNumber(!patientId && !typedPhone ? phone : '');
  const hits: any[] = search.data ?? []; const family: any[] = onNum.data ?? [];
  const searchErr = !patientId && (search.isError || onNum.isError);
  const checking = !patientId && (search.isFetching || onNum.isFetching);
  const needChoice = !patientId && !newOk && (family.length > 0 || (!!typedPhone && hits.length > 0)); // only the same number (a family) forces a choice; a shared name never blocks
  const countN = Number(count);
  const repeatBad = repeat && (!Number.isInteger(countN) || countN < 2 || countN > 26);
  const phoneBad = !patientId && phone !== '' && !/^\d{10}$/.test(phone);
  const phoneMissing = !patientId && !/^\d{10}$/.test(newPhone); // a new patient always needs a mobile number
  const [pFlags, setPFlags] = useState<any>(null);
  const pickP = (p: any) => { setPatientId(p.id); setName(p.fullName); setPFlags(p.flags); setNewOk(false); setErr(null); setAnother(false); };
  const [another, setAnother] = useState(false); // the patient has a visit on another day and the desk chose "Book another visit"
  // One key while this booking is unanswered: pressing again returns the first booking. Another person, time or visit type is a new key.
  const attempt = useRef({ sig: '', key: '' });
  const fail = (e: any) => { setErr(e instanceof ApiError ? e.body : { code: e.message }); void qc.invalidateQueries({ queryKey: ['sessions'] }); }; // refused: the hour is read again, so the form shows how it stands now
  const keyFor = () => {
    const sig = JSON.stringify([session.id, patientId ?? [newName, newPhone], svcId, repeat && [everyWeeks, countN]]);
    if (attempt.current.sig !== sig) attempt.current = { sig, key: uuid() };
    return attempt.current.key;
  };
  const book = useMutation({
    mutationFn: (opt: { another?: boolean }) => post('/appointments', { sessionId: session.id, patientId, newPatient: patientId ? undefined : { fullName: newName, phone: newPhone || undefined }, serviceId: svcId || undefined, note: note.trim() || undefined,
      repeat: repeat ? { everyWeeks, count: countN } : undefined, notify, overbook: place === 'extra', another: !!(opt.another ?? another), idempotencyKey: keyFor() }),
    onSuccess: (r: any) => {
      attempt.current = { sig: '', key: '' };
      const extra = r.series ? ` · ${r.series.created.length} repeat${r.series.created.length === 1 ? '' : 's'} booked${r.series.skipped.length ? `, ${r.series.skipped.length} not booked (${r.series.skipped.map((s: any) => dayLabel(s.day)).join(', ')})` : ''}` : '';
      toast(`Booked ${fmtTime(r.window.startTime)}–${fmtTime(r.window.endTime)} · arrive by ${fmtTime(minus(r.window.startTime, r.arriveEarlyMinutes))}${extra}${r.reusedPatient ? ' · on the existing profile' : ''}. ${told(r.whatsapp)}`);
      setErr(null); setQ(''); setName(''); setPhone(''); setNote(''); setPatientId(undefined); setRepeat(false); setNewOk(false); setAnother(false); onDone();
    },
    onError: fail,
  });
  // The patient already has a visit: move that one to this time instead of booking (also the way out when it is on this same day)
  const moveHere = useMutation({
    mutationFn: () => patch(`/appointments/${err.id}`, { sessionId: session.id, overbook: place === 'extra' }),
    onSuccess: () => { toast(`Moved ${name || 'the visit'} to ${dayLabel(session.day)}, ${fmtTime(session.startTime)}–${fmtTime(session.endTime)}.`); setErr(null); setAnother(false); onDone(); },
    onError: fail,
  });
  const hasVisit = err?.code === 'ALREADY_BOOKED' || err?.code === 'BOOKED_THAT_DAY';
  const arriveBy = minus(session.startTime, arriveEarly);
  return (
    <div className="space-y-3">
      <div className="flex items-baseline gap-2"><div className="serif text-xl">Book {fmtTime(session.startTime)}–{fmtTime(session.endTime)}</div><Chip tone={place === 'free' ? 'clay' : place === 'extra' ? 'amber' : 'rose'}>{place === 'extra' ? 'Full · 1 extra left' : placeText(place, session.free)}</Chip></div>
      {place === 'extra' && <div className="rounded-xl bg-amber-soft px-3 py-2.5 text-sm text-amber" role="status"><b>{session.free <= 0 ? `All ${seats} places are taken.` : 'Not enough places left for this visit type.'}</b> You can add one extra patient to this hour.</div>}
      {place === 'full' && <div className="space-y-2 rounded-xl bg-rose-soft px-3 py-2.5 text-sm text-rose" role="alert">
        <div><b>This hour is full.</b> {need > 1 && session.free + (canExtra ? 1 : 0) > 0 ? `This visit type needs ${need} places.` : session.free < 0 ? `All ${seats} places and the one extra are taken.` : `All ${seats} places are taken.`} Pick another time.</div>
        {onHour && (others.length ? <div className="flex flex-wrap gap-1.5">{others.map((w) => <button key={w.id} type="button" className="toggle-opt !py-1" onClick={() => { setErr(null); onHour(w); }}>{fmtTime(w.startTime)} · {w.free} free</button>)}</div> : !hours.isLoading && <div>No other free time this day.</div>)}
      </div>}
      {!noCheck && place !== 'full' && <ProcedureCheck day={session.day} procedures={cfg?.procedures ?? []} docs={cfg?.practitioners ?? []} />}
      {place !== 'full' && <div className="text-xs text-muted bg-paper rounded-xl p-3 flex gap-2"><Icon name="phone" className="h-4 w-4 shrink-0 text-clay" /><span>Tell the caller: <b className="text-ink">arrive by {fmtTime(arriveBy)}</b>, the wait can be 30–45 minutes. No exact time is promised.</span></div>}
      {services.length > 0 && (place !== 'full' || need > 1) && (
        <div role="radiogroup" aria-label="Visit type" className="flex flex-wrap gap-1.5">
          {services.map((s) => <button key={s.id} type="button" role="radio" aria-checked={svcId === s.id} onClick={() => setServiceId(s.id)} className={`toggle-opt inline-flex items-center gap-1.5 ${svcId === s.id ? 'on' : ''}`}><i className="h-2.5 w-2.5 rounded" style={{ background: s.color }} />{s.name}</button>)}
        </div>
      )}
      {place !== 'full' && <>
      <div className="relative"><Icon name="search" className="h-4 w-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-muted" /><input autoFocus aria-label="Phone number or name" className="input !pl-10" maxLength={60} placeholder="Phone number or name" value={q} onChange={(e) => { setQ(e.target.value); setPatientId(undefined); setNewOk(false); setErr(null); setAnother(false); }} /></div>
      {searchErr && <div className="rounded-xl bg-rose-soft px-3 py-2 text-sm text-rose" role="alert">{SEARCH_FAILED}</div>}
      {!patientId && qn.length >= 3 && !searchErr && hits.length > 0 && <div className="card-flat overflow-hidden max-h-44 overflow-y-auto anim-fade-up">{hits.length > 0 && <div className="px-4 pb-1 pt-2 text-xs font-semibold text-muted">Existing patients ({hits.length})</div>}{hits.map((p: any) => <button key={p.id} className="row w-full text-left" onClick={() => pickP(p)}><Avatar name={p.fullName} size="h-7 w-7 text-xs" /><span className="flex-1 text-sm">{whoLine(p)} <FlagChips flags={p.flags} /> <span className="text-muted text-xs">{[p.phone, p.patientNo].filter(Boolean).join(' · ')}</span></span><Icon name="chevR" className="text-muted h-4 w-4" /></button>)}
        <button type="button" aria-pressed={newOk} className={`row w-full text-left text-sm font-semibold ${newOk ? 'bg-sage-soft text-sage' : ''}`} onClick={() => setNewOk(true)}><Icon name="plus" className="h-4 w-4" />{typedPhone ? 'Someone new on this number' : `Register new patient “${q.trim()}”`}</button></div>}
      {patientId ? <div className="flex items-center gap-2 text-sm bg-sage-soft text-sage rounded-xl px-3 py-2 anim-fade-in"><Icon name="check" className="h-4 w-4" />Booking for <b>{name}</b><FlagChips flags={pFlags} /><button className="btn btn-ghost btn-sm ml-auto" onClick={() => { setPatientId(undefined); setErr(null); setAnother(false); }}>Change</button></div>
        : !searchErr && <div className="grid gap-2 sm:grid-cols-[1fr_160px]">
            {typedName ? <div className="input !bg-paper text-muted">New patient: {typedName}</div>
              : <input aria-label="New patient name" className="input" maxLength={100} placeholder="New patient: name" value={name} onChange={(e) => setName(e.target.value)} />}
            {typedPhone ? <div className="input !bg-paper text-muted">{typedPhone}</div>
              : <input aria-label="New patient mobile" inputMode="tel" className={`input ${phoneBad ? '!border-rose' : ''}`} maxLength={20} placeholder="Mobile number (required, 10 digits)" value={phone} onChange={(e) => { setPhone(normPhone(e.target.value)); setNewOk(false); }} />}
          </div>}
      {!patientId && family.length > 0 && <OnNumber list={family} newOk={newOk} onPick={pickP} onNew={() => setNewOk(true)} />}
      {phoneBad && <div className="text-xs text-rose -mt-1">Mobile must be 10 digits.</div>}
      <input aria-label="Note" className="input" maxLength={500} placeholder="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
        <label className="flex items-center gap-2"><input type="checkbox" checked={repeat} onChange={(e) => setRepeat(e.target.checked)} /><Icon name="repeat" className="h-3.5 w-3.5" />Repeat</label>
        {repeat && <span className="flex items-center gap-1.5 anim-fade-in">every<Select aria-label="Repeat every" className="input !w-auto !py-1.5" value={everyWeeks} onChange={(e) => setEveryWeeks(Number(e.target.value))}>{[1, 2, 3, 4, 6, 8, 12].map((w) => <option key={w} value={w}>{w === 1 ? 'week' : `${w} weeks`}</option>)}</Select>×<NumInput aria-label="Number of visits" max={26} className={`input !w-16 !py-1.5 ${repeatBad ? '!border-rose' : ''}`} value={count} onChange={(e) => setCount(e.target.value)} />visits</span>}
        <label className="flex items-center gap-2"><input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} />Send confirmation</label>
      </div>
      {repeatBad && <div className="text-xs text-rose -mt-1">Repeat between 2 and 26 visits.</div>}
      {err && <div className="text-xs text-rose anim-fade-in">{err.code === 'WINDOW_FULL' ? 'Someone just took that place. Nothing was booked: check the hour above and try again.' : errText({ body: err })}</div>}
      <div className="modal-foot">
        {hasVisit && err?.id && <button className="btn anim-fade-in" disabled={moveHere.isPending} onClick={() => moveHere.mutate()}><Icon name="calendar" />Move that visit to this time</button>}
        {err?.code === 'ALREADY_BOOKED'
          ? <button className="btn btn-primary anim-fade-in" disabled={book.isPending} onClick={() => { setAnother(true); book.mutate({ another: true }); }}><Icon name="plus" />Book another visit</button>
          : <button className="btn btn-primary" disabled={book.isPending || err?.code === 'BOOKED_THAT_DAY' || (!patientId && (newName.length < 2 || needChoice || searchErr || checking)) || phoneBad || phoneMissing || repeatBad} onClick={() => book.mutate({})}><Icon name="check" />{needChoice ? 'Pick a patient or register new' : place === 'extra' ? 'Book as extra' : 'Book'}</button>}
      </div></>}
    </div>
  );
}


const minus = (hhmm: string, min: number) => { const [h, m] = hhmm.split(':').map(Number); const t = h * 60 + m - min; return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`; };
