import { DateInput } from '../controls';
import { useState } from 'react';
import { today } from '../api';
import { Icon } from '../ui';

/** A label for a required field: a visible asterisk, and "(required)" for screen readers ("Full name (required)"). Use it on every form. */
export function Required({ children }: { children: React.ReactNode }) {
  return <>{children}<span aria-hidden="true" className="ml-0.5 font-bold text-rose">*</span><span className="sr-only"> (required)</span></>;
}
export function Label({ htmlFor, required, children }: { htmlFor?: string; required?: boolean; children: React.ReactNode }) {
  return <label className="label" htmlFor={htmlFor}>{required ? <Required>{children}</Required> : children}</label>;
}

/** The basic details asked on Register and on check-in: the same fields, labels and order. Age is kept as a number with a unit. */
export type Unit = 'y' | 'm' | 'w';
export type Basics = { dob: string; age: string; unit: Unit; sex: string; address: string };
export const NO_BASICS: Basics = { dob: '', age: '', unit: 'y', sex: '', address: '' };
const UNITS: [Unit, string][] = [['y', 'Years'], ['m', 'Months'], ['w', 'Weeks']];

const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const at = (s: string) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };

/** Age of a date of birth, in years; under a year in months; under a month in weeks. */
export function ageParts(dob: string, now = at(today())): { age: string; unit: Unit } {
  const b = at(dob);
  let months = (now.getFullYear() - b.getFullYear()) * 12 + now.getMonth() - b.getMonth() - (now.getDate() < b.getDate() ? 1 : 0);
  if (months < 0) months = 0;
  if (months >= 12) return { age: String(Math.floor(months / 12)), unit: 'y' };
  if (months >= 1) return { age: String(months), unit: 'm' };
  return { age: String(Math.floor((now.getTime() - b.getTime()) / (7 * 864e5))), unit: 'w' };
}
/** The date of birth an age in months or weeks stands for (an estimate); years alone stay an age only. */
export function estimatedDob(age: string, unit: Unit, now = at(today())): string {
  const n = Number(age); const d = new Date(now);
  if (unit === 'm') d.setMonth(d.getMonth() - n); else if (unit === 'w') d.setDate(d.getDate() - 7 * n); else d.setFullYear(d.getFullYear() - n);
  return ymd(d);
}
/** What to send to the API: a real date of birth, or an estimate for months and weeks; ageYears is always whole years (0 for an infant). */
export function basicsBody(b: Basics): { ageYears: number | null; dob: string | null } {
  if (b.dob) return { dob: b.dob, ageYears: Number(ageParts(b.dob).unit === 'y' ? ageParts(b.dob).age : 0) };
  if (b.age === '') return { ageYears: null, dob: null };
  const n = Number(b.age);
  if (b.unit === 'y') return { ageYears: n, dob: null };
  const dob = estimatedDob(b.age, b.unit);
  return { dob, ageYears: Number(ageParts(dob).unit === 'y' ? ageParts(dob).age : 0) };
}
/** Basics of a stored patient (a date of birth wins over the whole-years age). */
export const basicsOf = (p: any): Basics => p.dob ? { ...NO_BASICS, dob: p.dob, ...ageParts(p.dob), sex: p.sex ?? '', address: p.locality ?? '' }
  : { ...NO_BASICS, age: p.ageYears != null ? String(p.ageYears) : '', sex: p.sex ?? '', address: p.locality ?? '' };

/** 10-digit Indian mobile typed or pasted with +91, 91 or 0 in front; digits only, at most 10. */
export const cleanPhone = (v: string) => { let d = v.replace(/\D/g, ''); if (d.length > 10 && d.startsWith('91')) d = d.slice(2); else if (d.length > 10 && d.startsWith('0')) d = d.slice(1); return d.slice(0, 10); };
/** Why a phone number is not good yet; '' when it is fine (or empty: a required field is checked by the form). */
export const phoneProblem = (p: string) => !p ? '' : p.length < 10 ? `Enter all 10 digits (${p.length} so far).` : /^[6-9]/.test(p) ? '' : 'An Indian mobile number starts with 6, 7, 8 or 9.';

export function SexPick({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return <div className="flex flex-wrap gap-1" role="group" aria-label="Sex">{[['M', 'Male'], ['F', 'Female'], ['O', 'Other']].map(([v, l]) => <button key={v} type="button" aria-pressed={value === v} className={`toggle-opt ${value === v ? 'on' : ''}`} onClick={() => onChange(v)}>{l}</button>)}</div>;
}

/** Date of birth, age (years, months or weeks), sex and address. A date of birth fills the age; an age in months or weeks is saved as an estimated date of birth. */
export function BasicDetails({ value, onChange, idPrefix = 'bd', addressHint, required = false }: { value: Basics; onChange: (patch: Partial<Basics>) => void; idPrefix?: string; addressHint?: string; required?: boolean }) {
  const id = (k: string) => `${idPrefix}-${k}`;
  return <>
    <div className="grid items-end gap-3.5 sm:grid-cols-[170px_minmax(0,1fr)]">
      <div><label htmlFor={id('dob')} className="label">Date of birth</label><DateInput startYear id={id('dob')} className="input" min="1900-01-01" max={today()} value={value.dob}
        onChange={(e) => { const d = e.target.value; onChange(d && d <= today() ? { dob: d, ...ageParts(d) } : { dob: d }); }} /></div>
      <div><Label htmlFor={id('age')} required={required}>Age</Label>
        <div className="flex items-center gap-2">
          <input id={id('age')} className="input !w-[84px]" inputMode="numeric" placeholder="Age" disabled={!!value.dob} value={value.age}
            onChange={(e) => { const v = e.target.value.replace(/\D/g, '').slice(0, 3); const max = value.unit === 'y' ? 120 : value.unit === 'm' ? 24 : 52; onChange({ age: v && Number(v) > max ? String(max) : v }); }} />
          <div className="flex gap-1" role="group" aria-label="Age unit">{UNITS.map(([u, l]) => <button key={u} type="button" disabled={!!value.dob} aria-pressed={value.unit === u} className={`toggle-opt ${value.unit === u ? 'on' : ''}`} onClick={() => onChange({ unit: u })}>{l}</button>)}</div>
        </div></div>
    </div>
    <div><span className="label">{required ? <Required>Sex</Required> : 'Sex'}</span><SexPick value={value.sex} onChange={(sex) => onChange({ sex })} /></div>
    <div><label htmlFor={id('addr')} className="label">Address</label><input id={id('addr')} className="input" maxLength={200} placeholder={addressHint || 'House, street, area, town'} value={value.address} onChange={(e) => onChange({ address: e.target.value })} /></div>
  </>;
}

/** Tick boxes from the clinic's list (the same list as the pad's Medical history); Other, Enter adds one. */
export function Checks({ label, options, value, onChange }: { label: string; options: string[]; value: string[]; onChange: (v: string[]) => void }) {
  const [other, setOther] = useState('');
  const add = () => { const t = other.trim(); if (t && !value.includes(t)) onChange([...value, t]); setOther(''); };
  return (
    <fieldset className="min-w-0"><legend className="label">{label}</legend>
      <div className="grid grid-cols-2 gap-x-3 sm:grid-cols-3">
        {[...new Set([...options, ...value])].map((o) => <label key={o} className="flex cursor-pointer items-center gap-2.5 py-1.5 text-[13.5px] font-semibold text-ink-2">
          <input type="checkbox" className="h-[18px] w-[18px] shrink-0 accent-clay" checked={value.includes(o)} onChange={() => onChange(value.includes(o) ? value.filter((x) => x !== o) : [...value, o])} />{o}</label>)}
      </div>
      <input aria-label={`${label}: other`} className="input mt-2 !min-h-0 !w-60 !py-1.5 text-[13px]" maxLength={80} placeholder="Other, press Enter" value={other} onChange={(e) => setOther(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } }} />
    </fieldset>
  );
}

/** Typed entries as red tags (allergies stand out); the clinic's common ones one click away. */
export function Tags({ id, label, options, value, onChange }: { id: string; label: string; options: string[]; value: string[]; onChange: (v: string[]) => void }) {
  const [t, setT] = useState('');
  const add = (x: string) => { const v = x.trim(); if (v && !value.includes(v)) onChange([...value, v]); setT(''); };
  const rest = options.filter((o) => !value.includes(o));
  return (
    <div className="min-w-0"><label htmlFor={id} className="label">{label}</label>
      <div className="flex min-h-[42px] flex-wrap items-center gap-1.5 rounded-[12px] bg-surface p-1.5 shadow-[var(--ring)]">
        {value.map((x) => <span key={x} className="inline-flex h-7 items-center gap-1 rounded-[8px] bg-rose-soft pl-2.5 pr-1 text-[12.5px] font-bold text-rose">{x}
          <button type="button" aria-label={`Remove ${x}`} className="grid h-5 w-5 place-items-center rounded-[5px] hover:bg-rose/10" onClick={() => onChange(value.filter((y) => y !== x))}><Icon name="x" className="h-3 w-3" /></button></span>)}
        <input id={id} className="min-w-[110px] flex-1 border-0 bg-transparent px-1.5 text-[13.5px] text-ink outline-none placeholder:text-muted/70" maxLength={80} placeholder={value.length ? 'Add another…' : 'None known · type to add'} value={t}
          onChange={(e) => setT(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add(t); } else if (e.key === 'Backspace' && !t && value.length) onChange(value.slice(0, -1)); }} />
      </div>
      {rest.length > 0 && <div className="mt-1.5 text-[12.5px] text-muted">Common: {rest.slice(0, 6).map((o, i) => <span key={o}>{i ? ' · ' : ''}<button type="button" className="font-semibold text-clay hover:underline" onClick={() => add(o)}>{o}</button></span>)}</div>}
    </div>
  );
}
