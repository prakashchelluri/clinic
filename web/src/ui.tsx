import { Fragment, createContext, createElement, useContext, useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate, useSearchParams } from 'react-router';
import { EmptyArt } from './art';
import { LayoutList, Calendar, Users, List, BarChart3, LogOut, Plus, Printer, Phone, Check, CircleHelp, X, Undo2, ChevronUp, Search, Pill, Sparkles, User, Clock, DoorOpen, IndianRupee, Pencil, ChevronLeft, ChevronRight, MoreHorizontal, Filter as FilterIcon, FileDown, Moon, Home, Lock, Wallet, Bell, Settings, Menu, Repeat, Link as LinkIcon, Download, Copy, MessageCircle, Inbox, Globe, Stethoscope, ConciergeBell, Syringe, TestTubes, CalendarCheck, Package, UserX, Hospital, ReceiptIndianRupee, History, KeyRound, ChevronsUpDown, type LucideIcon } from 'lucide-react';

/** The icon set: Lucide, one stroke weight everywhere. The names stay the app's own so pages did not change. */
const LUCIDE: Record<string, LucideIcon> = { queue: LayoutList, calendar: Calendar, users: Users, list: List, chart: BarChart3, logout: LogOut, plus: Plus, print: Printer, phone: Phone, check: Check, help: CircleHelp, x: X, undo: Undo2, up: ChevronUp, search: Search, pill: Pill, spark: Sparkles, user: User, clock: Clock, door: DoorOpen, rupee: IndianRupee, edit: Pencil, chevL: ChevronLeft, chevR: ChevronRight, dots: MoreHorizontal, filter: FilterIcon, export: FileDown, moon: Moon, home: Home, lock: Lock, wallet: Wallet, bell: Bell, gear: Settings, menu: Menu, repeat: Repeat, link: LinkIcon, download: Download, copy: Copy, message: MessageCircle, inbox: Inbox, globe: Globe, stetho: Stethoscope, desk: ConciergeBell, syringe: Syringe, tubes: TestTubes, booked: CalendarCheck, box: Package, userX: UserX, clinic: Hospital, bill: ReceiptIndianRupee, history: History, key: KeyRound, updown: ChevronsUpDown };

/* ---------- Icons (inline, stroke) ---------- */
const PATHS: Record<string, string> = {
  queue: 'M4 6h16M4 12h10M4 18h7',
  calendar: 'M8 3v3M16 3v3M4 9h16M6 5h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z',
  users: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75',
  list: 'M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01',
  chart: 'M3 3v18h18M7 14l4-4 4 4 5-6',
  logout: 'M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9',
  plus: 'M12 5v14M5 12h14',
  print: 'M6 9V3h12v6M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2M6 14h12v7H6z',
  phone: 'M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.6a2 2 0 0 1-.5 2.1L8.1 9.7a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.8.3 1.7.5 2.6.7a2 2 0 0 1 1.7 2z',
  check: 'M20 6 9 17l-5-5',
  help: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM9.1 9a3 3 0 0 1 5.8 1c0 2-3 2.5-3 4M12 17.5h.01',
  x: 'M18 6 6 18M6 6l12 12',
  undo: 'M3 7v6h6M3 13a9 9 0 1 0 3-7.7L3 8',
  up: 'M12 19V5M5 12l7-7 7 7',
  search: 'M21 21l-4.3-4.3M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16z',
  pill: 'M10.5 20.5 3.5 13.5a5 5 0 0 1 7-7l7 7a5 5 0 0 1-7 7zM8.5 8.5l7 7',
  spark: 'M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM19 17l.8 2.2L22 20l-2.2.8L19 23l-.8-2.2L16 20l2.2-.8z',
  user: 'M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z',
  eye: 'M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
  clock: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM12 6v6l4 2',
  door: 'M13 4h3a2 2 0 0 1 2 2v14M2 20h20M13 20V4L5 6v14M9 12h.01',
  rupee: 'M6 3h12M6 8h12M6 13h3a5 5 0 0 0 5-5V3M6 13l9 8',
  edit: 'M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z',
  chevL: 'm15 18-6-6 6-6', chevR: 'm9 18 6-6-6-6',
  dots: 'M12 5v.01M12 12v.01M12 19v.01',
  filter: 'M4 5h16l-6 7v6l-4 2v-8z',
  export: 'M12 15V4M8 8l4-4 4 4M5 14v5h14v-5',
  moon: 'M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5z',
  home: 'M3 11 12 3l9 8M5 10v10h14V10',
  lock: 'M5 11h14v10H5zM8 11V7a4 4 0 0 1 8 0v4',
  wallet: 'M20 7H4a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2zM16 3H8a2 2 0 0 0-2 2v2h12V5a2 2 0 0 0-2-2zM16 14h.01',
  bell: 'M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 0 1-3.4 0',
  gear: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-2.8 1.2V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-2.8-1.2l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0-1.2-2.8H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.2-2.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 2.8-1.2V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 2.8 1.2l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0 1.2 2.8H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1.1z',
  menu: 'M4 6h16M4 12h16M4 18h16',
  repeat: 'M17 2l4 4-4 4M3 11V9a3 3 0 0 1 3-3h15M7 22l-4-4 4-4M21 13v2a3 3 0 0 1-3 3H3',
  link: 'M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7',
  download: 'M12 4v11m0 0-4-4m4 4 4-4M5 20h14',
  copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
  message: 'M21 12a8 8 0 0 1-11.8 7L3 21l2-6.2A8 8 0 1 1 21 12z',
  inbox: 'M22 12h-6l-2 3h-4l-2-3H2M5.5 5h13L22 12v6a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-6z',
  globe: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM2 12h20M12 2a15 15 0 0 1 0 20M12 2a15 15 0 0 0 0 20',
  stetho: 'M4.8 2.3A.3.3 0 1 0 5 2H4a2 2 0 0 0-2 2v5a6 6 0 0 0 6 6 6 6 0 0 0 6-6V4a2 2 0 0 0-2-2h-1a.2.2 0 1 0 .3.3M8 15v1a6 6 0 0 0 6 6 6 6 0 0 0 6-6v-4M20 12a2 2 0 1 0 0-4 2 2 0 0 0 0 4z',
};
export function Icon({ name, className = '' }: { name: keyof typeof PATHS | string; className?: string }) {
  const cls = /(^|\s)(h|w|size)-/.test(className) ? className : `h-4 w-4 ${className}`;
  const L = LUCIDE[name as string];
  if (L) return <L className={cls} strokeWidth={1.75} absoluteStrokeWidth={false} aria-hidden />;
  // keep the default size whenever the caller only passes colour or spacing classes
  return (<svg className={/(^|\s)(h|w|size)-/.test(className) ? className : `h-4 w-4 ${className}`} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={PATHS[name] ?? ''} /></svg>);
}

/** Two-tone pictures for an empty state inside a screen (Phosphor Icons duotone, MIT licence): a soft shape under the line, both in the text colour */
const DUO: Record<string, [soft: string, line: string]> = {
  away: ['M216,128a88,88,0,1,1-88-88A88,88,0,0,1,216,128Z', 'M136,80v43.47l36.12,21.67a8,8,0,0,1-8.24,13.72l-40-24A8,8,0,0,1,120,128V80a8,8,0,0,1,16,0Zm88-24a8,8,0,0,0-8,8V82c-6.35-7.36-12.83-14.45-20.12-21.83a96,96,0,1,0-2,137.7,8,8,0,0,0-11-11.64A80,80,0,1,1,184.54,71.4C192.68,79.64,199.81,87.58,207,96H184a8,8,0,0,0,0,16h40a8,8,0,0,0,8-8V64A8,8,0,0,0,224,56Z'],
  break: ['M208,40V168H152S152,64,208,40Z', 'M72,88V40a8,8,0,0,1,16,0V88a8,8,0,0,1-16,0ZM216,40V224a8,8,0,0,1-16,0V176H152a8,8,0,0,1-8-8,268.75,268.75,0,0,1,7.22-56.88c9.78-40.49,28.32-67.63,53.63-78.47A8,8,0,0,1,216,40ZM200,53.9c-32.17,24.57-38.47,84.42-39.7,106.1H200ZM119.89,38.69a8,8,0,1,0-15.78,2.63L112,88.63a32,32,0,0,1-64,0l7.88-47.31a8,8,0,1,0-15.78-2.63l-8,48A8.17,8.17,0,0,0,32,88a48.07,48.07,0,0,0,40,47.32V224a8,8,0,0,0,16,0V135.32A48.07,48.07,0,0,0,128,88a8.17,8.17,0,0,0-.11-1.31Z'],
};
export const DuoIcon = ({ name, className = 'h-7 w-7' }: { name: string; className?: string }) => <svg className={`shrink-0 ${className}`} viewBox="0 0 256 256" fill="currentColor" aria-hidden><path d={DUO[name][0]} opacity=".2" /><path d={DUO[name][1]} /></svg>;

/* ---------- Primitives ---------- */
/** Back on a record's own header bar (a patient, a consultation): the screen you came from, else the list above it. */
export function BackButton({ to }: { to: string }) {
  const nav = useNavigate();
  return <button type="button" className="btn btn-icon shrink-0" aria-label="Back" title="Back" onClick={() => (((window.history.state as any)?.idx ?? 0) > 0 ? nav(-1) : nav(to, { viewTransition: true }))}><Icon name="chevL" className="h-5 w-5" /></button>;
}

/** Every label we show starts with a capital ("free" reads "Free"): the first word only, the rest as written. */
export const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const capFirst = (c: ReactNode): ReactNode => typeof c === 'string' ? cap(c) : Array.isArray(c) && typeof c[0] === 'string' ? createElement(Fragment, null, cap(c[0]), ...c.slice(1)) : c;

export const Chip = ({ tone = '', children, className = '' }: { tone?: '' | 'clay' | 'sage' | 'amber' | 'rose' | 'sky'; children: ReactNode; className?: string }) => (
  <span className={`chip ${tone ? `chip-${tone}` : ''} ${className}`}>{capFirst(children)}</span>
);

/** "Dr. Second Doctor" reads SD: the title is not part of the initials */
export const initials = (name: string) => name.replace(/^dr\b\.?\s*/i, '').split(/\s+/).filter((s) => /^\p{L}/u.test(s)).slice(0, 2).map((s) => s[0]?.toUpperCase()).join('');
/** A person: their photo, or a disc with their initials until one is added. */
export function Avatar({ name, photo, size = 'h-9 w-9 text-xs' }: { name: string; photo?: string | null; size?: string }) {
  if (photo) return <img src={photo} alt="" className={`${size} shrink-0 rounded-full object-cover`} style={{ boxShadow: '0 0 0 1px var(--color-line-2)' }} />;
  return <div className={`avatar ${size} shrink-0 rounded-full grid place-items-center bg-paper-2 font-bold text-ink`} style={{ boxShadow: 'var(--ring)' }}>{initials(name)}</div>;
}

/** A staff member's photo from the clinic's settings: by their calendar id, else their account's. */
export const photoOf = (cfg: any, ...ids: (string | null | undefined)[]): string | undefined => { const m = cfg?.tenant?.settings?.staffPhotos ?? {}; return ids.map((i) => (i ? m[i] : undefined)).find(Boolean); };

/** The free middle of the app's top bar. A page puts its tabs (left) and its own controls (right) there, so they cost no row of their own.
 *  Null on a record or a phone-width screen: then they show in the page, as before. */
export const TopSlotCtx = createContext<HTMLElement | null>(null);
const onWidth = (cb: () => void) => { window.addEventListener('resize', cb); return () => window.removeEventListener('resize', cb); };
/** The top bar's slot when the window is at least `from` wide, else null. */
export function useTopSlot(from = 1024) {
  const slot = useContext(TopSlotCtx);
  const wide = useSyncExternalStore(onWidth, () => window.innerWidth >= from);
  return wide ? slot : null;
}
export function InTopBar({ children, side = 'start', from }: { children: ReactNode; side?: 'start' | 'note' | 'end'; from?: number }) {
  const slot = useTopSlot(from);
  return slot ? createPortal(<div className={`top-${side}`}>{children}</div>, slot) : <>{children}</>;
}

/** The space in the top row for an open record's own header (a patient, a consultation). */
export const RecordSlotCtx = createContext<HTMLElement | null>(null);
/** A record's header: in the app's top row on a wide screen; under it, in the page, on a narrow one. */
export function RecordHead({ children }: { children: ReactNode }) {
  const slot = useContext(RecordSlotCtx);
  const wide = useSyncExternalStore(onWidth, () => window.innerWidth >= 1024);
  return slot && wide ? createPortal(<div className="rec-top">{children}</div>, slot) : <div className="rec-head">{children}</div>;
}

/** The page's name is in the top bar; its controls and the line about it join it there on a wide screen. `inline` keeps them in the page (too many for the bar). */
export function PageHeader({ title, subtitle, children, inline = false }: { title: ReactNode; subtitle?: ReactNode; children?: ReactNode; inline?: boolean }) {
  const slot = useTopSlot(1440); const h1 = <h1 className="sr-only">{title}</h1>;
  if (!subtitle && !children) return h1;
  if (slot && !inline) return <>{h1}
    {subtitle && <><InTopBar side="note" from={1440}><span title={typeof subtitle === 'string' ? subtitle : undefined}>{subtitle}</span></InTopBar><div className="hidden pb-3 text-base print:block">{subtitle}</div></>}
    {children && <InTopBar side="end" from={1440}>{children}</InTopBar>}</>;
  return (
    <div className="anim-fade-up mb-3 flex flex-wrap items-center gap-3">
      <div className="mr-auto">{h1}{subtitle && <div className="text-sm text-muted">{subtitle}</div>}</div>
      {children}
    </div>
  );
}

export function Section({ title, aside, children, className = '', delay = 0 }: { title?: ReactNode; aside?: ReactNode; children: ReactNode; className?: string; delay?: number }) {
  return (
    <section className={`card-flat anim-fade-up overflow-hidden ${className}`} style={{ animationDelay: `${delay}ms` }}>
      {title && <div className="flex items-center gap-2 min-h-12 px-4 py-2.5 border-b border-line/70"><div className="text-md font-semibold text-ink">{title}</div><div className="ml-auto flex items-center gap-2">{aside}</div></div>}
      {children}
    </section>
  );
}

export function Empty({ title, hint }: { title: string; hint?: string }) {
  return (
    <div className="anim-fade-in flex flex-col items-center justify-center text-center py-10 px-4">
      <EmptyArt />
      <div className="text-sm font-medium text-ink-2">{title}</div>{hint && <div className="text-xs text-muted mt-1 max-w-xs">{hint}</div>}
    </div>
  );
}

export const Skeleton = ({ rows = 3 }: { rows?: number }) => (
  <div className="p-4 space-y-3">{Array.from({ length: rows }).map((_, i) => <div key={i} className="skeleton h-10" style={{ width: `${92 - i * 9}%` }} />)}</div>
);

export type StatTone = '' | 'clay' | 'sage' | 'amber' | 'rose' | 'sky';
/** The app's one figure card: a tinted icon, what it is, the number, and a line under it (a small pill, then a few words).
 *  `tone` tints the icon and means something (amber: look at it, rose: act on it). `trend.tone` says good or bad, not up or down.
 *  A figure that could not be loaded shows a dash and says so, never 0. With onClick the whole card is a button. */
export function Stat({ icon, label, value, trend, sub, tone = '', state, onClick, on, delay = 0 }: {
  icon: string; label: string; value: ReactNode; trend?: { text: ReactNode; tone?: 'good' | 'bad' | 'warn' | '' }; sub?: ReactNode; tone?: StatTone;
  state?: 'loading' | 'error'; onClick?: () => void; on?: boolean; delay?: number;
}) {
  const body = <>
    <span className={`stat-ic ${tone ? `stat-${tone}` : ''}`} aria-hidden="true"><Icon name={icon} className="h-4 w-4" /></span>
    <span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2">
      <span className="block w-full text-[12.5px] font-medium leading-[17px] text-muted">{label}</span>
      <span className="stat-v block">{state === 'loading' ? <span className="skeleton inline-block h-5 w-20 align-middle" /> : state === 'error' ? '—' : value}</span>
      {state === 'error' ? <span className="block text-xs text-rose">Couldn't load</span> : (trend || sub) && <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-muted">
        {trend && <span className={`stat-pill ${trend.tone ? `stat-pill-${trend.tone}` : ''}`}>{trend.text}</span>}{sub && <span className="min-w-0">{sub}</span>}</span>}
    </span>
  </>;
  const cls = `card stat anim-fade-up ${on ? 'stat-on' : ''}`; const style = { animationDelay: `${delay}ms` };
  return onClick ? <button type="button" className={`${cls} card-hover text-left`} style={style} aria-pressed={on} onClick={onClick}>{body}</button> : <div className={cls} style={style}>{body}</div>;
}
/** The row the figure cards sit in: up to five, equal widths, two across on a phone. */
export const Stats = ({ children, className = '' }: { children: ReactNode; className?: string }) => <div className={`stats ${className}`}>{children}</div>;

/** A request failed: say so and offer Retry. Never let a failure read as "nothing here". */
export function LoadError({ what = 'this', onRetry, className = '' }: { what?: string; onRetry: () => void; className?: string }) {
  return (
    <div role="alert" className={`flex flex-wrap items-center justify-center gap-3 px-4 py-6 text-center text-sm font-medium text-ink-2 ${className}`}>
      <span>Couldn't load {what}. Check the internet and try again.</span><button type="button" className="btn btn-sm" onClick={onRetry}>Retry</button>
    </div>
  );
}

/** Keeps a long table inside the window: only its rows scroll, the page's title, figures and pager stay where they are.
 *  Measured, not a fixed calc(): what sits above a table differs per page and wraps to more lines on a small laptop.
 *  On a phone (rows are cards) and on a window too short for it, the page scrolls as usual. */
export function useFitHeight<E extends HTMLElement>() {
  const ref = useRef<E>(null);
  useLayoutEffect(() => {
    const el = ref.current; if (!el || el.closest('[role="dialog"]')) return; // a drawer or popup scrolls by itself
    const fit = () => {
      const top = el.scrollTop; el.style.maxHeight = '';
      const page = document.documentElement; let h = '';
      if (window.innerWidth >= 768 && page.scrollHeight > window.innerHeight) {
        const room = Math.floor(window.innerHeight - (page.scrollHeight - el.getBoundingClientRect().height)) - 1; // part pixels: never leave a 1 px page scroll
        if (el.offsetHeight > 260) h = `${Math.max(260, room)}px`;
      }
      el.style.maxHeight = h; el.scrollTop = top;
    };
    fit();
    // the page grew or shrank around the table (figures arrived, a filter row wrapped, the window changed)
    let raf = 0; const later = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(fit); };
    const ro = new ResizeObserver(later); ro.observe(document.body); if (el.firstElementChild) ro.observe(el.firstElementChild);
    window.addEventListener('resize', later);
    return () => { cancelAnimationFrame(raf); ro.disconnect(); window.removeEventListener('resize', later); };
  });
  return ref;
}
/** Wraps a plain `<table className="table">` that can get long: fixed header, rows scroll. Lists people search or page through use DataTable. */
export function TableScroll({ label, children, className = '' }: { label: string; children: ReactNode; className?: string }) {
  const ref = useFitHeight<HTMLDivElement>();
  return <div ref={ref} className={`fit-scroll ${className}`} tabIndex={0} role="region" aria-label={label}>{children}</div>;
}
/** The app's search box, for a list that keeps its own text. A page's main list uses PageSearchBox (the text lives in the address). */
export function SearchInput({ value, onChange, placeholder, className = '', autoFocus, onKeyDown, inputRef }: { value: string; onChange: (v: string) => void; placeholder: string; className?: string; autoFocus?: boolean; onKeyDown?: (e: React.KeyboardEvent<HTMLInputElement>) => void; inputRef?: RefObject<HTMLInputElement | null> }) {
  return (
    <label className={`toppill !font-medium ${className}`}>
      <Icon name="search" className="h-4 w-4 shrink-0 text-muted" />
      <input ref={inputRef} type="text" role="searchbox" autoFocus={autoFocus} aria-label={placeholder} className="min-w-0 flex-1 bg-transparent text-ink outline-none placeholder:text-muted" placeholder={placeholder} value={value} onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Escape' && value) { e.stopPropagation(); onChange(''); return; } onKeyDown?.(e); }} />
      {value && <button type="button" className="text-muted hover:text-ink" aria-label="Clear the search" onClick={() => onChange('')}><Icon name="x" className="h-3.5 w-3.5" /></button>}
    </label>
  );
}

/** Segmented control with one dark pill that glides to the chosen option. */
export function Segmented<T extends string>({ options, value, onChange, size, disabled }: { options: { value: T; label: string; count?: number; tone?: 'rose'; hint?: string }[]; value: T; onChange: (v: T) => void; size?: 'sm'; disabled?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; width: number; top: number; height: number } | null>(null);
  useLayoutEffect(() => {
    const measure = () => { const el = box.current?.querySelector<HTMLElement>('button.on'); if (el) setPos({ left: el.offsetLeft, width: el.offsetWidth, top: el.offsetTop, height: el.offsetHeight }); };
    // A ResizeObserver also catches the box reflowing when its header wraps, which a window resize misses.
    const ro = typeof ResizeObserver !== 'undefined' && box.current ? new ResizeObserver(measure) : null;
    if (ro && box.current) { ro.observe(box.current); box.current.querySelectorAll('button').forEach((b) => ro.observe(b)); }
    measure(); window.addEventListener('resize', measure); document.fonts?.ready.then(measure);
    return () => { window.removeEventListener('resize', measure); ro?.disconnect(); };
  }, [value, options.length, options.map((o) => o.count).join(',')]);
  return (
    <div className={`seg ${size === 'sm' ? 'seg-sm' : ''}`} ref={box}>
      {pos && <span className="seg-pill" style={{ left: pos.left, width: pos.width, top: pos.top, height: pos.height, bottom: 'auto' }} />}
      {options.map((o) => (
        <button key={o.value} type="button" title={o.hint} disabled={disabled} onClick={() => onChange(o.value)} className={value === o.value ? 'on' : ''} style={o.tone === 'rose' && value !== o.value ? { color: 'var(--color-rose)' } : undefined}>
          {o.label}{o.count !== undefined && <span className="ml-1.5 opacity-60 font-medium">{o.count}</span>}
        </button>
      ))}
    </div>
  );
}

/** Number that counts up on first show and flashes when it changes. */
export function Num({ value, format = (n: number) => String(n) }: { value: number; format?: (n: number) => string }) {
  const [shown, setShown] = useState(0);
  const [flash, setFlash] = useState(0);
  const prev = useRef<number | null>(null);
  useEffect(() => {
    const from = prev.current === null ? 0 : prev.current; const first = prev.current === null;
    prev.current = value;
    if (!first) setFlash((f) => f + 1);
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches || from === value) { setShown(value); return; }
    let raf = 0; const t0 = performance.now(); const dur = first ? 700 : 450;
    const tick = (t: number) => { const p = Math.min(1, (t - t0) / dur); const e = 1 - Math.pow(1 - p, 3); setShown(Math.round(from + (value - from) * e)); if (p < 1) raf = requestAnimationFrame(tick); };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value]);
  return <span key={flash} className={flash ? 'is-flash' : ''}>{format(shown)}</span>;
}

/** A panel that floats above everything, anchored under a button. Used by the ⋯ menu and filters, so rows never cover it. */
export function Floating({ anchor, open, onClose, children, width, align = 'right' }: { anchor: RefObject<HTMLElement | null>; open: boolean; onClose: () => void; children: ReactNode; width?: number; align?: 'left' | 'right' }) {
  const panel = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top?: number; bottom?: number; right: number; left: number; maxH: number } | null>(null);
  useLayoutEffect(() => {
    if (!open) { setPos(null); return; }
    const r = anchor.current?.getBoundingClientRect(); if (!r) return;
    // below the button when there is room, above it when the button sits near the foot of the screen; never taller than the room it has
    const below = window.innerHeight - r.bottom - 16, above = r.top - 16; const flip = below < 300 && above > below;
    setPos({ ...(flip ? { bottom: window.innerHeight - r.top + 8 } : { top: r.bottom + 8 }), right: Math.max(8, window.innerWidth - r.right), left: Math.max(8, Math.min(r.left, window.innerWidth - 240)), maxH: Math.max(160, flip ? above : below) });
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => { const t = e.target as Node; if (!panel.current?.contains(t) && !anchor.current?.contains(t)) onClose(); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    const away = (e: Event) => { if (!panel.current?.contains(e.target as Node)) onClose(); };
    document.addEventListener('mousedown', down); document.addEventListener('keydown', key); window.addEventListener('resize', onClose); window.addEventListener('scroll', away, true);
    return () => { document.removeEventListener('mousedown', down); document.removeEventListener('keydown', key); window.removeEventListener('resize', onClose); window.removeEventListener('scroll', away, true); };
  }, [open]);
  if (!open || !pos) return null;
  const w = width ? Math.min(width, window.innerWidth - 16) : undefined;
  // a wide panel on a right-hand button slides left only as far as it must to stay on screen
  const right = w ? Math.max(8, Math.min(pos.right, window.innerWidth - 8 - w)) : pos.right;
  return createPortal(<div ref={panel} className="pop anim-menu" style={{ position: 'fixed', top: pos.top, bottom: pos.bottom, ...(align === 'left' ? { left: pos.left, right: 'auto' } : { right, left: 'auto' }), zIndex: 70, width: w, maxHeight: pos.maxH, overflowY: 'auto' }}>{children}</div>, document.body);
}

/** The ⋯ menu: secondary actions live here so a row shows one clear button. */
export type MenuItem = { label: string; onClick?: () => void; href?: string; danger?: boolean; hidden?: boolean };
/* ---------- one search box per screen: the header's ---------- */
/** A page tells the header what its box searches; the text lives in the address as ?q=, so Back and a shared link keep it. */
export const PageSearchCtx = createContext<(placeholder: string | null) => void>(() => {});
export function usePageSearch(placeholder: string, on = true): [string, (v: string) => void] {
  const announce = useContext(PageSearchCtx);
  const [sp, setSp] = useSearchParams();
  useEffect(() => { if (!on) return; announce(placeholder); return () => announce(null); }, [placeholder, on]);
  const set = (v: string) => setSp((p) => { const n = new URLSearchParams(p); if (v) n.set('q', v); else n.delete('q'); return n; }, { replace: true });
  return [on ? sp.get('q') ?? '' : '', set];
}
/** The header's box when the page has a list of its own. */
export function PageSearchBox({ placeholder, className = '' }: { placeholder: string; className?: string }) {
  const [sp, setSp] = useSearchParams(); const q = sp.get('q') ?? '';
  const set = (v: string) => setSp((p) => { const n = new URLSearchParams(p); if (v) n.set('q', v); else n.delete('q'); return n; }, { replace: true });
  return (
    <label className={`toppill !font-medium ${className}`}>
      <Icon name="search" className="h-4 w-4 shrink-0 text-muted" />
      <input type="text" role="searchbox" aria-label={placeholder} className="min-w-0 flex-1 bg-transparent text-ink outline-none placeholder:text-muted" placeholder={placeholder} value={q} onChange={(e) => set(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') set(''); }} />
      {q && <button type="button" className="text-muted hover:text-ink" aria-label="Clear the search" onClick={() => set('')}><Icon name="x" className="h-3.5 w-3.5" /></button>}
    </label>
  );
}
/** New in the header opens a page's own add form by sending ?add=…; the page opens it and clears the word. */
export function useAddFromNew(open: (what: string) => void) {
  const [sp, setSp] = useSearchParams();
  useEffect(() => { const w = sp.get('add'); if (!w) return; open(w); setSp((p) => { const n = new URLSearchParams(p); n.delete('add'); return n; }, { replace: true }); }, [sp]);
}

/** Light ↔ dark that spreads as a circle from the button pressed; plain switch where the browser cannot or motion is reduced. */
export function revealTheme(e: React.MouseEvent, next: 'light' | 'dark', toggle: () => void) {
  const d = document as any; const root = document.documentElement;
  if (!d.startViewTransition || window.matchMedia('(prefers-reduced-motion: reduce)').matches) { toggle(); return; }
  root.style.setProperty('--vt-x', `${e.clientX}px`); root.style.setProperty('--vt-y', `${e.clientY}px`);
  root.classList.add('theme-flip');
  const t = d.startViewTransition(() => { root.dataset.theme = next; toggle(); });
  t.finished.finally(() => root.classList.remove('theme-flip'));
}

/** Sub-sections of a page: text with a green underline. Pills are kept for the page's own sections. */
export function Tabs<T extends string>({ value, onChange, options, className = '', top = false }: { /** the page's own sections: they sit in the app's top bar when there is room */ top?: boolean; value: T; onChange: (v: T) => void; options: { value: T; label: string; count?: number; hint?: string }[]; className?: string }) {
  // one green line that travels to the chosen tab, the same motion as the pills and the front desk stages
  const slot = useTopSlot(); const up = top && !!slot;
  const box = useRef<HTMLDivElement>(null); const [mark, setMark] = useState<{ left: number; width: number; top: number } | null>(null);
  useLayoutEffect(() => {
    const measure = () => { const el = box.current?.querySelector<HTMLElement>('button.on'); setMark(el ? { left: el.offsetLeft, width: el.offsetWidth, top: el.offsetTop + el.offsetHeight - 2.5 } : null); };
    // counts arrive after the first paint and widen a tab: watch the buttons, as the pills do
    const ro = typeof ResizeObserver !== 'undefined' && box.current ? new ResizeObserver(measure) : null;
    if (ro && box.current) { ro.observe(box.current); box.current.querySelectorAll('button').forEach((b) => ro.observe(b)); }
    measure(); window.addEventListener('resize', measure); document.fonts?.ready.then(measure);
    return () => { window.removeEventListener('resize', measure); ro?.disconnect(); };
  }, [value, up, options.length, options.map((o) => o.count).join(',')]);
  const bar = (
    <div role="tablist" ref={box} className={`tabs has-mark relative ${className}`}>{mark && <span aria-hidden="true" className="tabs-mark" style={{ left: mark.left, width: mark.width, top: mark.top }} />}{options.map((o) => <button key={o.value} type="button" role="tab" aria-selected={value === o.value} title={o.hint} className={value === o.value ? 'on' : ''} onClick={() => onChange(o.value)}>
      {o.label}{o.count ? <span className="tab-count">{o.count}</span> : null}</button>)}</div>
  );
  return up ? <InTopBar>{bar}</InTopBar> : bar;
}

/** A choice that narrows a list (dates, a kind, a status): one quiet button naming the current choice; the others drop down. */
export function Filter<T extends string>({ value, onChange, options, label, icon = 'filter' }: { value: T; onChange: (v: T) => void; options: { value: T; label: string; count?: number | string }[]; label?: string; icon?: string }) {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const cur = options.find((o) => o.value === value) ?? options[0];
  return (
    <>
      <button ref={btn} type="button" className={`filter-btn ${value !== options[0].value ? 'on' : ''}`} aria-haspopup="menu" aria-expanded={open} aria-label={`${label ?? 'Show'}: ${cur.label}`} onClick={() => setOpen(!open)}>
        <Icon name={icon} className="h-3.5 w-3.5 opacity-70" />{label && <span className="font-medium opacity-70">{label}</span>}<span>{cur.label}</span><Icon name="chevR" className={`h-3.5 w-3.5 opacity-60 transition-transform ${open ? '-rotate-90' : 'rotate-90'}`} />
      </button>
      <Floating anchor={btn} open={open} onClose={() => setOpen(false)} align="left">
        <div role="menu" className="menu-list">{options.map((o) => <button key={o.value} type="button" role="menuitemradio" aria-checked={o.value === value} onClick={() => { setOpen(false); onChange(o.value); }}>
          <span className="flex-1">{o.label}</span>{o.count != null && <span className="text-xs font-medium text-muted">{o.count}</span>}<Icon name="check" className={`h-4 w-4 text-clay ${o.value === value ? '' : 'invisible'}`} /></button>)}</div>
      </Floating>
    </>
  );
}

/** The ⋯ menu; with `text`, a labelled dropdown button instead (a row's one action control). */
export function MoreMenu({ items, label = 'More', text }: { items: MenuItem[]; label?: string; text?: string }) {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const shown = items.filter((i) => !i.hidden);
  if (!shown.length) return null;
  return (
    <>
      {text ? <button ref={btn} type="button" className="btn btn-sm whitespace-nowrap" aria-label={label} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>{text}<Icon name="chevR" className="h-3.5 w-3.5 rotate-90" /></button>
        : <button ref={btn} type="button" className="btn btn-icon" aria-label={label} aria-expanded={open} onClick={() => setOpen(!open)}><Icon name="dots" className="h-5 w-5" /></button>}
      <Floating anchor={btn} open={open} onClose={() => setOpen(false)}>
        <div role="menu" className="menu-list">{shown.map((i) => i.href
          ? <a key={i.label} href={i.href} role="menuitem" className={i.danger ? 'danger' : ''} onClick={() => setOpen(false)}>{i.label}</a>
          : <button key={i.label} type="button" role="menuitem" className={i.danger ? 'danger' : ''} onClick={() => { setOpen(false); i.onClick?.(); }}>{i.label}</button>)}</div>
      </Floating>
    </>
  );
}

/* ---------- Dialogs: one standard ----------
 * Header and footer stay put, only the middle scrolls (put the buttons in a `modal-foot` row and they never leave the screen).
 * Sizes by content, a bottom sheet on phones, focus kept inside, Esc closes, the page behind does not scroll.
 * Rendered into document.body: an ancestor with an entrance animation would otherwise become the "screen" for position:fixed. */
const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]):not([type=hidden]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';
let scrollLocks = 0;
/** Locks page scroll while an overlay is open. Counted, so stacked overlays unlock only when the last one closes. */
export function useScrollLock(active = true) {
  useEffect(() => {
    if (!active) return;
    const el = document.documentElement;
    if (scrollLocks++ === 0) { const bar = window.innerWidth - el.clientWidth; el.style.overflow = 'hidden'; if (bar > 0) el.style.paddingRight = `${bar}px`; }
    return () => { if (--scrollLocks === 0) { el.style.overflow = ''; el.style.paddingRight = ''; } };
  }, [active]);
}
/** Keep Tab inside a panel. Returns true when it handled the key. */
function trapTab(panel: HTMLElement, e: KeyboardEvent) {
  const els = [...panel.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((x) => x.offsetParent !== null);
  if (!els.length) { e.preventDefault(); return true; }
  const a = els[0], z = els[els.length - 1], cur = document.activeElement;
  if (e.shiftKey && (cur === a || cur === panel || !panel.contains(cur))) { e.preventDefault(); z.focus(); return true; }
  if (!e.shiftKey && (cur === z || !panel.contains(cur))) { e.preventDefault(); a.focus(); return true; }
  return false;
}
/** The cursor starts on the first field of a form (not on touch screens, where it would open the keyboard). A field that arrives
 *  late (the form was still loading) takes it over, until the person types or clicks. A field that asked for focus itself keeps it. */
export function useFirstField(panel: React.RefObject<HTMLElement | null>, active = true) {
  useEffect(() => {
    const p = panel.current;
    if (!active || !p || matchMedia('(pointer: coarse)').matches) return;
    const pick = () => p.querySelector<HTMLElement>('[data-autofocus]') ?? [...p.querySelectorAll<HTMLElement>('input:not([type=checkbox]):not([type=radio]):not([type=hidden]):not([type=file]):not([disabled]):not([readonly]),textarea:not([disabled]):not([readonly]),select:not([disabled])')].find((x) => x.offsetParent !== null);
    let mine: Element | null = null; // the field this hook put the cursor in
    const go = () => {
      const cur = document.activeElement;
      if (cur && cur !== document.body && cur !== p && cur !== mine) return;
      const el = pick();
      if (el && el !== cur) { mine = el; el.focus({ preventScroll: true }); }
    };
    go();
    const seen = new MutationObserver(go);
    const events = ['keydown', 'pointerdown', 'input'];
    const stop = () => { seen.disconnect(); events.forEach((e) => p.removeEventListener(e, stop)); };
    seen.observe(p, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled'] });
    events.forEach((e) => p.addEventListener(e, stop));
    return stop;
  }, [active]);
}
/** A dialog takes the cursor (first field, else itself) and gives it back when it closes. */
function useDialogFocus(panel: React.RefObject<HTMLDivElement | null>, active = true) {
  useEffect(() => {
    if (!active || !panel.current) return;
    const p = panel.current; const prev = document.activeElement as HTMLElement | null;
    if (!p.contains(document.activeElement)) p.focus({ preventScroll: true });
    return () => { if (prev && document.contains(prev)) prev.focus({ preventScroll: true }); };
  }, [active]);
  useFirstField(panel, active);
}
const SIZE: Record<string, string> = { 'max-w-sm': 'sm:max-w-[440px]', 'max-w-md': 'sm:max-w-[440px]', 'max-w-lg': 'sm:max-w-[560px]', 'max-w-xl': 'sm:max-w-[560px]', 'max-w-2xl': 'sm:max-w-[720px]', 'max-w-3xl': 'sm:max-w-[760px]', 'max-w-4xl': 'sm:max-w-[900px]', 'max-w-5xl': 'sm:max-w-[1040px]', 'max-w-6xl': 'sm:max-w-[1160px]' };

/** Three drawer widths: narrow (details, short forms), wide (forms with lists or tables), full (a results table across dates). */
const DRAWER: Record<string, number> = { 'max-w-sm': 480, 'max-w-md': 480, 'max-w-lg': 480, 'max-w-xl': 720, 'max-w-2xl': 720, 'max-w-3xl': 720, 'max-w-4xl': 720, 'max-w-5xl': 960, 'max-w-6xl': 960 };
/** The drawer this one was opened from: a drawer opened inside a drawer takes its width and shows Back instead of ×. */
const DrawerParent = createContext<{ width: number } | null>(null);
/** Drawers opened from the page itself. One at a time: a new one replaces the open one (asking first when it has typing in it). */
const rootDrawers = new Set<{ replace: () => Promise<boolean> }>();
/** The side drawer: the same dialog docked on the right, the page behind still in view. For opening one thing from a list,
 *  a calendar or the Rx pad. A popup (Modal) is for a short step to finish or cancel, or something that needs the full width. */
export const Drawer = (p: Omit<Parameters<typeof Modal>[0], 'side'>) => <Modal {...p} side />;

/** A dialog. A click on the dim area does nothing (a stray click must not lose a form); Esc and × close it.
 *  With `dirty`, Esc and × first ask "Discard changes?". */
export function Modal({ title, subtitle, onClose, children, width = 'max-w-2xl', submitOnEnter = false, dirty = false, side = false, from = 'right' }: { /** a drawer that slides in from the left (the pad's summary drawers) */ from?: 'left' | 'right'; title: ReactNode; subtitle?: ReactNode; onClose: () => void; children: ReactNode; width?: string; submitOnEnter?: boolean; dirty?: boolean; side?: boolean }) {
  const panel = useRef<HTMLDivElement>(null); const close = useRef(onClose); close.current = onClose; const id = useId();
  const isDirty = useRef(dirty); isDirty.current = dirty;
  const tryClose = useRef(async () => {
    if (isDirty.current && !(await ask({ title: 'Discard changes?', body: 'What you typed in this window will be lost.', confirmLabel: 'Discard', tone: 'danger' }))) return;
    close.current();
  }).current;
  useScrollLock(!side); useDialogFocus(panel);
  const parent = useContext(DrawerParent);
  const child = side && from === 'right' && !!parent; // opened from inside a drawer: on top of it, same width, Back returns to it
  const w = child ? parent!.width : DRAWER[width] ?? 720;
  const typed = useRef(false); // something typed or picked in this drawer: another drawer replacing it asks first
  useEffect(() => {
    if (!side || from !== 'right' || parent) return;
    const me = { replace: async () => { if ((isDirty.current || typed.current) && !(await ask({ title: 'Discard changes?', body: 'What you typed in the open drawer will be lost.', confirmLabel: 'Discard', tone: 'danger' }))) return false; close.current(); return true; } };
    const open = [...rootDrawers]; rootDrawers.add(me);
    // the drawer already open gives way; one kept for its typing keeps its place and this one closes
    void (async () => { for (const o of open) if (rootDrawers.has(o) && !(await o.replace())) { close.current(); return; } })();
    return () => { rootDrawers.delete(me); };
  }, []);
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      const p = panel.current; if (!p) return;
      const backs = document.querySelectorAll('.modal-back'); if (backs[backs.length - 1] !== p.parentElement || document.querySelector('[data-over-modal]')) return; // only the top one answers keys (a full-screen layer such as the canvas board sits above every modal)
      if (e.key === 'Escape') { if (!pending) tryClose(); }
      else if (e.key === 'Tab' && !side) trapTab(p, e); // a drawer leaves the page behind usable
      else if (e.key === 'Enter' && submitOnEnter && e.target instanceof HTMLInputElement && !['button', 'checkbox', 'radio', 'submit'].includes(e.target.type)) {
        const go = p.querySelector<HTMLButtonElement>('.modal-foot .btn-primary:not(:disabled),.modal-foot .btn-accent:not(:disabled)'); if (go) { e.preventDefault(); go.click(); }
      }
    };
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k);
  }, [submitOnEnter]);
  return createPortal(
    <div className={`modal-back ${side ? 'is-drawer' : ''} ${side && from === 'left' ? 'from-left' : ''}`} role="dialog" aria-modal={!side} aria-labelledby={id}>
      <div ref={panel} tabIndex={-1} onInput={side ? () => { typed.current = true; } : undefined} className={`modal-panel ${side ? '' : SIZE[width] ?? 'sm:max-w-[720px]'}`} style={side ? { width: w } : undefined}>
        <span className="modal-grab" aria-hidden />
        <div className="modal-head">{child && <button className="btn btn-ghost btn-icon -ml-2 shrink-0" onClick={tryClose} aria-label="Back"><Icon name="chevL" /></button>}<div className="mr-auto min-w-0"><h2 id={id} className="text-2xl font-semibold leading-tight">{title}</h2>{subtitle && <div className="text-sm text-muted mt-1">{subtitle}</div>}</div>{!child && <button className="btn btn-ghost btn-icon shrink-0" onClick={tryClose} aria-label="Close"><Icon name="x" /></button>}</div>
        <div className="modal-body"><DrawerParent.Provider value={side ? { width: w } : parent}>{children}</DrawerParent.Provider></div>
      </div>
    </div>,
    document.body,
  );
}

/* ---------- Confirm and short questions, in the app's own style (replaces the browser's confirm / prompt / alert) ---------- */
type AskOpts = { title: string; body?: ReactNode; confirmLabel?: string; /** a third answer between Cancel and the confirm: resolves { value: 'alt' } */ altLabel?: string; tone?: 'default' | 'danger'; field?: { label: string; placeholder?: string; required?: boolean; minLength?: number; initial?: string; maxLength?: number } };
type Pending = AskOpts & { resolve: (v: { value: string } | null) => void };
let pending: Pending | null = null; const askSubs = new Set<() => void>();
const setPending = (p: Pending | null) => { pending = p; askSubs.forEach((s) => s()); };
/** Resolves { value } when confirmed (value is the typed text when there is a field), null when cancelled. */
export const ask = (o: AskOpts) => new Promise<{ value: string } | null>((resolve) => { pending?.resolve(null); setPending({ ...o, resolve }); });

export function DialogHost() {
  const p = useSyncExternalStore((cb) => { askSubs.add(cb); return () => askSubs.delete(cb); }, () => pending);
  const panel = useRef<HTMLDivElement>(null); const [val, setVal] = useState(''); const id = useId();
  useEffect(() => setVal(p?.field?.initial ?? ''), [p]);
  useScrollLock(!!p); useDialogFocus(panel, !!p);
  const done = (v: { value: string } | null) => { if (!p) return; p.resolve(v); setPending(null); };
  const bad = !!p?.field?.required && val.trim().length < (p.field.minLength ?? 1);
  useEffect(() => {
    if (!p) return;
    // Capture phase: this dialog sits on top, so Esc must not also close whatever is underneath.
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopImmediatePropagation(); e.preventDefault(); p.resolve(null); setPending(null); }
      else if (e.key === 'Tab' && panel.current) trapTab(panel.current, e);
    };
    window.addEventListener('keydown', k, true); return () => window.removeEventListener('keydown', k, true);
  }, [p]);
  if (!p) return null;
  const danger = p.tone === 'danger';
  return createPortal(
    <div className="modal-back" style={{ zIndex: 60 }} role="alertdialog" aria-modal="true" aria-labelledby={id} onClick={() => done(null)}>
      <div ref={panel} tabIndex={-1} className="modal-panel sm:max-w-[420px]" onClick={(e) => e.stopPropagation()}>
        <span className="modal-grab" aria-hidden />
        <div className="modal-body !pt-6">
          <h2 id={id} className="text-lg font-semibold leading-snug">{p.title}</h2>
          {p.body && <div className="mt-2 text-sm leading-snug text-ink-2">{p.body}</div>}
          {p.field && <div className="mt-4"><label className="label" htmlFor={id + 'f'}>{p.field.label}{p.field.required ? '' : ' (optional)'}</label>
            <input id={id + 'f'} data-autofocus className="input" maxLength={p.field.maxLength ?? 200} placeholder={p.field.placeholder} value={val} onChange={(e) => setVal(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !bad) done({ value: val.trim() }); }} /></div>}
          <div className="modal-foot">
            {/* a danger confirm starts on Cancel, so a stray Enter never deletes */}
            <button data-autofocus={danger && !p.field ? '' : undefined} className="btn" onClick={() => done(null)}>Cancel</button>
            {p.altLabel && <button className="btn" onClick={() => done({ value: 'alt' })}>{p.altLabel}</button>}
            <button data-autofocus={p.field || danger ? undefined : ''} className={danger ? 'btn !bg-rose-soft !text-rose' : 'btn btn-primary'} disabled={bad} onClick={() => done({ value: val.trim() })}>{p.confirmLabel ?? 'OK'}</button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/* ---------- Toasts (module store, no provider needed) ---------- */
type ToastAction = { label: string; run?: () => void; onClick?: () => void };
type Toast = { id: number; msg: string; tone: 'ok' | 'err' | 'info'; action?: { label: string; run: () => void } };
let toasts: Toast[] = []; const subs = new Set<() => void>(); let nextId = 1;
const notify = () => subs.forEach((s) => s());
/** A short message; with an action (e.g. Undo) it stays longer so there is time to press it. Errors stay longer too.
 *  The action can be passed as `{ label, run }` or as `{ action: { label, onClick } }`. */
export function toast(msg: string, tone: Toast['tone'] = 'ok', opt?: ToastAction | { action: ToastAction }) {
  const a = opt && 'action' in opt ? opt.action : opt;
  const fn = a?.run ?? a?.onClick;
  const action = a && fn ? { label: a.label, run: fn } : undefined;
  const id = nextId++; toasts = [...toasts, { id, msg, tone, action }]; notify();
  setTimeout(() => dismiss(id), action ? 7000 : tone === 'err' ? 8000 : 3200);
}
const dismiss = (id: number) => { toasts = toasts.filter((t) => t.id !== id); notify(); };
export function ToastHost() {
  const list = useSyncExternalStore((cb) => { subs.add(cb); return () => subs.delete(cb); }, () => toasts);
  return (
    <>
    <DialogHost />
    <div role="status" aria-live="polite" className="fixed bottom-6 left-1/2 z-50 flex -translate-x-1/2 flex-col items-center gap-2 pointer-events-none">
      {list.map((t) => (
        <div key={t.id} role={t.tone === 'err' ? 'alert' : undefined} className="pointer-events-auto flex items-center gap-2.5 rounded-full bg-[#141C18] py-2.5 pl-4 pr-2.5 text-sm font-semibold text-[#F2F6F3] shadow-[0_18px_40px_-18px_rgba(16,22,40,.7)]" style={{ animation: 'toast-in 0.5s var(--spring) backwards' }}>
          <Icon name={t.tone === 'err' ? 'x' : 'check'} className={`h-3.5 w-3.5 ${t.tone === 'err' ? 'text-[#FCA5A5]' : 'text-[#86EFAC]'}`} />{t.msg}
          {t.action && <button className="-my-1 ml-1 rounded-full bg-white/12 px-3 py-1 text-xs font-semibold hover:bg-white/20" onClick={() => { dismiss(t.id); t.action!.run(); }}>{t.action.label}</button>}
        </div>
      ))}
    </div>
    </>
  );
}

/** ₹1,250, or ₹1,250.50 when there are paise: never rounded away. */
export const money = (paise: number) => { const d = paise % 100 ? 2 : 0; return '₹' + (paise / 100).toLocaleString('en-IN', { minimumFractionDigits: d, maximumFractionDigits: d }); };
/** "10 Nov", or "10 Nov 2025" when it is not this year, so an old record never reads as this year's. */
export const fmtDate = (d: string) => {
  const x = new Date(d.length === 10 ? d + 'T00:00:00' : d);
  return x.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', ...(x.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}) });
};
/** The app's one time format: 12-hour "10:30 am" in clinic time. Takes an ISO time stamp or a plain "14:30". */
export const fmtTime = (t: string) => {
  if (!t) return '';
  const m =/^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(t);
  if (m) { const h = Number(m[1]); return `${h % 12 || 12}:${m[2]} ${h < 12 ? 'am' : 'pm'}`; }
  return new Date(t).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' }).replace(/\s?([AaPp])\.?[Mm]\.?/, (_, a: string) => ` ${a.toLowerCase()}m`);
};
/** The full slot a procedure holds: "6:00–6:45 pm · 45 min"; 60 min is "1 hour", longer is "1 h 15 min". */
export const slotText = (start: string, end: string) => {
  const [sh, sm] = start.split(':').map(Number), [eh, em] = end.split(':').map(Number);
  const m = eh * 60 + em - (sh * 60 + sm);
  const dur = m < 60 ? `${m} min` : m % 60 === 0 ? `${m / 60} ${m === 60 ? 'hour' : 'hours'}` : `${Math.floor(m / 60)} h ${m % 60} min`;
  return `${fmtTime(start)}–${fmtTime(end)} · ${dur}`;
};
/** "14 Dec, 2:00 pm" from an ISO time stamp, in clinic time. */
export const fmtWhen = (iso: string) => `${new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' })}, ${fmtTime(iso)}`;

/** Rupee amount input: only digits and one decimal point, at most 2 decimals and 7 whole digits. Letters and symbols never get in, even when pasted. */
export function cleanMoney(raw: string) {
  let v = raw.replace(/[^\d.]/g, ''); const dot = v.indexOf('.');
  if (dot >= 0) v = v.slice(0, dot + 1) + v.slice(dot + 1).replace(/\./g, '').slice(0, 2);
  const [w, f] = v.split('.'); const whole = w.slice(0, 7).replace(/^0+(?=\d)/, '');
  return f === undefined ? whole : `${whole || '0'}.${f}`;
}
export const toPaise = (s: string) => Math.round(Number(s || 0) * 100);
// never above ₹10,00,000: the most the server takes in one go
export function MoneyInput({ value, onChange, className = '', placeholder = '0', id, autoFocus, label }: { value: string; onChange: (v: string) => void; className?: string; placeholder?: string; id?: string; autoFocus?: boolean; label?: string }) {
  return (
    <div className={`relative ${className}`}>
      <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-muted pointer-events-none">₹</span>
      <input id={id} autoFocus={autoFocus} className="input !pl-8" inputMode="decimal" autoComplete="off" placeholder={placeholder} value={value} onChange={(e) => { const v = cleanMoney(e.target.value); onChange(Number(v) > 1000000 ? "1000000" : v); }} aria-label={label ?? 'Amount in rupees'} />
    </div>
  );
}

/** Is the browser online? Follows the online/offline events. */
export function useOnline() {
  return useSyncExternalStore((cb) => { window.addEventListener('online', cb); window.addEventListener('offline', cb); return () => { window.removeEventListener('online', cb); window.removeEventListener('offline', cb); }; }, () => navigator.onLine, () => true);
}

export function NoAccess({ what }: { what?: string }) {
  return <div className="card anim-fade-in max-w-lg mx-auto mt-10"><Empty title="You don't have access to this page" hint={`${what ? what + ' is' : 'It is'} not part of your role. If you need it, ask the clinic owner to change your role in Settings.`} /></div>;
}
export function NotFound() {
  return <div className="card anim-fade-in max-w-lg mx-auto mt-10"><Empty title="That page doesn't exist" hint="Use the menu above to find what you need." /></div>;
}

/** Drop-in for a number box: only digits (and one point when decimal) get in, even when pasted, and the value is capped at max. */
export function NumInput({ max = 9999, decimal = false, onChange, ...rest }: Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type' | 'max'> & { max?: number; decimal?: boolean }) {
  return <input {...rest} type="text" inputMode={decimal ? 'decimal' : 'numeric'} autoComplete="off" onChange={(e) => {
    let v = e.target.value.replace(decimal ? /[^\d.]/g : /\D/g, ''); if (decimal) v = v.replace(/(\..*)\./g, '$1');
    v = v.slice(0, String(max).length + (decimal ? 3 : 0)); if (v !== '' && v !== '.' && Number(v) > max) v = String(max);
    e.target.value = v; onChange?.(e);
  }} />;
}
