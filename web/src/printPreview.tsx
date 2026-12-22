import { useRef, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { Icon, Modal } from './ui';
import { PrintRx } from './pages/PrintRx';

type Doc = { title: string; rx?: string; html?: string; mode?: 'results'; data?: any };
let current: Doc | null = null; const subs = new Set<() => void>();
const set = (d: Doc | null) => { current = d; subs.forEach((s) => s()); };

/** Show a document in a popup with a Print button: a prescription by encounter id (rx) or with its data given (data), or ready HTML (html). Prints only the document, not the app around it. */
export const openPrint = (d: Doc) => set(d);

export function PrintHost() {
  const d = useSyncExternalStore((cb) => { subs.add(cb); return () => subs.delete(cb); }, () => current);
  const frame = useRef<HTMLIFrameElement>(null);
  if (!d) return null;
  const print = () => {
    if (d.html) { frame.current?.contentWindow?.focus(); frame.current?.contentWindow?.print(); return; }
    // the app itself hidden (see .printing-doc in index.css); the paper size comes from the prescription's own copy below
    document.body.classList.add('printing-doc');
    window.addEventListener('afterprint', () => document.body.classList.remove('printing-doc'), { once: true });
    window.print();
  };
  return (
    <Modal title={d.title} onClose={() => set(null)} width={d.html ? 'max-w-2xl' : 'max-w-4xl'}>
      {d.html
        ? <iframe ref={frame} title={d.title} srcDoc={d.html} className="block w-full rounded-xl border border-line bg-white" style={{ height: 'min(68vh, 760px)' }} />
        : <div className="overflow-auto rounded-xl border border-line bg-paper p-3" style={{ maxHeight: 'min(68vh, 760px)' }}><div className="mx-auto w-fit shadow-md"><PrintRx id={d.rx} data={d.data} embed mode={d.mode} /></div></div>}
      {!d.html && createPortal(<div id="print-area" className="hidden"><PrintRx id={d.rx} data={d.data} embed page mode={d.mode} /></div>, document.body)}
      <div className="modal-foot"><button className="btn btn-ghost" onClick={() => set(null)}>Close</button><button className="btn btn-primary" data-autofocus onClick={print}><Icon name="print" />Print</button></div>
    </Modal>
  );
}
