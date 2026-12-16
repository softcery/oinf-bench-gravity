import { BIKE, LEAGUES, type LeagueId } from '../src/inputs.ts';
import { World, type Controls } from '../src/physics.ts';
import { Track } from '../src/tracks.ts';
type Pt = { x: number; y: number };
function segAngle(pts: Pt[], x: number): number {
  let lo = 0, hi = pts.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if ((pts[mid] as Pt).x < x) lo = mid + 1; else hi = mid; }
  const i = Math.max(1, Math.min(pts.length - 1, lo));
  const a = pts[i - 1] as Pt, b = pts[i] as Pt;
  return Math.abs(b.x - a.x) < 1e-12 ? 0 : Math.atan2(b.y - a.y, b.x - a.x);
}
function faceAhead(pts: Pt[], x0: number, x1: number): { up: number; down: number } {
  let up = 0, down = 0, lo = 0, hi = pts.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if ((pts[mid] as Pt).x < x0) lo = mid + 1; else hi = mid; }
  for (let i = Math.max(0, lo); i < pts.length - 1; i++) {
    const a = pts[i] as Pt, b = pts[i + 1] as Pt;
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
  // Excess pitch above the ground: a standing wheelie.
  if (angle - groundAngle > 0.3) return { throttle: 0, lean: 1 };
  if (groundAngle - angle > 0.3) return { throttle: 0, lean: -1 };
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
const [t, league, g] = [Number(process.argv[2] ?? 0), (process.argv[3] ?? "100cc") as LeagueId, Number(process.argv[4] ?? 1)];
const tr = new Track(42, t);
tr.extendTo(500);
const w = new World(LEAGUES[league], g);
const b = w.bike;
const pts = tr.line.points as Pt[];
for (const p of tr.pointsAfter(30)) w.track.addPoint(p.x, p.y);
b.x = 0; b.y = BIKE.wheelRadius;
let leanLast = 0; let logT = 0;
const total = Math.round((460 / 7.5 + 8) / BIKE.step);
for (let i = 0; i < total; i++) {
  const air = !b.contactFront && !b.contactRear;
  const ctl = rider(pts, b.x, b.vx, air, leanLast);
  if (!air) leanLast = ctl.lean;
  w.step(ctl);
  if (i % 120 === 0) console.log(`x=${b.x.toFixed(1)} v=${b.vx.toFixed(1)} a=${(b.angle*57.3).toFixed(0)} air=${air} ang=${(segAngle(pts,b.x)*57.3).toFixed(0)}`);
  if (w.crash !== null) {
    console.log(`CRASH at x=${b.x.toFixed(1)} v=${b.vx.toFixed(1)} angle=${(b.angle*57.3).toFixed(0)} air=${air}`);
    const idx = Math.max(0, tr.chunks.findIndex((c) => c.x1 >= b.x) - 6);
    for (const c of tr.chunks.slice(idx, idx + 8))
      console.log(`  chunk ${c.kind} x ${c.x0.toFixed(1)}..${c.x1.toFixed(1)} size ${c.size.toFixed(2)}`);
    break;
  }
}
