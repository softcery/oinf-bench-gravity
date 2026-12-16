// Scratch experiment: what can the bike do at bike-scale features?
import { BIKE, LEAGUES, type LeagueId } from '../src/inputs.ts';
import { World, type Controls } from '../src/physics.ts';

const GAS: Controls = { throttle: 1, lean: 0 };
const COAST: Controls = { throttle: 0, lean: 0 };

// Build a track: 20 m flat, feature points (abs y), then 60 m flat at feature end level.
function buildWorld(league: LeagueId, g: number, pts: Array<[number, number]>): World {
  const w = new World(LEAGUES[league], g);
  for (const [px, py] of pts) w.track.addPoint(px, py);
  const last = pts[pts.length - 1] as [number, number];
  w.track.addPoint(last[0] + 60, last[1]);
  return w;
}

// Ride from a given start x with given speed and a policy; report end x, min y-margin, crash.
function ride(
  w: World,
  startV: number,
  policy: (x: number, v: number, air: boolean) => Controls,
  endX: number,
): { x: number; v: number; crash: boolean; airTime: number } {
  const b = w.bike;
  const g = w.gravity;
  const gy = (x: number) => {
    const pts = w.track.points;
    if (x <= (pts[0] as { x: number }).x) return (pts[0] as { y: number }).y;
    for (let i = 1; i < pts.length; i++) {
      const p = pts[i - 1] as { x: number; y: number };
      const q = pts[i] as { x: number; y: number };
      if (x <= q.x) return p.y + ((q.y - p.y) * (x - p.x)) / (q.x - p.x);
    }
    const last = pts[pts.length - 1] as { x: number; y: number };
    return last.y;
  };
  const x0 = 170;
  const ground = gy(x0);
  b.x = x0;
  b.y = ground + BIKE.wheelRadius;
  b.angle = 0;
  b.vx = startV;
  b.vy = 0;
  b.spin = 0;
  b.front.x = x0 + BIKE.wheelbase / 2;
  b.rear.x = x0 - BIKE.wheelbase / 2;
  b.front.y = ground + BIKE.wheelRadius;
  b.rear.y = ground + BIKE.wheelRadius;
  b.front.vx = startV;
  b.rear.vx = startV;
  b.front.vy = 0;
  b.rear.vy = 0;
  b.front.spinRate = -startV / BIKE.wheelRadius;
  b.rear.spinRate = -startV / BIKE.wheelRadius;
  w.ramp = 1;
  let airTime = 0;
  const total = Math.round(20 / BIKE.step);
  for (let i = 0; i < total && b.x < endX; i++) {
    const air = !b.contactFront && !b.contactRear;
    if (air) airTime += BIKE.step;
    w.step(policy(b.x, b.vx, air));
    if (w.crash !== null) return { x: b.x, v: b.vx, crash: true, airTime };
  }
  return { x: b.x, v: b.vx, crash: false, airTime };
}

for (const lg of ['100cc', '325cc'] as LeagueId[]) {
  for (const g of [0.5, 1, 1.5]) {
    console.log(`\n=== ${lg} ${g}G ===`);
    // 1. steady climb: what angle can we hold from 20 m flat at full throttle?
    for (const deg of [15, 20, 25, 30, 35, 40, 45]) {
      const a = (deg * Math.PI) / 180;
      const len = 8; // 8 m along the slope
      const pts: Array<[number, number]> = [[190 + len * Math.cos(a), len * Math.sin(a)]];
      const w = buildWorld(lg, g, pts);
      const r = ride(w, 0, () => GAS, 190 + len * Math.cos(a) + 20);
      console.log(
        `  climb ${deg}deg 8m: endx=${(r.x - 190).toFixed(1)} v=${r.v.toFixed(1)} crash=${r.crash}`,
      );
    }
    // 2. sprint a face from top speed: face angle, 4 m long
    for (const deg of [30, 40, 50, 60, 70, 80]) {
      const a = (deg * Math.PI) / 180;
      const len = 4;
      const pts: Array<[number, number]> = [[190 + len * Math.cos(a), len * Math.sin(a)]];
      const w = buildWorld(lg, g, pts);
      const r = ride(w, 0, () => GAS, 190 + len * Math.cos(a) + 20);
      console.log(
        `  sprint ${deg}deg 4m: endx=${(r.x - 190).toFixed(1)} v=${r.v.toFixed(1)} crash=${r.crash} air=${r.airTime.toFixed(1)}`,
      );
    }
    // 3. spike: approach 10 m/s, base 2 m, height h, 45 deg faces
    for (const h of [0.5, 1, 1.5, 2, 2.5, 3]) {
      const run = h; // 45 deg
      const pts: Array<[number, number]> = [
        [190 + run, h],
        [190 + 2 * run, 0],
      ];
      const w = buildWorld(lg, g, pts);
      const r = ride(w, 10, () => GAS, 190 + 2 * run + 20);
      console.log(`  spike h=${h} base=${2 * run}: endx=${(r.x - 190).toFixed(1)} v=${r.v.toFixed(1)} crash=${r.crash}`);
    }
    // 4. drop: fall h onto flat
    for (const h of [0.5, 1, 1.5, 2, 3, 4, 5]) {
      const pts: Array<[number, number]> = [
        [191, 0],
        [191.3, -h],
      ];
      const w = buildWorld(lg, g, pts);
      const r = ride(w, 6, () => COAST, 191 + 30);
      console.log(`  drop ${h}m @6m/s: v=${r.v.toFixed(1)} crash=${r.crash}`);
    }
    // 5. pit: depth 1, width w
    for (const wd of [1, 1.5, 2, 2.5, 3, 4]) {
      const pts: Array<[number, number]> = [
        [190.3, -1],
        [190.3 + wd, -1],
        [190.3 + wd + 0.3, 0],
      ];
      const w = buildWorld(lg, g, pts);
      const r = ride(w, 10, () => GAS, 190 + wd + 25);
      console.log(`  pit w=${wd} d=1 @10m/s: endx=${(r.x - 190).toFixed(1)} v=${r.v.toFixed(1)} crash=${r.crash}`);
    }
    // 6. step up: vertical wall h, approach 10 m/s
    for (const h of [0.3, 0.5, 0.7, 1, 1.3]) {
      const pts: Array<[number, number]> = [
        [190.15, 0],
        [190.2, h],
      ];
      const w = buildWorld(lg, g, pts);
      const r = ride(w, 10, () => GAS, 190 + 25);
      console.log(`  stepUp wall ${h} @10m/s: endx=${(r.x - 190).toFixed(1)} v=${r.v.toFixed(1)} crash=${r.crash}`);
    }
  }
}
