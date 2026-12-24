import { useRef, useState } from 'react';
import { DateInput } from './controls';
import { today } from './api';
import { DuoIcon, Floating, Icon, Segmented } from './ui';
import { spanLabel } from './calFree';
import { addDay, longDay } from './procBlocks';
import './frontdesk.css';

/* What the Calendar and Procedures share, so a day, a week, a break and an absent doctor look the same on both. */

/** The Monday of a day's week. */
export const mondayOf = (d: string) => addDay(d, -((new Date(d + 'T00:00:00Z').getUTCDay() + 6) % 7));
const fmt = (d: string, o: Intl.DateTimeFormatOptions) => new Date(d + 'T00:00:00Z').toLocaleDateString('en-IN', { ...o, timeZone: 'UTC' });
/** "16–21 Nov 2026": Monday to Saturday, or to Sunday when the clinic works it that week. */
export const rangeText = (mon: string, n = 6) => { const last = addDay(mon, n - 1);
  return mon.slice(5, 7) === last.slice(5, 7) ? `${Number(mon.slice(8))}–${fmt(last, { day: 'numeric', month: 'short', year: 'numeric' })}` : `${fmt(mon, { day: 'numeric', month: 'short' })} – ${fmt(last, { day: 'numeric', month: 'short', year: 'numeric' })}`; };

/** The month in the week picker: one row per week, Monday first; a row picks that week. */
function MiniCal({ mon, onPick }: { mon: string; onPick: (m: string) => void }) {
  const [ym, setYm] = useState(mon.slice(0, 7));
  const first = `${ym}-01`; const t = today();
  const weeks: string[] = []; for (let m = mondayOf(first); m.slice(0, 7) <= ym; m = addDay(m, 7)) weeks.push(m);
  const shift = (n: number) => { const d = new Date(first + 'T00:00:00Z'); d.setUTCMonth(d.getUTCMonth() + n); setYm(d.toISOString().slice(0, 7)); };
  return (
    <div className="pw-cal">
      <div className="mb-2 flex items-center gap-1.5"><b className="flex-1 pl-1 text-base">{fmt(first, { month: 'long', year: 'numeric' })}</b>
        <button type="button" className="btn btn-icon !h-8 !w-8" aria-label="Previous month" onClick={() => shift(-1)}><Icon name="chevL" className="h-4 w-4" /></button>
        <button type="button" className="btn btn-icon !h-8 !w-8" aria-label="Next month" onClick={() => shift(1)}><Icon name="chevR" className="h-4 w-4" /></button></div>
      <div className="row head" aria-hidden="true">{['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'].map((d) => <span key={d}>{d}</span>)}</div>
      {weeks.map((w) => (
        <button key={w} type="button" className={`row ${w === mon ? 'on' : ''}`} aria-label={`Week of ${fmt(w, { day: 'numeric', month: 'long' })}`} onClick={() => onPick(w)}>
          {Array.from({ length: 7 }, (_, i) => addDay(w, i)).map((d) => <span key={d} className={d === t ? 'today' : d.slice(0, 7) !== ym ? 'out' : ''}>{Number(d.slice(8))}</span>)}
        </button>))}
    </div>
  );
}

/** Back, the date (opens a picker), forward, Day / Week, and Today (greyed when you are there). Nothing here changes size or comes and goes, so the bar never moves under the pointer. `day` is any day of the week in Week; a step or a pick keeps its weekday. */
export function DateBar({ day, week, nDays = 6, onDay, onWeek, count, hint }: { day: string; week: boolean; /** 7 when Sunday is worked */ nDays?: number; onDay: (d: string) => void; onWeek: (week: boolean) => void; /** a number on Week, e.g. sessions not sent */ count?: number; hint?: string }) {
  const [open, setOpen] = useState(false); const btn = useRef<HTMLButtonElement>(null);
  const t = today(); const mon = mondayOf(day); const step = week ? 7 : 1; const now = week ? mon === mondayOf(t) : day === t;
  return (<>
    <span className="fd-step">{/* one piece: the arrows never part from the date */}
    <button type="button" className="btn btn-icon !h-8 !w-8" aria-label={week ? 'Previous week' : 'Previous day'} onClick={() => onDay(addDay(day, -step))}><Icon name="chevL" className="h-4 w-4" /></button>
    {week ? <>
      <button ref={btn} type="button" className="fd-sch-date" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)}>{rangeText(mon, nDays)}</button>
      <Floating anchor={btn} open={open} onClose={() => setOpen(false)} width={292} align="left"><MiniCal mon={mon} onPick={(m) => { onDay(addDay(m, (new Date(day + 'T00:00:00Z').getUTCDay() + 6) % 7)); setOpen(false); }} /></Floating>
    </> : <DateInput className="fd-sch-date" aria-label="Pick a day" value={day} onChange={(e) => e.target.value && onDay(e.target.value)}>{longDay(day)}</DateInput>}
    <button type="button" className="btn btn-icon !h-8 !w-8" aria-label={week ? 'Next week' : 'Next day'} onClick={() => onDay(addDay(day, step))}><Icon name="chevR" className="h-4 w-4" /></button>
    </span>
    <Segmented<'day' | 'week'> size="sm" value={week ? 'week' : 'day'} onChange={(m) => onWeek(m === 'week')} options={[{ value: 'day', label: 'Day' }, { value: 'week', label: 'Week', count: count || undefined, hint }]} />
    <button type="button" className="btn btn-sm" disabled={now} title={now ? (week ? 'You are on this week' : 'You are on today') : week ? 'Back to this week' : 'Back to today'} onClick={() => onDay(t)}>Today</button>
  </>);
}

/** A day's name over its column: "Mon 28", today filled; a tap opens the day. One line always, so every week's heading is the same height. */
export const DayHead = ({ day, onOpen, note }: { day: string; onOpen: () => void; note?: string }) => <button type="button" className="fd-dname" title={note || 'Open this day'} onClick={onOpen}>
  <b>{fmt(day, { weekday: 'short', day: 'numeric' })}</b>{day === today() && <span className="sr-only"> Today</span>}{note && <small className="fd-hcount">{note}</small>}</button>;

/** Hours nobody works between two working stretches, in minutes. */
export const BreakBand = ({ from, to, ...p }: { from: number; to: number } & React.HTMLAttributes<HTMLDivElement>) => <div {...p} className={`fd-break ${p.className ?? ''}`}><DuoIcon name="break" className="h-[22px] w-[22px]" />Break · {spanLabel(from, to)}</div>;
/** What an hour or a stretch with no doctor says; inside a .fd-away cell. */
export const AwayNote = ({ sub }: { sub?: string }) => <div><DuoIcon name="away" className="" /><p><b>Unavailable</b>{sub && <small>{sub}</small>}</p></div>;
