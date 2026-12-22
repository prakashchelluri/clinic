import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { patch, errText } from '../api';
import { Icon, Tabs, toast } from '../ui';
import { PictureUpload } from '../pictureUpload';
import { rxPaper, type RxPaper } from '../paper';
import { docPaper, type DocKind, type DocPaper } from '../paperHtml';
import { openPrint } from '../printPreview';
import { PrintRx } from './PrintRx';
import { invoiceHtml } from '../billing';
import { receiptHtml } from '../invoices';
import { saleHtml } from './Pharmacy';

type Kind = 'rx' | DocKind;
type Props = { cfg: any; onSaved: () => void };

/** Settings → Printing: the paper each printout goes on. */
export function PrintingTab({ cfg, onSaved }: Props) {
  const [kind, setKind] = useState<Kind>('rx');
  return (
    <div className="space-y-4">
      <Tabs<Kind> value={kind} onChange={setKind} options={[{ value: 'rx', label: 'Prescription' }, { value: 'invoice', label: 'Invoice' }, { value: 'bill', label: 'Small bill' }]} />
      {kind === 'rx' ? <RxTab cfg={cfg} onSaved={onSaved} /> : <DocTab key={kind} kind={kind} cfg={cfg} onSaved={onSaved} />}
    </div>
  );
}

/** The form's state, what is saved, and Save. The letterhead picture saves on its own, by uploading. */
function usePaper<T extends { imageUrl?: string }>(kind: Kind, saved: T, onSaved: () => void) {
  const { imageUrl, ...init } = saved;
  const [f, setF] = useState(init);
  const save = useMutation({ mutationFn: () => patch('/admin/clinic', { settings: { print: { paper: { [kind]: f } } } }), onSuccess: () => { toast('Printing saved'); onSaved(); }, onError: (e: any) => toast(errText(e), 'err') });
  return { f, setF, imageUrl, dirty: JSON.stringify(f) !== JSON.stringify(init), discard: () => setF(init), save };
}

const HEADS = [['app', 'App header', 'Logo, name and address'], ['image', 'Our letterhead', 'Upload it, we print it'], ['preprinted', 'Pre-printed paper', 'Leave space blank']] as const;
const SIDES = [['top', 'Top', 100], ['bottom', 'Bottom', 100], ['left', 'Left', 40], ['right', 'Right', 40]] as const;
const SIZE_LABEL: Record<string, string> = { auto: 'Printer’s own', '80mm': '80 mm roll', '58mm': '58 mm roll' };
type Common = { size: string; head: 'app' | 'image' | 'preprinted'; margins: Record<'top' | 'bottom' | 'left' | 'right', number> };

/** Header, paper size and blank space: the same three choices for every paper. A letterhead needs a sheet (A4 or A5). */
function PaperCards<T extends Common>({ kind, title, sizes, f, setF, imageUrl }: { kind: Kind; title: string; sizes: T['size'][]; f: T; setF: (v: T) => void; imageUrl?: string }) {
  const sheet = f.size === 'A4' || f.size === 'A5'; const own = sheet && f.head !== 'app';
  return (
    <>
      <div className="card space-y-3">
        <div className="card-title">Paper size</div>
        <div className="flex flex-wrap gap-1" role="group" aria-label="Paper size">{sizes.map((s) => <button key={s} type="button" aria-pressed={f.size === s} className={`toggle-opt ${f.size === s ? 'on' : ''}`} onClick={() => setF({ ...f, size: s, head: s === 'A4' || s === 'A5' ? f.head : 'app' })}>{SIZE_LABEL[s] ?? s}</button>)}</div>
        {(f.size === '80mm' || f.size === '58mm') && <div className="text-xs text-muted">Pick the same roll width in the printer’s own settings.</div>}
      </div>
      <div className="card space-y-3">
        <div className="card-title">{title}</div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3" role="group" aria-label="Header">{HEADS.map(([k, l, hint]) => <button key={k} type="button" disabled={k !== 'app' && !sheet} aria-pressed={f.head === k} className={`toggle-opt !block !h-auto !py-2 !text-left disabled:opacity-40 ${f.head === k ? 'on' : ''}`} onClick={() => setF({ ...f, head: k })}><span className="block font-semibold">{l}</span><span className="block text-xs text-muted">{hint}</span></button>)}</div>
        {!sheet && <div className="text-xs text-muted">Choose A4 or A5 to print on a letterhead.</div>}
        {own && f.head === 'image' && <PictureUpload url={imageUrl} uploadTo={`/admin/clinic/letterhead/${kind}`} label="Letterhead" empty="No letterhead" maxMb={3} hint={`The whole ${f.size} page as one picture. PNG or JPG, under 3 MB.`} />}
        {own && f.head === 'image' && !imageUrl && <div className="text-xs font-semibold text-amber">Upload the letterhead, or the header prints blank.</div>}
        {own && <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">{SIDES.map(([k, l, max]) => <div key={k}><label className="label" htmlFor={`pm-${k}`}>{l} (mm)</label><input id={`pm-${k}`} className="input" inputMode="numeric" value={f.margins[k]} onChange={(e) => setF({ ...f, margins: { ...f.margins, [k]: Math.min(max, Number(e.target.value.replace(/[^0-9]/g, ''))) } })} /></div>)}</div>}
      </div>
    </>
  );
}

function Checks<K extends string>({ list, show, onChange }: { list: readonly (readonly [K, string])[]; show: Record<K, boolean>; onChange: (k: K, v: boolean) => void }) {
  return <div className="grid grid-cols-1 gap-2 text-[13px] sm:grid-cols-2">{list.map(([k, l]) => <label key={k} className="flex items-center gap-2"><input type="checkbox" className="h-4 w-4 accent-ink" checked={show[k]} onChange={(e) => onChange(k, e.target.checked)} />{l}</label>)}</div>;
}

function SaveBar({ dirty, pending, onSave, onDiscard, onTest, testLabel }: { dirty: boolean; pending: boolean; onSave: () => void; onDiscard: () => void; onTest: () => void; testLabel: string }) {
  return (
    <div className="settings-save">
      <button type="button" className="btn" onClick={onTest}><Icon name="print" />{testLabel}</button>
      <button type="button" className="btn btn-ghost" disabled={!dirty} onClick={onDiscard}>Discard</button>
      <button type="button" className="btn btn-primary" disabled={!dirty || pending} onClick={onSave}><Icon name="check" />Save</button>
    </div>
  );
}

const GRID = 'grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] xl:items-start';

/** A made-up visit, so the paper can be seen and test-printed without a real patient. */
function sampleRx(cfg: any, paper: RxPaper) {
  const now = new Date().toISOString();
  return {
    status: 'completed', createdAt: now, completedAt: now,
    clinic: { ...(cfg.tenant.settings?.print ?? {}), name: cfg.tenant.name, paper: { rx: paper } },
    doctor: { name: 'Dr. Sample Doctor', qualification: 'MD', regNo: '00000' },
    patient: { fullName: 'Sample Patient', patientNo: 'P-0000', ageYears: 32, sex: 'F', phone: '9000000000', locality: 'Sample area', history: {} },
    visit: { opNumber: 1, details: { weight_kg: 58, bp: '120/80' } },
    data: { assessment: { diagnosis: ['Acne vulgaris'] }, plan: { advice: 'Wash the face twice a day\nUse sunscreen' } },
    prescription: [{ id: '1', name: 'Adapalene 0.1% gel', frequency: '0-0-1', durationDays: 30, instructions: 'thin layer' }, { id: '2', name: 'Doxycycline 100 mg', dose: '1 cap', frequency: '1-0-0', durationDays: 14, instructions: 'after food' }],
    recommendations: [], labs: [],
  };
}

const RX_SHOW = [['doctor', 'Doctor name and reg. no.'], ['signature', 'Signature'], ['contact', 'OP number and mobile'], ['address', 'Patient address']] as const;

function RxTab({ cfg, onSaved }: Props) {
  const { f, setF, imageUrl, dirty, discard, save } = usePaper('rx', rxPaper(cfg.tenant.settings?.print), onSaved);
  const own = f.head !== 'app';
  const data = sampleRx(cfg, { ...f, imageUrl });
  return (
    <>
      <div className={GRID}>
        <div className="space-y-4">
          <PaperCards kind="rx" title="Prescription header" sizes={['A5', 'A4']} f={f} setF={setF} imageUrl={imageUrl} />
          <div className="card space-y-3">
            <div className="card-title">Printed by the app</div>
            <Checks list={RX_SHOW.filter(([k]) => own || k !== 'doctor')} show={f.show} onChange={(k, v) => setF({ ...f, show: { ...f.show, [k]: v } })} />
            <div className="text-xs text-muted">Patient, date, medicines and allergies always print.{own ? ' Turn the doctor’s name off only if the letterhead already has it.' : ''} Clinical sections are chosen under Rx pad.</div>
          </div>
        </div>
        <div className="card space-y-2">
          <div className="card-title">Preview with a sample patient</div>
          <div className="overflow-auto rounded-lg bg-paper-2 p-3"><div className="mx-auto w-fit shadow-md" style={{ zoom: f.size === 'A4' ? 0.55 : 0.75 }}><PrintRx data={data} embed /></div></div>
        </div>
      </div>
      <SaveBar dirty={dirty} pending={save.isPending} onSave={() => save.mutate()} onDiscard={discard} onTest={() => openPrint({ title: 'Test page', data })} testLabel="Print test page" />
    </>
  );
}

/* Sample money papers, built by the same functions that print the real ones. */
const SAMPLE_PATIENT = { fullName: 'Sample Patient', patientNo: 'P-0000', phone: '9000000000', ageYears: 32, sex: 'F' };
function sampleDocs(cfg: any, kind: DocKind, paper: DocPaper) {
  const s = cfg.tenant.settings ?? {}; const at = new Date().toISOString();
  const print = { ...(s.print ?? {}), paper: { [kind]: paper } }; const clinic = { name: cfg.tenant.name, print, gstin: s.gstin || null };
  if (kind === 'invoice') return [['Invoice', invoiceHtml({ invoiceNo: 'INV-0000', createdAt: at, status: 'paid', clinic, patient: SAMPLE_PATIENT,
    rows: [{ description: 'Consultation', listPaise: 50000, discountPaise: 0, amountPaise: 50000, taxRateBp: 0, status: 'paid' }, { description: 'Chemical peel, 1 session', listPaise: 200000, discountPaise: 20000, amountPaise: 180000, taxRateBp: 1800, status: 'paid' }],
    subtotalPaise: 250000, discountPaise: 20000, billedPaise: 230000, netPaise: 230000, paidPaise: 230000, duePaise: 0, creditedPaise: 0, creditNotes: [], refunds: [],
    gst: { rates: [{ rateBp: 0, taxablePaise: 50000, cgstPaise: 0, sgstPaise: 0 }, { rateBp: 1800, taxablePaise: 152542, cgstPaise: 13729, sgstPaise: 13729 }] },
    payments: [{ kind: 'paid', method: 'upi', amountPaise: 230000, at, receiptNo: 'RC-0000' }] })]] as const;
  return [
    ['Receipt', receiptHtml({ receiptNo: 'RC-0000', at, voucher: false, patient: SAMPLE_PATIENT, clinic, receivedBy: 'Reception', totalPaise: 50000, lines: [{ description: 'Consultation', method: 'cash', amountPaise: 50000 }] })],
    ['Pharmacy bill', saleHtml({ invoiceNo: 'PH-0000', createdAt: at, patient: SAMPLE_PATIENT, doctor: 'Dr. Sample Doctor', grossPaise: 39000, totalPaise: 39000, discountPaise: 0, receivedPaise: 39000, returns: [], notIssued: [{ name: 'Sunscreen SPF 50', left: 1 }],
      clinic: { ...clinic, address: print.address, phone: print.phone, logoUrl: print.logoUrl, drugLicence: print.drugLicence },
      items: [{ name: 'Adapalene 0.1% gel 15 g', batchNo: 'B12', expiry: '2028-08-31', gstBp: 500, hsn: '3004', qty: 1, mrpPaise: 25000, amountPaise: 25000 }, { name: 'Doxycycline 100 mg', batchNo: 'D07', expiry: '2028-03-31', gstBp: 500, hsn: '3004', qty: 14, mrpPaise: 1000, amountPaise: 14000 }],
      payments: [{ method: 'upi', amountPaise: 39000 }] })],
  ] as const;
}

const INVOICE_SHOW = [['logo', 'Logo'], ['patient', 'Patient age, sex and mobile'], ['signature', 'Signature line']] as const;
const BILL_SHOW = [['logo', 'Logo'], ['patient', 'Patient ID and age'], ['receivedBy', 'Received by (receipt)'], ['notTaken', 'Medicines not taken (pharmacy)'], ['signature', 'Signature line']] as const;

function DocTab({ kind, cfg, onSaved }: Props & { kind: DocKind }) {
  const { f, setF, imageUrl, dirty, discard, save } = usePaper(kind, docPaper(cfg.tenant.settings?.print, kind), onSaved);
  const [which, setWhich] = useState(0);
  const docs = sampleDocs(cfg, kind, { ...f, imageUrl });
  const [name, html] = docs[which] ?? docs[0];
  const text = (key: 'footer' | 'pharmacyTitle' | 'pharmacyFooter', label: string, placeholder: string) => (
    <div><label className="label" htmlFor={`pt-${key}`}>{label}</label><input id={`pt-${key}`} className="input" maxLength={key === 'pharmacyTitle' ? 60 : 200} placeholder={placeholder} value={f[key]} onChange={(e) => setF({ ...f, [key]: e.target.value })} /></div>
  );
  return (
    <>
      <div className={GRID}>
        <div className="space-y-4">
          <PaperCards kind={kind} title="Header" sizes={kind === 'invoice' ? ['auto', 'A4', 'A5'] : ['auto', '80mm', '58mm', 'A5', 'A4']} f={f} setF={setF} imageUrl={imageUrl} />
          <div className="card space-y-3">
            <div className="card-title">What it shows</div>
            <Checks list={kind === 'invoice' ? INVOICE_SHOW : BILL_SHOW} show={f.show} onChange={(k, v) => setF({ ...f, show: { ...f.show, [k]: v } })} />
            {kind === 'bill' && text('pharmacyTitle', 'Pharmacy name on its bills', 'Pharmacy')}
            {text('footer', kind === 'invoice' ? 'Footer or terms' : 'Footer on receipts', cfg.tenant.settings?.print?.footer || 'Same as the clinic’s footer')}
            {kind === 'bill' && text('pharmacyFooter', 'Footer or return terms on pharmacy bills', 'Thank you.')}
            <div className="text-xs text-muted">{kind === 'invoice' ? 'Used by invoices, refund slips and estimates. ' : 'Used by receipts and pharmacy bills. '}Number, date, clinic name and address, GSTIN, tax split{kind === 'bill' ? ', drug licence, HSN, batch, expiry and the doctor' : ''} always print.</div>
          </div>
        </div>
        <div className="card space-y-2">
          <div className="flex flex-wrap items-center gap-2"><div className="card-title mr-auto">Preview with a sample</div>{docs.length > 1 && docs.map(([n], i) => <button key={n} type="button" aria-pressed={which === i} className={`toggle-opt ${which === i ? 'on' : ''}`} onClick={() => setWhich(i)}>{n}</button>)}</div>
          <iframe title={`${name} preview`} srcDoc={html} className="block h-[560px] w-full rounded-lg border border-line bg-white" style={{ zoom: f.size === 'A4' ? 0.6 : 1 }} />
        </div>
      </div>
      <SaveBar dirty={dirty} pending={save.isPending} onSave={() => save.mutate()} onDiscard={discard} onTest={() => openPrint({ title: `Test ${name.toLowerCase()}`, html })} testLabel="Print test page" />
    </>
  );
}
