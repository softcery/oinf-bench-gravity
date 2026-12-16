// Scratch experiment 3: ride the new generated track with a simple rider.
import { BIKE, LEAGUES, type LeagueId } from '../src/inputs.ts';
import { World, type Controls } from '../src/physics.ts';
import { Track } from '../src/tracks.ts';

type Pt = { x: number; y: number };

function segAngle(pts: Pt[], x: number): number {
  let i = 0;
  let lo = 0;
  let hi = pts.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((pts[mid] as Pt).x < x) lo = mid + 1;
    else hi = mid;
  }
  i = Math.max(1, Math.min(pts.length - 1, lo));
  const a = pts[i - 1] as Pt;
  const b = pts[i] as Pt;
  if (Math.abs(b.x - a.x) < 1e-12) return 0;
  return Math.atan2(b.y - a.y, b.x - a.x);
}

// Steepest rising / falling face starting within [x0, x1].
function faceAhead(pts: Pt[], x0: number, x1: number): { up: number; down: number } {
  let up = 0;
  let down = 0;
  let i = 0;
  let lo = 0;
  let hi = pts.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((pts[mid] as Pt).x < x0) lo = mid + 1;
    else hi = mid;
  }
  i = Math.max(0, lo);
  for (; i < pts.length - 1; i++) {
    const a = pts[i] as Pt;
    const b = pts[i + 1] as Pt;
    if (b.x > x1) break;
    if (a.x < x0 - 0.5) continue;
    const ang = Math.atan2(b.y - a.y, b.x - a.x);
    if (ang > up) up = ang;
    if (ang < down) down = ang;
  }
  return { up, down };
}

const rider = (
  pts: Pt[],
  x: number,
  v: number,
  angle: number,
  air: boolean,
  groundAngle: number,
  leanLast: number,
): Controls => {
  if (air) {
    // Level the bike in the air.
    const lean = angle > 0.1 ? 1 : angle < -0.1 ? -1 : leanLast;
    return { throttle: 0, lean };
  }
  // Excess pitch above the ground, when fast: a standing wheelie or a dive.
  if (v > 3 && angle - groundAngle > 0.3) return { throttle: 0, lean: 1 };
  if (v > 3 && groundAngle - angle > 0.3) return { throttle: 0, lean: -1 };
  const f = faceAhead(pts, x + 0.5, x + 3.5);
  if (f.up > 0.8) {
    // A steep face or wall ahead: come in slow.
    const target = 4.5;
    const throttle = v > target ? -1 : v < target - 1.3 ? 1 : 0;
    return { throttle, lean: groundAngle > 0.3 ? 1 : 0 };
  }
  if (f.down < -0.8) {
    // A drop or pit ahead: come in slow.
    const target = 3.5;
    const throttle = v > target ? -1 : v < target - 1.3 ? 1 : 0;
    return { throttle, lean: 0 };
  }
  if (groundAngle > 0.32) {
    // A climb: nose down for traction, gas when slow.
    return { throttle: v < 5.5 ? 1 : 0, lean: 1 };
  }
  if (groundAngle < -0.32) {
    // A descent: nose up, gas when slow, brake when fast.
    return { throttle: v < 5 ? 1 : v > 7.5 ? -1 : 0, lean: -1 };
  }
  return { throttle: 1, lean: 0 };
};

function rideTrack(seed: number, t: number, league: LeagueId, g: number, dist: number, verbose = false): number {
  const tr = new Track(seed, t);
  tr.extendTo(dist + 60);
  const w = new World(LEAGUES[league], g);
  const b = w.bike;
  const pts = tr.line.points as Pt[];
  // Copy all points onto the world line.
  for (const p of tr.pointsAfter(30)) w.track.addPoint(p.x, p.y);
  b.x = 0;
  b.y = BIKE.wheelRadius;
  let leanLast = 0;
  const total = Math.round((dist / 7.5 + 8) / BIKE.step);
  let lastLog = 0;
  for (let i = 0; i < total; i++) {
    const air = !b.contactFront && !b.contactRear;
    const gAng = segAngle(pts, b.x);
    const ctl = rider(pts, b.x, b.vx, b.angle, air, gAng, leanLast);
    if (!air) leanLast = ctl.lean;
    w.step(ctl);
    if (verbose && i - lastLog >= 240) {
      lastLog = i;
      console.log(`  x=${b.x.toFixed(1)} v=${b.vx.toFixed(1)} ang=${(b.angle * 57.3).toFixed(0)} air=${air}`);
    }
    if (w.crash !== null) {
      if (verbose) console.log(`  CRASH x=${b.x.toFixed(1)} v=${b.vx.toFixed(1)} ang=${(b.angle * 57.3).toFixed(0)}`);
      return b.x;
    }
  }
  return b.x;
}


// trace the approach to the tooth at 170.3
{
  const tr = new Track(42, 0);
  tr.extendTo(220);
  const w = new World(LEAGUES['100cc'], 1);
  const b = w.bike;
  const pts = tr.line.points as Pt[];
  for (const p of tr.pointsAfter(30)) w.track.addPoint(p.x, p.y);
  b.x = 0; b.y = BIKE.wheelRadius;
  let leanLast = 0;
  for (let i = 0; i < 9000 && b.x < 172; i++) {
    const air = !b.contactFront && !b.contactRear;
    const gAng = segAngle(pts, b.x);
    const ctl = rider(pts, b.x, b.vx, b.angle, air, gAng, leanLast);
    if (!air) leanLast = ctl.lean;
    if (b.x > 164) console.log(`x=${b.x.toFixed(2)} v=${b.vx.toFixed(2)} ang=${(b.angle*57.3).toFixed(1)} gA=${(gAng*57.3).toFixed(1)} air=${air} th=${ctl.throttle} ln=${ctl.lean}`);
    w.step(ctl);
    if (w.crash !== null) { console.log('CRASH', b.x.toFixed(2)); break; }
  }
  console.log('final x', b.x.toFixed(2));
}
