import { Children, isValidElement, useEffect, useRef, useState, type ReactNode } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from 'lucide-react';
import { today } from './api';
import { Floating } from './ui';

/** The app's own date picker and long-list dropdown. Both call onChange like the browser's controls do: e.target.value. */
type Change = (e: { target: { value: string } }) => void;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pad = (n: number) => String(n).padStart(2, '0');
/** 2026-12-05 → 05/12/2026; 2026-12 → 12/2026. */
const shown = (iso: string) => (iso ? iso.split('-').reverse().join('/') : '');
/** The ISO value of what was typed, or '' while it is not a whole, real date. */
function typed(text: string, month: boolean): string {
  const m = (month ? /^()(\d{1,2})\/(\d{4})$/ : /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/).exec(text);
  if (!m) return '';
  const d = month ? 1 : Number(m[1]), mo = Number(m[2]), y = Number(m[3]);
  const real = new Date(y, mo - 1, d);
  if (y < 1900 || real.getMonth() !== mo - 1 || real.getDate() !== d) return '';
  return month ? `${y}-${pad(mo)}` : `${y}-${pad(mo)}-${pad(d)}`;
}
/** Puts the slashes in while digits are typed. */
function mask(raw: string, before: string, month: boolean): string {
  let t = raw.replace(/[^\d/]/g, '').replace(/\/+/g, '/');
  if (before.startsWith(t)) return t; // deleting from the end: leave it alone
  if (!t.includes('/') && t.length > 2) t = month ? `${t.slice(0, 2)}/${t.slice(2)}` : `${t.slice(0, 2)}/${t.slice(2, 4)}${t.length > 4 ? '/' : ''}${t.slice(4)}`;
  else if (/^\d{2}$/.test(t) || (!month && /^\d{1,2}\/\d{2}$/.test(t))) t += '/';
  return t.slice(0, month ? 7 : 10);
}

type DateProps = {
  value: string; onChange: Change; min?: string; max?: string; mode?: 'day' | 'month';
  /** An empty field opens on the years, for a date of birth. */ startYear?: boolean;
  /** Given children, the control is a button showing them (a date bar), not a box to type in. */ children?: ReactNode;
  id?: string; className?: string; disabled?: boolean; readOnly?: boolean; autoFocus?: boolean; placeholder?: string; 'aria-label'?: string; 'aria-required'?: boolean;
};

export function DateInput({ value, onChange, min, max, mode = 'day', startYear, children, id, className = 'input', disabled, readOnly, autoFocus, placeholder, ...aria }: DateProps) {
  const month = mode === 'month';
  const box = useRef<HTMLSpanElement>(null);
  const [text, setText] = useState(shown(value)); const [left, setLeft] = useState(false);
  const [open, setOpen] = useState<null | { view: 'day' | 'month' | 'year'; y: number; m: number; align: 'left' | 'right' }>(null);
  const keep = useRef(false); // a wrong date stays in the box with its reason, though the form is told there is none
  useEffect(() => { const mine = keep.current && !value; keep.current = false; if (mine) return; setText(shown(value)); setLeft(false); }, [value]);
  const fits = (v: string) => (!min || v >= min.slice(0, v.length)) && (!max || v <= max.slice(0, v.length));
  const emit = (v: string) => onChange({ target: { value: v } });
  const locked = disabled || readOnly;

  const show = () => {
    if (locked || open) return;
    let at = value || today().slice(0, month ? 7 : 10);
    if (min && at < min) at = min; if (max && at > max) at = max;
    const r = box.current?.getBoundingClientRect();
    setOpen({ view: startYear && !value ? 'year' : month ? 'month' : 'day', y: Number(at.slice(0, 4)), m: Number(at.slice(5, 7)) - 1, align: r && r.left + 296 > window.innerWidth ? 'right' : 'left' });
  };
  const pick = (v: string) => { setText(shown(v)); setLeft(false); setOpen(null); emit(v); };
  const keys = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape' && open) { e.preventDefault(); e.nativeEvent.stopPropagation(); setOpen(null); } // closes the calendar, not the window under it
    else if (e.key === 'ArrowDown') { e.preventDefault(); show(); }
    else if (e.key === 'Enter' && open) setOpen(null);
  };
  const good = typed(text, month);
  const problem = !left || !text ? '' : !good ? (text.length === (month ? 7 : 10) ? 'There is no such date' : `Type it as ${month ? 'MM/YYYY' : 'DD/MM/YYYY'}`) : !fits(good) ? (min && good < min ? `Pick ${shown(min.slice(0, good.length))} or later` : `Pick ${shown((max ?? '').slice(0, good.length))} or earlier`) : '';
  const blur = () => { setOpen(null); if (children) return; setLeft(true); if (text && !(good && fits(good)) && value) { keep.current = true; emit(''); } };

  const step = (years: number, months: number) => setOpen((o) => { if (!o) return o; const d = new Date(o.y + years, o.m + months, 1); return { ...o, y: d.getFullYear(), m: d.getMonth() }; });
  const arrow = (label: string, Glyph: typeof ChevronLeft, years: number, months: number) => <button type="button" tabIndex={-1} aria-label={label} className="grid h-8 w-8 place-items-center rounded-[6px] text-muted hover:bg-surface-2 hover:text-ink" onClick={() => step(years, months)}><Glyph className="h-4 w-4" aria-hidden /></button>;
  const head = (label: ReactNode, view: 'month' | 'year') => <button type="button" tabIndex={-1} className="rounded-[6px] px-2 py-1 text-[14px] font-bold hover:bg-surface-2" onClick={() => setOpen((o) => o && { ...o, view })}>{label}</button>;
  const cell = (key: string | number, label: ReactNode, off: boolean, on: boolean, run: () => void, faint = false, tall = false) => (
    <button key={key} type="button" tabIndex={-1} disabled={off} aria-pressed={on} onClick={run}
      className={`rounded-[8px] text-[13.5px] ${tall ? 'h-12' : 'h-9'} ${on ? 'bg-clay font-bold text-white' : off ? 'cursor-not-allowed text-muted/40' : `hover:bg-clay-soft ${faint ? 'text-muted' : 'text-ink'}`}`}>{label}</button>);

  const panel = () => {
    if (!open) return null;
    const { view, y, m } = open;
    const decade = y - (y % 10);
    const first = (new Date(y, m, 1).getDay() + 6) % 7, days = new Date(y, m + 1, 0).getDate(); // weeks start on Monday
    return (
      <div data-over-modal className="w-full select-none p-2" onMouseDown={(e) => e.preventDefault()}>
        <div className="mb-1 flex items-center justify-between">
          <span className="flex">{arrow(view === 'year' ? 'Earlier years' : 'Previous year', ChevronsLeft, view === 'year' ? -10 : -1, 0)}{view === 'day' && arrow('Previous month', ChevronLeft, 0, -1)}</span>
          <span className="flex items-center">{view === 'day' && head(MONTHS[m], 'month')}{view === 'year' ? <span className="text-[14px] font-bold">{decade}–{decade + 9}</span> : head(y, 'year')}</span>
          <span className="flex">{view === 'day' && arrow('Next month', ChevronRight, 0, 1)}{arrow(view === 'year' ? 'Later years' : 'Next year', ChevronsRight, view === 'year' ? 10 : 1, 0)}</span>
        </div>
        {view === 'year' && <div className="grid grid-cols-3 gap-1">{Array.from({ length: 12 }, (_, i) => decade - 1 + i).map((yy) => cell(yy, yy, !fits(String(yy)) || yy < 1900, value.startsWith(String(yy)), () => setOpen({ ...open, y: yy, view: 'month' }), yy < decade || yy > decade + 9, true))}</div>}
        {view === 'month' && <div className="grid grid-cols-3 gap-1">{MONTHS.map((n, i) => { const v = `${y}-${pad(i + 1)}`; return cell(n, n, !fits(v), value.startsWith(v), () => (month ? pick(v) : setOpen({ ...open, m: i, view: 'day' })), false, true); })}</div>}
        {view === 'day' && <div className="grid grid-cols-7 gap-0.5">
          {['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'].map((w) => <span key={w} className="pb-1 text-center text-[11px] font-semibold text-muted">{w}</span>)}
          {Array.from({ length: first }, (_, i) => <span key={`b${i}`} />)}
          {Array.from({ length: days }, (_, i) => { const v = `${y}-${pad(m + 1)}-${pad(i + 1)}`; return cell(v, i + 1, !fits(v), v === value, () => pick(v), false, false); })}
        </div>}
        {!month && fits(today()) && <button type="button" tabIndex={-1} className="mt-1 w-full rounded-[6px] py-1.5 text-[13px] font-semibold text-clay hover:bg-surface-2" onClick={() => pick(today())}>Today</button>}
      </div>);
  };
  const pop = <Floating anchor={box} open={!!open} onClose={() => setOpen(null)} width={288} align={open?.align ?? 'left'}>{panel()}</Floating>;

  if (children) return <span ref={box} className="inline-flex"><button type="button" id={id} className={className} disabled={disabled} aria-label={aria['aria-label']} onClick={() => (open ? setOpen(null) : show())} onKeyDown={keys} onBlur={blur}>{children}</button>{pop}</span>;

  const narrow = /!w-|dt-select|cell-in/.test(className); // a box with its own width; otherwise it fills the line
  return (
    <span className={`${narrow ? 'inline-block' : 'block w-full'} align-middle`}>
      <span ref={box} className="relative block">
        <input id={id} {...aria} className={`${className} ${problem ? '!border-rose !shadow-[inset_0_0_0_1.5px_var(--color-rose)]' : ''}`} style={{ paddingRight: 34 }} size={11} inputMode="numeric" autoComplete="off"
          placeholder={placeholder ?? (month ? 'MM/YYYY' : 'DD/MM/YYYY')} value={text} disabled={disabled} readOnly={readOnly} autoFocus={autoFocus} aria-invalid={!!problem}
          onClick={show} onKeyDown={keys} onBlur={blur}
          onChange={(e) => {
            const t = mask(e.target.value, text, month); setText(t); setLeft(false);
            const v = typed(t, month);
            if (v && fits(v)) { setOpen((o) => o && { ...o, view: month ? 'month' : 'day', y: Number(v.slice(0, 4)), m: Number(v.slice(5, 7)) - 1 }); if (v !== value) emit(v); } else if (!t && value) emit('');
          }} />
        <button type="button" tabIndex={-1} aria-label="Open calendar" disabled={locked} className="absolute right-1 top-1/2 grid h-7 w-7 -translate-y-1/2 place-items-center rounded-[6px] text-muted hover:bg-surface-2 disabled:opacity-40"
          onMouseDown={(e) => e.preventDefault()} onClick={(e) => { e.preventDefault(); if (open) setOpen(null); else { (e.currentTarget.previousElementSibling as HTMLInputElement).focus(); show(); } }}><CalendarDays className="h-4 w-4" aria-hidden /></button>
      </span>
      {problem && <span role="alert" className="mt-1 block text-xs font-normal text-rose">{problem}</span>}
      {pop}
    </span>
  );
}

/* ---------- dropdown ---------- */
type Opt = { value: string; label: string };
const LONG = 10;
function options(children: ReactNode, out: Opt[] = []): Opt[] {
  Children.forEach(children, (c) => {
    if (!isValidElement(c)) return;
    const p = c.props as { value?: unknown; children?: ReactNode };
    if (c.type !== 'option') { options(p.children, out); return; }
    const label = Children.toArray(p.children).join('');
    out.push({ value: String(p.value ?? label), label });
  });
  return out;
}

/** A dropdown. Up to ten choices it is the browser's own; a longer list opens with a box to type and find. */
export function Select({ value, onChange, children, className = 'input', ...rest }: Omit<React.SelectHTMLAttributes<HTMLSelectElement>, 'onChange' | 'value'> & { value?: string | number; onChange: Change }) {
  const all = options(children);
  const btn = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false); const [q, setQ] = useState(''); const [at, setAt] = useState(0);
  if (all.length <= LONG) return <select className={className} value={value} onChange={onChange} {...rest}>{children}</select>;
  const hits = all.filter((o) => o.label.toLowerCase().includes(q.trim().toLowerCase()));
  const close = () => { setOpen(false); btn.current?.focus(); };
  const pick = (o?: Opt) => { if (!o) return; close(); onChange({ target: { value: o.value } }); };
  const show = () => { setQ(''); setAt(Math.max(0, all.findIndex((o) => o.value === String(value ?? '')))); setOpen(true); };
  return (
    <>
      <button ref={btn} type="button" id={rest.id} disabled={rest.disabled} aria-label={rest['aria-label']} aria-haspopup="listbox" aria-expanded={open} className={`${className} select-btn`} onClick={() => (open ? setOpen(false) : show())}
        onKeyDown={(e) => { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); show(); } }}>{all.find((o) => o.value === String(value ?? ''))?.label ?? all[0].label}</button>
      <Floating anchor={btn} open={open} onClose={() => setOpen(false)} width={Math.max(280, btn.current?.offsetWidth ?? 0)} align="left">
        <div data-over-modal className="p-1.5">
          <input autoFocus aria-label="Type to find" className="input mb-1 !py-1.5" placeholder="Type to find" value={q} onChange={(e) => { setQ(e.target.value); setAt(0); }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') { e.preventDefault(); setAt((i) => Math.min(hits.length - 1, i + 1)); }
              else if (e.key === 'ArrowUp') { e.preventDefault(); setAt((i) => Math.max(0, i - 1)); }
              else if (e.key === 'Enter') { e.preventDefault(); e.nativeEvent.stopPropagation(); pick(hits[at]); }
              else if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); e.nativeEvent.stopPropagation(); close(); }
            }} />
          <div role="listbox" className="max-h-64 overflow-y-auto">
            {hits.map((o, i) => <button key={`${o.value}:${i}`} type="button" role="option" aria-selected={o.value === String(value ?? '')} ref={i === at ? (el) => el?.scrollIntoView({ block: 'nearest' }) : undefined}
              className={`block w-full rounded-[6px] px-2.5 py-1.5 text-left text-[13.5px] ${i === at ? 'bg-clay-soft' : 'hover:bg-surface-2'} ${o.value === String(value ?? '') ? 'font-bold' : ''}`} onMouseEnter={() => setAt(i)} onClick={() => pick(o)}>{o.label}</button>)}
            {!hits.length && <div className="px-2.5 py-2 text-[13px] text-muted">Nothing matches.</div>}
          </div>
        </div>
      </Floating>
    </>
  );
}
