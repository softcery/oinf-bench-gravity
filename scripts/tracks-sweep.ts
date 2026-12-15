// Headless sweep of the tracks range tops. Run: node scripts/tracks-sweep.ts
// Each feature of its top size passes alone at each league and each gravity.
import { BIKE, LEAGUES, type LeagueId } from '../src/inputs.ts';
import { FRAME_POINTS, World, type Controls } from '../src/physics.ts';
import { TOPS, buildFeature, type FeatureKind, type Rng } from '../src/tracks.ts';

const KINDS: FeatureKind[] = ['rough', 'climb', 'descent', 'stepUp', 'stepDown', 'pit', 'ramp', 'drop', 'spike'];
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

function ride(kind: FeatureKind, league: LeagueId, g: number): string | null {
  const w = new World(LEAGUES[league], g);
  const b = w.bike;
  const pts = buildFeature(kind, TOPS[kind], WORST);
  const x0 = 190;
  const x1 = x0 + pts[pts.length - 1][0];
  const yLast = pts[pts.length - 1][1];
  for (const [dx, dy] of pts) w.track.addPoint(x0 + dx, dy);
  w.track.addPoint(x1 + 60, yLast);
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
    if (w.crash !== null) return `crash at x ${b.x.toFixed(1)}`;
  }
  if (b.x < end) return `stall at x ${b.x.toFixed(1)} of ${end.toFixed(1)}`;
  if (maxD > 1e-6) return `depth ${(maxD * 1000).toFixed(2)} mm`;
  if (b.vx < 0.5) return `slow ${b.vx.toFixed(2)} m/s`;
  return null;
}

for (const id of Object.keys(LEAGUES) as LeagueId[]) {
  for (const g of GRAVITY_LEVELS) {
    for (const kind of KINDS) {
      const fail = ride(kind, id, g);
      if (fail !== null) {
        failed++;
        console.log(`FAIL ${id} g=${g} ${kind}: ${fail}`);
      }
    }
  }
}
console.log(failed === 0 ? 'sweep clean: all top features pass at every league and gravity' : `${failed} case(s) fail`);
process.exit(failed === 0 ? 0 : 1);
