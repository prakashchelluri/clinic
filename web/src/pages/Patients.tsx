import { Select } from '../controls';
import { useEffect, useState } from 'react';
import { useQuery, useMutation } from '@tanstack/react-query';
import { useNavigate, useParams, useOutletContext, useSearchParams } from 'react-router';
import { get, post, patch, api, qc, ApiError, errText } from '../api';
import { can } from '../App';
import { BackButton, Drawer, Avatar, Chip, Empty, Icon, Modal, MoreMenu, PageHeader, Section, Skeleton, Tabs, fmtDate, money, toast, NumInput, usePageSearch, useAddFromNew, LoadError, SearchInput } from '../ui';
import { BroadcastDialog, SentMessages, PatientMessages } from './Broadcast';
import { EncounterDetail, UploadButton, VisitSwitch, joinList, useVisitView } from '../encounterDetail';
import { PrintRx } from './PrintRx';
import { openPrint } from '../printPreview';
import { enabledVitals } from '../vitals';
import { LabHistoryDrawer, ReportList, isCertificate } from '../labHistory';
import { PhotoTimeline } from '../photos';
import { TakePayment } from '../takePayment';
import { BillingHistory } from '../billing';
import { CourseDialog, useCourses } from '../courses';
import { FlagChips, FlagEditor, FlagPick, NO_FLAGS, flagBody, flagDraftBad } from '../flags';
import { DataTable, Stale, filterValue, pageOf, type FilterDef } from '../table';
import { ProcedurePlans } from '../procPlans';
import { ExtraDetails, NO_EXTRAS, extrasBody, extrasOf, type Extras } from '../components/PatientExtras';
import { BasicDetails, Checks, Tags, Label, NO_BASICS, basicsBody, basicsOf, cleanPhone, phoneProblem, type Basics } from '../components/PatientBasics';

const SEEN: FilterDef<any> = { key: 'seen', label: 'Last visit', icon: 'clock', options: [{ value: '', label: 'Any time' }, { value: 'month', label: 'In the last 30 days' }, { value: 'quarter', label: 'In the last 90 days' }, { value: 'year_plus', label: 'Over a year ago' }, { value: 'never', label: 'Never visited' }] };
const FLAG: FilterDef<any> = { key: 'flag', label: 'Flag', icon: 'spark', options: [{ value: '', label: 'Any' }, { value: 'vip', label: 'VIP' }, { value: 'family', label: 'Family and friends' }, { value: 'careful', label: 'Needs extra care' }] };

export function Patients() {
  const { id } = useParams(); const nav = useNavigate(); const { perms } = useOutletContext<any>();
  const [q] = usePageSearch('Search by name, phone or patient ID', !id);
  const [sp, setSp] = useSearchParams();
  const { page, size } = pageOf(sp);
  const sort = ({ name: sp.get('dir') === 'desc' ? 'name_desc' : 'name', registered: sp.get('dir') === 'desc' ? 'new' : 'old' } as Record<string, string>)[sp.get('sort') ?? ''] ?? 'new';
  const listQs = new URLSearchParams({ q, page: String(page), size: String(size), sort, seen: filterValue(sp, SEEN), flag: filterValue(sp, FLAG) });
  const list = useQuery({ queryKey: ['patients', 'table', listQs.toString()], queryFn: () => get(`/patients?${listQs}`), enabled: !id, refetchOnMount: 'always', placeholderData: (prev: any) => prev });
  const [showNew, setShowNew] = useState(false);
  const canMsg = can(perms, 'message.broadcast');
  const [view, setView] = useState<'patients' | 'sent'>('patients'); const [bulk, setBulk] = useState(false);
  useAddFromNew((w) => { if (w === 'message' && canMsg) setBulk(true); });
  useEffect(() => { if (sp.get('new')) { setShowNew(true); setSp({}, { replace: true }); } }, [sp]);
  return (
    <div>
      {/* One record is a full page; the list is a full-width search. Nobody flips between patients the way they flip between mails. */}
      {id ? null
        : <><PageHeader title="Patients" />
          {canMsg && <Tabs<'patients' | 'sent'> className="mb-4" value={view} onChange={setView} options={[{ value: 'patients', label: 'Patients' }, { value: 'sent', label: 'Sent messages' }]} />}</>}
      {id ? <Timeline key={id} id={id} /> : canMsg && view === 'sent' ? <SentMessages /> : <div className="space-y-3">
        {list.data && <div className="text-sm font-semibold text-ink-2" role="status">{list.data.total.toLocaleString('en-IN')} {list.data.total === 1 ? 'patient' : 'patients'}</div>}
        <DataTable
          id="patients" label="Patients" exportName={`patients-${new Date().toISOString().slice(0, 10)}`} rows={list.data?.rows ?? []} rowKey={(p: any) => p.id}
          server={{ total: list.data?.total ?? 0 }} loading={list.isLoading} error={list.error} onRetry={() => list.refetch()} onRow={(p: any) => nav(`/patients/${p.id}`, { viewTransition: true })}
          search={{ placeholder: 'Search by name, phone or patient ID' }} sort={{ key: 'registered', dir: -1 }} filters={[SEEN, FLAG]}
          empty={{ title: 'No patients found', hint: q ? 'Try part of the name, the phone number or the patient number.' : undefined }}
          columns={[
            { key: 'name', label: 'Patient', fixed: true, sort: (p: any) => p.fullName, csv: (p: any) => p.fullName, cell: (p: any) => (
              <div className="flex min-w-[200px] items-center gap-2.5"><Avatar name={p.fullName} size="h-[30px] w-[30px] text-[11px]" />
                <div className="min-w-0"><div className="flex flex-wrap items-center gap-1.5 font-bold">{p.fullName}<FlagChips flags={p.flags} /></div><div className="text-[12px] text-muted">{[p.patientNo, [p.ageYears, p.sex].filter(Boolean).join(' ')].filter(Boolean).join(' · ')}</div></div></div>) },
            { key: 'phone', label: 'Phone', csv: (p: any) => p.phone, cell: (p: any) => p.phone ? <span className="whitespace-nowrap font-semibold tabular-nums text-ink-2">{p.phone}</span> : <span className="text-muted">—</span> },
            { key: 'locality', label: 'Area', hideOnPhone: true, csv: (p: any) => p.locality, cell: (p: any) => p.locality ?? <span className="text-muted">—</span> },
            { key: 'last', label: 'Last visit', csv: (p: any) => p.lastVisitAt?.slice(0, 10), cell: (p: any) => p.lastVisitAt ? <div className="whitespace-nowrap"><div className="font-semibold">{fmtDate(p.lastVisitAt)}</div>{p.mainProblem && <div className="max-w-[260px] truncate text-[12px] text-muted" title={p.mainProblem}>{p.mainProblem}</div>}</div> : <span className="text-muted">No visits yet</span> },
            { key: 'registered', label: 'Registered', sort: (p: any) => p.createdAt, csv: (p: any) => p.createdAt?.slice(0, 10), cell: (p: any) => <span className="whitespace-nowrap text-muted">{fmtDate(p.createdAt)}</span> },
          ]}
        />
      </div>}
      {bulk && <BroadcastDialog onClose={() => setBulk(false)} onSent={() => setView('sent')} />}
      {showNew && <NewPatient onClose={(p) => { setShowNew(false); if (p) { qc.invalidateQueries({ queryKey: ['patients'] }); nav(`/patients/${p.id}`); } }} />}
    </div>
  );
}

type Sec = 'visits' | 'reports' | 'certificates' | 'photos' | 'plans' | 'bills' | 'messages' | 'missed';
const SEC_TITLE: Record<Sec, string> = { visits: 'Visit summary', reports: 'Test reports', certificates: 'Certificates', photos: 'Photos', plans: 'Procedures', bills: 'Bills & payments', messages: 'Messages', missed: 'No-show' };

/** One patient: who they are on top, the record's parts as tabs below; a part's own actions sit beside the tabs. Visit summary =
 *  vitals by date and the history beside one visit at a time. */
function Timeline({ id }: { id: string }) {
  const nav = useNavigate();
  const t = useQuery({ queryKey: ['timeline', id], queryFn: () => get(`/patients/${id}/timeline`) });
  const docs = useQuery({ queryKey: ['documents', id], queryFn: () => get(`/patients/${id}/documents`) });
  const { perms, me, cfg } = useOutletContext<any>();
  const waitingTests = useQuery({ queryKey: ['worklist', 'investigation'], queryFn: () => get('/worklist?kind=investigation'), enabled: can(perms, 'worklist.read') });
  const pendingTests: any[] = (waitingTests.data ?? []).filter((r: any) => r.patient.id === id);
  const [forTest, setForTest] = useState(''); const [labHist, setLabHist] = useState(false);
  const [edit, setEdit] = useState<any>(null);
  const [flagging, setFlagging] = useState(false); const [sec, setSec] = useState<Sec>(() => (SEC_TITLE as any)[new URLSearchParams(window.location.search).get('sec') ?? ''] ? new URLSearchParams(window.location.search).get('sec') as Sec : 'visits');
  const [vi, setVi] = useState(0); // the visit shown, newest first
  const [view, setView] = useVisitView(); const canNotes = can(perms, 'encounter.intake'); // Full notes reads the visit itself, which needs this
  const [paying, setPaying] = useState(false);
  const courses = useCourses(id); const [courseOf, setCourseOf] = useState<any>(null); // the course popup of one procedure
  const isOwner = (me?.roles ?? []).includes('owner'); const [merging, setMerging] = useState(false);
  const save = useMutation({ mutationFn: (b: any) => patch(`/patients/${id}`, b), onSuccess: () => { setEdit(null); qc.invalidateQueries({ queryKey: ['timeline', id] }); qc.invalidateQueries({ queryKey: ['patients'] }); toast('Saved'); }, onError: (e: any) => toast(errText(e), 'err') });
  const del = useMutation({ mutationFn: (docId: string) => api('DELETE', `/documents/${docId}`), onSuccess: () => { qc.invalidateQueries({ queryKey: ['documents', id] }); toast('Removed', 'info'); } });
  if (!t.data) return <div className="card">{t.isError ? <><BackButton to="/patients" /><LoadError what="this patient's record" onRetry={() => t.refetch()} /></> : <Skeleton rows={4} />}</div>;
  const { patient: p, encounters, recommendations, charges, outstandingPaise, waitingPaise = 0, visits, sharingPhone } = t.data;
  const openPlans = recommendations.filter((r: any) => !['done', 'cancelled'].includes(r.status));
  const reports = (docs.data ?? []).filter((d: any) => d.kind !== 'photo' && d.kind !== 'canvas' && !isCertificate(d));
  const certificates = (docs.data ?? []).filter(isCertificate);
  const photos = (docs.data ?? []).filter((d: any) => d.kind === 'photo');
  const missed: any[] = t.data.missed ?? []; const missedVisits = missed.filter((m) => m.kind === 'visit'); // a procedure's no-shows are a filter under Procedures
  const sessions: any[] = t.data.sessions ?? [];
  const procName = (r: any) => cfg?.procedures?.find((x: any) => x.id === r.procedureId)?.name ?? r.notes ?? 'Procedure';
  const allPlans: any[] = recommendations.filter((r: any) => r.kind === 'procedure'); const procPlans = allPlans.filter((r: any) => r.status !== 'cancelled');
  const pendingNow: any[] = openPlans.filter((r: any) => r.kind !== 'procedure'); // tests and the review; procedures have their own tab
  const hist = p.history ?? {};
  const onNow = new Map<string, Date>();
  for (const e of encounters) for (const i of e.prescription) { if (!i.durationDays) continue; const till = new Date(new Date(e.createdAt).getTime() + i.durationDays * 864e5); if (till >= new Date() && !(onNow.get(i.name)! > till)) onNow.set(i.name, till); }
  const planText = (r: any) => (r.kind === 'followup' ? 'Review visit' : r.kind === 'investigation' ? `Test: ${r.notes}` : `${procName(r)}${r.sittings ? ` · ${r.sittings} sessions` : ''}`);
  // vitals as the desk took them at check-in, one column per visit (the last three that have any)
  const vf = enabledVitals(cfg?.tenant?.settings);
  const vCols = (visits as any[]).filter((v) => vf.some((f) => v.details?.[f.key] !== undefined && v.details[f.key] !== null && v.details[f.key] !== '')).slice(0, 3);
  const showBills = can(perms, 'fees.invoices'); // invoices and the patient's account: not for doctors by default
  const SECS: [Sec, number | undefined][] = [
    ['visits', encounters.length || undefined], ['reports', reports.length || undefined], ['certificates', certificates.length || undefined], ['photos', photos.length || undefined], ['plans', procPlans.length || undefined],
    ...(showBills ? [['bills', new Set(charges.map((c: any) => c.billId)).size || undefined] as [Sec, number | undefined]] : []),
    ...(can(perms, 'appointment.read') ? [['messages', undefined] as [Sec, number | undefined]] : []),
    ...(missedVisits.length ? [['missed', missedVisits.length] as [Sec, number | undefined]] : []),
  ];
  const e = encounters[Math.min(vi, Math.max(0, encounters.length - 1))];
  const held: any = encounters.find((x: any) => x.status === 'awaiting_reports'); // a consultation still open for test results
  for (const n of [vi - 1, vi + 1]) { const x = encounters[n]; if (x) void qc.prefetchQuery({ queryKey: ['print', x.id], queryFn: () => get(`/encounters/${x.id}/print`) }); }
  const histNames = (k: string) => (Array.isArray(p.history?.[k]) ? p.history[k].map((x: any) => x?.name).filter(Boolean) : []);
  const legacyAllergies = histNames('drugAllergies').length ? [] : String(p.allergies ?? '').split(/[,;]/).map((s) => s.trim()).filter(Boolean);
  const opts = (k: string) => (cfg?.historyCategories ?? []).find((c: any) => c.key === k)?.options ?? [];
  // the same details, labels and order as check-in; the profile adds only what check-in does not ask
  const startEdit = () => setEdit({ fullName: p.fullName, phone: p.phone ?? '', basics: basicsOf(p), conditions: histNames('conditions'), allergies: [...histNames('drugAllergies'), ...legacyAllergies], extras: extrasOf(p) });
  const Line = ({ label, children }: { label: string; children: React.ReactNode }) => <div><div className="text-[11px] font-bold uppercase tracking-wider text-muted">{label}</div><div className="text-[14px] font-semibold">{children}</div></div>;
  return (
    <div className="space-y-3">
      {t.isError && <Stale onRetry={() => t.refetch()} />}
      {/* one compact card: back, who, how to reach them and the few actions; the record's tabs in their own row below */}
      {/* the record's header: on a record the app's top bar steps aside, so this bar sticks to the top in its place */}
      <div className="rec-head z-20 md:sticky md:top-0">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-3 sm:px-4">
          <BackButton to="/patients" />
          <div className="min-w-[240px] flex-1">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <h2 className="text-[19px] font-extrabold leading-tight [overflow-wrap:anywhere]">{p.fullName}</h2>
              <span className="text-[14px] font-medium text-muted">{[p.ageYears ? `${p.ageYears}` : '', p.sex ?? ''].filter(Boolean).join(' ')}</span>
              <FlagChips flags={{ ...p.flags, careful: undefined }} />{p.referralCard && <Chip tone="sky">Special card{p.referredBy ? ` · Referred by ${p.referredBy}` : ''}</Chip>}
              {p.flags?.careful && <span role="note" className="rounded-md bg-amber-soft px-2 py-0.5 text-[12.5px] text-amber" title={`Set by ${p.flags.careful.by}, ${fmtDate(p.flags.careful.at)}`}><b>Needs extra care:</b> {p.flags.careful.note}</span>}
            </div>
            <div className="mt-0.5 text-[13px] text-muted">{[p.phone ?? 'no phone', p.patientNo, p.dob ? `born ${fmtDate(p.dob)}` : null, p.locality, visits.length ? `${visits.length} visit${visits.length === 1 ? '' : 's'}` : 'no visits yet'].filter(Boolean).join(' · ')}{sharingPhone > 0 ? ` · phone shared with ${sharingPhone} other${sharingPhone === 1 ? '' : 's'}` : ''}{p.notes ? <span className="text-ink-2"> · {p.notes}</span> : null}</div>
          </div>
          {outstandingPaise > 0 && <button type="button" className={`text-sm font-bold hover:underline ${outstandingPaise > waitingPaise ? 'text-rose' : 'text-amber'}`} onClick={() => setSec('bills')}>{outstandingPaise > waitingPaise ? `Due ${money(outstandingPaise)}` : `${money(outstandingPaise)} discount awaiting approval`}</button>}
          {/* this patient's own next step: book a visit (check-in happens from Bookings) */}
          {can(perms, 'appointment.write') && !p.mergedInto && <button className="btn btn-sm" onClick={() => nav(`/patients/${id}?book=1&patient=${id}&pname=${encodeURIComponent(p.fullName)}`)}><Icon name="calendar" className="h-3.5 w-3.5" />Book</button>}
          {can(perms, 'payment.record') && sec !== 'bills' && <button className={`btn btn-sm ${outstandingPaise > 0 ? 'btn-primary' : ''}`} onClick={() => setPaying(true)}><Icon name="wallet" className="h-3.5 w-3.5" />Record payment</button>}
          {can(perms, 'patient.write') && <button className="btn btn-sm" onClick={() => setFlagging(true)}><Icon name="spark" className="h-3.5 w-3.5" />{p.flags?.vip || p.flags?.family || p.flags?.careful ? 'Change flag' : 'Flag'}</button>}
          {can(perms, 'patient.write') && <button className="btn btn-sm" onClick={startEdit}><Icon name="edit" className="h-3.5 w-3.5" />Edit</button>}
          {isOwner && !p.mergedInto && <MoreMenu items={[{ label: 'Merge a duplicate into this record', onClick: () => setMerging(true) }]} />}
        </div>
      </div>
        {/* the record's parts as the app's tabs; a part's own actions sit at the right of the row */}
      <div className="flex flex-wrap items-end gap-x-4 gap-y-1">
          <Tabs<Sec> className="min-w-0 flex-1" value={sec} onChange={setSec} options={SECS.map(([k, n]) => ({ value: k, label: SEC_TITLE[k], count: n }))} />
          {sec === 'reports' && <div className="flex flex-wrap items-center gap-2 pb-1.5"><button className="btn btn-sm" onClick={() => setLabHist(true)}><Icon name="chart" className="h-3.5 w-3.5" />Test history</button>
            {can(perms, 'document.write') && <>{pendingTests.length > 0 && <Select aria-label="Which test is this for" className="input !w-auto !py-1.5 !text-xs" value={forTest} onChange={(ev) => setForTest(ev.target.value)}><option value="">Not for a waiting test</option>{pendingTests.map((x: any) => <option key={x.id} value={x.id}>For test: {x.notes}</option>)}{pendingTests.length > 1 && <option value="all">For all waiting tests</option>}</Select>}<UploadButton patientId={id} recommendationIds={forTest === 'all' ? pendingTests.map((x: any) => x.id) : forTest ? [forTest] : undefined} onDone={() => { ['documents', 'worklist', 'results', 'orders'].forEach((k) => qc.invalidateQueries({ queryKey: [k] })); setForTest(''); toast('Uploaded'); }} /></>}</div>}
        </div>

        <div className="space-y-4">
          {p.mergedInto && <div className="card flex flex-wrap items-center gap-3 !py-3 text-sm" role="status"><span className="flex-1">This record was merged into another one and is kept only for the record.</span><button className="btn btn-sm btn-primary" onClick={() => nav(`/patients/${p.mergedInto}`)}>Open the kept record</button></div>}
          {held && !p.mergedInto && <div className="card flex flex-wrap items-center gap-2 !py-3 text-sm" role="status">
            <span className="min-w-[220px] flex-1"><b>Results pending</b> · consultation of {fmtDate(held.createdAt)} is still open{pendingNow.some((r: any) => r.kind === 'investigation') ? `: ${pendingNow.filter((r: any) => r.kind === 'investigation').map((r: any) => r.notes).join(', ')}` : ''}</span>
            {can(perms, 'visit.write') && !visits.some((v: any) => v.details?.reportsEncounterId === held.id && !['done', 'left'].includes(v.status)) && <button className={`btn btn-sm ${can(perms, 'encounter.complete') ? '' : 'btn-primary'}`} onClick={() => nav(`/dashboard?arrive=1&back=1&patient=${id}&pname=${encodeURIComponent(p.fullName)}`)}>Check in</button>}
            {can(perms, 'encounter.complete') && <button className="btn btn-sm btn-primary" onClick={() => nav(`/encounter/${held.id}?review=1`)}>Continue consultation</button>}
          </div>}
          {edit && (
            <div className="card grid grid-cols-3 gap-3 anim-fade-up">
              <div className="col-span-3 text-[15px] font-bold">Edit profile</div>
              <div className="col-span-3 grid gap-3 sm:grid-cols-2">
                <div><Label htmlFor="ep-phone" required>Mobile number</Label><input id="ep-phone" className="input" inputMode="numeric" placeholder="10 digits" aria-invalid={!!phoneProblem(edit.phone)} value={edit.phone} onChange={(ev) => setEdit({ ...edit, phone: cleanPhone(ev.target.value) })} />{phoneProblem(edit.phone) && <div className="mt-1 text-xs text-rose">{phoneProblem(edit.phone)}</div>}</div>
                <div><Label htmlFor="ep-name" required>Full name</Label><input id="ep-name" className="input" maxLength={100} value={edit.fullName} onChange={(ev) => setEdit({ ...edit, fullName: ev.target.value })} /></div>
              </div>
              <div className="col-span-3 space-y-3"><BasicDetails idPrefix="ep" value={edit.basics} onChange={(v) => setEdit({ ...edit, basics: { ...edit.basics, ...v } })} /></div>
              <div className="col-span-3 grid gap-5 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
                <Checks label="Existing conditions" options={opts('conditions')} value={edit.conditions} onChange={(v) => setEdit({ ...edit, conditions: v })} />
                <Tags id="ep-allergy" label="Drug allergies" options={opts('drugAllergies')} value={edit.allergies} onChange={(v) => setEdit({ ...edit, allergies: v })} />
              </div>
              <div className="col-span-3"><ExtraDetails idPrefix="ep" value={edit.extras} onChange={(v) => setEdit({ ...edit, extras: { ...edit.extras, ...v } })} /></div>
              <div className="col-span-3 flex justify-end gap-2"><button className="btn btn-ghost" onClick={() => setEdit(null)}>Cancel</button>
                <button className="btn btn-primary" onClick={() => save.mutate({ fullName: edit.fullName.trim(), phone: edit.phone || null, ...basicsBody(edit.basics), sex: edit.basics.sex || null, locality: edit.basics.address.trim() || null,
                  history: { conditions: edit.conditions.map((name: string) => ({ name })), drugAllergies: edit.allergies.map((name: string) => ({ name })) },
                  ...extrasBody(edit.extras) })}>Save</button></div>
            </div>
          )}

          {/* Visit summary: vitals by date and the history on the left, one visit at a time on the right */}
          {sec === 'visits' && <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,400px)_minmax(0,1fr)] xl:items-start">
            <div className="flex min-w-0 flex-col gap-4">
              <section className="card-flat overflow-hidden anim-fade-up">
                <div className="flex items-center gap-2 border-b border-line/70 px-5 py-3"><b className="flex-1 text-[15px]">Vitals</b>{vCols.length > 0 && <span className="text-xs text-muted">last {vCols.length} visit{vCols.length === 1 ? '' : 's'}</span>}</div>
                {vCols.length === 0 ? <div className="px-5 py-4 text-sm text-muted">No vitals taken yet.</div> : <div className="overflow-x-auto"><table className="table">
                  <thead><tr><th>Name</th>{vCols.map((v: any) => <th key={v.id}>{fmtDate(v.arrivedAt)}</th>)}</tr></thead>
                  <tbody>{vf.map((f) => <tr key={f.key}><td className="text-ink-2">{f.label}{f.unit ? ` (${f.unit})` : ''}</td>{vCols.map((v: any, k: number) => <td key={v.id} className={k === 0 ? 'font-bold' : ''}>{v.details?.[f.key] ?? '—'}</td>)}</tr>)}</tbody>
                </table></div>}
              </section>
              <section className="card-flat overflow-hidden anim-fade-up">
                <div className="border-b border-line/70 px-5 py-3"><b className="text-[15px]">Medical history</b></div>
                <div className="flex flex-col gap-3 px-5 py-4">
                  {(cfg?.historyCategories ?? []).map((c: any) => { const xs: any[] = hist[c.key] ?? []; const legacy = c.key === 'drugAllergies' && !xs.length && p.allergies; if (!xs.length && !legacy) return null;
                    return <Line key={c.key} label={c.label}><span className={c.key === 'drugAllergies' ? 'text-rose' : ''}>{legacy ? p.allergies : xs.map((x) => x.note ? `${x.name} (${x.note})` : x.name).join(', ')}</span></Line>; })}
                  {!(cfg?.historyCategories ?? []).some((c: any) => (hist[c.key] ?? []).length) && !p.allergies && <div className="text-sm text-muted">No medical history recorded. Allergies: none recorded.</div>}
                </div>
              </section>
              <section className="card-flat overflow-hidden anim-fade-up">
                <div className="border-b border-line/70 px-5 py-3"><b className="text-[15px]">Current medicines</b></div>
                <div className="flex flex-col gap-1 px-5 py-4 text-[14px] font-semibold">{onNow.size ? [...onNow].map(([name, till]) => <div key={name}>{name} <span className="text-[13px] font-medium text-muted">· till {fmtDate(till.toISOString())}</span></div>) : <span className="text-sm font-medium text-muted">None running</span>}</div>
              </section>
              <section className="card-flat overflow-hidden anim-fade-up">
                <div className="border-b border-line/70 px-5 py-3"><b className="text-[15px]">Pending</b></div>
                <div className="flex flex-col gap-1 px-5 py-4 text-[14px] font-semibold">{pendingNow.length ? pendingNow.map((r: any) => <div key={r.id}>{planText(r)}{r.dueOn && <span className="text-[13px] font-medium text-muted"> · due {fmtDate(r.dueOn)}</span>}</div>) : <span className="text-sm font-medium text-muted">Nothing pending</span>}</div>
              </section>
            </div>
            <section className="card-flat min-w-0 overflow-hidden anim-fade-up">
              {!e ? <div className="p-5 text-sm text-muted">No consultations yet.</div> : <>
                <div className="flex flex-wrap items-center gap-2 border-b border-line/70 px-5 py-3">
                  <div className="min-w-0 flex-1"><b className="text-[15px]">{joinList(e.data?.assessment?.diagnosis) || joinList(e.data?.complaint?.chief_complaint) || 'Consultation'}</b><div className="text-xs text-muted">{fmtDate(e.createdAt)}</div></div>
                  <button className="btn btn-sm !px-2" aria-label="Newer visit" disabled={vi === 0} onClick={() => setVi(vi - 1)}><Icon name="chevL" className="h-4 w-4" /></button>
                  {/* the count opens the list of visit dates: any visit is one pick away */}
                  <label className="relative min-w-[56px] cursor-pointer rounded-md px-1.5 py-1 text-center text-sm font-bold hover:bg-surface-2" title="Pick a visit">{Math.min(vi, encounters.length - 1) + 1} / {encounters.length}
                    <Select aria-label="Pick a visit" className="absolute inset-0 cursor-pointer opacity-0" value={e.id} onChange={(ev) => setVi(encounters.findIndex((x: any) => x.id === ev.target.value))}>
                      {encounters.map((x: any) => <option key={x.id} value={x.id}>{`${fmtDate(x.createdAt)} · ${joinList(x.data?.assessment?.diagnosis) || joinList(x.data?.complaint?.chief_complaint) || 'Consultation'}`}</option>)}
                    </Select></label>
                  <button className="btn btn-sm !px-2" aria-label="Older visit" disabled={vi >= encounters.length - 1} onClick={() => setVi(vi + 1)}><Icon name="chevR" className="h-4 w-4" /></button>
                  {canNotes && <VisitSwitch value={view} onChange={setView} />}
                  <button className="btn btn-sm" onClick={() => openPrint({ title: 'Prescription', rx: e.id })}><Icon name="print" className="h-3.5 w-3.5" />Print</button>
                </div>
                {/* the patient back with results for this consultation: no entry of their own, so they show inside it */}
                {(visits as any[]).filter((v) => v.details?.reportsEncounterId === e.id && v.status !== 'left').reverse().map((v) => { const taken = vf.filter((f) => v.details?.[f.key] !== undefined && v.details[f.key] !== null && v.details[f.key] !== '');
                  return <div key={v.id} className="border-b border-line/70 bg-amber-soft px-5 py-2 text-[13px]"><b>Came back with results on {fmtDate(v.arrivedAt)}</b>{taken.length > 0 && <span className="text-ink-2"> · {taken.map((f) => `${f.label} ${v.details[f.key]}${f.unit ? ` ${f.unit}` : ''}`).join(' · ')}</span>}</div>; })}
                {/* the prescription as it was written and printed, or everything written (loaded only when Full notes is picked) */}
                {canNotes && view === 'full' ? <div className="px-5 py-3"><EncounterDetail key={e.id} id={e.id} /></div>
                  : <div className="overflow-x-auto bg-paper-2 p-4"><div className="mx-auto w-fit bg-white shadow-md"><PrintRx key={e.id} id={e.id} embed /></div></div>}
              </>}
            </section>
          </div>}

          {sec === 'certificates' && <section className="card-flat overflow-hidden anim-fade-up">
            {docs.isError && docs.data && <Stale onRetry={() => docs.refetch()} />}
            <div className="p-3">{docs.isError && !docs.data ? <LoadError what="the certificates" onRetry={() => docs.refetch()} /> : certificates.length === 0 ? <div className="p-1 text-sm text-muted">Signed consents and estimates are kept here. They cannot be deleted.</div> : <ReportList docs={certificates} patientId={id} who={p.fullName} />}</div>
          </section>}

          {sec === 'photos' && <>
            <PhotoTimeline patient={{ id, fullName: p.fullName }} canWrite={can(perms, 'document.write')} />
          </>}

          {sec === 'reports' && <section className="card-flat overflow-hidden anim-fade-up">
            {docs.isError && docs.data && <Stale onRetry={() => docs.refetch()} />}
            <div className="p-3">{docs.isError && !docs.data ? <LoadError what="the reports" onRetry={() => docs.refetch()} /> : reports.length === 0 ? <div className="p-1 text-sm text-muted">Lab reports, scans and letters. Upload a PDF or a photo of the paper. Clinical photos live under Photos.</div> : <ReportList docs={reports} patientId={id} who={p.fullName} onDelete={can(perms, 'document.write') ? (d) => del.mutate(d) : undefined} />}</div>
            {labHist && <LabHistoryDrawer patientId={id} docs={reports} onClose={() => setLabHist(false)} />}
          </section>}

          {/* every session of every procedure, a package's procedures together; Price & payments has the course (price, advance, booking) */}
          {sec === 'plans' && courses.isError && <LoadError what="the prices and payments of these procedures" onRetry={() => courses.refetch()} />}
          {sec === 'plans' && <ProcedurePlans encounters={encounters} onVisit={(x) => { setVi(Math.max(0, encounters.findIndex((v: any) => v.id === x))); setSec('visits'); }} patientId={id} patientName={p.fullName} patientPhone={p.phone} plans={allPlans} sessions={sessions} missed={missed} calls={t.data.planCalls ?? []} courses={courses.data ?? []} procName={procName} onOpen={(r) => setCourseOf({ id: r.id, procedureId: r.procedureId, procedure: procName(r), sittings: r.sittings, amountPaise: r.amountPaise, package: r.package })} />}
          {courseOf && <CourseDialog rec={courseOf} patientId={id} patientName={p.fullName} onClose={() => setCourseOf(null)} />}

          {sec === 'bills' && <BillingHistory patientId={id} patientName={p.fullName} />}
          {sec === 'messages' && <PatientMessages id={id} />}
          {sec === 'missed' && <Section title={<>No-show <span className="font-normal text-muted">· {missedVisits.length}</span></>}>{missedVisits.map((m: any) => <div key={m.refId} className="row"><div className="min-w-0 flex-1 text-sm"><b>{m.what}</b> · {fmtDate(m.day)} {m.time}{m.calls.length ? <div className="text-xs text-muted">{m.calls.map((c: any) => `${fmtDate(c.createdAt)} ${c.byName}: ${c.outcome.replace('_', ' ')}${c.note ? ` (${c.note})` : ''}`).join(' · ')}</div> : <div className="text-xs text-muted">No call logged yet.</div>}</div><Chip tone="rose">No-show</Chip></div>)}</Section>}
        </div>

      {paying && <TakePayment patientId={id} patientName={p.fullName} onClose={() => setPaying(false)} />}
      {merging && <MergeDialog keep={p} onClose={() => setMerging(false)} />}
      {flagging && <FlagEditor patientId={id} flags={p.flags ?? {}} onClose={() => setFlagging(false)} />}
    </div>
  );
}

/** Two records for one person: what each one is, so the owner can pick which to keep. */
function MergeDialog({ keep, onClose }: { keep: any; onClose: (merged?: boolean) => void }) {
  const dups = useQuery({ queryKey: ['duplicates', keep.id], queryFn: () => get(`/patients/${keep.id}/duplicates`) });
  const [q, setQ] = useState(''); const found = useQuery({ queryKey: ['palette', q], queryFn: () => get(`/patients?q=${encodeURIComponent(q)}`), enabled: q.trim().length >= 2 });
  const [pick, setPick] = useState<any>(null);
  const merge = useMutation({ mutationFn: () => post(`/patients/${keep.id}/merge`, { dropId: pick.id }), onSuccess: () => { qc.invalidateQueries(); toast(`Merged ${pick.patientNo} into ${keep.patientNo}`); onClose(true); }, onError: (e: any) => toast(errText(e), 'err') });
  const list: any[] = (q.trim().length >= 2 ? found.data ?? [] : dups.data ?? []).filter((p: any) => p.id !== keep.id);
  const line = (p: any) => [p.patientNo, p.phone, [p.ageYears, p.sex].filter(Boolean).join(' '), p.why].filter(Boolean).join(' · ');
  return (
    <Modal title="Merge a duplicate record" subtitle={`Keep ${keep.fullName} (${keep.patientNo}). Visits, notes, bills, payments, bookings, sessions and photos of the other record move here.`} onClose={() => onClose()} width="max-w-lg">
      <div className="space-y-3">
        <SearchInput placeholder="Find the other record: name, phone or patient number" value={q} onChange={(v) => { setQ(v); setPick(null); }} />
        {[dups, found].some((x) => x.isError) && <LoadError what={q.trim().length >= 2 ? 'the search results' : 'the likely duplicates'} onRetry={() => (q.trim().length >= 2 ? found.refetch() : dups.refetch())} className="!py-2" />}
        {q.trim().length < 2 && !dups.isError && <div className="text-xs text-muted">{dups.isLoading ? 'Looking for likely duplicates…' : list.length ? 'Likely duplicates:' : 'No likely duplicates found. Search for the other record.'}</div>}
        <div className="max-h-64 space-y-1 overflow-y-auto">{list.map((p: any) => <button key={p.id} type="button" className={`row w-full rounded-xl text-left ${pick?.id === p.id ? 'bg-clay-soft' : ''}`} onClick={() => setPick(p)}><div className="min-w-0 flex-1"><div className="text-sm font-medium">{p.fullName}</div><div className="text-xs text-muted">{line(p)}</div></div>{pick?.id === p.id && <Icon name="check" className="h-4 w-4 text-clay" />}</button>)}</div>
        {pick && <div className="rounded-xl bg-rose-soft px-3 py-2 text-sm text-ink-2" role="alert"><b>{pick.fullName} ({pick.patientNo})</b> will be archived: it stops showing in lists and search, and everything on it moves to {keep.patientNo}. Missing details (phone, age, address) are filled in from it; both records' allergies are kept. This is recorded in the audit log and cannot be undone here.</div>}
        <div className="modal-foot"><button className="btn btn-ghost" onClick={() => onClose()}>Cancel</button><button className="btn !bg-rose-soft !text-rose" disabled={!pick || merge.isPending} onClick={() => merge.mutate()}>{pick ? `Merge ${pick.patientNo} into ${keep.patientNo}` : 'Pick the other record'}</button></div>
      </div>
    </Modal>
  );
}

function NewPatient({ onClose }: { onClose: (p?: any) => void }) {
  const [flags, setFlags] = useState(NO_FLAGS);
  const [f, setF] = useState({ fullName: '', phone: '' }); const [x, setX] = useState<Extras>(NO_EXTRAS);
  const [b, setB] = useState<Basics>(NO_BASICS);
  const [dup, setDup] = useState<any[] | null>(null);
  const nameBad = f.fullName !== '' && f.fullName.trim().length < 2;
  const phoneBad = phoneProblem(f.phone);
  // Missing pieces, named: shown beside Register while it is disabled
  const missing = [f.fullName.trim().length < 2 && 'Add a name', (f.phone.length < 10 || !!phoneBad) && 'Add a valid phone', flagDraftBad(flags) && 'Say why the flag is set'].filter(Boolean) as string[];
  // Same phone or same name already registered: a warning only (families share phones, names repeat)
  const sameName = f.fullName.trim().length >= 3 ? f.fullName.trim() : ''; const samePhone = f.phone.length === 10 && !phoneBad ? f.phone : '';
  const seen = useQuery({ queryKey: ['patients', 'same', sameName, samePhone], enabled: !!(sameName || samePhone), staleTime: 15000, queryFn: async () => {
    const [byName, byPhone] = await Promise.all([sameName ? get(`/patients?q=${encodeURIComponent(sameName)}`) : [], samePhone ? get(`/patients?q=${samePhone}`) : []]);
    const lo = sameName.toLowerCase().replace(/\s+/g, ' ');
    const out = new Map<string, any>();
    for (const p of byName as any[]) if (p.fullName.toLowerCase().replace(/\s+/g, ' ').trim() === lo) out.set(p.id, { ...p, why: 'same name' });
    for (const p of byPhone as any[]) if (p.phone === samePhone) out.set(p.id, { ...p, why: out.has(p.id) ? 'same name and phone' : 'same phone' });
    return [...out.values()].slice(0, 4);
  } });
  const create = useMutation({
    mutationFn: (force: boolean) => post(`/patients${force ? '?force=1' : ''}`, { ...f, phone: f.phone || null, ...basicsBody(b), sex: b.sex || null, locality: b.address.trim() || null, ...extrasBody(x), ...flagBody(flags) }),
    onSuccess: (p) => { toast(`Registered ${p.patientNo}`); onClose(p); }, onError: (e: any) => { if (e instanceof ApiError && e.body.code === 'POSSIBLE_DUPLICATE') setDup(e.body.matches ?? [e.body.existing]); else toast(errText(e), 'err'); },
  });
  const edit = (p: Partial<typeof f>) => { setDup(null); setF({ ...f, ...p }); };
  return (
    <Drawer title="Register patient" subtitle="Name and phone are required. Add the rest now or at check-in." onClose={() => onClose()} width="max-w-lg">
      <div className="space-y-3">
        <div><Label htmlFor="np-name" required>Full name</Label><input id="np-name" autoFocus maxLength={100} aria-invalid={nameBad} className={`input !py-3 ${nameBad ? '!border-rose' : ''}`} value={f.fullName} onChange={(e) => edit({ fullName: e.target.value })} />{nameBad && <div className="mt-1 text-xs text-rose">Enter the name (at least 2 letters).</div>}</div>
        <div><Label htmlFor="np-phone" required>Phone</Label><input id="np-phone" className={`input ${phoneBad ? '!border-rose' : ''}`} inputMode="numeric" placeholder="10-digit mobile number" aria-invalid={!!phoneBad} value={f.phone} onChange={(e) => edit({ phone: cleanPhone(e.target.value) })} />{phoneBad && <div className="mt-1 text-xs text-rose">{phoneBad}</div>}</div>
        {seen.isError && <LoadError what="the check for an already registered patient" onRetry={() => seen.refetch()} className="!py-2" />}
        {(seen.data ?? []).length > 0 && !dup && <div className="space-y-1 rounded-xl bg-amber-soft p-3 text-sm" role="status">
          <div>Already registered, check before you add another:</div>
          {(seen.data ?? []).map((d: any) => <div key={d.id} className="flex flex-wrap items-center gap-2"><span className="min-w-0 flex-1"><b>{d.fullName}</b> <span className="text-muted">{[d.patientNo, d.phone, d.ageYears != null ? `${d.ageYears}y` : null, d.why].filter(Boolean).join(' · ')}</span></span><button type="button" className="btn btn-sm" onClick={() => onClose({ id: d.id })}>Open this record</button></div>)}</div>}
        <BasicDetails idPrefix="np" value={b} onChange={(v) => { setDup(null); setB({ ...b, ...v }); }} />
        <ExtraDetails idPrefix="np" value={x} onChange={(v) => setX({ ...x, ...v })} />
        <FlagPick value={flags} onChange={setFlags} />
        {dup && <div className="space-y-2 rounded-xl bg-amber-soft p-3 text-sm anim-fade-up" role="alert">
          <div>This may be a patient who is already registered:</div>
          {dup.map((d: any) => <div key={d.id} className="flex flex-wrap items-center gap-2"><span className="min-w-0 flex-1"><b>{d.fullName}</b> <span className="text-muted">{[d.patientNo, d.phone, d.ageYears != null ? `${d.ageYears}y` : null, d.why].filter(Boolean).join(' · ')}</span></span><button className="btn btn-sm" onClick={() => onClose({ id: d.id })}>Open this record</button></div>)}
          <button className="btn btn-sm" onClick={() => create.mutate(true)}>It is someone else, register</button>
        </div>}
        <div className="modal-foot">{missing.length > 0 && <span className="mr-auto text-xs text-muted" role="status">{missing.join(' · ')}</span>}<button className="btn btn-ghost" onClick={() => onClose()}>Cancel</button><button className="btn btn-primary" disabled={missing.length > 0 || create.isPending} onClick={() => create.mutate(false)}><Icon name="check" />Register</button></div>
      </div>
    </Drawer>
  );
}
