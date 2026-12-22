// Settings › Templates: put right what a template holds that the clinic no longer offers.
import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { get, patch, post, errText, qc } from './api';
import { Drawer, Icon, toast } from './ui';
import { Select } from './controls';
import { templateProblems, whyWord, type Catalog, type Problem } from './templateCheck';

const refresh = () => ['templates', 'rx-templates', 'lab-tests', 'admin-lab-tests', 'config'].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
const tidy = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();
/** Names of the templates that hold this medicine or test, for the warning before it is switched off or removed. */
export async function templatesUsing(what: { medicine: { id: string; name: string } } | { test: { name: string; aliases: string[] } }): Promise<string[]> {
  const [sets, whole] = await Promise.all(['/templates?all=1', '/rx-templates'].map((u) => get(u).catch(() => []))) as any[][]; // someone without the right to read templates just gets no warning
  const names = 'test' in what ? [what.test.name, ...what.test.aliases].map(tidy) : [];
  const holds = (t: any) => {
    if ('medicine' in what) return ((t.kind === 'medicine' ? t.payload?.items : t.kind ? [] : t.prescription) ?? []).some((i: any) => i.medicineId === what.medicine.id);
    const has = t.kind === 'tests' ? (t.payload?.tests ?? []).map((x: any) => x.name) : t.kind ? [] : (t.recommendations ?? []).filter((r: any) => r.kind === 'investigation').map((r: any) => r.notes);
    return has.some((n: string) => n && names.includes(tidy(n)));
  };
  return [...new Set([...sets, ...whole].filter(holds).map((t) => t.name as string))];
}

export const usedIn = (names: string[]) => `Used in ${names.length} template${names.length === 1 ? '' : 's'}: ${names.join(', ')}.`;

const TYPE = { medicine: 'Medicine', test: 'Test', procedure: 'Procedure' };

/** `t` is a section template (it has a kind) or a whole-pad template. */
export function FixDrawer({ t, catalog, onClose }: { t: any; catalog: Catalog; onClose: () => void }) {
  const problems = templateProblems(t, catalog);
  const run = useMutation({ mutationFn: (f: () => Promise<unknown>) => f(), onSuccess: () => { toast('Saved'); refresh(); }, onError: (e: any) => toast(errText(e), 'err') });
  /** Swap one item for another, or drop it (`to` null). */
  const change = (p: Problem, to: any) => {
    const swap = <T,>(xs: T[], match: (x: T) => boolean, make: (x: T) => T) => xs.flatMap((x) => (!match(x) ? [x] : to ? [make(x)] : []));
    const med = (i: any) => ({ ...i, name: to.name, medicineId: to.id, dose: to.defaults?.dose ?? null, ...(to.defaults?.route ? { route: to.defaults.route } : {}) });
    if (t.kind) {
      const key = t.kind === 'medicine' ? 'items' : 'tests';
      const list = swap<any>(t.payload[key], (x) => x.name === p.name, (x) => (p.type === 'medicine' ? med(x) : { ...x, name: to.name }));
      if (!list.length) return toast('Nothing would be left in it. Delete the template instead.', 'info');
      return run.mutate(() => patch(`/templates/${t.id}`, { payload: { ...t.payload, [key]: list } }));
    }
    const prescription = p.type === 'medicine' ? swap<any>(t.prescription, (x) => x.name === p.name, med) : t.prescription;
    const recommendations = swap<any>(t.recommendations, (r) => (p.type === 'test' ? r.kind === 'investigation' && r.notes === p.name : p.type === 'procedure' && r.kind === 'procedure' && r.procedureId === p.name),
      (r) => (p.type === 'test' ? { ...r, notes: to.name } : { ...r, procedureId: to.id }));
    run.mutate(() => patch(`/rx-templates/${t.id}`, { prescription, recommendations }));
  };
  return (
    <Drawer title={`Fix “${t.name}”`} subtitle="Prescriptions already written keep what they have" onClose={onClose} width="max-w-lg">
      <div className="space-y-4">
        {problems.length === 0 && <div className="text-sm text-muted" role="status">Nothing left to fix.</div>}
        {problems.map((p) => <Item key={p.type + p.name} p={p} catalog={catalog} busy={run.isPending} onChange={(to) => change(p, to)} run={(f) => run.mutate(f)} />)}
        <div className="modal-foot"><button type="button" className="btn btn-primary" onClick={onClose}>Done</button></div>
      </div>
    </Drawer>
  );
}

function Item({ p, catalog, busy, onChange, run }: { p: Problem; catalog: Catalog; busy: boolean; onChange: (to: any) => void; run: (f: () => Promise<unknown>) => void }) {
  const [pick, setPick] = useState('');
  const options: any[] = (p.type === 'medicine' ? catalog.medicines : p.type === 'test' ? catalog.tests : catalog.procedures)?.filter((x: any) => x.active !== false) ?? [];
  const chosen = options.find((x) => x.id === pick);
  const unlisted = p.why === 'unlisted';
  const label = p.type === 'procedure' ? 'Procedure' : p.name;
  return (
    <div className="space-y-2 rounded-xl bg-surface-2 p-3">
      <div className="text-sm"><b>{label}</b><span className="text-muted"> · {TYPE[p.type].toLowerCase()} {whyWord[p.why]}</span></div>
      <div className="flex gap-2">
        <Select className="input min-w-0 flex-1" aria-label={`Replacement for ${label}`} value={pick} onChange={(e) => setPick(e.target.value)}><option value="">{unlisted ? 'Choose an existing test' : 'Choose a replacement'}</option>{options.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</Select>
        {/* linking keeps the wording as another name of that test, so every template and order with it is fixed at once */}
        <button type="button" className="btn" disabled={!chosen || busy} onClick={() => (unlisted ? run(() => post('/admin/lab-tests/link', { name: p.name, testId: chosen.id })) : onChange(chosen))}>{unlisted ? 'Link' : 'Replace'}</button>
      </div>
      <div className="flex gap-2">
        {unlisted && <button type="button" className="btn btn-sm" disabled={busy} onClick={() => run(() => post('/admin/lab-tests', { name: p.name }))}><Icon name="plus" className="h-3.5 w-3.5" />Add to Lab tests</button>}
        <button type="button" className="btn btn-ghost btn-sm text-rose" disabled={busy} onClick={() => onChange(null)}>Remove from template</button>
      </div>
    </div>
  );
}
