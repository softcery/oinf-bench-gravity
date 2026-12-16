// Scratch experiment 2: realistic entry speeds (at or below league top speed).
import { BIKE, LEAGUES, type LeagueId } from '../src/inputs.ts';
import { World, type Controls } from '../src/physics.ts';

const GAS: Controls = { throttle: 1, lean: 0 };
const COAST: Controls = { throttle: 0, lean: 0 };

function buildWorld(league: LeagueId, g: number, pts: Array<[number, number]>): World {
  const w = new World(LEAGUES[league], g);
  for (const [px, py] of pts) w.track.addPoint(px, py);
  const last = pts[pts.length - 1] as [number, number];
  w.track.addPoint(last[0] + 60, last[1]);
  return w;
}

function ride(
  w: World,
  startV: number,
  policy: (x: number, v: number, air: boolean) => Controls,
  endX: number,
): { x: number; v: number; crash: boolean } {
  const b = w.bike;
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
  const total = Math.round(20 / BIKE.step);
  for (let i = 0; i < total && b.x < endX; i++) {
    const air = !b.contactFront && !b.contactRear;
    w.step(policy(b.x, b.vx, air));
    if (w.crash !== null) return { x: b.x, v: b.vx, crash: true };
  }
  return { x: b.x, v: b.vx, crash: false };
}

const LGS: LeagueId[] = ['100cc', '175cc', '220cc', '325cc'];
const GS = [0.5, 1, 1.5];

for (const lg of LGS) {
  for (const g of GS) {
    const vTop = LEAGUES[lg].topSpeed;
    console.log(`\n=== ${lg} ${g}G (top ${vTop.toFixed(1)}) ===`);
    // ramps: long faces 6 m and 10 m along slope, from standing start on 20 m flat
    for (const deg of [20, 30, 40, 50, 60]) {
      const a = (deg * Math.PI) / 180;
      for (const len of [6, 10]) {
        const pts: Array<[number, number]> = [[190 + len * Math.cos(a), len * Math.sin(a)]];
        const w = buildWorld(lg, g, pts);
        const r = ride(w, 0, () => GAS, 190 + len * Math.cos(a) + 25);
        if (r.crash || r.x < 190 + len * Math.cos(a) + 5)
          console.log(`  ramp ${deg}deg x${len}m: FAIL x=${(r.x - 190).toFixed(1)} v=${r.v.toFixed(1)} crash=${r.crash}`);
      }
    }
    // spikes at top speed: 60 deg faces, base/2 = h/tan60
    for (const h of [0.5, 0.8, 1.2, 1.6, 2.0, 2.5, 3.0]) {
      const run = h / Math.tan((60 * Math.PI) / 180);
      const pts: Array<[number, number]> = [[190 + run, h], [190 + 2 * run, 0]];
      const w = buildWorld(lg, g, pts);
      const r = ride(w, vTop, () => GAS, 190 + 2 * run + 25);
      if (r.crash || r.x < 190 + 2 * run + 5)
        console.log(`  spike h=${h} (60deg): FAIL x=${(r.x - 190).toFixed(1)} v=${r.v.toFixed(1)} crash=${r.crash}`);
    }
    // steps: face angle 45/60/75 up to height h, then flat
    for (const deg of [45, 60, 75, 85]) {
      for (const h of [0.5, 0.8, 1.2, 1.6, 2.0]) {
        const run = h / Math.tan((deg * Math.PI) / 180);
        const pts: Array<[number, number]> = [[190 + run, h]];
        const w = buildWorld(lg, g, pts);
        const r = ride(w, vTop, () => GAS, 190 + run + 25);
        if (r.crash || r.x < 190 + run + 5)
          console.log(`  step ${deg}deg h=${h}: FAIL x=${(r.x - 190).toFixed(1)} v=${r.v.toFixed(1)} crash=${r.crash}`);
      }
    }
    // drops at top speed
    for (const h of [0.5, 1, 1.5, 2, 3, 4, 5, 6]) {
      const pts: Array<[number, number]> = [
        [191, 0],
        [191.3, -h],
      ];
      const w = buildWorld(lg, g, pts);
      const r = ride(w, vTop, () => COAST, 191 + 30);
      if (r.crash) console.log(`  drop ${h}m: FAIL crash at x=${(r.x - 191).toFixed(1)}`);
    }
    // pits: depth 1.5, width w, at top speed
    for (const wd of [1, 1.5, 2, 2.5, 3, 3.5, 4]) {
      const pts: Array<[number, number]> = [
        [190.3, -1.5],
        [190.3 + wd, -1.5],
        [190.3 + wd + 0.3, 0],
      ];
      const w = buildWorld(lg, g, pts);
      const r = ride(w, vTop, () => GAS, 190 + wd + 25);
      if (r.crash || r.x < 190 + wd + 5)
        console.log(`  pit w=${wd} d=1.5: FAIL x=${(r.x - 190).toFixed(1)} v=${r.v.toFixed(1)} crash=${r.crash}`);
    }
  }
}
