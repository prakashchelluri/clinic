// The action bar's "Post-consultation" block: who still has something to finish before leaving (one next step each),
// and, on a second tab, who is away waiting for reports.
import { useState } from 'react';
import { useQueries } from '@tanstack/react-query';
import { useNavigate } from 'react-router';
import { get, patch, qc, errText } from '../api';
import { openPrint } from '../printPreview';
import { orderedTests, blockedTests } from '../testPricing';
import { useLabTests, useLabTestsError } from '../blockedTests';
import { LoadError, Tabs, money, toast } from '../ui';

type Props = {
  visits: any[]; reports: any[]; canPay: boolean;
  dueOf: (v: any) => number;
  onCollect: (v: any, tests: boolean) => void; onOpen: (id: string) => void; onCheckIn: (order: any) => void; busy: boolean; /** set when the reports list never loaded */ reportsFailed?: () => void;
};

const openRecs = (v: any, kind: string): any[] => (v.recommendations ?? []).filter((r: any) => r.status === 'open' && r.kind === kind);

export function PostConsultation({ visits, reports, canPay, dueOf, onCollect, onOpen, onCheckIn, busy, reportsFailed }: Props) {
  const nav = useNavigate();
  const [tab, setTab] = useState<'todo' | 'reports'>('todo');
  const labTests = useLabTests(); const labRetry = useLabTestsError();
  // the same queries the checkout drawer uses, so what is already billed is not asked for again
  const ids = [...new Set<string>(visits.filter((v) => openRecs(v, 'investigation').length).map((v) => v.patient.id))];
  const lines = useQueries({ queries: ids.map((id) => ({ queryKey: ['timeline', id], queryFn: () => get(`/patients/${id}/timeline`), enabled: canPay })) });

  const printSlip = async (v: any) => {
    openPrint({ title: 'Prescription', rx: v.encounterId });
    try {
      await Promise.all(openRecs(v, 'investigation').map((r) => patch(`/worklist/${r.id}`, { status: 'contacted', contact: { outcome: 'Explained' } })));
    } catch (e) { toast(errText(e), 'err'); }
    qc.invalidateQueries({ queryKey: ['frontdesk'] });
  };

  /** The one thing to do next for this patient. */
  const step = (v: any): { note: string; label: string; run?: () => void } => {
    const tests = openRecs(v, 'investigation'); const procs = openRecs(v, 'procedure'); const review = openRecs(v, 'followup')[0];
    const note = [tests.length && `Tests: ${tests.map((r) => r.notes).filter(Boolean).join(', ') || tests.length}`, procs.length && `Procedure: ${procs.map((r) => r.procedure ?? 'procedure').join(', ')}`, review && 'Review visit'].filter(Boolean).join(' · ') || 'Payment';
    const line = lines[ids.indexOf(v.patient.id)]; const data = line?.data as any;
    // without the bill or the price list, never offer the slip as if nothing were to be collected
    if (canPay && tests.length && (!data || labRetry)) {
      const bill = !data && line?.isError;
      return bill || labRetry ? { note: `${note} · Couldn't load what is due`, label: 'Retry', run: () => { if (bill) void line.refetch(); labRetry?.(); } } : { note, label: 'Loading' };
    }
    const states = tests.length && canPay ? orderedTests(tests, { tests: labTests, charges: data.charges }) : [];
    const testSum = states.reduce((n, s) => n + (s.status === 'ready' ? s.paise! : 0), 0);
    const blocked = blockedTests(states);
    const due = dueOf(v);
    if (canPay && due + testSum > 0) return { note: blocked ? `${note} · ${blocked.text}` : note, label: `Collect ${money(due + testSum)}`, run: () => onCollect(v, testSum > 0) };
    if (tests.length) return { note: blocked ? `${note} · ${blocked.text}` : note, label: 'Print test slip', run: () => void printSlip(v) };
    if (procs.length) return { note, label: 'Book procedure', run: () => onOpen(v.id) };
    if (review) return { note, label: 'Book review', run: () => nav(`?book=1&patient=${v.patient.id}&pname=${encodeURIComponent(v.patient.fullName)}&rec=${review.id}${review.dueOn ? `&day=${review.dueOn}` : ''}${v.practitionerId ? `&doc=${v.practitionerId}` : ''}`) };
    return { note, label: 'Open', run: () => onOpen(v.id) };
  };

  return (
    <>
      <div className="border-t-[6px] border-paper-2 px-4 pt-2.5">
        <div className="text-[12.5px] font-semibold text-muted">Post-consultation</div>
        <Tabs<'todo' | 'reports'> value={tab} onChange={setTab} options={[{ value: 'todo', label: 'To complete', count: visits.length }, { value: 'reports', label: 'Reports pending', count: reports.length }]} />
      </div>
      {tab === 'todo' ? (
        visits.length === 0 ? <div className="px-4 py-3 text-[13px] text-muted">Nothing to complete</div> : visits.map((v) => { const s = step(v); return (
          <div key={v.id} className="flex items-center gap-2 border-t border-line px-3 py-2.5">
            <button type="button" className="flex min-w-0 flex-1 items-start gap-2.5 text-left" title="See all the steps" onClick={() => onOpen(v.id)}>
              <span className="grid h-7 min-w-7 shrink-0 place-items-center rounded-[6px] bg-paper-2 px-1.5 text-[12.5px] font-semibold">{v.opNumber}</span>
              <span className="min-w-0"><span className="block text-[14px] font-medium">{v.patient.fullName}</span><span className="block text-[12px] text-muted">{s.note}</span></span>
            </button>
            <button type="button" className="btn btn-sm shrink-0" disabled={!s.run} onClick={s.run}>{s.label}</button>
          </div>); })
      ) : (
        reports.length === 0 ? reportsFailed ? <LoadError what="the reports" className="!py-3" onRetry={reportsFailed} /> : <div className="px-4 py-3 text-[13px] text-muted">No reports pending</div> : <div className="max-h-[360px] overflow-y-auto">{reports.map((o) => { const got = o.tests.filter((t: any) => t.receivedAt).length; return (
          <div key={o.encounterId} className="flex items-center gap-2 border-t border-line px-3 py-2.5">
            <span className="min-w-0 flex-1"><span className="block text-[14px] font-medium">{o.patient.fullName}</span>
              <span className="block text-[12px] text-muted">{[o.patient.patientNo, o.patient.phone && `••• ${String(o.patient.phone).slice(-4)}`, `${got} of ${o.tests.length} in`].filter(Boolean).join(' · ')}</span></span>
            <button type="button" className="btn btn-sm shrink-0" disabled={busy} onClick={() => onCheckIn(o)}>Check in</button>
          </div>); })}</div>
      )}
    </>
  );
}
