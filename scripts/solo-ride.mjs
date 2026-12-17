// Shared ride measures for the range-top derivation and the headless checks.
// Node runs the TypeScript sources directly. Nothing here belongs to a game layer.
import { BIKE_INPUTS, LEAGUES } from '../src/bike-inputs.ts';
import { FRAME_POINTS, Track, World } from '../src/physics.ts';
import { emitSoloFeature } from '../src/tracks.ts';

// Intrusion ceiling, m; the physics checks hold the same limit.
export const INTRUSION_LIMIT = 0.01;

// Deepest intrusion below the line, m: wheel overlap by circle distance to nearby
// segments, frame points by depth under the line height at their x.
export function intrusion(w) {
  const b = w.bike;
  const rad = BIKE_INPUTS.wheelRadiusM;
  const pts = w.track.points;
  let worst = 0;
  for (const wheel of [0, 1]) {
    const c = b.wheelCenter(wheel);
    const [lo, hi] = w.track.segmentRange(c.x - rad - 0.05, c.x + rad + 0.05);
    for (let i = lo; i <= hi && i < lo + 64; i++) {
      const a = pts[i];
      const z = pts[i + 1];
      if (!a || !z) continue;
      const dx = z.x - a.x;
      const dy = z.y - a.y;
      const len2 = dx * dx + dy * dy;
      if (len2 === 0) continue;
      let t = ((c.x - a.x) * dx + (c.y - a.y) * dy) / len2;
      t = Math.max(0, Math.min(1, t));
      const d = Math.hypot(c.x - (a.x + t * dx), c.y - (a.y + t * dy));
      worst = Math.max(worst, rad - d);
    }
  }
  for (let i = 0; i < FRAME_POINTS.length; i++) {
    const p = b.framePoint(i);
    worst = Math.max(worst, w.track.yAt(p.x) - p.y);
  }
  return worst;
}

// One solo ride with the careful rider: gas, coast with lean forward past 0.3 rad nose
// up, brake with lean forward past 1.0 rad. Pass means the bike crosses the exit with
// no crash, no stall and shallow intrusion.
export function soloRide(kind, sizeMm, leagueKey, gravityLevel) {
  const track = new Track();
  emitSoloFeature(track, kind, sizeMm);
  const endX = track.points[track.points.length - 1].x - 2;
  const w = new World(track, LEAGUES[leagueKey], gravityLevel);
  w.placeAtRest(1);
  const b = w.bike;
  const stallSteps = Math.round(3 / w.stepS);
  let lastProgress = 0;
  let maxX = b.frameX;
  let worst = 0;
  const maxSteps = Math.round(30 / w.stepS);
  for (let i = 0; i < maxSteps; i++) {
    const angle = b.frameAngle;
    let controls;
    if (angle > 1.0) controls = { throttle: -1, lean: 1 };
    else if (angle > 0.3) controls = { throttle: 0, lean: b.frameOmega > -0.5 ? 1 : 0 };
    else controls = { throttle: 1, lean: 0 };
    w.step(controls);
    if (w.crashed) return { passed: false, why: 'crash' };
    worst = Math.max(worst, intrusion(w));
    if (b.frameX > maxX + 0.25) {
      maxX = b.frameX;
      lastProgress = i;
    } else if (i - lastProgress > stallSteps) return { passed: false, why: 'stall' };
    if (b.frameX >= endX) return { passed: worst <= INTRUSION_LIMIT, why: `intrusion ${worst.toFixed(4)} m` };
  }
  return { passed: false, why: 'timeout' };
}
