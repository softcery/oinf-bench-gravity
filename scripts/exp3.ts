// Scratch experiment 3: ride the new generated track with a simple rider.
import { BIKE, GRAVITY, LEAGUES, type LeagueId } from '../src/inputs.ts';
import { World, type Controls } from '../src/physics.ts';
import { Track } from '../src/tracks.ts';

type Pt = { x: number; y: number };

function segAngle(pts: Pt[], x: number): number {
  let lo = 0;
  let hi = pts.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((pts[mid] as Pt).x < x) lo = mid + 1;
    else hi = mid;
  }
  const i = Math.max(1, Math.min(pts.length - 1, lo));
  const a = pts[i - 1] as Pt;
  const b = pts[i] as Pt;
  if (Math.abs(b.x - a.x) < 1e-12) return 0;
  return Math.atan2(b.y - a.y, b.x - a.x);
}

// Distance from x to the start of the next steep rising / falling face, with
// the face angle (up: radians above horizontal; down: negative) and run length.
type Face = { dist: number; angle: number; len: number };
function findFace(pts: Pt[], x: number, rising: boolean): Face {
  let best: Face = { dist: 1e9, angle: 0, len: 0 };
  let lo = 0;
  let hi = pts.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((pts[mid] as Pt).x < x) lo = mid + 1;
    else hi = mid;
  }
  for (let i = Math.max(0, lo - 1); i < pts.length - 1; i++) {
    const a = pts[i] as Pt;
    const b = pts[i + 1] as Pt;
    if (b.x > x + 12) break;
    if (a.x < x) continue;
    const ang = Math.atan2(b.y - a.y, b.x - a.x);
    if (rising ? ang > 0.72 : ang < -0.72) {
      best = { dist: a.x - x, angle: ang, len: Math.hypot(b.x - a.x, b.y - a.y) };
      break;
    }
  }
  return best;
}

const UP_REQ_MARGIN = 1.0; // extra entry speed on top of the sprint requirement
const DN_TARGET = 3.5; // entry speed off a drop or into a pit
const SHORT_FACE = 1.5; // faces longer than this are sprinted by coasting

// True when the next metres are bumpy: the slope changes sign several times.
const isRoughAhead = (pts: Pt[], x: number, span = 4): boolean => {
  let prev = 0;
  let turns = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const p = pts[i]!;
    const q = pts[i + 1]!;
    if (p.x < x || p.x > x + span) continue;
    const a = Math.atan2(q.y - p.y, q.x - p.x);
    const s = a > 0.06 ? 1 : a < -0.06 ? -1 : 0;
    if (s !== 0 && prev !== 0 && s !== prev) turns++;
    if (s !== 0) prev = s;
  }
  return turns >= 2;
};

const rider = (pts: Pt[], x: number, v: number, angle: number, air: boolean, groundAngle: number, leanLast: number, aEng: number, grav: number): Controls => {
  if (air) {
    // Level the bike in the air.
    const lean = angle > 0.1 ? 1 : angle < -0.1 ? -1 : leanLast;
    return { throttle: 0, lean };
  }
  // Excess pitch above the ground, when fast: a standing wheelie or a dive.
  if (v > 2.5 && angle - groundAngle > 0.35) return { throttle: 0, lean: 1 };
  if (v > 2.5 && groundAngle - angle > 0.35) return { throttle: 0, lean: -1 };
  const frontX = x + BIKE.wheelbase / 2;
  let up = findFace(pts, frontX, true);
  const dn0 = findFace(pts, frontX, false);
  // The far side of the same obstacle is not a drop to brake for.
  if (up.dist < 12 && dn0.dist < up.dist + 2.5) dn0.dist = 1e9;
  const dn = dn0;
  // Throttle for the nearer face. Arriving fast at a rise is fine (it can be
  // braked on the face only from close), arriving slow is fatal; arriving slow
  // off a drop is fine, arriving fast is a crash.
  let throttle = 1;
  let lean = groundAngle > 0.25 ? 1 : 0;
  const handleUp = (f: Face): void => {
    let target: number;
    if (f.len <= SHORT_FACE) {
      // Entry speed with enough along-face velocity to cover the face.
      const dec = Math.max(0.2, grav * Math.sin(f.angle) - aEng);
      target = Math.sqrt(2 * dec * f.len) / Math.cos(f.angle) + UP_REQ_MARGIN;
    } else {
      target = 7.0; // a long face: enter near top speed and gas up it
    }
    if (f.dist < 12) {
      if (v > target + 1.5) throttle = -1; // trim speed on the run-in
      else if (v > target + 0.5 && f.dist < 2) throttle = 0;
      else throttle = 1;
      lean = 1;
    }
  };
  const handleDn = (f: Face): void => {
    if (f.dist < 12) {
      // A climb between the bike and the drop slows it: brake on the flat after.
      if (groundAngle > 0.25 && f.dist > 6) return;
      if (v > DN_TARGET + 0.3) {
        const need = (v * v - DN_TARGET * DN_TARGET) / 16; // distance to brake to target
        throttle = need > f.dist - 0.5 ? -1 : 0;
      } else throttle = 1; // below target: build it
      lean = 0;
    }
  };
  if (up.dist <= dn.dist) handleUp(up);
  else handleDn(dn);
  if (up.dist > 12 && dn.dist > 12) {
    // Bumpy ground: gas through it so the engine recovers each landing.
    if (isRoughAhead(pts, frontX)) return { throttle: 1, lean: 0 };
    // Plain ground: gas on flat and climbs, ease off fast descents.
    if (groundAngle < -0.25 && v > 7.5) throttle = -1;
    else if (groundAngle < -0.25) throttle = v > 5 ? 0 : 1;
    else throttle = 1;
    lean = groundAngle > 0.25 ? 1 : groundAngle < -0.25 ? -1 : 0;
  }
  return { throttle, lean };
};

function rideTrack(seed: number, t: number, league: LeagueId, g: number, dist: number, verbose = false): number {
  const tr = new Track(seed, t);
  tr.extendTo(dist + 60);
  const w = new World(LEAGUES[league], g);
  const b = w.bike;
  const pts = tr.line.points as Pt[];
  for (const p of tr.pointsAfter(30)) w.track.addPoint(p.x, p.y);
  const aEng = LEAGUES[league].torque / (w.mass * BIKE.wheelRadius);
  b.x = 0;
  b.y = BIKE.wheelRadius;
  let leanLast = 0;
  let lastLog = 0;
  const total = Math.round((dist / 7.5 + 10) / BIKE.step);
  for (let i = 0; i < total; i++) {
    const air = !b.contactFront && !b.contactRear;
    const gAng = segAngle(pts, b.x);
    const ctl = rider(pts, b.x, b.vx, b.angle, air, gAng, leanLast, aEng, GRAVITY * g);
    if (!air) leanLast = ctl.lean;
    w.step(ctl);
    if (verbose && (i - lastLog >= 240 || (Number(process.argv[8] ?? 0) === 0 ? (b.x > 69 && b.x < 73) : (b.x > 124 && b.x < 140)))) {
      lastLog = i;
      const f2 = findFace(pts, b.x + BIKE.wheelbase / 2, true);
      const f3 = findFace(pts, b.x + BIKE.wheelbase / 2, false);
      console.log(`  x=${b.x.toFixed(2)} v=${b.vx.toFixed(2)} ang=${(b.angle * 57.3).toFixed(0)} gA=${(gAng * 57.3).toFixed(0)} air=${air} fUp=${f2.dist.toFixed(1)}/${(f2.angle * 57.3).toFixed(0)} fDn=${f3.dist.toFixed(1)}/${(f3.angle * 57.3).toFixed(0)}`);
    }
    if (w.crash !== null) {
      if (verbose) console.log(`  CRASH x=${b.x.toFixed(1)} v=${b.vx.toFixed(1)} ang=${(b.angle * 57.3).toFixed(0)}`);
      return b.x;
    }
  }
  return b.x;
}

if (process.argv[2] === 'one') {
  const r = rideTrack(Number(process.argv[3] ?? 42), Number(process.argv[4] ?? 0), process.argv[5] ?? '100cc', Number(process.argv[6] ?? 1), Number(process.argv[7] ?? 400), true);
  console.log('final', r);
} else {
  for (const t of [0, 0.33, 0.66, 1]) {
    for (const league of ['100cc', '175cc', '220cc', '325cc'] as LeagueId[]) {
      for (const g of [0.5, 1, 1.5]) {
        const r = rideTrack(42, t, league, g, 400);
        const ok = r >= 350;
        if (!ok) console.log(`FAIL t=${t} ${league} ${g}G: stopped at ${r.toFixed(1)}`);
      }
    }
  }
  console.log('done');
}
