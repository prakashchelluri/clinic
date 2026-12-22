// Settings › Lab tests: the clinic's tests, their prices, and the orders the desk cannot bill.
import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useNavigate, useSearchParams } from 'react-router';
import { errText, get, patch, post, qc } from '../api';
import { Chip, Drawer, Icon, LoadError, SearchInput, TableScroll, Section, Skeleton, ask, money, toast, toPaise, MoneyInput } from '../ui';
import { Stale } from '../table';
import { templatesUsing, usedIn } from '../templateFix';
import { Select } from '../controls';
import type { LabTest } from '../testPricing';

type Need = { name: string; testId: string | null; patient: string; askedBy: string | null; orders: number };
const tidy = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();
const say = (e: any) => (e?.body?.code === 'TEST_NAME_IN_USE' ? `That name is already used by “${e.body.name}”.` : errText(e));
const refresh = () => ['lab-tests', 'admin-lab-tests', 'config', 'timeline'].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
export const useAdminTests = (enabled = true) => useQuery<{ tests: LabTest[]; needs: Need[] }>({ queryKey: ['admin-lab-tests'], queryFn: () => get('/admin/lab-tests'), refetchInterval: 60_000, enabled });

export function LabTestsTab() {
  const nav = useNavigate(); const [params] = useSearchParams();
  const tq = useAdminTests(); const data = tq.data;
  const [q, setQ] = useState(params.get('test') ?? ''); const [only, setOnly] = useState<'all' | 'noprice' | 'outside' | 'inactive'>('all');
  const [open, setOpen] = useState<{ test?: LabTest; need?: Need } | null>(null);
  if (!data) return <div className="card">{tq.isError ? <LoadError what="the tests" onRetry={() => tq.refetch()} /> : <Skeleton rows={5} />}</div>;
  const { tests, needs } = data;
  const term = tidy(q);
  const shown = tests.filter((x) => (only === 'inactive' ? !x.active : only === 'noprice' ? x.active && x.billedHere && !x.pricePaise : only === 'outside' ? !x.billedHere : x.active || !!term)
    && (!term || [x.name, ...x.aliases].some((n) => tidy(n).includes(term))));
  const who = params.get('who');
  return (
    <div className="space-y-4">
      {tq.isError && <Stale onRetry={() => tq.refetch()} />}
      {who && <button type="button" className="btn btn-sm" onClick={() => nav(-1)}><Icon name="chevL" className="h-3.5 w-3.5" />Back to {who}</button>}
      <div className="text-sm text-muted">The doctor picks these on the pad; a test not in the list can still be typed. A test with no price shows at the desk as “Missing price”.</div>
      {needs.length > 0 && <Section title={<>Needs attention <span className="font-normal text-muted">· {needs.length}</span></>}>
        {needs.map((n) => <button key={n.testId ?? n.name} type="button" className="row w-full text-left" onClick={() => setOpen({ need: n, test: tests.find((x) => x.id === n.testId) })}>
          <span className="min-w-0 flex-1 text-sm"><b>{n.name}</b><span className="text-muted"> · {n.patient}{n.orders > 1 ? ` and ${n.orders - 1} more` : ''}{n.askedBy ? ` · asked by ${n.askedBy}` : ''}</span></span>
          <Chip tone="amber">{n.testId ? 'Missing price' : 'Not in the test list'}</Chip></button>)}
      </Section>}
      <Section title={<>Tests <span className="font-normal text-muted">· {shown.length}</span></>} aside={<button type="button" className="btn btn-sm" onClick={() => setOpen({})}><Icon name="plus" className="h-3.5 w-3.5" />Add test</button>}>
        <div className="flex flex-wrap items-center gap-2 border-b border-line/60 p-3">
          <SearchInput className="min-w-[180px] flex-1" placeholder="Search by name or other name" value={q} onChange={setQ} />
          {([['all', 'All'], ['noprice', 'Missing price'], ['outside', 'Not billed here'], ['inactive', 'Inactive']] as const).map(([k, l]) => <button key={k} type="button" aria-pressed={only === k} className={`toggle-opt ${only === k ? 'on' : ''}`} onClick={() => setOnly(k)}>{l}</button>)}
        </div>
        {shown.length === 0 ? <div className="p-4 text-sm text-muted">No test matches.</div> : <TableScroll label="Tests">{shown.map((x) => <button key={x.id} type="button" className="row w-full text-left" onClick={() => setOpen({ test: x })}>
          <span className="min-w-0 flex-1 text-sm">{x.name}{x.aliases.length > 0 && <span className="text-muted"> · also {x.aliases.join(', ')}</span>}</span>
          {!x.active ? <Chip>Inactive</Chip> : !x.billedHere ? <Chip>Not billed here</Chip> : x.pricePaise ? <b className="text-sm tabular-nums">{money(x.pricePaise)}</b> : <Chip tone="amber">Missing price</Chip>}
        </button>)}</TableScroll>}
      </Section>
      {open && <TestDrawer test={open.test} need={open.need} tests={tests} onClose={() => setOpen(null)} />}
    </div>);
}

/** One drawer: edit a test, add one, or settle wording that matches none (link it, add it, or say it is done outside). */
function TestDrawer({ test, need, tests, onClose }: { test?: LabTest; need?: Need; tests: LabTest[]; onClose: () => void }) {
  const [name, setName] = useState(test?.name ?? need?.name ?? '');
  const [price, setPrice] = useState(test?.pricePaise ? String(test.pricePaise / 100) : '');
  const [billedHere, setBilled] = useState(test?.billedHere ?? true);
  const [aliases, setAliases] = useState(test?.aliases.join(', ') ?? '');
  const [other, setOther] = useState('');
  const unlinked = !!need && !test;
  const m = useMutation({ mutationFn: (f: () => Promise<unknown>) => f(), onSuccess: () => { toast('Saved'); refresh(); onClose(); }, onError: (e) => toast(say(e), 'err') });
  const body = () => ({ name: name.trim(), pricePaise: Number(price) >= 1 ? toPaise(price) : null, billedHere });
  const save = () => m.mutate(() => (test ? patch(`/admin/lab-tests/${test.id}`, { ...body(), aliases: aliases.split(',').map((a) => a.trim()).filter(Boolean) }) : post('/admin/lab-tests', body())));
  const others = tests.filter((x) => x.id !== test?.id && x.active);
  const flip = async (x: LabTest) => {
    const used = x.active ? await templatesUsing({ test: x }) : [];
    if (used.length && !(await ask({ title: `Mark ${x.name} inactive?`, body: `${usedIn(used)} Those templates will leave it out. Fix them in Settings › Templates.`, confirmLabel: 'Mark inactive' }))) return;
    m.mutate(() => patch(`/admin/lab-tests/${x.id}`, { active: !x.active }));
  };
  return (
    <Drawer title={test ? test.name : need ? need.name : 'New test'} subtitle={unlinked ? 'No test has this name' : undefined} onClose={onClose} width="max-w-md">
      <div className="space-y-4">
        {unlinked && <div className="space-y-2 rounded-xl bg-surface-2 p-3">
          <div className="text-sm font-semibold">Same as a test you already have?</div>
          <div className="flex gap-2"><Select className="input min-w-0 flex-1" aria-label="Existing test" value={other} onChange={(e) => setOther(e.target.value)}><option value="">Choose a test</option>{others.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</Select>
            <button type="button" className="btn" disabled={!other || m.isPending} onClick={() => m.mutate(() => post('/admin/lab-tests/link', { name: need.name, testId: other }))}>Link</button></div>
          <div className="text-xs text-muted">Or add it below as a new test.</div>
        </div>}
        <div><label className="label" htmlFor="lt-name">Name</label><input id="lt-name" className="input" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} /></div>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="accent-clay h-4 w-4" checked={!billedHere} onChange={(e) => setBilled(!e.target.checked)} />Not billed here (an outside lab does it)</label>
        {billedHere && <div><label className="label" htmlFor="lt-price">Price (₹)</label><MoneyInput id="lt-price" value={price} onChange={setPrice} /></div>}
        {test && <div><label className="label" htmlFor="lt-also">Other names, separated by commas</label><input id="lt-also" className="input" value={aliases} onChange={(e) => setAliases(e.target.value)} /></div>}
        {test && <div><span className="label">Same test twice? Merge this one into</span><div className="flex gap-2"><Select className="input min-w-0 flex-1" aria-label="Merge into" value={other} onChange={(e) => setOther(e.target.value)}><option value="">Choose a test</option>{others.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</Select>
          <button type="button" className="btn" disabled={!other || m.isPending} onClick={() => m.mutate(() => post(`/admin/lab-tests/${test.id}/merge`, { intoId: other }))}>Merge</button></div></div>}
        <div className="modal-foot !justify-between">{test ? <button type="button" className="btn btn-ghost" disabled={m.isPending} onClick={() => flip(test)}>{test.active ? 'Mark inactive' : 'Make active'}</button> : <span />}
          <div className="flex gap-2"><button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button><button type="button" className="btn btn-primary" disabled={!name.trim() || m.isPending} onClick={save}><Icon name="check" />{test ? 'Save' : 'Add test'}</button></div></div>
      </div>
    </Drawer>);
}
