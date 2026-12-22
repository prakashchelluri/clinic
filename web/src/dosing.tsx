import { Select } from './controls';
import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { patch, errText, qc } from './api';
import { Drawer, Tabs, NumInput, toast } from './ui';
import { doseFor, weighable, LIQUID_FORMS, type Dosing } from './rxLine';

type Setup = { dosing: Dosing | null; bottleMl?: number };
const s = (n?: number) => (n ? String(n) : '');

/** Strength, mg per kg and the maximum for one medicine. Used in the pad's calculator and in the medicine's Prescribing tab. */
export function DosingFields({ form, value, onChange }: { form: string; value: Setup; onChange: (v: Setup) => void }) {
  const liquid = LIQUID_FORMS.includes(form); const d = value.dosing;
  const [v, setV] = useState(() => ({ mg: s(d?.mg), per: s(d?.per) || (liquid ? '5' : ''), mgPerKg: s(d?.mgPerKg), basis: (d?.basis ?? 'dose') as Dosing['basis'], maxMg: s(d?.maxMg), bottleMl: s(value.bottleMl) }));
  const set = (k: keyof typeof v, x: string) => {
    const n = { ...v, [k]: x }; setV(n); const num = (t: string) => Number(t) || undefined;
    const mg = num(n.mg), mgPerKg = num(n.mgPerKg);
    onChange({ dosing: mg && mgPerKg ? { mg, mgPerKg, basis: n.basis, ...(liquid ? { per: num(n.per) ?? 1 } : {}), ...(num(n.maxMg) ? { maxMg: num(n.maxMg) } : {}) } : null, bottleMl: num(n.bottleMl) });
  };
  const box = (k: 'mg' | 'per' | 'mgPerKg' | 'maxMg' | 'bottleMl', label: string, max: number) => <label className="block"><span className="label">{label}</span><NumInput decimal max={max} className="input" aria-label={label} value={v[k]} onChange={(e) => set(k, e.target.value)} /></label>;
  return <div className="grid grid-cols-2 gap-3">
    <div className="col-span-2 -mb-1 text-xs text-muted">For a combination (say ibuprofen + paracetamol), enter the strength of the one ingredient you dose by.</div>
    {box('mg', liquid ? 'Strength (mg)' : `Strength (mg per ${form === 'cap' ? 'capsule' : 'tablet'})`, 100000)}
    {liquid && box('per', 'In how many ml', 1000)}
    {box('mgPerKg', 'Dose (mg per kg)', 1000)}
    <label className="block"><span className="label">The mg per kg is</span><Select className="input" aria-label="Per dose or per day" value={v.basis} onChange={(e) => set('basis', e.target.value)}><option value="dose">For each dose</option><option value="day">For the whole day</option></Select></label>
    {box('maxMg', v.basis === 'day' ? 'Maximum a day (mg)' : 'Maximum a dose (mg)', 100000)}
    {form === 'syrup' && box('bottleMl', 'Bottle size (ml)', 5000)}
  </div>;
}

function SetUp({ med, onDone }: { med: any; onDone: () => void }) {
  const [v, setV] = useState<Setup>({ dosing: med.defaults?.dosing ?? null, bottleMl: med.defaults?.bottleMl });
  const save = useMutation({
    mutationFn: () => patch(`/medicines/${med.id}/dosing`, { dosing: v.dosing, bottleMl: v.bottleMl ?? null }),
    onSuccess: async () => { await qc.invalidateQueries({ queryKey: ['config'] }); toast('Dose saved'); onDone(); },
    onError: (e: any) => toast(errText(e), 'err'),
  });
  return <div className="mt-2 rounded-lg border border-line bg-surface-2 p-3">
    <DosingFields form={med.form} value={v} onChange={setV} />
    <div className="mt-3 flex justify-end gap-2">
      <button type="button" className="btn btn-ghost btn-sm" onClick={onDone}>Cancel</button>
      {/* emptied fields take the medicine out of the calculator */}
      <button type="button" className="btn btn-sm btn-primary" disabled={save.isPending || (!v.dosing && !med.defaults?.dosing)} onClick={() => save.mutate()}>{v.dosing || !med.defaults?.dosing ? 'Save dose' : 'Remove dose'}</button>
    </div>
  </div>;
}

/** The pad's dose calculator: this prescription's doses, and the library the doses come from. */
export function DoseDrawer({ rows, meds, weight, onWeight, onApply, onClose }: {
  rows: { k: number; name: string; frequency?: string; dose?: string; med: any }[]; meds: any[]; weight: string; onWeight: (v: string) => void; onApply: (doses: Record<number, string>) => void; onClose: () => void;
}) {
  const [tab, setTab] = useState<'rx' | 'lib'>(rows.length ? 'rx' : 'lib'); const [open, setOpen] = useState(''); const [q, setQ] = useState('');
  const dosed = rows.filter((r) => weighable(r.med?.form)).map((r) => ({ ...r, result: doseFor(r.med, Number(weight), r.frequency) }));
  const doses: Record<number, string> = Object.fromEntries(dosed.flatMap((r) => (r.result && 'text' in r.result ? [[r.k, r.result.text]] : [])));
  const others = rows.filter((r) => !weighable(r.med?.form));
  const library = meds.filter((m) => weighable(m.form) && m.name.toLowerCase().includes(q.trim().toLowerCase())).sort((a, b) => Number(!!b.defaults?.dosing) - Number(!!a.defaults?.dosing) || a.name.localeCompare(b.name));
  const edit = (m: any) => <button type="button" className="btn btn-sm shrink-0" aria-expanded={open === m.id} onClick={() => setOpen(open === m.id ? '' : m.id)}>{m.defaults?.dosing ? 'Edit dose' : 'Set up'}</button>;
  const said = (m: any) => { const d = m.defaults?.dosing; return d ? `${d.mg} mg${d.per ? ` in ${d.per} ml` : ''} · ${d.mgPerKg} mg/kg ${d.basis === 'day' ? 'a day' : 'a dose'}${d.maxMg ? ` · max ${d.maxMg} mg` : ''}` : 'No dose set up'; };
  return <Drawer title="Dose calculator" subtitle="Dose from body weight. Check each one before you sign." onClose={onClose} width="max-w-lg">
    <div className="space-y-3">
      <Tabs<'rx' | 'lib'> value={tab} onChange={(t) => { setTab(t); setOpen(''); }} options={[{ value: 'rx', label: 'This prescription' }, { value: 'lib', label: 'Dose library' }]} />
      {tab === 'rx' && <>
        <details className="rounded-lg bg-field px-3 py-2 text-[12.5px] leading-relaxed"><summary className="cursor-pointer font-semibold">How the dose is worked out</summary>
          <div className="mt-1.5 space-y-1">
            <div><b>Dose</b> = mg per kg × weight (kg) ÷ strength, shown as ml, tablets or capsules.</div>
            <div><b>Weight</b> comes from Vitals. A weight typed here is used on this prescription only; record it in Vitals to keep it.</div>
            <div><b>Per day</b> medicines (for example isotretinoin) are split by the frequency on the row, so choose how often first.</div>
            <div><b>Maximum</b> stops a heavy patient from going past the usual adult dose.</div>
            <div><b>Rounding</b> is always down, never up: ml to 0.1, tablets to a half, capsules to a whole one. The row shows the mg actually given.</div>
            <div>Creams, gels and lotions go by the area treated, so they are not calculated. Change any dose by hand; a dose you write is never overwritten.</div>
          </div></details>
        <label className="block max-w-[180px]"><span className="label">Weight (kg)</span><NumInput decimal max={400} className="input" aria-label="Weight in kg" value={weight} onChange={(e) => onWeight(e.target.value)} /></label>
        <div className="-mt-1 text-xs text-muted">Used for this prescription only. Record it in Vitals to keep it.</div>
        {!rows.length && <div className="text-sm text-muted">No medicines on the prescription yet. Add one and its dose fills in.</div>}
        {dosed.map((r) => <div key={r.k} className="rounded-lg border border-line p-3">
          <div className="flex items-start gap-3"><div className="min-w-0 flex-1"><b className="text-[13.5px]">{r.name}</b>
            <div className="text-[12.5px] text-muted">{!r.result ? 'No dose set up' : 'why' in r.result ? r.result.why : r.result.need === 'weight' ? 'Enter the weight' : r.result.need === 'frequency' ? 'Choose how often, so the day’s dose can be split' : 'Less than one unit: choose a syrup or write it yourself'}</div></div>
            {r.result && 'text' in r.result && <b className="shrink-0 text-[15px]">{r.result.text}</b>}{edit(r.med)}</div>
          {open === r.med.id && <SetUp med={r.med} onDone={() => setOpen('')} />}
        </div>)}
        {others.length > 0 && <div className="text-[12.5px] text-muted">Not dosed by weight here: {others.map((r) => r.name).join(', ')}.</div>}
      </>}
      {tab === 'lib' && <>
        <input className="input" aria-label="Search medicines" placeholder="Search tablets, capsules, syrups, injections" value={q} onChange={(e) => setQ(e.target.value)} />
        {!library.length && <div className="text-sm text-muted">No tablet, capsule, syrup or injection by that name in the clinic’s list.</div>}
        {library.slice(0, 40).map((m) => <div key={m.id} className="border-b border-line/70 pb-2">
          <div className="flex items-center gap-3"><div className="min-w-0 flex-1"><b className="text-[13.5px]">{m.name}</b><div className="text-[12.5px] text-muted">{said(m)}</div></div>{edit(m)}</div>
          {open === m.id && <SetUp med={m} onDone={() => setOpen('')} />}
        </div>)}
      </>}
      <div className="modal-foot"><button type="button" className="btn btn-ghost" onClick={onClose}>Close</button>
        {tab === 'rx' && <button type="button" className="btn btn-primary" disabled={!Object.keys(doses).length} onClick={() => { onApply(doses); onClose(); }}>Use these doses</button>}</div>
    </div>
  </Drawer>;
}
