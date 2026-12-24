import { memo } from 'react';

/** The picture behind the sign-in: a lakeside clinic whose sky follows the clinic's clock. Drawn, so it is sharp on any screen and needs no download.
 *  Only the ripples move, on their own layer: anything moving inside the scene would redraw the blurred reflection on every frame. */
export type Sky = 'morning' | 'afternoon' | 'evening' | 'night';
export const skyAt = (hour: number): Sky => (hour >= 5 && hour < 12 ? 'morning' : hour >= 12 && hour < 17 ? 'afternoon' : hour >= 17 && hour < 19 ? 'evening' : 'night');

const LOOK: Record<Sky, { sky: string[]; sun: [number, number, number]; sunFill: string; glow: string; glowBy: number; hills: [string, string][]; tree: string; bank: string; water: string[]; wall: string; side: string; glass: string; lit: boolean }> = {
  morning: { sky: ['#3D7FD9', '#86B8F1', '#F7DFC2', '#FFEBCF'], sun: [1236, 236, 44], sunFill: '#FFFDF4', glow: '#FFE3AE', glowBy: 0.95, hills: [['#7FA5DB', '#C9D9F0'], ['#4F7FC4', '#A3C0E6'], ['#2C5CA5', '#6A97D2']], tree: '#173B77', bank: '#214C8D', water: ['#C5DAF3', '#4C80C6', '#1D4C93'], wall: '#FFFFFF', side: '#D5E2F4', glass: '#7FB0E8', lit: false },
  afternoon: { sky: ['#1F6AD0', '#5BA0EC', '#B9DBFA', '#E2F1FE'], sun: [1270, 60, 38], sunFill: '#FFFFFF', glow: '#FFFFFF', glowBy: 0.75, hills: [['#7EA9DF', '#CFE2F7'], ['#4681CA', '#9CC2EB'], ['#245CAA', '#5F94D4']], tree: '#12407F', bank: '#1D5298', water: ['#BFDDF8', '#3F83D1', '#174F9C'], wall: '#FFFFFF', side: '#D2E3F7', glass: '#79B1EC', lit: false },
  evening: { sky: ['#1C2F70', '#5F62B4', '#E79C97', '#FFD0A3'], sun: [284, 424, 46], sunFill: '#FFF3DC', glow: '#FFB483', glowBy: 0.95, hills: [['#7470B4', '#D9A3AE'], ['#4A4D95', '#8B7DB8'], ['#2B376F', '#545594']], tree: '#141F4C', bank: '#1B2859', water: ['#EDB2A2', '#5E5CA0', '#1B2758'], wall: '#E4DDEE', side: '#A79FC9', glass: '#FFD58F', lit: true },
  night: { sky: ['#040B20', '#0B1E48', '#21427D', '#3A62A6'], sun: [1250, 40, 30], sunFill: '#F4F8FF', glow: '#8FB0F0', glowBy: 0.5, hills: [['#29497F', '#3D64A2'], ['#1A3565', '#2C4E86'], ['#102650', '#1D3A6C']], tree: '#081634', bank: '#0C1E43', water: ['#3A62A6', '#16305F', '#071430'], wall: '#C3D0E8', side: '#7F92B8', glass: '#FFDC9A', lit: true },
};

const SHORE = 610, BOX = '0 -110 1536 900';
type P = [number, number];
// a seeded random, so the land is the same on every visit
const seeded = (s: number) => () => ((s = (Math.imul(s ^ (s >>> 15), 1 | s) + 0x6d2b79f5) | 0), ((s ^ (s >>> 14)) >>> 0) / 4294967296);
const r1 = (n: number) => Math.round(n * 10) / 10;
/** A mountain line: the big peaks are given, then every stretch is halved with ever smaller roughness. */
function ridge(seed: number, peaks: P[], rough: number) {
  const r = seeded(seed); let p = peaks;
  for (let k = 0, a = rough; k < 5; k++, a *= 0.52) {
    const q: P[] = [p[0]!];
    for (let i = 1; i < p.length; i++) { const [x0, y0] = p[i - 1]!, [x1, y1] = p[i]!; q.push([(x0 + x1) / 2 + (r() - 0.5) * (x1 - x0) * 0.25, (y0 + y1) / 2 + (r() - 0.5) * 2 * a], [x1, y1]); }
    p = q;
  }
  return `M-60 ${p[0]![1]}L${p.map(([x, y]) => `${r1(x)} ${r1(y)}`).join('L')}L1600 ${p[p.length - 1]![1]}V${SHORE + 2}H-60Z`;
}
const EDGE: P[] = [[0.3, 0.42], [0.26, 0.24], [0.55, 0.7], [0.5, 0.42], [0.8, 1], [0.78, 0.3]];
function pine(x: number, y: number, h: number) {
  const w = h * 0.36, at = (side: number) => ([t, k]: P) => `${r1(x + side * (w * k) / 2)} ${r1(y - h + h * t)}`;
  return `M${[`${r1(x)} ${r1(y - h)}`, ...EDGE.map(at(1)), `${r1(x + w * 0.1)} ${r1(y)}`, `${r1(x - w * 0.1)} ${r1(y)}`, ...[...EDGE].reverse().map(at(-1))].join('L')}Z`;
}
function pines(seed: number, from: number, to: number, gap: number, low: number, high: number) {
  const r = seeded(seed); let d = '';
  for (let x = from; x < to; x += gap * (0.55 + r() * 0.9)) d += pine(x, SHORE - 1 + r() * 2, low + (high - low) * r() * r());
  return d;
}
const HILLS = [
  ridge(11, [[0, 470], [150, 405], [290, 455], [430, 396], [560, 440], [700, 424], [830, 452], [985, 392], [1130, 430], [1260, 385], [1400, 440], [1536, 395]], 26),
  ridge(29, [[0, 505], [170, 455], [330, 535], [520, 492], [690, 548], [860, 515], [1040, 470], [1200, 535], [1370, 470], [1536, 520]], 20),
  ridge(43, [[0, 548], [200, 522], [400, 578], [640, 588], [900, 585], [1100, 562], [1300, 540], [1536, 560]], 10),
];
const FOREST = pines(5, -10, 640, 15, 22, 78) + pines(9, 960, 1550, 15, 22, 84) + pines(3, 640, 960, 24, 14, 34);
const BY_CLINIC = pine(676, SHORE, 74) + pine(656, SHORE, 50) + pine(916, SHORE, 88) + pine(938, SHORE, 58);
const starRnd = seeded(77);
const STARS = Array.from({ length: 90 }, () => ({ cx: r1(starRnd() * 1536), cy: r1(starRnd() * starRnd() * 430 - 105), r: r1(0.6 + starRnd() * 1.1), opacity: r1(0.25 + starRnd() * 0.65) }));

const Down = ({ id, stops }: { id: string; stops: [number, string][] }) => <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">{stops.map(([o, c]) => <stop key={o} offset={o} stopColor={c} />)}</linearGradient>;

export const ClinicSky = memo(function ClinicSky({ at }: { at: Sky }) {
  const s = LOOK[at], [sx, sy, sr] = s.sun, r = seeded(77);
  return <>
    <svg className="lg-scene" viewBox={BOX} preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <defs>
        <Down id="lg-sky" stops={[[0, s.sky[0]!], [0.5, s.sky[1]!], [0.86, s.sky[2]!], [1, s.sky[3]!]]} />
        {s.hills.map(([a, b], i) => <Down key={i} id={`lg-h${i}`} stops={[[0, a], [1, b]]} />)}
        <Down id="lg-water" stops={[[0, s.water[0]!], [0.32, s.water[1]!], [1, s.water[2]!]]} />
        <radialGradient id="lg-glow"><stop offset="0" stopColor={s.glow} stopOpacity={s.glowBy} /><stop offset=".35" stopColor={s.glow} stopOpacity={s.glowBy * 0.38} /><stop offset="1" stopColor={s.glow} stopOpacity="0" /></radialGradient>
        <radialGradient id="lg-lamp"><stop offset="0" stopColor="#FFCB7D" stopOpacity=".6" /><stop offset="1" stopColor="#FFCB7D" stopOpacity="0" /></radialGradient>
        <radialGradient id="lg-mist"><stop offset="0" stopColor={s.hills[0]![1]} stopOpacity=".75" /><stop offset="1" stopColor={s.hills[0]![1]} stopOpacity="0" /></radialGradient>
        <linearGradient id="lg-fade" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#fff" stopOpacity=".62" /><stop offset="1" stopColor="#fff" stopOpacity="0" /></linearGradient>
        <mask id="lg-fm"><rect y={SHORE} width="1536" height="230" fill="url(#lg-fade)" /></mask>
        <filter id="lg-soft" x="-5%" y="0" width="110%" height="100%"><feGaussianBlur stdDeviation="5 1.2" /></filter>
      </defs>
      <rect y="-110" width="1536" height={SHORE + 114} fill="url(#lg-sky)" />
      {at === 'night' && <g fill="#fff">{STARS.map((x, i) => <circle key={i} {...x} />)}</g>}
      <circle cx={sx} cy={sy} r="420" fill="url(#lg-glow)" /><circle cx={sx} cy={sy} r={sr} fill={s.sunFill} />
      <g id="lg-land">
        <path d={HILLS[0]} fill="url(#lg-h0)" /><ellipse cx="420" cy="560" rx="520" ry="52" fill="url(#lg-mist)" />
        <path d={HILLS[1]} fill="url(#lg-h1)" /><ellipse cx="1090" cy="586" rx="560" ry="40" fill="url(#lg-mist)" />
        <path d={HILLS[2]} fill="url(#lg-h2)" /><path d={FOREST} fill={s.tree} />
        <g transform={`translate(706 ${SHORE})`}>
          {s.lit && <ellipse cx="86" cy="-22" rx="190" ry="78" fill="url(#lg-lamp)" />}
          <rect x="112" y="-88" width="66" height="88" fill={s.side} />
          <g fill={s.wall}><rect y="-58" width="124" height="58" /><rect x="-10" y="-64" width="144" height="8" rx="2" /><rect x="106" y="-96" width="78" height="8" rx="2" /></g>
          <rect x="-10" y="-57" width="134" height="3" fill={s.tree} opacity=".25" />
          <path d="M10-46h30v42H10zM46-46h30v42H46zM122-38h46v28h-46z" fill={s.glass} />
          <path d="M25-46v42M61-46v42" stroke={s.wall} strokeWidth="2" /><path d="M145-38v28" stroke={s.side} strokeWidth="2" />
          <rect x="84" y="-46" width="24" height="46" fill={s.lit ? '#FFE9BF' : '#4E86C8'} />
          <path d="M141-80h8v7h7v8h-7v7h-8v-7h-7v-8h7z" fill={s.lit ? '#FFFFFF' : '#1F6AD0'} /><rect x="-26" y="-3" width="236" height="4" fill={s.wall} opacity=".8" />
        </g>
        <path d={BY_CLINIC} fill={s.tree} />
        <path d="M0 605C300 601 520 607 768 607S1300 601 1536 605V613H0Z" fill={s.bank} />
      </g>
      <rect y={SHORE} width="1536" height="290" fill="url(#lg-water)" />
      <g mask="url(#lg-fm)"><use href="#lg-land" transform={`translate(0 ${SHORE * 2}) scale(1 -1)`} filter="url(#lg-soft)" /></g>
    </svg>
    <svg className="lg-scene lg-ripples" viewBox={BOX} preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <g fill={at === 'night' ? '#DCE8FF' : '#fff'}>{Array.from({ length: 17 }, (_, i) => {
        const w = 26 + i * 6.5 + r() * 40, x = i % 2 ? sx - w / 2 + (r() - 0.5) * (30 + i * 6) : r() * 1536; // every other one lies under the sun or moon
        return <rect key={i} x={r1(x)} y={r1(SHORE + 10 + i * i * 0.36)} width={r1(w)} height={r1(1 + i * 0.05)} rx="1" opacity={i % 2 ? 0.5 : 0.2} style={{ animationDelay: `${r1(-r() * 6)}s` }} />;
      })}</g>
    </svg>
  </>;
});
