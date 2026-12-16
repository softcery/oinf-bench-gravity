// Headless sweep of the chunk passability. Run: node scripts/tracks-sweep.ts
// Each chunk kind passes alone at its largest generated size, entered at the
// league top speed, at each league and each gravity. The chunks come from a
// real difficulty-one track, so the sweep tests the geometry as built.
import { BIKE, LEAGUES, type LeagueId } from '../src/inputs.ts';
import { FRAME_POINTS, World, type Controls, type Vec2 } from '../src/physics.ts';
import { Track, type ChunkKind } from '../src/tracks.ts';

const KINDS: ChunkKind[] = ['slope', 'spike', 'pit', 'stepUp', 'stepDown', 'rough', 'ramp'];
const GRAVITY_LEVELS = [0.5, 0.75, 1, 1.25, 1.5];
let failed = 0;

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

interface Case {
  kind: ChunkKind;
  size: number;
  rel: Vec2[]; // chunk points, rebased so the start is (0, 0)
}

// The largest chunks of each kind in one difficulty-one track. Slopes give
// the two largest rises up and the two largest down.
function worstCases(track: Track, n = 3): Case[] {
  const pts = track.line.points;
  const yAt = (x: number): number => {
    for (const p of pts) if (p.x === x) return p.y;
    return 0;
  };
  const cases: Case[] = [];
  const byKind = new Map<ChunkKind, { c: (typeof track.chunks)[number]; up: boolean }[]>();
  for (const c of track.chunks) {
    if (c.kind === 'flat') continue;
    const y0 = yAt(c.x0);
    const up = yAt(c.x1) >= y0;
    const list = byKind.get(c.kind) ?? [];
    list.push({ c, up });
    byKind.set(c.kind, list);
  }
  for (const [kind, list] of byKind) {
    list.sort((a, b) => b.c.size - a.c.size);
    const picks = kind === 'slope' ? list.filter((e) => e.up).slice(0, 2).concat(list.filter((e) => !e.up).slice(0, 2)) : list.slice(0, n);
    for (const { c } of picks) {
      const y0 = yAt(c.x0);
      const rel: Vec2[] = pts.filter((p) => p.x >= c.x0 && p.x <= c.x1).map((p) => ({ x: p.x - c.x0, y: p.y - y0 }));
      cases.push({ kind, size: c.size, rel });
    }
  }
  return cases;
}

// A rider faces climb features at no more than the weakest bike's top speed,
// the entry the budgets are derived from. Drops and ramps are taken at full speed.
const V_FACE = LEAGUES['100cc'].topSpeed;
const makePolicy = (cap: number): ((s: { v: number; ground: number }) => Controls) => (s) => ({
  throttle: s.v > cap + 0.8 ? -1 : 1,
  lean: s.ground > 0.15 ? 1 : s.ground < -0.15 ? -1 : 0,
});
const FAST: (s: { v: number; ground: number }) => Controls = (s) => ({
  throttle: 1,
  lean: s.ground > 0.15 ? 1 : s.ground < -0.15 ? -1 : 0,
});
const POLICY: Record<ChunkKind, (s: { v: number; ground: number }) => Controls> = {
  slope: makePolicy(V_FACE),
  spike: makePolicy(V_FACE),
  pit: makePolicy(V_FACE),
  stepUp: makePolicy(V_FACE),
  stepDown: FAST,
  rough: makePolicy(V_FACE),
  ramp: FAST,
  flat: FAST,
};
// The ground angle under the bike, for the lean.
function groundAngleOf(w: World): number {
  const b = w.bike;
  const f = w.track.nearest(b.front.x, b.front.y, 0.4);
  const r = w.track.nearest(b.rear.x, b.rear.y, 0.4);
  if (f === null || r === null) return 0;
  return Math.atan2(f.py - r.py, f.px - r.px);
}

// Ride one chunk on flat ground, entered at the league top speed.
function rideCase(c: Case, league: LeagueId, g: number): string | null {
  const w = new World(LEAGUES[league], g);
  const b = w.bike;
  const x0 = 40; // flat run-in, then the chunk
  const x1 = x0 + (c.rel[c.rel.length - 1] as Vec2).x;
  const yEnd = (c.rel[c.rel.length - 1] as Vec2).y;
  w.track.addPoint(x0, 0);
  for (let i = 1; i < c.rel.length; i++) {
    const p = c.rel[i] as Vec2;
    w.track.addPoint(x0 + p.x, p.y);
  }
  w.track.addPoint(x1 + 60, yEnd);
  const v = LEAGUES[league].topSpeed;
  b.x = x0 - 20;
  b.y = BIKE.wheelRadius;
  b.angle = 0;
  b.vx = v;
  b.front.x = b.x + BIKE.wheelbase / 2;
  b.rear.x = b.x - BIKE.wheelbase / 2;
  b.front.y = BIKE.wheelRadius;
  b.rear.y = BIKE.wheelRadius;
  b.front.vx = v;
  b.rear.vx = v;
  b.front.spinRate = -v / BIKE.wheelRadius;
  b.rear.spinRate = -v / BIKE.wheelRadius;
  const end = x1 + 20;
  const policy = POLICY[c.kind];
  let maxD = 0;
  const total = Math.round(25 / BIKE.step);
  for (let i = 0; i < total && b.x < end; i++) {
    const air = !b.contactFront && !b.contactRear;
    // In the air, level the bike against its angle.
    const ctl = air
      ? { throttle: 0, lean: b.angle > 0.1 ? 1 : b.angle < -0.1 ? -1 : 0 }
      : policy({ v: b.vx, ground: groundAngleOf(w) });
    w.step(ctl);
    maxD = Math.max(maxD, minDepth(w));
    if (w.crash !== null) return `crash at x ${b.x.toFixed(1)}`;
  }
  if (b.x < end) return `stall at x ${b.x.toFixed(1)} of ${end.toFixed(1)}`;
  if (maxD > 1e-6) return `depth ${(maxD * 1000).toFixed(2)} mm`;
  if (b.vx < 0.5) return `slow ${b.vx.toFixed(2)} m/s`;
  return null;
}

const track = new Track(42, 1);
track.extendTo(3000);
const cases = worstCases(track);
console.log(`${cases.length} worst-case chunks from a 3000 m difficulty-one track`);
for (const c of cases) console.log(`  ${c.kind} size ${c.size.toFixed(2)}`);
for (const id of Object.keys(LEAGUES) as LeagueId[]) {
  for (const g of GRAVITY_LEVELS) {
    for (const c of cases) {
      const fail = rideCase(c, id, g);
      if (fail !== null) {
        failed++;
        console.log(`FAIL ${id} g=${g} ${c.kind} ${c.size.toFixed(2)}: ${fail}`);
      }
    }
  }
}
console.log(failed === 0 ? 'sweep clean: all worst-case chunks pass at every league and gravity' : `${failed} case(s) fail`);
process.exit(failed === 0 ? 0 : 1);
