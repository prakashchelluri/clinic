import { Select } from './controls';
import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useOutletContext } from 'react-router';
import { can } from './App';
import { errText, get, post, qc } from './api';
import { Chip, Drawer, fmtTime, Icon, LoadError, toast } from './ui';
import { pollEvery } from './live';
import { Stale } from './stale';

const dayLabel = (d: string) => new Date(d + 'T00:00:00Z').toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
const what = (r: any) => r.kind === 'late' ? `is running ${r.minutes ?? 30} min late` : r.kind === 'early' ? `leaves at ${fmtTime(r.fromTime)}` : 'is not coming';
type Pick = { action?: string; sessionId?: string; practitionerId?: string };

/** What a doctor started with "My day" (running late, leave early, not coming): shown on the desk's login until the desk has decided about every
 *  affected patient. The doctor only starts it; nothing is moved and no patient is messaged until the desk confirms here. */
export function DayRequests() {
  const { me, perms } = useOutletContext<any>();
  const [open, setOpen] = useState<string | null>(null);
  const q = useQuery({ queryKey: ['calendar-requests'], queryFn: () => get('/calendar/requests'), refetchInterval: pollEvery(15000), enabled: can(perms, 'appointment.write') });
  // the doctor who raised it does not clear it (the owner may)
  const list: any[] = (q.data ?? []).filter((r: any) => r.practitionerId !== me?.practitionerId || can(perms, 'config.write'));
  if (q.isError && !q.data) return <LoadError what="the doctors’ day changes" className="card mb-3 !py-3" onRetry={() => q.refetch()} />;
  if (!list.length) return null;
  const cur = list.find((r) => r.id === open);
  return (
    <div className="mb-3 space-y-2 no-print" role="region" aria-label="Doctor day changes">
      {q.isError && <Stale className="" onRetry={() => q.refetch()} />}
      {list.map((r) => (
        <div key={r.id} className="flex flex-wrap items-center gap-3 rounded-[10px] bg-amber-soft px-4 py-2.5 text-[13.5px]" role="alert">
          <Icon name="clock" className="h-4 w-4 text-amber" />
          <div className="min-w-0 flex-1"><b className="font-semibold">{r.doctor}</b> {what(r)}{r.day !== new Date().toISOString().slice(0, 10) ? ` on ${dayLabel(r.day)}` : ''}{r.reason ? ` · ${r.reason}` : ''}
            <span className="text-muted"> · {r.patients.length} patient{r.patients.length === 1 ? '' : 's'} to handle{r.patients.some((p: any) => p.checkedIn) ? `, ${r.patients.filter((p: any) => p.checkedIn).length} already here` : ''}</span></div>
          <button className="btn btn-sm btn-primary" onClick={() => setOpen(r.id)}>Review patients</button>
        </div>))}
      {cur && <Handle r={cur} onClose={() => setOpen(null)} />}
    </div>
  );
}

function Handle({ r, onClose }: { r: any; onClose: () => void }) {
  const { cfg } = useOutletContext<any>();
  const [picks, setPicks] = useState<Record<string, Pick>>({});
  const set = (id: string, p: Pick) => setPicks((x) => ({ ...x, [id]: { ...x[id], ...p } }));
  const docs: any[] = (cfg?.practitioners ?? []).filter((p: any) => p.id !== r.practitionerId && p.active !== false && p.kind !== 'technician');
  const items = r.patients.filter((p: any) => picks[p.id]?.action).map((p: any) => ({ appointmentId: p.id, ...picks[p.id] }));
  const incomplete = r.patients.some((p: any) => { const k = picks[p.id]; return k?.action === 'move' && !k.sessionId || k?.action === 'doctor' && !k.practitionerId; });
  const send = useMutation({
    mutationFn: () => post(`/calendar/requests/${r.id}/confirm`, { items }),
    onSuccess: (x: any) => {
      ['calendar-requests', 'calendar', 'frontdesk', 'appointments', 'queue'].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
      toast(`${items.length} patient${items.length === 1 ? '' : 's'} handled${x.told ? ` · ${x.told} told` : ''}${x.left ? ` · ${x.left} still to do` : ''}`, 'ok'); if (x.done) onClose();
    },
    onError: (e) => toast(errText(e), 'err'),
  });
  const say = (n: number) => `${n} patient${n === 1 ? '' : 's'}`;
  return (
    <Drawer title={`${r.doctor} ${what(r)}`} subtitle={`${dayLabel(r.day)}${r.reason ? ` · ${r.reason}` : ''} · ${say(r.patients.length)} to handle`} onClose={onClose} width="max-w-xl">
      <div className="space-y-3">
        <div className="text-[13px] text-muted">Decide for each patient. Nothing is moved and no one is messaged until you press Confirm.</div>
        {r.patients.map((p: any) => {
          const k = picks[p.id] ?? {};
          const opts: [string, string][] = p.checkedIn
            ? [['keep', `Keep waiting for ${r.doctor}`], ['doctor', 'Send to another doctor'], ...(r.kind === 'late' ? [['tell', 'Tell them about the delay'] as [string, string]] : [])]
            : [['move', 'Move to another doctor or time'], ['ask', 'Ask them to pick a time (WhatsApp)'], ['call', 'I will call them'], ...(r.kind === 'late' ? [['tell', 'Tell them about the delay'] as [string, string], ['keep', 'Keep as is'] as [string, string]] : [])];
          return (
            <div key={p.id} className="rounded-[10px] border border-line p-3">
              <div className="flex flex-wrap items-center gap-2">
                <b className="font-medium">{p.name}</b>
                {p.checkedIn ? <Chip tone="sage">Checked in, waiting</Chip> : <span className="text-[12.5px] text-muted">Booked {fmtTime(p.time)}</span>}
                {p.phone && <span className="ml-auto text-[12.5px] text-muted">{p.phone}</span>}
              </div>
              <Select aria-label={`What to do for ${p.name}`} className="input mt-2" value={k.action ?? ''} onChange={(e) => set(p.id, { action: e.target.value || undefined, sessionId: undefined, practitionerId: undefined })}>
                <option value="">Choose…</option>{opts.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </Select>
              {k.action === 'move' && <MoveTo r={r} docs={docs} value={k.sessionId} onChange={(sessionId) => set(p.id, { sessionId })} name={p.name} />}
              {k.action === 'doctor' && <Select aria-label={`Doctor for ${p.name}`} className="input mt-2" value={k.practitionerId ?? ''} onChange={(e) => set(p.id, { practitionerId: e.target.value || undefined })}>
                <option value="">Which doctor?</option>{docs.map((d: any) => <option key={d.id} value={d.id}>{d.name}</option>)}</Select>}
            </div>);
        })}
        <div className="modal-foot">
          <span className="ml-auto" /><button className="btn btn-ghost" onClick={onClose}>Close</button>
          <button className="btn btn-primary" disabled={!items.length || incomplete || send.isPending} onClick={() => send.mutate()}>{items.length ? `Confirm for ${say(items.length)}` : 'Confirm'}</button>
        </div>
      </div>
    </Drawer>
  );
}

/** A doctor and a free place, picked by the desk: nothing is chosen for them. */
function MoveTo({ r, docs, value, onChange, name }: { r: any; docs: any[]; value?: string; onChange: (id: string) => void; name: string }) {
  const [doc, setDoc] = useState(''); // all doctors, or one
  const free = useQuery({ queryKey: ['free', r.day, doc], queryFn: () => get(`/calendar/free?from=${r.day}&days=14${doc ? `&practitionerId=${doc}` : ''}`) });
  const places: any[] = (free.data ?? []).filter((x: any) => !(x.practitionerId === r.practitionerId && x.day === r.day && x.startTime >= (r.kind === 'late' ? '00:00' : r.fromTime)));
  return (
    <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-[10rem_minmax(0,1fr)]">
      <Select aria-label={`Doctor for ${name}`} className="input" value={doc} onChange={(e) => { setDoc(e.target.value); onChange(''); }}>
        <option value="">Any doctor</option>{[{ id: r.practitionerId, name: r.doctor }, ...docs].map((d: any) => <option key={d.id} value={d.id}>{d.name}</option>)}</Select>
      <Select aria-label={`New time for ${name}`} className="input" value={value ?? ''} onChange={(e) => onChange(e.target.value)} disabled={free.isLoading}>
        <option value="">{free.isLoading ? 'Loading…' : places.length ? 'Pick a date and time' : free.isError ? 'Free times not loaded' : 'No free place in the next 14 days'}</option>
        {places.map((x: any) => <option key={x.sessionId} value={x.sessionId}>{dayLabel(x.day)} · {fmtTime(x.startTime)} · {x.doctor ?? 'Doctor'} · {x.free} free</option>)}
      </Select>
      {free.isError && <LoadError what="the free times" className="!py-1 sm:col-span-2" onRetry={() => free.refetch()} />}
    </div>
  );
}
