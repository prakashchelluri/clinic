// The pharmacy side of a procedure session: its asks show on the Counter as cards marked "Procedure · No bill";
// opening one issues the items off stock (the batch that expires first, or the one picked). No bill, no payment.
import { Select } from './controls';
import { useEffect, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { get, post, qc, errText } from './api';
import { Chip, Icon, LoadError, Modal, Skeleton, ask, toast } from './ui';
import { Stale } from './stale';


/** One procedure ask on the Counter: the same flat row as a prescription in the queue. */
const initialsOf = (n: string) => { const w = n.split(/\s+/).filter(Boolean); return (w.length > 1 ? w[0][0] + w[1][0] : (w[0] ?? '?').slice(0, 2)).toUpperCase(); };
/** One queue card for the Counter: who, what they are waiting for (it wraps, never cut off), and the state. The open one is filled. */
export function QCard({ name, sub, chip, tone, on, disabled, onClick }: { name: string; sub: string; chip: string; tone: any; on?: boolean; disabled?: boolean; onClick: () => void }) {
  return (
    <button type="button" data-q aria-pressed={on} disabled={disabled} onClick={onClick} className={`mt-1.5 flex w-full min-w-0 items-start gap-2.5 rounded-[8px] border px-2.5 py-2 text-left ${on ? 'border-clay bg-clay-soft' : 'border-line hover:bg-paper-2'}`}>
      <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-paper-2 text-[11px] font-bold text-ink-2">{initialsOf(name)}</span>
      <span className="min-w-0 flex-1"><b className="block break-words text-[13.5px] font-semibold leading-snug">{name}</b><small className="mt-0.5 block break-words text-[12px] leading-snug text-muted">{sub}</small><span className="mt-1 inline-block"><Chip tone={tone}>{chip}</Chip></span></span>
    </button>);
}
export function ProcAskCard({ r, onOpen }: { r: any; onOpen: () => void }) {
  return <QCard name={r.patient.fullName} sub={`${r.procedure ?? 'Procedure'}, session ${r.sittingNo}${r.room ? ` · ${r.room}` : ''}`} tone={r.status === 'asked' ? 'clay' : r.status === 'none' ? 'rose' : 'sage'} chip={r.status === 'asked' ? `${r.items} ${r.items === 1 ? 'item' : 'items'} · No bill` : r.status === 'none' ? 'Not given' : 'Dispensed'} onClick={onOpen} />;
}

/** Issue what a procedure session asked for: per item a batch and a quantity. Popup, since it moves stock. */
export function IssueSupplies({ sessionId, canIssue, onClose }: { sessionId: string; canIssue: boolean; onClose: () => void }) {
  const q = useQuery({ queryKey: ['pharmacy', 'supplies', sessionId], queryFn: () => get(`/pharmacy/supplies/${sessionId}`) });
  const d = q.data; const open = (d?.asks ?? []).filter((a: any) => a.status === 'asked');
  const [pick, setPick] = useState<Record<string, { batchId: string; qty: string }>>({});
  useEffect(() => { if (!d) return; const p: Record<string, { batchId: string; qty: string }> = {};
    for (const a of open) for (const l of a.lines) { const st = d.stock[l.medicineId]; p[`${a.id}:${l.medicineId}`] = { batchId: st?.batches[0]?.id ?? '', qty: String(Math.min(l.qty, st?.onHand ?? 0)) }; }
    setPick(p); }, [d]);
  const done = () => { ['pharmacy', 'procedure-session', 'plan-form'].forEach((k) => qc.invalidateQueries({ queryKey: [k] })); };
  const issue = useMutation({ mutationFn: (a: any) => post(`/pharmacy/supplies/${sessionId}/${a.id}/issue`, { lines: a.lines.map((l: any) => { const x = pick[`${a.id}:${l.medicineId}`]; return { medicineId: l.medicineId, batchId: x?.batchId || undefined, qty: Number(x?.qty) || 0 }; }) }),
    onSuccess: (r: any) => { done(); toast(`Dispensed ${r.issued.reduce((n: number, x: any) => n + x.qty, 0)} items · no bill`); }, onError: (e) => toast(errText(e), 'err') });
  const none = useMutation({ mutationFn: ({ a, note }: { a: any; note: string }) => post(`/pharmacy/supplies/${sessionId}/${a.id}/none`, { note: note || undefined }),
    onSuccess: () => { done(); toast('Noted: not given'); }, onError: (e) => toast(errText(e), 'err') });
  const notGiven = async (a: any) => { const r = await ask({ title: 'Not giving these items?', body: 'The doctor sees this on the session.', confirmLabel: 'Mark not given', field: { label: 'Why', placeholder: 'Not in stock', maxLength: 200 } }); if (r) none.mutate({ a, note: r.value }); };

  return (
    <Modal title={d ? d.patient.fullName : 'Procedure request'} subtitle={d ? `${d.procedure ?? 'Procedure'} · session ${d.sittingNo}${d.room ? ` · ${d.room}` : ''}` : undefined} onClose={onClose} width="max-w-2xl">
      {q.isError && d && <Stale onRetry={() => q.refetch()} />}
      {!d ? q.isError ? <LoadError what="the supplies" onRetry={() => q.refetch()} /> : <Skeleton rows={4} /> : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2"><Chip tone="sky">Procedure · No bill</Chip>{d.patient.allergies && <Chip tone="rose">Allergy: {d.patient.allergies}</Chip>}<span className="text-[12.5px] text-muted">Covered by the procedure price. Stock goes down as “Used in procedure”.</span></div>
          {d.asks.map((a: any) => (
            <section key={a.id} className="rounded-[12px] border border-line">
              <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2.5 text-[12.5px] text-muted">Asked by {a.by} · {new Date(a.at).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' })}
                <span className="ml-auto">{a.status === 'issued' ? <Chip tone="sage">Dispensed by {a.doneBy}</Chip> : a.status === 'none' ? <Chip tone="rose">Not given: {a.note}</Chip> : <Chip tone="amber">To issue</Chip>}</span></div>
              <div className="divide-y divide-line/70">
                {a.status === 'issued' ? a.issued.map((x: any, i: number) => <div key={i} className="flex gap-3 px-4 py-2.5 text-[13.5px]"><b className="flex-1 font-semibold">{x.name}</b><span className="text-muted">Batch {x.batchNo}</span><span>× {x.qty}</span></div>)
                  : a.lines.map((l: any) => { const st = d.stock[l.medicineId]; const k = `${a.id}:${l.medicineId}`; const x = pick[k];
                    return (
                      <div key={l.medicineId} className="grid grid-cols-1 items-center gap-2 px-4 py-2.5 text-[13.5px] sm:grid-cols-[minmax(0,1fr)_210px_60px_80px]">
                        <span><b className="font-semibold">{l.name}</b><span className="block text-[12px] text-muted">{st?.onHand ?? 0} in stock</span></span>
                        {a.status === 'asked' ? <Select className="input" aria-label={`${l.name} batch`} value={x?.batchId ?? ''} disabled={!canIssue} onChange={(e) => setPick((p) => ({ ...p, [k]: { ...p[k], batchId: e.target.value } }))}>
                          {(st?.batches ?? []).length === 0 && <option value="">No stock</option>}
                          {(st?.batches ?? []).map((b: any) => <option key={b.id} value={b.id}>{b.batchNo} · exp {new Date(b.expiry + 'T00:00:00').toLocaleDateString('en-IN', { month: 'short', year: 'numeric' })} · {b.qty}</option>)}</Select> : <span />}
                        <span className="text-muted">Asked {l.qty}</span>
                        {a.status === 'asked' ? <input className="input" aria-label={`${l.name} quantity to issue`} inputMode="numeric" disabled={!canIssue} value={x?.qty ?? ''} onChange={(e) => setPick((p) => ({ ...p, [k]: { ...p[k], qty: e.target.value.replace(/\D/g, '') } }))} /> : <span />}
                      </div>); })}
              </div>
              {a.status === 'asked' && canIssue && <div className="flex gap-2 border-t border-line px-4 py-2.5">
                <button type="button" className="btn btn-ghost" disabled={none.isPending} onClick={() => notGiven(a)}>Not in stock</button><span className="flex-1" />
                <button type="button" className="btn btn-primary" disabled={issue.isPending || !a.lines.some((l: any) => Number(pick[`${a.id}:${l.medicineId}`]?.qty) > 0)} onClick={() => issue.mutate(a)}><Icon name="check" className="h-4 w-4" />Issue {a.lines.length} {a.lines.length === 1 ? 'item' : 'items'}</button></div>}
            </section>))}
          {!open.length && <div className="modal-foot"><button type="button" className="btn btn-primary" onClick={onClose}>Done</button></div>}
        </div>)}
    </Modal>);
}
