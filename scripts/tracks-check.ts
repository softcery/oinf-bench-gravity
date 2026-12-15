// Headless check of the tracks acceptance. Run: node scripts/tracks-check.ts
import { BIKE, LEAGUES, type LeagueId } from '../src/inputs.ts';
import { FRAME_POINTS, World, type Controls, type Vec2 } from '../src/physics.ts';
import { TOPS, Track, buildFeature, type FeatureKind, type Rng } from '../src/tracks.ts';

const KINDS: FeatureKind[] = ['rough', 'climb', 'descent', 'stepUp', 'stepDown', 'pit', 'ramp', 'drop', 'spike'];
let failed = 0;

function check(name: string, ok: boolean, detail = ''): void {
  if (!ok) failed++;
  console.log(`${ok ? 'pass' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`);
}

// 1. Two tracks from one seed and one difficulty give the same points.
{
  const a = new Track(42, 'medium');
  a.extendTo(3000);
  const b = new Track(42, 'medium');
  b.extendTo(3000);
  const key = (t: Track) => t.line.points.map((p) => `${p.x},${p.y}`).join('|');
  check('two tracks from one seed give the same points', key(a) === key(b), `${a.line.points.length} points`);
  const c = new Track(43, 'medium');
  c.extendTo(3000);
  check('two seeds give different tracks', key(c) !== key(a));
}

// 2. The line keeps x strictly increasing and every point is whole millimetres.
{
  const t = new Track(42, 'easy');
  t.extendTo(4000);
  let mm = true;
  let inc = true;
  for (let i = 0; i < t.line.points.length; i++) {
    const p = t.line.points[i] as Vec2;
    if (Math.abs(p.x * 1000 - Math.round(p.x * 1000)) > 1e-6 || Math.abs(p.y * 1000 - Math.round(p.y * 1000)) > 1e-6)
      mm = false;
    if (i > 0 && p.x <= (t.line.points[i - 1] as Vec2).x) inc = false;
  }
  check('points are whole millimetres', mm);
  check('x strictly increases', inc, `${t.line.points.length} points, ${t.features.length} features`);
  let minY = 0;
  let maxY = 0;
  for (const p of t.line.points) {
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  check('the track stays near the start level', minY >= -3 && maxY <= 3, `y ${minY.toFixed(2)} to ${maxY.toFixed(2)} m`);
}

// 3. The generator picks by weight and does not pick one kind twice in a row.
{
  const t = new Track(42, 'hard');
  t.extendTo(3000);
  let rep = false;
  for (let i = 1; i < t.features.length; i++) {
    if (t.features[i]?.kind === t.features[i - 1]?.kind) rep = true;
  }
  check('no feature kind twice in a row', !rep, `${t.features.length} features`);
  const kinds = new Set(t.features.map((f) => f.kind));
  check('hard uses every feature kind', kinds.size === KINDS.length, [...kinds].join(' '));
  const e = new Track(42, 'easy');
  e.extendTo(4000);
  const ke = new Set(e.features.map((f) => f.kind));
  check('easy never reaches the top kinds', !ke.has('ramp') && !ke.has('spike'), [...ke].join(' '));
}

// The mean size of one kind in a distance band, or null when too few samples.
function bandMean(t: Track, from: number, to: number, kind: FeatureKind): number | null {
  const sizes = t.features.filter((f) => f.kind === kind && f.x0 >= from && f.x0 < to).map((f) => f.size);
  if (sizes.length < 3) return null;
  return sizes.reduce((a, b) => a + b, 0) / sizes.length;
}

// 4. The track grows harder with distance. Hard gives larger features than Easy.
{
  const easy = new Track(42, 'easy');
  easy.extendTo(4000);
  const hard = new Track(42, 'hard');
  hard.extendTo(4000);
  // Easy rises from 1 to 4 over 2000 m. The bands stay in different ranges.
  const kinds: FeatureKind[] = ['rough', 'climb', 'descent', 'stepDown', 'pit', 'stepUp'];
  let ok = true;
  const detail: string[] = [];
  for (const k of kinds) {
    const a = bandMean(easy, 1000, 1700, k);
    const b = bandMean(easy, 2000, 2800, k);
    if (a === null || b === null || b <= a) {
      ok = false;
      detail.push(`${k} ${a?.toFixed(3)} -> ${b?.toFixed(3)}`);
    }
  }
  check('easy grows harder with distance', ok, detail.join(' ') || 'all kinds larger later');
  // Hard is at its top by 1000 m, Easy still rises at the same place.
  let ok2 = true;
  const detail2: string[] = [];
  for (const k of kinds) {
    const h = bandMean(hard, 1300, 2800, k);
    const e = bandMean(easy, 1300, 2800, k);
    if (h === null || e === null || h <= e) {
      ok2 = false;
      detail2.push(`${k} ${h?.toFixed(3)} vs ${e?.toFixed(3)}`);
    }
  }
  check('hard gives larger features than easy at the same distance', ok2, detail2.join(' ') || 'all kinds larger');
}

// 5. The track is angular: long straight segments and sudden slope changes.
{
  const t = new Track(42, 'hard');
  t.extendTo(3000);
  const pts = t.line.points;
  const lengths: number[] = [];
  let short = 0;
  let maxTurn = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1] as Vec2;
    const b = pts[i] as Vec2;
    const l = Math.hypot(b.x - a.x, b.y - a.y);
    lengths.push(l);
    if (l < 0.15) short++;
    if (i >= 2) {
      const c = pts[i - 2] as Vec2;
      const a1 = Math.atan2(b.y - a.y, b.x - a.x);
      const a2 = Math.atan2(a.y - c.y, a.x - c.x);
      let d = Math.abs(a1 - a2) % Math.PI;
      if (d > Math.PI / 2) d = Math.PI - d;
      maxTurn = Math.max(maxTurn, d);
    }
  }
  const mean = lengths.reduce((x, y) => x + y, 0) / lengths.length;
  const sd = Math.sqrt(lengths.reduce((x, y) => x + (y - mean) ** 2, 0) / lengths.length);
  check('the track is long straight segments', short / lengths.length < 0.1, `mean ${mean.toFixed(2)} m, ${(100 * (1 - short / lengths.length)).toFixed(1)}% over 0.15 m`);
  check('the slopes change abruptly', maxTurn > 0.17, `${((maxTurn * 180) / Math.PI).toFixed(1)} deg`);
  check('the segment lengths are uneven', sd / mean > 0.1, `cv ${(sd / mean).toFixed(2)}`);
}

// Minimum depth of any body inside the line, metres. Positive is inside.
function minDepth(w: World): number {
  const b = w.bike;
  let d = 0;
  for (const wl of [b.front, b.rear]) {
    const c = w.track.nearest(wl.x, wl.y, 0.5);
    if (c !== null) {
      const sgn = (wl.x - c.px) * c.nx + (wl.y - c.py) * c.ny;
      d = Math.max(d, wl.radius - sgn);
    }
  }
  const cos = Math.cos(b.angle);
  const sin = Math.sin(b.angle);
  for (const fp of FRAME_POINTS) {
    const wx = b.x + fp.x * cos - fp.y * sin;
    const wy = b.y + fp.x * sin + fp.y * cos;
    const c = w.track.nearest(wx, wy, 0.5);
    if (c !== null) {
      const sgn = (wx - c.px) * c.nx + (wy - c.py) * c.ny;
      d = Math.max(d, -sgn);
    }
  }
  return d;
}

// Worst case draws: longest length, most bumps, widest gaps.
const WORST: Rng = { int: (hi: number) => hi - 1, float: () => 1 };

// Control policy of one feature kind; return-climb features coast while fast,
// gas while slow, so they climb the return.
type State = { x: number; v: number; air: boolean };
const GAS: Controls = { throttle: 1, lean: 0 };
const SLOW: (s: State) => Controls = (s) => (s.v < 3 ? GAS : { throttle: 0, lean: 0 });
// Coast to the face, then gas up it, as a rider would.
const STEP: (s: State) => Controls = (s) => (s.x < 186 ? { throttle: 0, lean: 0 } : GAS);
const POLICY: Record<FeatureKind, (s: State) => Controls> = {
  rough: () => GAS,
  climb: () => GAS,
  descent: SLOW,
  stepUp: STEP,
  stepDown: SLOW,
  pit: () => GAS,
  ramp: () => GAS,
  drop: SLOW,
  spike: () => GAS,
};

// Ride one feature of its top size on flat ground. Returns a failure reason.
function rideFeature(kind: FeatureKind, league: LeagueId, g: number): string | null {
  const w = new World(LEAGUES[league], g);
  const b = w.bike;
  // One top feature at the run-in end, then a flat run-out.
  const pts = buildFeature(kind, TOPS[kind], WORST);
  const x0 = 190;
  let x1 = x0;
  let yLast = 0;
  for (const [dx, dy] of pts) {
    x1 = x0 + dx;
    yLast = dy;
  }
  for (const [dx, dy] of pts) w.track.addPoint(x0 + dx, dy);
  w.track.addPoint(x1 + 60, yLast);
  // Bike 20 m before the feature at 5 m/s.
  b.x = 170;
  b.y = BIKE.wheelRadius;
  b.angle = 0;
  b.vx = 5;
  b.front.x = 170 + BIKE.wheelbase / 2;
  b.rear.x = 170 - BIKE.wheelbase / 2;
  b.front.y = BIKE.wheelRadius;
  b.rear.y = BIKE.wheelRadius;
  b.front.vx = 5;
  b.rear.vx = 5;
  b.front.spinRate = -5 / BIKE.wheelRadius;
  b.rear.spinRate = -5 / BIKE.wheelRadius;
  const end = x1 + 20;
  let maxD = 0;
  const total = Math.round(25 / BIKE.step);
  for (let i = 0; i < total && b.x < end; i++) {
    const s: State = { x: b.x, v: b.vx, air: !b.contactFront && !b.contactRear };
    w.step(POLICY[kind](s));
    maxD = Math.max(maxD, minDepth(w));
    if (w.crash !== null) return `crashed at x ${b.x.toFixed(1)}`;
  }
  if (b.x < end) return `stalled at x ${b.x.toFixed(1)} of ${end.toFixed(1)}`;
  if (maxD > 1e-6) return `body in the line ${(maxD * 1000).toFixed(2)} mm`;
  if (b.vx < 0.5) return `too slow at the end, ${b.vx.toFixed(2)} m/s`;
  return null;
}

// 6. Each feature kind passes alone at its top size, 100cc at 0.5G and 1.5G.
for (const kind of KINDS) {
  for (const g of [0.5, 1.5]) {
    const fail = rideFeature(kind, '100cc', g);
    check(`top ${kind} passes alone at 100cc ${g}G`, fail === null, fail ?? 'pass');
  }
}

console.log(failed === 0 ? 'all checks pass' : `${failed} check(s) fail`);
process.exit(failed === 0 ? 0 : 1);
