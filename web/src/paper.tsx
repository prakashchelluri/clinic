import type { ReactNode } from 'react';

/** How a clinic's prescription prints (Settings › Printing), kept in tenant.settings.print.paper.rx. */
export type RxPaper = {
  size: 'A4' | 'A5'; head: 'app' | 'image' | 'preprinted'; imageUrl?: string;
  margins: { top: number; bottom: number; left: number; right: number }; // mm, used on a letterhead
  show: { doctor: boolean; signature: boolean; contact: boolean; address: boolean };
};
const MM = { A4: [210, 297], A5: [148, 210] } as const;
/** Nothing set up means what printed before: A5, the app's own header, everything on it. */
export const rxPaper = (print: any): RxPaper => {
  const p = print?.paper?.rx ?? {};
  return { size: 'A5', head: 'app', ...p, margins: { top: 42, bottom: 28, left: 12, right: 12, ...p.margins }, show: { doctor: true, signature: true, contact: true, address: true, ...p.show } };
};

/** The sheet. `page` sets the printer's paper (only the copy that is printed asks for it). On a letterhead the page has no margin of its
 *  own: the picture covers it, and the space is kept by a table head and foot, which the browser repeats on every page. */
export function Paper({ paper, page, children }: { paper: RxPaper; page: boolean; children: ReactNode }) {
  const [w, h] = MM[paper.size]; const own = paper.head !== 'app'; const m = paper.margins;
  return (
    <div className={`rx-sheet relative mx-auto bg-white text-black ${own ? '' : 'p-8 print:p-6'}`} style={{ width: `${w}mm`, minHeight: `${h}mm`, fontSize: '12px', fontFamily: 'Inter, sans-serif' }}>
      {page && <style>{`@page { size: ${paper.size}; margin: ${own ? '0' : '8mm'} } @media print { html, body { background: white !important; } .rx-sheet { width: auto !important; min-height: 0 !important; } .rx-letterhead { position: fixed !important; } }`}</style>}
      {paper.head === 'image' && paper.imageUrl && <img className="rx-letterhead absolute left-0 top-0" src={paper.imageUrl} alt="" style={{ width: `${w}mm`, height: `${h}mm` }} />}
      {own ? <table className="relative w-full border-collapse">
        <thead><tr><td style={{ height: `${m.top}mm`, padding: 0 }} /></tr></thead>
        <tbody><tr><td style={{ padding: `0 ${m.right}mm 0 ${m.left}mm`, verticalAlign: 'top' }}>{children}</td></tr></tbody>
        <tfoot><tr><td style={{ height: `${m.bottom}mm`, padding: 0 }} /></tr></tfoot>
      </table> : children}
    </div>
  );
}
