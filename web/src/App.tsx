import { Component, Suspense, useEffect, useId, useState, type ReactNode } from 'react';
import { Link, Navigate, Outlet, useLocation, useNavigate, useSearchParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { useMe, useConfig, post, get, patch, qc, ApiError, clearOfflineCache } from './api';
import { useOffline } from './offline';
import { Avatar, photoOf, Icon, Modal, NoAccess, ToastHost, useScrollLock, useOnline, PageSearchCtx, TopSlotCtx, RecordSlotCtx, Skeleton, revealTheme } from './ui';
import { PaidHost } from './paid';
import { CommandPalette, createActions, type Action } from './palette';
import { ScheduleProcedure } from './pages/Worklist';
import { NewBooking } from './pages/Booking';
import { settingsTopic } from './settingsTabs';
import { useLive } from './live';
import { reportProblem } from './clientErrors';
import { refreshBookings } from './apptDrawer';
import { PrintHost } from './printPreview';
import { FirstPassword } from './firstPassword';
import { ViewerHost } from './viewer';
import { PhotoUpload } from './pictureUpload';
import { ChangePasswordHost, openChangePassword } from './changePassword';
import { ChevronDown, PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { SideArt, TopArt } from './art';

export function can(perms: string[] | undefined, needed: string) {
  return !!perms?.some((p) => p === '*' || p === needed || (p.endsWith('.*') && needed.startsWith(p.slice(0, -1))));
}

export type NavItem = { to: string; label: string; icon: string; show: (c: (p: string) => boolean) => boolean };
/** A count beside a menu item; warn = something there still needs doing today (amber). */
type Badge = { n: number; warn?: boolean; hint: string };
type Badges = Record<string, Badge | undefined>;
export const NAV: NavItem[] = [
  // one home for doctors, the junior doctor and the desk: the calendar and what needs you (it replaced Today, Front desk and Appointments)
  { to: '/dashboard', label: 'Calendar', icon: 'calendar', show: (c) => c('encounter.complete') || c('visit.write') || c('encounter.intake') },
  { to: '/patients', label: 'Patients', icon: 'users', show: (c) => c('patient.read') },
  { to: '/worklist', label: 'Procedures', icon: 'syringe', show: (c) => c('worklist.read') },
  { to: '/calls', label: 'Follow-ups', icon: 'phone', show: (c) => c('worklist.read') },
  { to: '/whatsapp', label: 'WhatsApp', icon: 'message', show: (c) => c('appointment.write') || c('message.broadcast') },
  { to: '/tests', label: 'Test reports', icon: 'tubes', show: (c) => c('worklist.read') || c('encounter.complete') },
  { to: '/pharmacy', label: 'Pharmacy', icon: 'pill', show: (c) => c('pharmacy.read') },
  { to: '/inventory', label: 'Inventory', icon: 'box', show: (c) => c('stock.read') },
  { to: '/clinic', label: 'Clinic', icon: 'clinic', show: (c) => c('finance.read') },
  { to: '/billing', label: 'Billing', icon: 'bill', show: (c) => c('fees.invoices') && (c('payment.record') || c('finance.read')) },
  { to: '/accounts', label: 'Accounts', icon: 'wallet', show: (c) => c('finance.read') },
  { to: '/reports', label: 'Reports', icon: 'chart', show: (c) => c('report.read') || c('report.daily') || c('finance.read') },
  { to: '/expenses', label: 'Expenses', icon: 'wallet', show: (c) => c('expense.read') && !c('finance.read') }, // the owner has them in Accounts › Spending
  { to: '/settings', label: 'Settings', icon: 'gear', show: (c) => c('config.write') || c('appointment.write') }, // the desk gets Doctors' hours only
  { to: '/audit', label: 'Audit log', icon: 'history', show: (c) => c('user.write') },
  { to: '/platform', label: 'Clinics', icon: 'clinic', show: (c) => c('platform.read') },
];

/** Where each role lands: the page that answers their first question of the day. An owner who sees patients lands on Today. */
export function homeFor(c: (p: string) => boolean, platform = false) {
  if (platform) return '/platform';
  if (c('encounter.complete') || c('visit.write') || c('encounter.intake')) return '/dashboard';
  if (c('worklist.write')) return '/worklist';
  if (c('expense.read')) return '/expenses';
  if (c('pharmacy.read')) return '/pharmacy';
  return '/patients';
}

export function Home() {
  const me = useMe();
  if (me.isLoading) return null;
  const c = (p: string) => can(me.data?.perms, p);
  return <Navigate to={homeFor(c, me.data?.tenantKind === 'platform')} replace />;
}

/** Light or dark for this person, kept on this device. The print sheet and the waiting-room TV ignore it. */
export function useTheme() {
  const [theme, setTheme] = useState<'light' | 'dark'>(() => { try { return (localStorage.getItem('theme') as 'light' | 'dark') || 'light'; } catch { return 'light'; } });
  useEffect(() => { document.documentElement.dataset.theme = theme; try { localStorage.setItem('theme', theme); } catch { /* private mode */ } }, [theme]);
  return [theme, () => setTheme((t) => (t === 'light' ? 'dark' : 'light'))] as const;
}

/** Role names as people say them; a custom role shows its own name from Settings. */
const ROLE_LABEL: Record<string, string> = { owner: 'Owner', admin: 'Admin', doctor: 'Doctor', assistant: 'Junior doctor', receptionist: 'Reception', coordinator: 'Coordinator', pharmacist: 'Pharmacy' };
const roleLabel = (r: string) => ROLE_LABEL[r] ?? r.replace(/_/g, ' ');

/** Group headings in the side menu, before the first page of each group. */
const GROUP: Record<string, string> = { '/worklist': 'Care', '/pharmacy': 'Stock', '/clinic': 'Business', '/settings': 'Admin' };

// tables, lists and calendars fill wide screens; forms, settings, help and records keep the readable width
const WIDE = /^\/(dashboard|patients|worklist|calls|tests|pharmacy|inventory|clinic|billing|accounts|reports|expenses|audit|platform)\/?$/;

/** This page's main action, named for what it does; its other creates under ▾. On the icons-only menu it is one + (a list when there are several). */
function CreateButton({ acts, slim = false, className }: { acts: Action[]; slim?: boolean; className: string }) {
  const nav = useNavigate();
  const [open, setOpen] = useState(false);
  if (!acts.length) return null;
  const go = (a: Action) => { setOpen(false); nav(a.to, { viewTransition: true }); };
  const listed = slim ? acts : acts.slice(1);
  return (
    <div className={`create ${className}`}>
      <button type="button" onClick={() => (slim && acts.length > 1 ? setOpen((o) => !o) : go(acts[0]))} aria-expanded={slim && acts.length > 1 ? open : undefined} aria-label={slim ? (acts.length > 1 ? 'Create' : acts[0].label) : undefined} title={slim && acts.length > 1 ? acts.map((a) => a.label).join(', ') : acts[0].hint || acts[0].label} className="create-main">
        <Icon name="plus" className="h-4 w-4 shrink-0" />{!slim && <><span className="truncate">{acts[0].label}</span>{acts[0].fkey && <span className="kbd">{acts[0].fkey}</span>}</>}
      </button>
      {!slim && acts.length > 1 && <button type="button" onClick={() => setOpen((o) => !o)} aria-label="More to create on this page" aria-expanded={open} className="create-more"><ChevronDown className="h-4 w-4" /></button>}
      {open && listed.length > 0 && <><div className="fixed inset-0 z-30" onClick={() => setOpen(false)} />
        <div className="menu anim-menu create-menu" role="menu">{listed.map((x) => <button type="button" key={x.key} role="menuitem" onClick={() => go(x)}><Icon name={x.icon} className="h-4 w-4" />{x.label}{x.fkey && <span className="kbd ml-auto">{x.fkey}</span>}</button>)}</div></>}
    </div>
  );
}

/** The Cubott logo and the clinic's name: over the menu on a desktop, on top of the menu drawer on a phone. */
const Brand = ({ clinic, className = '', onClick }: { clinic: string; className?: string; onClick?: () => void }) => (
  <Link to="/" onClick={onClick} className={`brand ${className}`} title={clinic} aria-label={`${clinic} · home`}>
    <img src="/cubott.png" alt="" /><span className="brand-text"><b>{clinic}</b>{clinic !== 'Cubott OPD' && <small>Cubott OPD</small>}</span>
  </Link>
);

/** The side menu: navy, curving up under the logo. This page's action on top, then every allowed page by name with plain counts.
 *  The same menu on desktop (fixed) and on phones (the drawer). */
function Sidebar({ items, active, clinic, acts, badges = {}, onNavigate, slim = false, onCollapse }: { /** shrink the menu to icons, or open it again */ onCollapse?: () => void; items: NavItem[]; active: NavItem | null; clinic: string; acts: Action[]; badges?: Badges; /** set in the phone drawer: closes it */ onNavigate?: () => void; slim?: boolean }) {
  const link = (n: NavItem) => (
    <Link key={n.to} to={n.to} viewTransition onClick={onNavigate} aria-current={active?.to === n.to ? 'page' : undefined} title={slim ? n.label : undefined} className={`nav-item ${active?.to === n.to ? 'active' : ''}`}>
      <Icon name={n.icon} className="h-[17px] w-[17px] shrink-0" /><span className="flex-1 truncate">{n.label}</span>
      {badges[n.to] && <span className={`nav-badge ${badges[n.to]!.warn ? 'warn' : ''}`} title={badges[n.to]!.hint}><span className="sr-only">{badges[n.to]!.hint}: </span>{badges[n.to]!.n > 99 ? '99+' : badges[n.to]!.n}</span>}
    </Link>
  );
  return (
    <div className={`side-dark ${slim ? 'side-slim' : ''} ${onNavigate ? 'side-drawer' : ''}`}>
      {!slim && <SideArt />}
      {onNavigate ? <Brand clinic={clinic} onClick={onNavigate} /> : <CreateButton acts={acts} slim={slim} className="create-side" />}
      <nav className="side-nav no-scrollbar" aria-label="Sections">
        {items.map((n, i) => <span key={n.to} className="contents">{i > 0 && GROUP[n.to] && <span className="side-group" aria-hidden="true">{GROUP[n.to]}</span>}{link(n)}</span>)}
      </nav>
      {onCollapse && <button type="button" onClick={onCollapse} className="nav-item side-fold" aria-label={slim ? 'Expand menu' : 'Collapse menu'} title={slim ? 'Expand menu' : undefined}>{slim ? <PanelLeftOpen className="h-[17px] w-[17px] shrink-0" /> : <PanelLeftClose className="h-[17px] w-[17px] shrink-0" />}<span className="flex-1 text-left">Collapse menu</span></button>}
    </div>
  );
}

/** One broken page shows a message and keeps the menu, instead of blanking the whole app. Moving to another page clears it. */
class PageError extends Component<{ children: ReactNode }, { err: boolean }> {
  state = { err: false };
  static getDerivedStateFromError() { return { err: true }; }
  componentDidCatch(e: any) { console.error(e); reportProblem('crash', String(e?.message ?? e), { stack: e?.stack }); }
  render() {
    if (!this.state.err) return this.props.children;
    return <div className="card mx-auto mt-10 max-w-md space-y-3 text-center" role="alert"><div className="font-semibold">Something went wrong on this page.</div><div className="text-sm text-muted">Nothing you saved is lost. Reload, or open another page from the menu.</div><button className="btn btn-primary" onClick={() => location.reload()}>Reload</button></div>;
  }
}

export function App() {
  const me = useMe(); const cfg = useConfig(); const nav = useNavigate(); const loc = useLocation();
  const [palette, setPalette] = useState(false);
  const [myPhoto, setMyPhoto] = useState(false);
  const [drawer, setDrawer] = useState(false);
  useScrollLock(drawer);
  const [params, setParams] = useSearchParams();
  const closeBook = () => { const p = new URLSearchParams(params); if (p.get('rec')) p.delete('day'); /* a follow-up's date, not the Calendar's own day */ ['book', 'patient', 'pname', 'rec', 'doc'].forEach((k) => p.delete(k)); setParams(p, { replace: true }); };
  const perms: string[] = me.data?.perms ?? [];
  const c = (p: string) => can(perms, p);
  const platform = me.data?.tenantKind === 'platform';
  const items = NAV.filter((n) => (n.to === '/platform' ? platform : !platform) && n.show(c));
  const fit = false; // every page scrolls; the desk's check-in panel sticks on its own
  // A page you cannot use is not shown, and typing its address gets a clear "no access" instead of an empty screen.
  const sub = loc.pathname.split('/')[1] ?? '';
  const pageRule = NAV.find((n) => n.to === '/' + sub) ?? (sub === 'encounter' ? { to: '', label: 'The consultation page', icon: '', show: (x: (p: string) => boolean) => x('encounter.intake') } : null);
  const blocked = !!pageRule && (platform ? pageRule.to !== '/platform' : pageRule.to === '/platform' || !pageRule.show(c));
  const active = items.find((n) => loc.pathname === n.to || loc.pathname.startsWith(n.to + '/')) ?? null;
  const [topSlot, setTopSlot] = useState<HTMLElement | null>(null); // where a page puts its tabs and controls
  const [recSlot, setRecSlot] = useState<HTMLElement | null>(null); // where a record (a patient, a consultation) puts its own header
  const [, setPageSearch] = useState<string | null>(null); // a hook: before the early returns below. What this page's list is searched by, when it has one
  const [theme, toggleTheme] = useTheme();
  // the menu as icons only, kept on this computer; an open record slims it anyway
  // with no choice saved yet, a tablet-width screen starts with icons only so the page gets the room
  const [collapsed, setCollapsed] = useState(() => { try { const v = localStorage.getItem('side.collapsed'); return v === null ? window.innerWidth < 1280 : v === '1'; } catch { return false; } });
  const toggleSide = () => { const n = !collapsed; setCollapsed(n); try { localStorage.setItem('side.collapsed', n ? '1' : '0'); } catch { /* storage blocked */ } };
  useLive(!!me.data && !me.data.mustChangePassword && !platform);
  const online = useOnline(); const offlineAt = useOffline();
  // menu badges (a hook: above the early returns), under the Calls list's own key so logging a call refreshes them too
  const counts = useQuery({ queryKey: ['followups', 'menu'], queryFn: () => get('/followups/menu-counts'), enabled: c('worklist.read') && !platform, refetchInterval: 30000 });
  // tests the desk cannot bill, for whoever can price them
  const unpriced = useQuery<{ needs: unknown[] }>({ queryKey: ['admin-lab-tests'], queryFn: () => get('/admin/lab-tests'), enabled: c('config.write') && !platform, refetchInterval: 60000 }).data?.needs.length;

  useEffect(() => {
    const k = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setPalette((o) => !o); } };
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k);
  }, []);
  useEffect(() => setDrawer(false), [loc.pathname]);
  // Sign out when idle (owner's setting) on shared computers. A doctor in a consultation is left alone; anything unsaved is saved first.
  const idleMin: number = me.data?.privacy?.idleMinutes ?? 0;
  const inConsult = loc.pathname.startsWith('/encounter') && c('encounter.complete');
  // an open record (a patient, a consultation): its own header sits in the top row, and the menu slims to icons
  const record = /^\/(patients|encounter)\/[^/]+/.test(loc.pathname);
  useEffect(() => {
    if (!idleMin || inConsult) return;
    let last = Date.now();
    const bump = () => { last = Date.now(); };
    const evs = ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const;
    evs.forEach((e) => window.addEventListener(e, bump, { passive: true }));
    const t = setInterval(async () => {
      if (Date.now() - last < idleMin * 60_000) return;
      clearInterval(t); window.dispatchEvent(new Event('app:save-now'));
      await new Promise((r) => setTimeout(r, 800));
      await post('/auth/logout').catch(() => {}); qc.clear(); clearOfflineCache(); location.href = `/login?idle=${idleMin}`;
    }, 15_000);
    return () => { clearInterval(t); evs.forEach((e) => window.removeEventListener(e, bump)); };
  }, [idleMin, inConsult]);

  if (me.isLoading) return <div className="min-h-dvh grid place-items-center text-muted text-sm anim-fade-in">Opening clinic…</div>;
  if (!me.data) {
    // Signed out (401) goes to sign-in; outside the clinic's internet the api already moved to the sign-in notice.
    // Anything else is a dropped connection: say so and keep trying, never throw the person out.
    const e = me.error;
    if (e instanceof ApiError && (e.status === 401 || e.body?.code === 'IP_NOT_ALLOWED')) { if (e.status === 401 && location.pathname !== '/login') location.href = '/login'; return null; }
    return (
      <div className="min-h-dvh grid place-items-center p-6 text-center anim-fade-in" role="alert">
        <div className="space-y-3"><div className="text-md font-semibold">Can't reach the clinic server. Retrying…</div><div className="text-sm text-muted">{online ? 'The app tries again every few seconds.' : 'No internet on this computer. Check the Wi-Fi or cable.'}</div>
          <button className="btn btn-primary" disabled={me.isFetching} onClick={() => me.refetch()}>{me.isFetching ? 'Trying…' : 'Retry'}</button></div>
      </div>
    );
  }
  if (me.data.mustChangePassword) return <FirstPassword name={me.data.name} />;
  const signOut = async () => { window.dispatchEvent(new Event('app:save-now')); await new Promise((r) => setTimeout(r, 300)); await post('/auth/logout').catch(() => {}); qc.clear(); clearOfflineCache(); nav('/login'); };
  const clinic = cfg.data?.tenant.name ?? 'Cubott OPD';
  const topic = loc.pathname === '/settings' ? settingsTopic(new URLSearchParams(loc.search).get('tab')) : loc.pathname.startsWith('/settings/procedures/') && loc.pathname.endsWith('/form') ? 'Procedure form' : null;
  // Back: the screen you came from; opened from a link or a fresh tab, the page above this one
  const seg = loc.pathname.split('/').filter(Boolean);
  const parent = topic ? '/settings' : seg[0] === 'patients' && seg[1] ? '/patients' : seg[0] === 'encounter' ? '/dashboard' : seg[0] === 'help' ? '/' : null;
  const goBack = () => (((window.history.state as any)?.idx ?? 0) > 0 ? nav(-1) : nav(parent ?? '/', { viewTransition: true }));
  const roles: string[] = me.data.roles ?? [me.data.role];
  const mc = counts.data;
  const badges: Badges = mc ? {
    '/settings': unpriced ? { n: unpriced, warn: true, hint: `${unpriced} lab test${unpriced === 1 ? '' : 's'} the desk cannot bill` } : undefined,
    '/calls': mc.calls ? { n: mc.calls, hint: `${mc.calls} to call today` } : undefined,
    '/whatsapp': mc.chats ? { n: mc.chats, warn: true, hint: `${mc.chats} WhatsApp chat${mc.chats === 1 ? '' : 's'} waiting for a reply` } : undefined,
    // sessions still to send for the doctor's approval come first (amber): that is the desk's to-do; otherwise today's sessions
    '/worklist': mc.toSend?.n ? { n: mc.toSend.n, warn: true, hint: `${mc.toSend.n} session${mc.toSend.n === 1 ? '' : 's'} not sent for doctor approval` }
      : mc.sittings ? { n: mc.sittings, warn: mc.unconfirmed > 0, hint: mc.unconfirmed ? `${mc.sittings} session${mc.sittings === 1 ? '' : 's'} today, ${mc.unconfirmed} not confirmed` : `${mc.sittings} session${mc.sittings === 1 ? '' : 's'} today` } : undefined,
  } : {};
  const acts = platform || blocked ? [] : createActions(c, loc.pathname + loc.search);
  const side = { items, active, clinic, acts, badges };
  // Settings has its own left menu: the main menu slims to icons there, so the settings get the room
  const onSettings = loc.pathname.startsWith('/settings');
  const slimSide = record || onSettings || collapsed;

  return (
    <div className={fit ? 'min-h-dvh md:h-dvh md:overflow-hidden' : 'min-h-dvh'}>
      <a href="#main" className="skip-link no-print" onClick={(e) => { e.preventDefault(); document.getElementById('main')?.focus(); }}>Skip to the page</a>
      <div className="app-orbs no-print" aria-hidden="true"><i /><i /><i /></div>
      {/* one top row across the whole screen: the logo over the menu, the page's name with its tabs and controls (or the open record's own
          header), then find a patient, light or dark, and you (help is in that menu). A page's search lives with its own table, not up here. */}
      <header className={`app-top no-print ${slimSide ? 'is-slim' : ''}`}>
        <TopArt />
        <button type="button" className="btn btn-ghost btn-icon ml-2 shrink-0 md:!hidden" aria-label="Open menu" onClick={() => setDrawer(true)}><Icon name="menu" /></button>
        <Brand clinic={clinic} className="app-brand" />
        <div className="app-bar">
          {parent && !record && <button type="button" className="btn btn-ghost btn-icon !h-9 !w-9 shrink-0" aria-label="Back" title="Back" onClick={goBack}><Icon name="chevL" className="h-5 w-5" /></button>}
          <nav aria-label="Breadcrumb" className={`app-title ${record ? 'is-record' : ''}`}>{topic ? <><button type="button" className="truncate hover:text-ink" onClick={() => nav('/settings')}>Settings</button><Icon name="chevR" className="h-4 w-4 shrink-0" /><span className="truncate text-ink">{topic}</span></> : <span className="truncate text-ink">{active?.label ?? (loc.pathname.startsWith('/encounter') ? 'Consultation' : loc.pathname.startsWith('/help') ? 'Help' : loc.pathname.startsWith('/procedure-sessions/') ? 'Procedure session' : 'Home')}</span>}</nav>
          {record ? <div ref={setRecSlot} className="rec-slot" /> : <div ref={setTopSlot} className="top-slot" />}
          <CreateButton acts={acts} className="create-top md:!hidden" />
          <div className="app-tools">
            {!platform && c('patient.read') && <button type="button" className="app-ic" onClick={() => setPalette(true)} aria-label="Find a patient" title="Find a patient (Ctrl K)"><Icon name="search" className="h-[18px] w-[18px]" /></button>}
            <button type="button" className="app-ic max-sm:!hidden" onClick={(e) => revealTheme(e, theme === 'dark' ? 'light' : 'dark', toggleTheme)} aria-label={theme === 'dark' ? 'Switch to light' : 'Switch to dark'} title={theme === 'dark' ? 'Light' : 'Dark'}><Icon name={theme === 'dark' ? 'spark' : 'moon'} className="h-[18px] w-[18px]" /></button>
            <button type="button" className="app-me" popoverTarget="me-menu" aria-label={`${me.data.name}: help, photo, password and sign out`} title={me.data.name}>
              <span className="app-me-text"><b>{me.data.name}</b><small>{roles.map(roleLabel).join(' · ')}</small></span>
              <Avatar name={me.data.name} photo={photoOf(cfg.data, me.data.practitionerId, me.data.userId)} size="h-9 w-9 text-xs" />
            </button>
          </div>
        </div>
        {/* a native popover: Esc and a click outside close it */}
        <div id="me-menu" popover="auto" className="menu me-menu" onClick={(e) => e.currentTarget.hidePopover()}>
          <div className="px-2.5 pb-1.5 pt-2"><div className="text-sm font-semibold">{me.data.name}</div><div className="text-xs text-muted">{roles.map(roleLabel).join(' · ')}</div></div>
          <Link to={`/help?from=${encodeURIComponent(loc.pathname.split('/')[1] ?? '')}`}><Icon name="help" className="h-4 w-4" />Help</Link>
          {!platform && <button type="button" onClick={() => setMyPhoto(true)}><Icon name="user" className="h-4 w-4" />Change my photo</button>}
          <button type="button" onClick={openChangePassword}><Icon name="key" className="h-4 w-4" />Change my password</button>
          <button type="button" onClick={signOut}><Icon name="logout" className="h-4 w-4" />Sign out</button>
        </div>
      </header>
      <aside className={`app-side no-print ${slimSide ? 'is-slim' : ''}`} aria-label="Main">
        <Sidebar {...side} slim={slimSide} onCollapse={record || onSettings ? undefined : toggleSide} />
      </aside>
      {drawer && (
        <div className="no-print fixed inset-0 z-40 md:hidden anim-fade-in" style={{ background: 'rgba(12,37,80,.4)' }} onClick={() => setDrawer(false)}>
          <aside className="h-full w-[264px] max-w-[85vw] anim-slide-in" style={{ boxShadow: 'var(--shadow-lift)' }} onClick={(e) => e.stopPropagation()} aria-label="Main"><Sidebar {...side} onNavigate={() => setDrawer(false)} /></aside>
        </div>
      )}

      <div className={`${slimSide ? 'md:pl-[76px]' : 'md:pl-[232px]'} ${fit ? 'md:flex md:h-full md:flex-col' : ''}`}>
        {offlineAt !== null && <div role="status" className="no-print sticky top-[var(--top-h)] z-20 bg-amber-soft px-4 py-1.5 text-center text-sm font-semibold text-amber md:px-6">Offline{offlineAt ? ` · showing what was loaded at ${offlineAt}` : ''}. Nothing you change is saved until the internet is back.</div>}

        <div className={`mx-auto w-full px-4 py-4 md:px-6 md:pb-4 md:pt-2 ${loc.pathname.startsWith('/encounter') || WIDE.test(loc.pathname) ? 'max-w-none' : 'max-w-[1520px]'} ${fit ? 'md:flex md:min-h-0 md:flex-1 md:flex-col' : 'pb-16 md:pb-4'}`}>
          <main id="main" tabIndex={-1} key={loc.pathname.split('/')[1]} className={`page ${fit ? 'md:flex-1 md:min-h-0 md:flex md:flex-col' : ''}`}>{blocked ? <NoAccess what={pageRule?.label} /> : <TopSlotCtx.Provider value={topSlot}><RecordSlotCtx.Provider value={recSlot}><PageSearchCtx.Provider value={setPageSearch}><PageError key={loc.pathname}><Suspense fallback={<Skeleton rows={6} />}><Outlet context={{ me: me.data, perms, cfg: cfg.data }} /></Suspense></PageError></PageSearchCtx.Provider></RecordSlotCtx.Provider></TopSlotCtx.Provider>}</main>
        </div>
      </div>
      <PrintHost />
      <ViewerHost />
      <ChangePasswordHost />
      {myPhoto && <Modal title="Change my photo" onClose={() => setMyPhoto(false)} width="max-w-sm"><PhotoUpload id="me" name={me.data.name} url={photoOf(cfg.data, me.data.practitionerId, me.data.userId)} /></Modal>}
      {params.get('sched') === '1' && c('worklist.write') && cfg.data && <ScheduleProcedure cfg={cfg.data} onClose={() => { const p = new URLSearchParams(params); p.delete('sched'); setParams(p, { replace: true }); }} />}
      {params.get('book') === '1' && c('appointment.write') && cfg.data && <NewBooking cfg={cfg.data} me={me.data} initialPatient={params.get('patient') ? { id: params.get('patient')!, name: params.get('pname') ?? 'this patient' } : undefined} initialDay={params.get('day') ?? undefined} initialDoc={params.get('doc') ?? undefined} onClose={closeBook} onDone={() => { refreshBookings(); const rec = params.get('rec'); if (rec) patch(`/worklist/${rec}`, { status: 'scheduled' }).then(() => qc.invalidateQueries({ queryKey: ['worklist'] }), () => {}); closeBook(); }} />}
      <CommandPalette open={palette} onClose={() => setPalette(false)} can={c} />
      <ToastHost />
      <PaidHost />
    </div>
  );
}
