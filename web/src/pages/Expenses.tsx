import { DateInput, Select } from '../controls';
import { useState } from 'react';
import { useQuery, useMutation } from '@tanstack/react-query';
import { useOutletContext } from 'react-router';
import { get, post, patch, del, qc, today, errText } from '../api';
import { can } from '../App';
import { Drawer, Chip, Icon, LoadError, Modal, MoneyInput, PageHeader, Section, Skeleton, Stat, Stats, money, toPaise, toast, Filter, useAddFromNew } from '../ui';
import { DataTable } from '../table';

const addDays = (d: string, n: number) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
type Range = 'today' | '7' | '30' | 'month';
const rangeOf = (r: Range) => { const t = today(); return r === 'today' ? { from: t, to: t } : r === '7' ? { from: addDays(t, -6), to: t } : r === '30' ? { from: addDays(t, -29), to: t } : { from: t.slice(0, 8) + '01', to: t }; };
const METHODS: [string, string][] = [['cash', 'Cash'], ['upi', 'UPI'], ['bank', 'Bank']];
const blank = (cat = 'Other') => ({ description: '', amount: '', method: 'cash', category: cat, day: today(), note: '' });
const short = (d: string) => new Date(d + 'T00:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });

/** Money going out. Quick to enter, hard to get wrong, nothing is ever silently deleted.
 *  On Accounts it is the Spending tab: the period comes from there, and Accounts already shows the totals. */
export function Expenses({ period }: { period?: { from: string; to: string } } = {}) {
  const { perms } = useOutletContext<any>();
  const canWrite = can(perms, 'expense.write');
  const [range, setRange] = useState<Range>('30');
  const { from, to } = period ?? rangeOf(range);
  const q = useQuery({ queryKey: ['expenses', from, to], queryFn: () => get(`/expenses?from=${from}&to=${to}`) });
  const d = q.data; const refresh = () => { qc.invalidateQueries({ queryKey: ['expenses'] }); qc.invalidateQueries({ queryKey: ['daily'] }); qc.invalidateQueries({ queryKey: ['finance'] }); };
  const [form, setForm] = useState(blank());
  const [edit, setEdit] = useState<any>(null);
  const [adding, setAdding] = useState(false);
  useAddFromNew(() => setAdding(true)); // New in the header: Add an expense
  const [voiding, setVoiding] = useState<any>(null);
  type F = ReturnType<typeof blank>;
  const valid = (f: F) => f.description.trim().length >= 2 && toPaise(f.amount) > 0 && f.day <= today();
  const why = (f: F) => f.description.trim().length < 2 ? 'Say what it was for' : toPaise(f.amount) <= 0 ? 'Enter the amount' : f.day > today() ? 'Date cannot be in the future' : '';
  const body = (f: F) => ({ description: f.description.trim(), amountPaise: toPaise(f.amount), method: f.method, category: f.category, day: f.day, note: f.note.trim() || null });
  const add = useMutation({ mutationFn: () => post('/expenses', body(form)), onSuccess: () => { toast(`Added ${money(toPaise(form.amount))} · ${form.category}`); setForm(blank(form.category)); refresh(); }, onError: (e) => toast(errText(e), 'err') });
  const save = useMutation({ mutationFn: () => patch(`/expenses/${edit.id}`, body(edit)), onSuccess: () => { toast('Expense updated'); setEdit(null); refresh(); }, onError: (e) => toast(errText(e), 'err') });
  const remove = useMutation({ mutationFn: () => del(`/expenses/${voiding.e.id}?reason=${encodeURIComponent(voiding.reason)}`), onSuccess: () => { toast('Expense removed (kept in the audit trail)'); setVoiding(null); refresh(); }, onError: (e) => toast(errText(e), 'err') });
  const rows: any[] = d?.rows ?? []; const live = rows.filter((r) => !r.voidedAt);
  const top = d?.byCategory?.[0];

  return (
    <div>
      {!period && <PageHeader title="Expenses" subtitle={d ? `${short(d.from)} to ${short(d.to)}` : ' '}>
        <Filter icon="calendar" value={range} onChange={setRange} options={[{ value: 'today', label: 'Today' }, { value: '7', label: 'Last 7 days' }, { value: '30', label: 'Last 30 days' }, { value: 'month', label: 'This month' }]} />
      </PageHeader>}

      {canWrite && adding && (
        <Drawer title="Add an expense" subtitle="Stays open after each one, for the next" onClose={() => setAdding(false)} width="max-w-xl">
        <form onSubmit={(e) => { e.preventDefault(); if (valid(form) && !add.isPending) add.mutate(); }}>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 items-end">
            <div className="sm:col-span-2"><label className="label" htmlFor="ex-desc">What was paid for</label><input id="ex-desc" className="input" maxLength={200} placeholder="e.g. Gloves and syringes" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></div>
            <div><label className="label" htmlFor="ex-cat">Category</label><Select id="ex-cat" className="input" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>{(d?.categories ?? ['Other']).map((c: string) => <option key={c}>{c}</option>)}</Select></div>
            <div><label className="label" htmlFor="ex-amt">Amount</label><MoneyInput id="ex-amt" value={form.amount} onChange={(v) => setForm({ ...form, amount: v })} /></div>
            <div><label className="label" htmlFor="ex-day">Date</label><DateInput id="ex-day" className="input" max={today()} value={form.day} onChange={(e) => setForm({ ...form, day: e.target.value || today() })} /></div>
          </div>
          <div className="flex flex-wrap items-center gap-2 mt-3">
            <span className="text-xs text-muted mr-1">Paid by</span>
            {METHODS.map(([m, l]) => <button type="button" key={m} className={`toggle-opt ${form.method === m ? 'on' : ''}`} onClick={() => setForm({ ...form, method: m })}>{l}</button>)}
            <span className="ml-auto text-xs text-muted">{why(form) && (form.description || form.amount) ? why(form) : ' '}</span>
          </div>
          <div className="modal-foot"><button type="button" className="btn btn-ghost" onClick={() => setAdding(false)}>Done</button><button className="btn btn-primary" disabled={!valid(form) || add.isPending}><Icon name="plus" className="h-4 w-4" />Add expense</button></div>
        </form>
        </Drawer>
      )}

      {!d ? (q.isError ? <div className="card"><LoadError what="the expenses" onRetry={() => q.refetch()} /></div> : <Skeleton rows={4} />) : (<>
        {!period && <Stats>
          <Stat icon="wallet" label="Total spent" value={money(d.totalPaise)} tone="clay" sub={`${live.length} ${live.length === 1 ? 'entry' : 'entries'}`} />
          <Stat icon="chart" label="Biggest category" value={top ? money(top.total) : '₹0'} sub={top ? top.category : 'Nothing yet'} delay={40} />
          {d.byMethod.slice(0, 2).map((m: any, i: number) => <Stat key={m.method} icon="rupee" label={'Paid by ' + (METHODS.find(([k]) => k === m.method)?.[1] ?? m.method)} value={money(m.total)} delay={80 + i * 40} />)}
        </Stats>}
        <div className={period ? '' : 'grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_320px] gap-5 mt-5 items-start'}>
          <DataTable
            id="expenses" label="Expenses" exportName={`expenses-${d.from}-to-${d.to}`} rows={rows} rowKey={(r: any) => r.id} sort={{ key: 'day', dir: -1 }} error={q.error} onRetry={() => q.refetch()}
            search={{ placeholder: 'Find an expense: what, category or who', text: (r: any) => [r.description, r.category, r.enteredByName, r.note] }}
            empty={{ title: 'No expenses in this period', hint: canWrite ? 'Add one with New at the top.' : undefined }}
            filters={[
              { key: 'cat', label: 'Category', icon: 'list', options: [{ value: '', label: 'All categories' }, ...[...new Set(rows.map((r) => r.category as string))].sort().map((c) => ({ value: c, label: c }))], test: (r: any, v) => !v || r.category === v },
              { key: 'paid', label: 'Paid by', icon: 'wallet', options: [{ value: '', label: 'Any' }, ...METHODS.map(([m, l]) => ({ value: m, label: l }))], test: (r: any, v) => !v || r.method === v },
            ]}
            toggles={[{ key: 'removed', label: 'Show removed', hides: (r: any) => !!r.voidedAt }]}
            columns={[
              { key: 'day', label: 'Date', fixed: true, sort: (r: any) => r.day, csv: (r: any) => r.day, cell: (r: any) => <span className="whitespace-nowrap font-semibold">{short(r.day)}</span> },
              { key: 'for', label: 'For', sort: (r: any) => r.description.toLowerCase(), csv: (r: any) => r.description, cell: (r: any) => (
                <div className="max-w-[300px]"><div className={'truncate ' + (r.voidedAt ? 'line-through text-muted' : '')} title={r.description}>{r.description}</div>{(r.enteredByName || r.voidedAt) && <div className="truncate text-[12px] text-muted">{r.voidedAt ? 'Removed' + (r.voidedReason ? ': ' + r.voidedReason : '') : 'by ' + r.enteredByName}</div>}</div>) },
              { key: 'cat', label: 'Category', sort: (r: any) => r.category, csv: (r: any) => r.category, cell: (r: any) => <Chip>{r.category}</Chip> },
              { key: 'paid', label: 'Paid by', sort: (r: any) => r.method, csv: (r: any) => r.method, cell: (r: any) => <span className="text-[12px] font-semibold uppercase text-muted">{r.method}</span> },
              { key: 'amount', label: 'Amount', align: 'right', sort: (r: any) => r.amountPaise, csv: (r: any) => (r.amountPaise / 100).toFixed(2), cell: (r: any) => <span className={'whitespace-nowrap font-semibold ' + (r.voidedAt ? 'line-through text-muted' : '')}>{money(r.amountPaise)}</span> },
              { key: 'act', label: '', fixed: true, align: 'right', cell: (r: any) => canWrite && !r.voidedAt ? <span className="inline-flex whitespace-nowrap">
                <button className="btn btn-ghost btn-icon" aria-label="Edit expense" title="Edit" onClick={() => setEdit({ id: r.id, description: r.description, amount: String(r.amountPaise / 100), method: r.method, category: r.category, day: r.day, note: r.note ?? '' })}><Icon name="edit" /></button>
                <button className="btn btn-ghost btn-icon" aria-label="Remove expense" title="Remove" onClick={() => setVoiding({ e: r, reason: '' })}><Icon name="x" /></button></span> : null },
            ]}
          />
          {!period && <Section title="By category" delay={160}>
            {d.byCategory.length === 0 ? <div className="px-5 py-4 text-sm text-muted">Nothing to show yet.</div> : <div className="p-4 space-y-3">{d.byCategory.map((c: any) => (
              <div key={c.category}><div className="flex justify-between text-sm"><span>{c.category}</span><span className="font-medium">{money(c.total)}</span></div>
                <div className="h-1.5 rounded-full bg-ink/10 mt-1.5 overflow-hidden"><div className="h-full rounded-full bg-clay" style={{ width: Math.max(3, Math.round((c.total / d.totalPaise) * 100)) + '%' }} /></div></div>))}</div>}
          </Section>}
        </div>
      </>)}

      {edit && (
        <Drawer title="Edit expense" onClose={() => setEdit(null)} width="max-w-md" submitOnEnter>
          <div className="space-y-3">
            <div><label className="label">What was paid for</label><input className="input" maxLength={200} value={edit.description} onChange={(e) => setEdit({ ...edit, description: e.target.value })} /></div>
            <div className="grid grid-cols-2 gap-3">
              <div><label className="label">Amount</label><MoneyInput value={edit.amount} onChange={(v) => setEdit({ ...edit, amount: v })} /></div>
              <div><label className="label">Date</label><DateInput className="input" max={today()} value={edit.day} onChange={(e) => setEdit({ ...edit, day: e.target.value || today() })} /></div>
            </div>
            <div><label className="label">Category</label><Select className="input" value={edit.category} onChange={(e) => setEdit({ ...edit, category: e.target.value })}>{(d?.categories ?? []).map((c: string) => <option key={c}>{c}</option>)}</Select></div>
            <div className="flex gap-1">{METHODS.map(([m, l]) => <button type="button" key={m} className={'toggle-opt ' + (edit.method === m ? 'on' : '')} onClick={() => setEdit({ ...edit, method: m })}>{l}</button>)}</div>
            <div><label className="label">Note (optional)</label><input className="input" maxLength={500} value={edit.note} onChange={(e) => setEdit({ ...edit, note: e.target.value })} /></div>
            <div className="modal-foot"><span className="text-xs text-muted mr-auto">{why(edit)}</span><button className="btn btn-ghost" onClick={() => setEdit(null)}>Cancel</button><button className="btn btn-primary" disabled={!valid(edit) || save.isPending} onClick={() => save.mutate()}>Save</button></div>
          </div>
        </Drawer>)}
      {voiding && (
        <Modal title="Remove this expense?" subtitle={voiding.e.description + ' · ' + money(voiding.e.amountPaise)} onClose={() => setVoiding(null)} width="max-w-md">
          <div className="space-y-3">
            <div className="text-sm text-muted">It leaves the totals but stays in the audit trail with your name.</div>
            <div><label className="label">Reason (optional)</label><input className="input" maxLength={200} autoFocus placeholder="e.g. entered twice" value={voiding.reason} onChange={(e) => setVoiding({ ...voiding, reason: e.target.value })} /></div>
            <div className="modal-foot"><button className="btn btn-ghost" onClick={() => setVoiding(null)}>Keep it</button><button className="btn btn-primary !bg-rose !border-rose" disabled={remove.isPending} onClick={() => remove.mutate()}>Remove expense</button></div>
          </div>
        </Modal>)}
    </div>
  );
}
