/* The calm drawings: an aloe plant (what people use to soothe skin) over soft waves. Decoration only, never behind a table,
   the calendar or a prescription. Colours come from --art-* (index.css), so dark follows. */
const Leaf = ({ x, y, deg, len, w, bend, fill }: { x: number; y: number; deg: number; len: number; w: number; bend: number; fill: string }) => (
  <path transform={`translate(${x} ${y}) rotate(${deg})`} fill={fill}
    d={`M0 0C${-w * 2.3} ${-len * 0.28} ${bend - w * 2.1} ${-len * 0.82} ${bend} ${-len}C${bend + w * 1.9} ${-len * 0.8} ${w * 2.3} ${-len * 0.26} 0 0Z`} />
);
const LEAVES: [deg: number, len: number, w: number, bend: number, tone: 0 | 1 | 2][] = [[-66, 74, 8, -16, 0], [66, 74, 8, 16, 0], [-44, 96, 9, -14, 1], [44, 94, 9, 14, 1], [-22, 112, 9, -9, 0], [23, 108, 9, 10, 0], [1, 122, 10, 3, 2]];
const Aloe = ({ x, y, k, tones }: { x: number; y: number; k: number; tones: [string, string, string] }) => (
  <>{LEAVES.map(([deg, len, w, bend, t]) => <Leaf key={deg} x={x} y={y} deg={deg} len={len * k} w={w * k} bend={bend * k} fill={tones[t]} />)}</>
);

/** The foot of the full side menu. */
export const SideArt = () => (
  <svg className="art-side" viewBox="0 0 232 210" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
    <path d="M0 92C46 62 92 112 142 88S208 54 232 66V210H0Z" fill="#0F2A59" />
    <Aloe x={176} y={196} k={1.02} tones={['#14326A', '#122E62', '#173770']} />
    <path d="M0 150C52 122 104 168 158 146S212 128 232 134V210H0Z" fill="#12305F" fillOpacity={0.92} />
    <path d="M0 184C60 164 116 196 170 182S216 172 232 174V210H0Z" fill="#163668" />
  </svg>
);
/** The top right corner of every page. */
export const TopArt = () => (
  <svg className="art-top" viewBox="0 0 360 72" preserveAspectRatio="xMaxYMin slice" aria-hidden="true">
    <path d="M0 0C80 34 146 4 204 34S304 70 360 71V0Z" fill="var(--art-1)" />
    <path d="M96 0C164 26 214 4 264 28S330 50 360 52V0Z" fill="var(--art-2)" />
    <path d="M206 0C250 16 284 4 314 16S346 28 360 29V0Z" fill="var(--art-3)" />
  </svg>
);
/** An empty list: a small potted aloe. */
export const EmptyArt = () => (
  <svg className="mx-auto mb-2.5 block" width="104" height="76" viewBox="0 0 104 76" aria-hidden="true">
    <ellipse cx={52} cy={64} rx={46} ry={9} fill="var(--art-1)" />
    <Aloe x={52} y={58} k={0.42} tones={['var(--art-5)', 'var(--art-4)', 'var(--art-6)']} />
    <path d="M36 52H68L64.5 67A4 4 0 0 1 60.6 70H43.4A4 4 0 0 1 39.5 67Z" fill="var(--color-surface)" stroke="var(--art-5)" strokeWidth={1.5} />
    <path transform="translate(82 34) scale(.55)" d="M0-11C5-4 8 0 8 4A8 8 0 0 1-8 4C-8 0-5-4 0-11Z" fill="var(--art-4)" />
  </svg>
);
