// The town plan: one coloured road per failure reason, all starting at the depot. No 3D code here, so it can be tested.
export interface P { x: number; z: number }
export interface Lot { line: number; at: number; road: P; house: P; turn: number }
export type Kind = 'waiting' | 'desk' | 'booked' | 'closed';
export interface TownRow { id: string; name: string; reason: string; kind: Kind; note: string }

export const LINES = [
  { reason: 'CUSTOMER_NOT_REACHABLE', color: '#e2362f', pts: [[-4, 0], [-13, 0], [-21, -8], [-46, -8]] },
  { reason: 'ADDRESS_ISSUE', color: '#1557d6', pts: [[2, -3], [2, -15], [10, -23], [44, -23]] },
  { reason: 'COD_NOT_READY', color: '#ffb400', pts: [[4, 0], [14, 0], [22, -8], [47, -8]] },
  { reason: 'FUTURE_DELIVERY_REQUESTED', color: '#0a9d5c', pts: [[2.6, 3], [2.6, 9], [10.6, 17], [42, 17]] },
  { reason: 'CUSTOMER_REFUSED', color: '#8b45d6', pts: [[-2.6, 3], [-2.6, 9], [-10.6, 17], [-42, 17]] },
] as const;
export const HUB = { w: 11, d: 8 };
export const LAKE = { x: -26, z: -25, rx: 13, rz: 6.5 };
export const HOUSE_GAP = 5.3;

const dist = (a: P, b: P) => Math.hypot(a.x - b.x, a.z - b.z);

/** Points half a unit apart along a road, with its corners rounded. */
export function road(pts: readonly (readonly number[])[]): P[] {
  const c = pts.map(([x, z]) => ({ x: x!, z: z! }));
  const rough: P[] = [c[0]!];
  for (let i = 1; i < c.length - 1; i++) {
    const [a, b, d] = [c[i - 1]!, c[i]!, c[i + 1]!];
    const cut = (to: P) => { const l = dist(b, to), r = Math.min(3.5, l / 2) / l; return { x: b.x + (to.x - b.x) * r, z: b.z + (to.z - b.z) * r }; };
    const [p, q] = [cut(a), cut(d)];
    for (let t = 0; t <= 8; t++) { const u = t / 8, v = 1 - u; rough.push({ x: v * v * p.x + 2 * v * u * b.x + u * u * q.x, z: v * v * p.z + 2 * v * u * b.z + u * u * q.z }); }
  }
  rough.push(c.at(-1)!);
  return resample(rough, 0.5);
}

export function resample(pts: P[], step: number): P[] {
  const out = [pts[0]!];
  let need = step;
  for (let i = 1; i < pts.length; i++) {
    const [a, b] = [pts[i - 1]!, pts[i]!];
    const l = dist(a, b);
    let at = need;
    for (; at <= l; at += step) out.push({ x: a.x + ((b.x - a.x) * at) / l, z: a.z + ((b.z - a.z) * at) / l });
    need = at - l;
  }
  return out;
}

export const heading = (pts: P[], i: number): P => {
  const a = pts[Math.max(0, i - 1)]!, b = pts[Math.min(pts.length - 1, i + 1)]!;
  const l = dist(a, b) || 1;
  return { x: (b.x - a.x) / l, z: (b.z - a.z) / l };
};

export const ROADS = LINES.map((l) => road(l.pts));

/** Left lane out, a turn at the end, and the left lane back: India drives on the left. */
export function lane(pts: P[]): P[] {
  const side = 0.86;
  const run = (p: P[]) => p.map((q, i) => { const h = heading(p, i); return { x: q.x + h.z * side, z: q.z - h.x * side }; });
  const turn = (p: P[]) => { const c = p.at(-1)!, h = heading(p, p.length - 1); return [1, 2, 3, 4, 5].map((k) => { const a = (k / 6) * Math.PI, f = Math.sin(a) * side, s = Math.cos(a) * side; return { x: c.x + h.z * s + h.x * f, z: c.z - h.x * s + h.z * f }; }); };
  const back = [...pts].reverse();
  const out = run(pts), home = run(back);
  return resample([...out, ...turn(pts), ...home, ...turn(back), out[0]!], 0.25);
}

export function onHub(p: P, margin: number) { return Math.abs(p.x) < HUB.w / 2 + margin && Math.abs(p.z) < HUB.d / 2 + margin; }
export function onLake(p: P, margin: number) { return ((p.x - LAKE.x) / (LAKE.rx + margin)) ** 2 + ((p.z - LAKE.z) / (LAKE.rz + margin)) ** 2 < 1; }
export const toRoad = (p: P) => Math.min(...ROADS.flatMap((r) => r.map((q) => dist(p, q))));

/** House plots beside each road, nearest the depot first, never on another road, plot, the depot or the lake. */
export const LOTS: Lot[] = (() => {
  const lots: Lot[] = [];
  ROADS.forEach((pts, line) => {
    for (let i = 12; i < pts.length - 2; i++) {
      const h = heading(pts, i);
      for (const s of [1, -1]) {
        const at = pts[i]!;
        const house = { x: at.x + h.z * 4.5 * s, z: at.z - h.x * 4.5 * s };
        if (toRoad(house) < 4.4 || onHub(house, 2.6) || onLake(house, 2.6) || lots.some((l) => dist(l.house, house) < HOUSE_GAP)) continue;
        lots.push({ line, at: i, road: at, house, turn: Math.atan2(at.x - house.x, at.z - house.z) });
      }
    }
  });
  return lots;
})();

const lineOf = (reason: string) => Math.max(0, LINES.findIndex((l) => l.reason === reason));

/** Gives each customer a plot on their road. People keep their plot; when a road is full, the oldest are left out. */
export function assign(rows: TownRow[], now: Map<string, number>): Map<string, number> {
  const next = new Map<string, number>();
  LINES.forEach((_, line) => {
    const plots = LOTS.flatMap((l, i) => (l.line === line ? [i] : []));
    const mine = rows.filter((r) => lineOf(r.reason) === line).slice(0, plots.length);
    for (const r of mine) if (now.has(r.id)) next.set(r.id, now.get(r.id)!);
    const taken = new Set(next.values());
    const free = plots.filter((i) => !taken.has(i));
    for (const r of mine) if (!next.has(r.id)) next.set(r.id, free.shift()!);
  });
  return next;
}

/** Sky follows the clock in India. */
export const mood = (hour: number): 'day' | 'golden' | 'night' => (hour >= 7 && hour < 16.5 ? 'day' : (hour >= 5.5 && hour < 7) || (hour >= 16.5 && hour < 18.75) ? 'golden' : 'night');
