import { Select } from '../controls';
import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useNavigate, useOutletContext } from 'react-router';
import { get, api, qc, errText, post } from '../api';
import { fmtWhen, fmtTime, Drawer, Chip, Icon, LoadError, PageSearchBox, Segmented, Skeleton, Tabs, toast, Filter, usePageSearch, ask, money } from '../ui';
import { DataTable, Stale, type Col } from '../table';
import { AppProblems } from '../appProblems';

const ROLE_NAMES: Record<string, string> = { owner: 'Owner', admin: 'Admin', doctor: 'Doctor', receptionist: 'Reception', assistant: 'Junior doctor', coordinator: 'Coordinator', pharmacist: 'Pharmacy' };
const when = fmtWhen;
const IP_RE = /^(\d{1,3}\.){3}\d{1,3}$|^[0-9a-f:]{2,39}$/i;
/** Same rule as the server: one address, or an IPv4 range from–to. */
const v4 = (ip: string) => { const p = ip.trim().replace(/^::ffff:/, '').split('.').map(Number); return p.length === 4 && p.every((n) => Number.isInteger(n) && n >= 0 && n <= 255) ? ((p[0] * 256 + p[1]) * 256 + p[2]) * 256 + p[3] : null; };
const covers = (ip: string, list: { from: string; to?: string | null }[]) => list.some((x) => { if (!x.to) return x.from.trim() === ip.trim(); const n = v4(ip), lo = v4(x.from), hi = v4(x.to); return n !== null && lo !== null && hi !== null && n >= Math.min(lo, hi) && n <= Math.max(lo, hi); });

/** Settings → Privacy & access (owner only): work only from the clinic, sign out when idle, phone numbers, lists of patients. */
export function PrivacyTab() {
  const nav = useNavigate();
  const q = useQuery({ queryKey: ['security'], queryFn: () => get('/security') });
  const save = useMutation({ mutationFn: (s: any) => api('PUT', '/security', s), onSuccess: () => { qc.invalidateQueries({ queryKey: ['security'] }); qc.invalidateQueries({ queryKey: ['me'] }); toast('Saved'); }, onError: (e) => toast(errText(e), 'err') });
  const [adding, setAdding] = useState<null | { label: string; from: string; to: string; range: boolean }>(null);
  if (q.isError && !q.data) return <div className="card"><LoadError what="the privacy settings" onRetry={() => q.refetch()} /></div>;
  if (!q.data) return <Skeleton rows={6} />;
  const d = q.data; const s = d.security;
  const put = (patch: any) => save.mutate({ ...s, ...patch, ipLock: { ...s.ipLock, ...(patch.ipLock ?? {}) } });
  const toggle = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  const allow = (label: string, from: string, to?: string) => put({ ipLock: { allowed: [...s.ipLock.allowed, { label, from, to: to || null }] } });
  const addBad = adding && (!adding.label.trim() || !IP_RE.test(adding.from.trim()) || (adding.range && !/^(\d{1,3}\.){3}\d{1,3}$/.test(adding.to.trim())));
  // Turning the lock on is asked first, and never done while this computer is outside the list; removing this computer's address while it is on is refused.
  const setLock = async () => {
    if (s.ipLock.enabled) return put({ ipLock: { enabled: false } });
    if (!d.myIpAllowed) {
      // the server asks the same: from a computer not on the list, the owner must say it is not a clinic computer
      if (await ask({ title: 'This computer is not on the list', body: `This computer (${d.myIp}) is not one of the clinic's addresses. If staff use it, add it first, or they are stopped at once. Turn it on only if you are away from the clinic.`, confirmLabel: 'I am away, turn it on', tone: 'danger' })) save.mutate({ ...s, away: true, ipLock: { ...s.ipLock, enabled: true } });
      return;
    }
    if (await ask({ title: 'Work only from the clinic?', body: `From now on staff can sign in and use the app only from the addresses in the list (${s.ipLock.allowed.length}). Staff working from home or a phone network are stopped until you allow them. The owner and admins can still work from anywhere.`, confirmLabel: 'Turn it on' })) put({ ipLock: { enabled: true } });
  };
  const removeAddress = async (i: number) => {
    const left = s.ipLock.allowed.filter((_: any, j: number) => j !== i); const a = s.ipLock.allowed[i];
    if (s.ipLock.enabled && covers(d.myIp, s.ipLock.allowed) && !covers(d.myIp, left)) return toast(`"${a.label}" is this computer's address. Turn off "Work only from the clinic" first, or add another address that covers this computer.`, 'err');
    if (s.ipLock.enabled && !(await ask({ title: `Remove "${a.label}"?`, body: 'Staff on this connection are stopped at their next click.', confirmLabel: 'Remove' }))) return;
    put({ ipLock: { allowed: left } });
  };
  const staff = d.users.filter((u: any) => !u.roles.some((r: string) => r === 'owner' || r === 'admin'));

  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
      {q.isError && <Stale className="xl:col-span-2" onRetry={() => q.refetch()} />}
      <div className="space-y-4">
        <section className="card-flat p-5">
          <div className="flex items-center gap-3"><b className="text-[16px]">Work only from the clinic</b>
            <button role="switch" aria-checked={s.ipLock.enabled} aria-label="Work only from the clinic" disabled={save.isPending} onClick={setLock}
              className={`relative ml-auto h-6 w-11 rounded-full transition-colors ${s.ipLock.enabled ? 'bg-sage' : 'bg-ink/20'}`}><span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white transition-all ${s.ipLock.enabled ? 'left-[22px]' : 'left-0.5'}`} /></button></div>
          <div className="mt-1 text-sm text-muted">Staff can sign in and use the app only from the clinic's internet. The owner and admins can work from anywhere.</div>
          <div className={`mt-3 flex flex-wrap items-center gap-2 rounded-2xl px-3 py-2.5 text-sm ${d.myIpAllowed ? 'bg-sage-soft text-sage' : 'bg-paper'}`}>
            This computer: <b className="font-mono">{d.myIp}</b>{d.myIpAllowed ? <Chip tone="sage">allowed</Chip> : <span className="text-xs text-muted">Not in the list</span>}
          </div>

          <div className="mt-4 text-[11px] font-bold uppercase tracking-wider text-muted">Allowed internet addresses</div>
          {s.ipLock.allowed.length === 0 ? <div className="py-2 text-sm text-muted">None yet. Add the clinic's address before turning this on.</div> : s.ipLock.allowed.map((a: any, i: number) => (
            <div key={i} className="flex flex-wrap items-center gap-3 border-t border-line/60 py-2.5 text-sm first:border-t-0">
              <b className="min-w-0 flex-1">{a.label}</b><span className="font-mono text-[13px]">{a.from}{a.to ? ` – ${a.to}` : ''}</span>
              <button className="btn btn-sm" disabled={save.isPending} aria-label={`Remove ${a.label}`} onClick={() => removeAddress(i)}>Remove</button>
            </div>))}
          <div className="mt-3 flex flex-wrap gap-2">
            {!d.myIpAllowed && <button className="btn btn-primary btn-sm" disabled={save.isPending} onClick={() => allow('Clinic internet', d.myIp)}><Icon name="plus" className="h-3.5 w-3.5" />Add this computer's address</button>}
            <button className="btn btn-sm" onClick={() => setAdding({ label: '', from: '', to: '', range: false })}>Add another address</button>
          </div>

          <div className="mt-5 text-[11px] font-bold uppercase tracking-wider text-muted">Can also work from anywhere</div>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {staff.length === 0 ? <span className="text-sm text-muted">No other staff.</span> : staff.map((u: any) => <button key={u.id} role="checkbox" aria-checked={s.ipLock.anywhere.includes(u.id)} disabled={save.isPending} className={`toggle-opt ${s.ipLock.anywhere.includes(u.id) ? 'on' : ''}`}
              onClick={() => put({ ipLock: { anywhere: toggle(s.ipLock.anywhere, u.id) } })}>{u.name} <span className="ml-1 text-[11px] opacity-60">{u.roles.map((r: string) => ROLE_NAMES[r] ?? r).join(', ')}</span></button>)}
          </div>
          <div className="mt-1.5 text-xs text-muted">For example a doctor checking reports at night.</div>
        </section>

        <section className="card-flat p-5">
          <div className="flex items-center gap-2"><b className="text-[16px]">Stopped sign-ins</b>{d.stopped.length > 0 && <Chip tone="rose">{d.stopped.length}</Chip>}</div>
          {d.stopped.length === 0 ? <div className="py-2 text-sm text-muted">No one was stopped in the last two weeks.</div> : d.stopped.map((x: any) => (
            <div key={x.id} className="flex flex-wrap items-center gap-3 border-t border-line/60 py-2.5 text-sm first:border-t-0">
              <span className="min-w-0 flex-1"><b>{x.name}</b> <span className="text-muted">· {ROLE_NAMES[x.role] ?? x.role}</span><span className="block text-xs text-muted">{when(x.at)} · <span className="font-mono">{x.ip}</span></span></span>
              <button className="btn btn-primary btn-sm" disabled={save.isPending} onClick={() => allow(`${x.name}'s connection`, x.ip)}>Allow this address</button>
              <button className="btn btn-ghost btn-sm" disabled={save.isPending} onClick={() => put({ ipLock: { ignored: [...s.ipLock.ignored, x.ip] } })}>Ignore</button>
            </div>))}
          <div className="mt-2 text-xs text-muted">Home and office internet addresses change now and then. When staff are stopped at the clinic, allow the new address here.</div>
        </section>
      </div>

      <div className="space-y-4">
        <section className="card-flat p-5">
          <b className="text-[16px]">Sign out when idle</b><div className="mt-1 text-sm text-muted">For shared front-desk and pharmacy computers.</div>
          <div className="mt-3" role="radiogroup" aria-label="Sign out when idle"><Segmented<string> value={String(s.idleMinutes)} onChange={(v) => put({ idleMinutes: Number(v) })} options={[{ value: '10', label: '10 min' }, { value: '30', label: '30 min' }, { value: '60', label: '1 hour' }, { value: '0', label: 'Never' }]} /></div>
          <div className="mt-2 text-xs text-muted">Anything being typed is saved first. A doctor in a consultation is not signed out.</div>
        </section>
        <section className="card-flat p-5">
          <b className="text-[16px]">Phone numbers</b><div className="mt-1 text-sm text-muted">Who sees full patient phone numbers. Others see 98••• ••345.</div>
          <div className="mt-3 flex flex-wrap gap-1.5">{d.roles.map((r: string) => { const fixed = r === 'owner' || r === 'admin'; const on = fixed || s.phoneRoles.includes(r); return (
            <button key={r} role="checkbox" aria-checked={on} disabled={fixed || save.isPending} title={fixed ? 'Always' : undefined} className={`toggle-opt ${on ? 'on' : ''}`} onClick={() => put({ phoneRoles: toggle(s.phoneRoles, r) })}>{ROLE_NAMES[r] ?? r}</button>); })}</div>
          <div className="mt-2 text-xs text-muted">WhatsApp messages still reach patients. Roles that phone patients (reception, coordinator) need this ticked.</div>
        </section>
        <section className="card-flat p-5">
          <b className="text-[16px]">Lists of patients</b><div className="mt-1 text-sm text-muted">Who may download or print lists (front desk list, history, daily report).</div>
          <div className="mt-3 flex flex-wrap gap-1.5">{d.roles.map((r: string) => { const fixed = r === 'owner'; const on = fixed || s.listRoles.includes(r); return (
            <button key={r} role="checkbox" aria-checked={on} disabled={fixed || save.isPending} className={`toggle-opt ${on ? 'on' : ''}`} onClick={() => put({ listRoles: toggle(s.listRoles, r) })}>{ROLE_NAMES[r] ?? r}</button>); })}</div>
          <div className="mt-2 text-xs text-muted">One prescription or one bill is not a list: everyone still prints those. Every list download is in the audit log.</div>
        </section>
        <section className="card-flat p-5">
          <div className="flex items-center"><b className="text-[16px]">Audit log</b><button className="btn btn-sm ml-auto" onClick={() => nav('/audit')}>Open the audit log</button></div>
          <div className="mt-1 text-sm text-muted">Every action by every user: payments, changes with before and after, cancellations, records opened, prints and downloads, sign-ins, settings. No one can edit or delete it.</div>
        </section>
      </div>

      {adding && <Drawer title="Add an internet address" subtitle="The clinic's address, or a range if your internet company changes it" onClose={() => setAdding(null)} width="max-w-md" submitOnEnter>
        <div className="space-y-3">
          <div><label className="label" htmlFor="ip-label">Name</label><input id="ip-label" className="input" maxLength={60} placeholder="e.g. Backup Jio Fiber" value={adding.label} onChange={(e) => setAdding({ ...adding, label: e.target.value })} /></div>
          <div className="flex gap-1.5" role="radiogroup" aria-label="One address or a range">{[[false, 'One address'], [true, 'A range']].map(([v, l]) => <button key={String(v)} role="radio" aria-checked={adding.range === v} className={`toggle-opt ${adding.range === v ? 'on' : ''}`} onClick={() => setAdding({ ...adding, range: v as boolean })}>{l as string}</button>)}</div>
          <div className="grid grid-cols-2 gap-2">
            <div className={adding.range ? '' : 'col-span-2'}><label className="label" htmlFor="ip-from">{adding.range ? 'From' : 'Address'}</label><input id="ip-from" className="input font-mono" maxLength={45} placeholder="49.205.12.34" value={adding.from} onChange={(e) => setAdding({ ...adding, from: e.target.value.replace(/[^0-9a-fA-F.:]/g, '') })} /></div>
            {adding.range && <div><label className="label" htmlFor="ip-to">To</label><input id="ip-to" className="input font-mono" maxLength={15} placeholder="49.205.12.255" value={adding.to} onChange={(e) => setAdding({ ...adding, to: e.target.value.replace(/[^0-9.]/g, '') })} /></div>}
          </div>
          {adding.from && addBad && <div className="text-xs text-rose">{!adding.label.trim() ? 'Give it a name.' : adding.range ? 'Both ends must look like 106.51.0.0.' : 'That does not look like an internet address.'}</div>}
          <div className="modal-foot"><button className="btn btn-ghost" onClick={() => setAdding(null)}>Cancel</button><button className="btn btn-primary" disabled={!!addBad || save.isPending} onClick={() => { allow(adding.label.trim(), adding.from.trim(), adding.range ? adding.to.trim() : undefined); setAdding(null); }}><Icon name="check" />Add</button></div>
        </div>
      </Drawer>}
    </div>
  );
}

const KINDS: [string, string][] = [['', 'All actions'], ['money', 'Payments'], ['change', 'Changed'], ['cancel', 'Cancelled / deleted'], ['view', 'Viewed'], ['print', 'Printed / downloaded'], ['signin', 'Sign-ins'], ['settings', 'Settings']];
const KIND_TONE: Record<string, 'amber' | 'rose' | 'sky' | 'sage' | 'clay' | ''> = { money: 'amber', cancel: 'rose', view: 'sky', print: 'clay', signin: '', settings: 'sage', change: '' };

/** The audit log: every action by every user, newest first. Owner and admins. */
export function AuditLog() {
  const { me } = useOutletContext<any>();
  const nav = useNavigate();
  const [days, setDays] = useState('1'); const [kind, setKind] = useState(''); const [userId, setUserId] = useState(''); const [unusual, setUnusual] = useState(false);
  const [tab, setTab] = useState<'log' | 'problems'>('log');
  const [pq, setPq] = usePageSearch('Search by name, phone or patient ID'); const [patient, setPatient] = useState<any>(null); const [open, setOpen] = useState<any>(null);
  const users = useQuery({ queryKey: ['users'], queryFn: () => get('/users') });
  const found = useQuery({ queryKey: ['patients', pq], queryFn: () => get(`/patients?q=${encodeURIComponent(pq)}`), enabled: pq.trim().length >= 2 && !patient });
  const qs = new URLSearchParams({ days, ...(kind ? { kind } : {}), ...(userId ? { userId } : {}), ...(unusual ? { unusual: 'true' } : {}), ...(patient ? { patientId: patient.id } : {}) }).toString();
  const q = useQuery({ queryKey: ['audit', qs], queryFn: () => get(`/audit?${qs}`) });
  // entries saved before the 12-hour rule still carry "14:00": show them as "2:00 pm"
  const rows: any[] = (q.data ?? []).map((r: any) => ({ ...r, summary: String(r.summary ?? '').replace(/\b(?:[01]?\d|2[0-3]):[0-5]\d\b(?! ?[ap]m)/g, (t: string) => fmtTime(t)) }));
  const canDownload = me.privacy?.canExport;
  const download = async () => {
    try { await post('/audit/event', { kind: 'print', what: 'Downloaded the audit log', count: rows.length }); } catch (e) { toast(errText(e), 'err'); return; }
    const csv = [['When', 'Who', 'Role', 'What', 'Patient', 'From', 'Unusual'], ...rows.map((r) => [when(r.at), r.userName ?? '', r.role ?? '', r.summary, r.patient ?? '', r.ip ?? '', r.unusual ? 'yes' : ''])]
      .map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n');
    const url = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' })); const a = document.createElement('a'); a.href = url; a.download = `audit-log-${days}d.csv`; a.click(); URL.revokeObjectURL(url);
  };
  const columns: Col<any>[] = [
    { key: 'when', label: 'When', fixed: true, sort: (r) => r.at, cell: (r) => <span className="whitespace-nowrap font-semibold">{when(r.at)}</span> },
    { key: 'who', label: 'Who', sort: (r) => r.userName ?? '', cell: (r) => <span className="whitespace-nowrap">{r.userName ?? '—'}<span className="block text-xs text-muted">{ROLE_NAMES[r.role] ?? r.role ?? ''}</span></span> },
    { key: 'what', label: 'What', cell: (r) => <span className="flex flex-wrap items-center gap-1.5">{r.kind !== 'change' && r.kind !== 'signin' && <Chip tone={KIND_TONE[r.kind] ?? ''}>{KINDS.find((k) => k[0] === r.kind)?.[1].split(' /')[0].toLowerCase()}</Chip>}{r.summary}{r.unusual && <Chip tone="amber">unusual</Chip>}</span> },
    { key: 'patient', label: 'Patient', cell: (r) => r.patient ? <button type="button" className="text-left hover:underline" onClick={() => nav(`/patients/${r.patientId}`)}>{r.patient}<span className="block text-xs text-muted">{r.patientNo}</span></button> : <span className="text-muted">—</span> },
    { key: 'from', label: 'From', cell: (r) => <span className="whitespace-nowrap font-mono text-xs text-muted">{r.ip ?? ''}</span> },
  ];
  const tabs = <Tabs<'log' | 'problems'> value={tab} onChange={setTab} options={[{ value: 'log', label: 'Audit log' }, { value: 'problems', label: 'App problems' }]} />;
  if (tab === 'problems') return <div className="space-y-3">{tabs}<AppProblems /></div>;
  return (
    <div className="space-y-3">
      {tabs}
      <div className="flex flex-wrap items-end gap-3 anim-fade-up">
        <PageSearchBox placeholder="Search by name, phone or patient ID" className="order-last !h-9 w-full sm:w-[300px]" /><div className="mr-auto"><h1 className="sr-only">Audit log</h1><div className="text-[14px] text-muted">Every action by every user, kept a year. No one can edit or delete it.</div></div>
        {canDownload && <button className="btn" disabled={!rows.length} onClick={download}><Icon name="download" className="h-4 w-4" />Download</button>}</div>
      <div className="flex flex-wrap items-center gap-2">
        <Filter icon="calendar" value={days} onChange={setDays} options={[{ value: '1', label: 'Today' }, { value: '7', label: 'Last 7 days' }, { value: '30', label: 'Last 30 days' }, { value: '365', label: 'Last year' }]} />
        <Select aria-label="Staff" className="input !w-auto !py-2" value={userId} onChange={(e) => setUserId(e.target.value)}><option value="">All staff</option>{(users.data ?? []).map((u: any) => <option key={u.id} value={u.id}>{u.name}</option>)}</Select>
        <div className="relative">
          {patient ? <span className="toggle-opt on">{patient.fullName}<button aria-label="Clear patient" className="ml-1" onClick={() => { setPatient(null); setPq(''); }}><Icon name="x" className="inline h-3 w-3" /></button></span>
            : null}
          {!patient && (found.data ?? []).length > 0 && <div className="menu anim-menu !left-0 !right-auto !top-full !mt-1 !w-72 p-1">{found.data.slice(0, 6).map((p: any) => <button key={p.id} className="w-full rounded-lg px-2.5 py-2 text-left text-sm hover:bg-paper" onClick={() => { setPatient(p); setPq(''); }}><b>{p.fullName}</b> <span className="text-xs text-muted">{p.patientNo}</span></button>)}</div>}
        </div>
        <label className="ml-1 flex items-center gap-1.5 text-sm"><input type="checkbox" checked={unusual} onChange={(e) => setUnusual(e.target.checked)} />Only unusual</label>
      </div>
      {users.isError && !users.data && <LoadError what="the staff list" onRetry={() => users.refetch()} className="!py-2" />}
      {found.isError && <LoadError what="the patient search" onRetry={() => found.refetch()} className="!py-2" />}
      <Filter value={kind} onChange={setKind} options={KINDS.map(([value, label]) => ({ value, label }))} />
      <section className="card-flat overflow-hidden">
        {/* the server sends the latest 200; this pages through them */}
        <DataTable id="audit-log" label="Audit log" rows={rows} rowKey={(r: any) => String(r.id)} columns={columns} onRow={setOpen} selected={open ? String(open.id) : null} tab={qs} exportable={false}
          loading={q.isLoading} error={q.error} onRetry={() => q.refetch()} empty={{ title: 'Nothing in this period', hint: 'Try a longer period or clear the filters.' }} />
        {rows.length === 200 && <div className="p-3 text-center text-xs text-muted">Showing the latest 200. Narrow the filters to see older ones.</div>}
      </section>
      {open && <Drawer title={open.summary} subtitle={`${when(open.at)} · ${open.userName ?? ''}${open.ip ? ` · ${open.ip}` : ''}`} onClose={() => setOpen(null)} width="max-w-2xl">
        <div className="space-y-3 text-sm">
          {open.patient && <div>Patient: <b>{open.patient}</b> {open.patientNo}</div>}
          {open.unusual && <div className="rounded-xl bg-amber-soft px-3 py-2 text-[#6E4D10]">Unusual: {open.kind === 'view' ? 'opened by someone who did not register them, with no visit, booking, sale or procedure for this patient that day, or outside clinic hours' : open.kind === 'print' ? 'a list of patients left the app' : 'outside the usual pattern'}.</div>}
          <Changes before={open.before} after={open.after} />
          <div className="text-xs text-muted">{open.action}</div>
        </div>
      </Drawer>}
    </div>
  );
}

/** Before and after, field by field. */
function Changes({ before, after }: { before: any; after: any }) {
  if (!before && !after) return null;
  const keys = [...new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])];
  // amounts are stored in paise; an owner reads ₹500, never 50000
  const show = (v: any, k = '') => (v === undefined || v === null || v === '' ? '—' : /Paise$/.test(k) && typeof v === 'number' ? money(v) : typeof v === 'object' ? JSON.stringify(v) : String(v));
  return (
    <div className="overflow-x-auto rounded-xl border border-line"><table className="table">
      <thead><tr><th>Field</th>{before && <th>Before</th>}<th>{before ? 'After' : 'Sent'}</th></tr></thead>
      <tbody>{keys.map((k) => { const b = before?.[k], a = after?.[k]; const changed = before && show(b, k) !== show(a, k); return (
        <tr key={k}><td className="font-semibold">{k.replace(/Paise$/, '')}</td>{before && <td className="max-w-[260px] break-words text-muted">{show(b, k)}</td>}<td className={`max-w-[300px] break-words ${changed ? 'font-semibold text-ink' : ''}`}>{show(a, k)}</td></tr>); })}</tbody>
    </table></div>
  );
}

