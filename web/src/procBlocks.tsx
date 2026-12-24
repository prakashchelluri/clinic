import { Select } from './controls';
import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { get, post, ApiError, errText, useConfig } from './api';
import { Icon, Modal, toast, fmtTime } from './ui';
import { clashLabel } from './procBoard';
import { spanLabel, worksAt } from './calFree';
import { pollEvery } from './live';
import type { DragItem } from './procDrag';
import './procweek.css';

export const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
/** "10:30" in the 12-hour clock, no am/pm: the hour rows already say which. */
export const t12 = (t: string) => fmtTime(t);
export const lenText = (m: number) => (m < 60 ? `${m} min` : m % 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m / 60} h`);
/** "10–11 am", "12–1 pm" for an hour row. */
export const hourLabel = (h: number) => spanLabel(h * 60, h * 60 + 60);
export const addDay = (d: string, n: number) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
export const longDay = (d: string) => new Date(d + 'T00:00:00Z').toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
export const nowHHMM = () => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date());
/** The clinic's procedure hours, widened to fit anything booked outside them. */
export const procHours = (sittings: { startTime: string }[], docs: any[] = []) => {
  // the doctors' routine hours (as the Calendar shows them), 10 am to 8 pm when none is set
  const spans: [string, string][] = docs.flatMap((p) => Object.values(p.routine?.days ?? {}).flat() as [string, string][]);
  const from = spans.length ? Math.min(...spans.map((x) => Number(x[0].slice(0, 2)))) : 10, to = spans.length ? Math.max(...spans.map((x) => Math.ceil(toMin(x[1]) / 60) - 1)) : 19;
  const a = Math.min(from, ...sittings.map((s) => Number(s.startTime.slice(0, 2)))), b = Math.max(to, ...sittings.map((s) => Number(s.startTime.slice(0, 2))));
  return Array.from({ length: b - a + 1 }, (_, i) => a + i);
};

/** Who is in to do procedures, per day, in minutes: the doctors' open hours as the Calendar has them (the same request), and the technicians' own hours.
 *  `work` is empty until it is loaded: the grid then says nothing about free hours. `whyShut` is why a session cannot be dropped on an hour: nobody is in, or its own doctor is not. */
export function useWork(from: string, week: boolean, technicians: any[] = []) {
  const q = useQuery({ queryKey: week ? ['calendar', 'range', from, 'all'] : ['calendar', from, 'all'], queryFn: () => get(week ? `/calendar/range?from=${from}&days=7` : `/calendar?day=${from}`), refetchInterval: pollEvery(30000) });
  const days: any[] = !q.data ? [] : week ? q.data : [q.data];
  const spans: Record<string, { id: string; at: [number, number] }[]> = Object.fromEntries(days.map((D) => [D.day, [
    ...D.windows.filter((w: any) => !(w.effectiveCapacity === 0 && w.reductions?.length)).map((w: any) => [w.practitionerId, w.startTime, w.endTime]),
    ...technicians.flatMap((p) => ((p.routine?.days?.[String(new Date(D.day + 'T00:00:00Z').getUTCDay())] ?? []) as [string, string][]).filter(([a, b]) => !D.blocks.some((x: any) => x.practitionerId === p.id && x.kind === 'leave' && x.startTime <= a && x.endTime >= b)).map(([a, b]) => [p.id, a, b])),
  ].map(([id, a, b]: any) => ({ id, at: [toMin(a), toMin(b)] as [number, number] }))]));
  const work: Record<string, [number, number][]> = Object.fromEntries(Object.entries(spans).map(([d, xs]) => [d, xs.map((x) => x.at)]));
  const whyShut = (d: string, h: number, s?: any) => !work[d] ? '' : !worksAt(work[d], h) ? 'no doctor is working then'
    : s?.practitionerId && !(technicians.some((p) => p.id === s.practitionerId && !p.routine)) && !worksAt(spans[d].filter((x) => x.id === s.practitionerId).map((x) => x.at), h) ? `${s.doctor ?? 'the doctor'} is not working then` : '';
  return { work, whyShut, loading: q.isLoading };
}

/** Where a sitting stands, in one word or two. Week view says Approved where Today says whether the patient said yes. */
export function sitStatus(s: any, week = false, doctor = false): { word: string; cls: string } {
  if (s.state === 'completed') return { word: 'Done', cls: 'done' };
  if (s.state === 'in_progress') return { word: 'In the room', cls: 'room' };
  if (s.state === 'missed') return { word: 'No-show', cls: 'done warn' };
  if (s.approval === 'draft') return { word: 'Not sent', cls: 'draft' };
  if (s.approval === 'sent') return { word: doctor ? (s.changed ? 'Changed · to approve' : 'To approve') : s.changed ? 'Changed · approval pending' : 'Approval pending', cls: 'sent amber' };
  if (s.approval === 'change') return { word: 'Change asked', cls: 'change' };
  // approved: say so, and whether the patient has said yes (Day; Week just says Approved)
  if (week) return { word: 'Approved', cls: '' };
  return s.patientConfirmedAt ? { word: 'Approved · Confirmed', cls: '' } : { word: 'Approved · Not confirmed', cls: 'warn' };
}
/** A sitting that can still be moved by drag: booked and not over. */
export const movable = (s: any, today: string) => s.state === 'confirmed' && s.day >= today;
export const dragItem = (s: any): DragItem => ({ id: s.id, title: s.patient.fullName, sub: `${s.procedure ?? 'Procedure'} · ${lenText(toMin(s.endTime) - toMin(s.startTime))}`, where: `${s.doctor ?? 'No doctor'} · ${s.room ?? 'no room'}` });

/** One sitting as a block: time and status, patient, procedure and sitting number, doctor and room. */
export function Block({ s, week = false, doctor = false, cls = '', onDown, onClick }: { s: any; week?: boolean; doctor?: boolean; cls?: string; onDown?: (e: React.PointerEvent) => void; onClick: () => void }) {
  const st = sitStatus(s, week, doctor); const len = toMin(s.endTime) - toMin(s.startTime);
  return (
    <button type="button" className={`pw-blk ${st.cls} ${onDown ? '' : 'pw-still'} ${cls}`} onPointerDown={onDown} onClick={onClick} title={`${s.patient.fullName} · ${s.procedure ?? 'Procedure'} · ${s.of ? `${s.sittingNo} of ${s.of}` : `session ${s.sittingNo}`}\n${fmtTime(s.startTime)}–${fmtTime(s.endTime)} · ${lenText(len)} · ${st.word}\n${s.doctor ?? 'No doctor'} · ${s.room ?? 'no room'}${s.approvalNote ? `\nDoctor's note: ${s.approvalNote}` : ''}`}>
      <span className="top"><span>{fmtTime(s.startTime)}–{fmtTime(s.endTime)} · {lenText(len)}</span><span className="st">{st.word}</span></span>
      <b>{s.state === 'completed' ? '✓ ' : ''}{s.patient.fullName}</b>
      <span>{s.procedure ?? 'Procedure'} · {s.of ? `${s.sittingNo} of ${s.of}` : `session ${s.sittingNo}`}</span>
      <span>{s.doctor ?? 'No doctor'} · {s.room ?? 'no room'}</span>
      {s.approval === 'change' && s.approvalNote && <span className="st">“{s.approvalNote}”</span>}
    </button>
  );
}
/** The thin strip a long sitting leaves in the hours it still fills. */
export const Stub = ({ s }: { s: any }) => <span className="pw-stub" title={`${s.patient.fullName} · ${s.procedure ?? 'Procedure'} till ${t12(s.endTime)}`}>↳ {s.patient.fullName} · till {t12(s.endTime)}</span>;
/** Sittings starting in this hour, and the ones that started earlier and still fill it. */
export const inHour = (list: any[], h: number) => list.filter((s) => Number(s.startTime.slice(0, 2)) === h).sort((a, b) => a.startTime.localeCompare(b.startTime));
export const fillsHour = (list: any[], h: number) => list.filter((s) => Number(s.startTime.slice(0, 2)) < h && toMin(s.endTime) > h * 60);

/** Who can do this procedure: every doctor, and the technicians set up for it. */
export const performersOf = (docs: any[], technicians: any[] | undefined, procedureId: string | null | undefined) =>
  [...docs, ...(technicians ?? []).filter((t: any) => !procedureId || t.skills?.includes(procedureId)).map((t: any) => ({ ...t, name: `${t.name} (technician)`, tech: true }))];

/** Put someone on a sitting. A clash with their other work is explained and can be overridden. */
export function AssignDoctor({ s, docs, onClose }: { s: any; docs: any[]; onClose: () => void }) {
  const people = performersOf(docs, useConfig().data?.technicians, s.procedureId);
  const [doc, setDoc] = useState<string>(s.practitionerId ?? docs[0]?.id ?? '');
  const tech = !!people.find((p: any) => p.id === doc)?.tech;
  const [conf, setConf] = useState<any[] | null>(null); const [sup, setSup] = useState<string>(s.supervisorId ?? '');
  const save = useMutation({ mutationFn: (force: boolean) => post(`/procedure-sessions/${s.id}/assign`, { practitionerId: doc || null, supervisorId: sup || null, force }),
    onSuccess: () => { toast('Saved'); onClose(); },
    onError: (e: any) => { if (e instanceof ApiError && e.body?.code === 'CONFLICT') setConf(e.body.conflicts); else toast(errText(e), 'err'); } });
  return (
    <Modal title={s.practitionerId ? 'Change who does it' : 'Choose who does it'} subtitle={`${s.patient.fullName} · ${s.procedure ?? 'procedure'} · ${fmtTime(s.startTime)}–${fmtTime(s.endTime)}`} onClose={onClose} width="max-w-md">
      <div className="space-y-4">
        <div><label className="label" htmlFor="as-doc">Done by</label>
          <Select id="as-doc" className="input" value={doc} onChange={(e) => { setDoc(e.target.value); setConf(null); }}>{!doc && <option value="">Pick who does it</option>}{people.map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select>
          {doc && !tech && doc !== s.practitionerId && <div className="mt-1 text-xs text-muted">It goes to {docs.find((p: any) => p.id === doc)?.name ?? 'the doctor'} to approve.</div>}</div>
        <div><label className="label" htmlFor="as-sup">{tech ? 'Doctor to review (optional)' : 'Supervised by (optional)'}</label><Select id="as-sup" className="input" value={sup} onChange={(e) => setSup(e.target.value)}><option value="">No one</option>{docs.filter((p: any) => p.id !== doc).map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select></div>
        {conf && <div className="rounded-xl bg-amber-soft p-3 text-sm text-amber anim-fade-up"><div className="mb-1 font-medium">This time clashes:</div>{conf.map((c, i) => <div key={i}>• {clashLabel(c.kind)}: {c.who} ({fmtTime(c.startTime)}–{fmtTime(c.endTime)})</div>)}</div>}
        <div className="modal-foot"><button className="btn btn-ghost" onClick={onClose}>Cancel</button>
          {conf && !conf.some((c) => ['patient', 'leave', 'other'].includes(c.kind)) ? <button className="btn btn-primary" disabled={save.isPending} onClick={() => save.mutate(true)}>Book anyway</button> : <button className="btn btn-primary" disabled={save.isPending || !doc} onClick={() => save.mutate(false)}><Icon name="check" />Assign</button>}</div>
      </div>
    </Modal>
  );
}

/** Move a sitting (or book a course's next one) onto an hour; the server picks the minute and the room, or says why not. */
export async function placeOn(body: { sittingId?: string; recommendationId?: string; day: string; hour: number }) {
  try { return await post('/procedure-sessions/place', body); }
  catch (e: any) { toast(e instanceof ApiError && e.body?.why ? `Can't go there: ${e.body.why}` : errText(e), 'err'); return null; }
}
