// The "Action required" box: which ordered tests cannot be billed, why, and what this person can do about it.
import { useMutation, useQuery } from '@tanstack/react-query';
import { useNavigate, useOutletContext } from 'react-router';
import { errText, get, post, qc } from './api';
import { can } from './App';
import { toast } from './ui';
import { pollEvery } from './live';
import { blockedTests, whyNot, type LabTest, type TestState } from './testPricing';

/** The clinic's tests. Read again every half minute, so a price set on another computer reaches the desk by itself. */
export const useLabTestsQuery = (enabled = true) => useQuery<{ tests: LabTest[] }>({ queryKey: ['lab-tests'], queryFn: () => get('/lab-tests'), refetchInterval: pollEvery(30_000), staleTime: 0, enabled });
export const useLabTests = (enabled = true) => useLabTestsQuery(enabled).data?.tests;
/** The retry to offer when the list never loaded: without it a test that can be billed would look like one that cannot. */
export function useLabTestsError() { const q = useLabTestsQuery(); return q.isError && !q.data ? () => void q.refetch() : undefined; }

export function BlockedTests({ states, patientName }: { states: TestState[]; patientName: string }) {
  const nav = useNavigate();
  const { perms } = useOutletContext<any>() ?? {};
  const fix = can(perms ?? [], 'config.write');
  const ask = useMutation({ mutationFn: (id: string) => post(`/orders/${id}/request-price`, {}),
    onSuccess: () => { toast('Price requested'); qc.invalidateQueries({ queryKey: ['timeline'] }); qc.invalidateQueries({ queryKey: ['frontdesk'] }); }, onError: (e) => toast(errText(e), 'err') });
  const blocked = blockedTests(states);
  if (!blocked) return null;
  return (
    <div className="w-full rounded-xl bg-amber-soft p-3 text-sm" role="status">
      <div><b className="text-amber">{blocked.none ? 'Test payment blocked' : 'Action required'}</b> · {blocked.text}</div>
      {!blocked.none && <div className="text-xs text-muted">The other tests can be paid now.</div>}
      <ul className="mt-1.5 space-y-1">{blocked.bad.map((s) => <li key={s.name} className="flex flex-wrap items-center gap-2">
        <span className="min-w-0 flex-1"><b>{s.name}</b> <span className="text-muted">· {whyNot(s)}{s.askedAt ? ` · price requested ${new Date(s.askedAt).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}${s.askedBy ? ` by ${s.askedBy}` : ''}` : ''}</span></span>
        {fix ? <button type="button" className="btn btn-sm" onClick={() => nav(`/settings?tab=labtests&test=${encodeURIComponent(s.name)}&who=${encodeURIComponent(patientName)}`)}>{s.status === 'unlisted' ? 'Link or add' : 'Set price'}</button>
          : s.askedAt ? <span className="text-xs text-muted">Waiting</span> : s.orderId && <button type="button" className="btn btn-sm" disabled={ask.isPending} onClick={() => ask.mutate(s.orderId!)}>Request price</button>}
      </li>)}</ul>
    </div>);
}
