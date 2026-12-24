// The action bar's rows and lists. The bar says who needs the desk; what to do is in the patient's drawer, never repeated here.
import { useState } from 'react';
import { useNavigate, useOutletContext } from 'react-router';
import { can } from '../App';
import { Chip, Drawer, Icon, SearchInput } from '../ui';
import { DRow, DrawerFoot } from './frontDeskJourney';
import { ReportDialog } from './TestReports';

/** How many names the bar shows before "Show more". */
const SHOWN = 8;

export const BarHead = ({ title, count }: { title: string; count?: number }) => (
  <div className="flex items-center justify-between px-4 py-3"><h2 className="text-base font-bold">{title}</h2>{!!count && <span className="text-sm text-muted tabular-nums">{count}</span>}</div>);

/** One line of the bar: a name (and why, when the name alone does not say it). The whole line opens the drawer. */
export function BarRow({ token, title, note, onClick }: { token?: string; title: string; note?: string; onClick: () => void }) {
  return (
    <button type="button" className="flex min-h-12 w-full items-center gap-2.5 border-t border-line px-4 py-2 text-left hover:bg-surface-2" onClick={onClick}>
      {token && <span className="min-w-14 shrink-0 rounded-md bg-paper-2 px-1.5 py-1 text-center text-xs font-bold">{token}</span>}
      <span className="min-w-0 flex-1"><span className="block truncate text-base font-semibold">{title}</span>{note && <span className="block truncate text-xs text-muted">{note}</span>}</span>
      <Icon name="chevR" className="h-4 w-4 shrink-0 text-muted" />
    </button>);
}

/** Who the doctor has finished with and still has something to do or pay, the longest wait first. */
export function PostConsultation({ visits, onOpen }: { visits: any[]; onOpen: (id: string) => void }) {
  const [all, setAll] = useState(false);
  const rows = [...visits].sort((a, b) => (a.completedAt ?? a.arrivedAt).localeCompare(b.completedAt ?? b.arrivedAt));
  return (
    <>
      <BarHead title="Post-consultation" count={rows.length} />
      {rows.length === 0 && <div className="px-4 pb-3 text-sm text-muted">Nothing to complete</div>}
      {(all ? rows : rows.slice(0, SHOWN)).map((v) => <BarRow key={v.id} token={v.opNumber} title={v.patient.fullName} onClick={() => onOpen(v.id)} />)}
      {rows.length > SHOWN && <button type="button" className="w-full border-t border-line px-4 py-2.5 text-left text-sm font-semibold text-clay hover:bg-surface-2" onClick={() => setAll(!all)}>{all ? 'Show less' : `Show ${rows.length - SHOWN} more`}</button>}
    </>);
}

const reportsIn = (o: any) => { const n = o.tests.filter((t: any) => t.receivedAt).length; return `${n} of ${o.tests.length} report${o.tests.length === 1 ? '' : 's'} in`; };

/** Everyone away for test reports; a name opens their drawer. */
export function ReportsPendingList({ orders, onOpen, onClose }: { orders: any[]; onOpen: (encounterId: string) => void; onClose: () => void }) {
  const [find, setFind] = useState(''); const f = find.trim().toLowerCase();
  const rows = orders.filter((o) => !f || [o.patient.fullName, o.patient.patientNo, o.patient.phone].some((x) => String(x ?? '').toLowerCase().includes(f)));
  return (
    <Drawer title={`Reports pending · ${orders.length}`} subtitle="Open a patient to check them in" onClose={onClose} width="max-w-md">
      <SearchInput className="mb-3 w-full" placeholder="Name, patient number or phone" value={find} onChange={setFind} />
      {rows.length === 0 ? <div className="py-4 text-center text-sm text-muted">{f ? 'No patient matches' : 'No reports pending'}</div>
        : <div className="-mx-1">{rows.map((o) => <BarRow key={o.encounterId} title={o.patient.fullName} note={[o.patient.patientNo, reportsIn(o)].filter(Boolean).join(' · ')} onClick={() => onOpen(o.encounterId)} />)}</div>}
    </Drawer>);
}

/** A patient who went for tests: each report (add it or see it), and Check in when they are back. */
export function ReportsPatient({ order, busy, onCheckIn, onClose }: { order: any; busy: boolean; onCheckIn: () => void; onClose: () => void }) {
  const nav = useNavigate(); const { perms } = useOutletContext<any>() ?? {};
  const [upload, setUpload] = useState<string | null>(null);
  const p = order.patient; const all = order.tests.every((t: any) => t.receivedAt);
  return (
    <Drawer title={p.fullName} subtitle={[p.patientNo, p.phone].filter(Boolean).join(' · ')} onClose={onClose} width="max-w-md">
      <div className="flex flex-1 flex-col">
        <div className="mb-3"><Chip tone={all ? 'sage' : 'amber'}>{reportsIn(order)}</Chip></div>
        {order.tests.map((t: any) => <DRow key={t.id} title={t.name} note={t.receivedAt ? 'Report added' : 'Report not added yet'}>
          {t.receivedAt ? <button type="button" className="btn btn-sm" onClick={() => nav(`/tests?open=${encodeURIComponent(t.orderKey ?? order.key)}`)}>View</button>
            : can(perms ?? [], 'document.write') && <button type="button" className="btn btn-sm" onClick={() => setUpload(t.id)}>Upload</button>}</DRow>)}
        <DrawerFoot patientId={p.id} name={p.fullName} onProfile={() => nav(`/patients/${p.id}`)}
          main={<button type="button" className="btn btn-primary w-full justify-center !min-h-[46px] !text-base" disabled={busy} onClick={onCheckIn}>Check in</button>} />
        {upload && <ReportDialog order={order} testId={upload} onClose={() => setUpload(null)} />}
      </div>
    </Drawer>);
}
