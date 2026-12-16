// Headless check of the physics acceptance. Run: node scripts/physics-check.ts
import { readFileSync } from 'node:fs';
import { BIKE, GRAVITY, LEAGUES, type LeagueId } from '../src/inputs.ts';
import { World, FRAME_POINTS, type Controls } from '../src/physics.ts';

const IDLE: Controls = { throttle: 0, lean: 0 };
let failed = 0;

// World on flat ground out to xEnd; the run-in alone ends at 30 m.
function flatWorld(id: LeagueId, g: number, xEnd: number): World {
  const w = new World(LEAGUES[id], g);
  const y = (w.track.points[0] as { x: number; y: number }).y;
  w.track.addPoint(xEnd, y);
  return w;
}

function check(name: string, ok: boolean, detail = ''): void {
  if (!ok) failed++;
  console.log(`${ok ? 'pass' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`);
}

// 1. Sourced inputs hold physics.yaml values unchanged.
check('sourced dry mass 68.5 kg', BIKE.dryMass === 68.5);
check('sourced rider mass 75 kg', BIKE.riderMass === 75);
check('sourced wheelbase 1.305 m', BIKE.wheelbase === 1.305);
check('sourced wheel radius 0.33 m', BIKE.wheelRadius === 0.33);
check('sourced tyre friction 1.0', BIKE.friction === 1.0);
check('sourced travel 0.17 m', BIKE.travel === 0.17);
check('sourced sag one third of travel', Math.abs(BIKE.sag - 0.17 / 3) < 1e-12);
check('base gravity 9.81', GRAVITY === 9.81);

const leagueSpec: Array<[LeagueId, number, number, number, number, number]> = [
  ['100cc', 4100, 236, 27 / 3.6, 6.2, 2.1],
  ['175cc', 7100, 413, 27 / 3.6, 5.0, 2.1],
  ['220cc', 9000, 519, 32 / 3.6, 7.5, 2.1],
  ['325cc', 13300, 766, 35 / 3.6, 12.5, 8.4],
];
for (const [id, power, torque, topSpeed, leanAccel, leanSpinLimit] of leagueSpec) {
  const l = LEAGUES[id];
  check(
    `league ${id} sourced`,
    Math.abs(l.power - power) < 1e-9 &&
      l.torque === torque &&
      Math.abs(l.topSpeed - topSpeed) < 1e-9 &&
      l.leanAccel === leanAccel &&
      l.leanSpinLimit === leanSpinLimit,
  );
}

// Each derived input states its derivation in a comment.
const src = readFileSync(new URL('../src/inputs.ts', import.meta.url), 'utf8');
const lines = src.split('\n');
const derived = [
  'sag',
  'wheelMass',
  'frameMass',
  'wheelInertia',
  'frameInertia',
  'anchorHeight',
  'springRate',
  'damping',
  'rolling',
  'step',
  'restitution',
  'bounceSlop',
  'subTravel',
  'subMax',
];
for (const name of derived) {
  const i = lines.findIndex((l) => l.startsWith(`const ${name} =`));
  check(`derived ${name} states its derivation`, i > 0 && lines[i].includes('//'));
}

// The spring sag of each wheel, in metres.
function sags(w: World): [number, number] {
  const b = w.bike;
  const cos = Math.cos(b.angle);
  const sin = Math.sin(b.angle);
  const out: number[] = [];
  for (const side of [1, -1]) {
    const wheel = side === 1 ? b.front : b.rear;
    const ax = b.x + (side * BIKE.wheelbase) / 2 * cos - BIKE.anchorHeight * sin;
    const ay = b.y + (side * BIKE.wheelbase) / 2 * sin + BIKE.anchorHeight * cos;
    out.push(BIKE.anchorHeight + BIKE.sag - Math.hypot(ax - wheel.x, ay - wheel.y));
  }
  return [out[0] as number, out[1] as number];
}

function sagOk(w: World): boolean {
  const [sf, sr] = sags(w);
  return Math.abs(sf - BIKE.sag) <= 0.1 * BIKE.sag && Math.abs(sr - BIKE.sag) <= 0.1 * BIKE.sag;
}

function atRest(w: World): boolean {
  const b = w.bike;
  return (
    Math.abs(b.vx) < 0.005 &&
    Math.abs(b.vy) < 0.005 &&
    Math.abs(b.spin) < 0.005 &&
    Math.abs(b.front.vx) < 0.005 &&
    Math.abs(b.front.vy) < 0.005 &&
    Math.abs(b.front.spinRate) < 0.02 &&
    Math.abs(b.rear.vx) < 0.005 &&
    Math.abs(b.rear.vy) < 0.005 &&
    Math.abs(b.rear.spinRate) < 0.02
  );
}

// 2. At rest with the rider, each spring sags one third of the travel within 10 percent.
{
  const w = new World(LEAGUES['175cc'], 1);
  const n = Math.round(3 / BIKE.step);
  for (let i = 0; i < n; i++) w.step(IDLE);
  const [sf, sr] = sags(w);
  check(
    'rest spring sag one third of travel within 10%',
    sagOk(w),
    `front ${(sf * 1000).toFixed(2)} mm, rear ${(sr * 1000).toFixed(2)} mm, target ${(BIKE.sag * 1000).toFixed(2)} mm`,
  );
  check('rest bike is still', atRest(w));
}

// 3. Dropped from 0.5 m, the bike comes to rest with one bounce at most.
{
  const w = new World(LEAGUES['175cc'], 1);
  const b = w.bike;
  b.y += 0.5;
  b.front.y += 0.5;
  b.rear.y += 0.5;
  let landed = false;
  let airborne = false;
  let bounces = 0;
  let restAt = -1;
  let quiet = 0;
  const total = Math.round(8 / BIKE.step);
  for (let i = 0; i < total; i++) {
    w.step(IDLE);
    const down = b.contactFront || b.contactRear;
    if (!landed) {
      if (down) landed = true;
    } else if (!down) {
      airborne = true;
    } else if (airborne) {
      bounces++;
      airborne = false;
    }
    if (atRest(w) && sagOk(w)) {
      quiet++;
      if (quiet === Math.round(0.5 / BIKE.step)) restAt = (i + 1) * BIKE.step;
    } else {
      quiet = 0;
    }
  }
  check('drop from 0.5 m at most one bounce', bounces <= 1, `${bounces} bounce(s)`);
  check('drop from 0.5 m comes to rest', restAt > 0, restAt > 0 ? `at ${restAt.toFixed(2)} s` : 'not at rest in 8 s');
}

// 4. Pushed to 5 m/s, the bike rolls on for 3 s or more and slows to a stop.
{
  const w = flatWorld('175cc', 1, 200);
  const b = w.bike;
  const v0 = 5;
  b.vx = v0;
  b.front.vx = v0;
  b.rear.vx = v0;
  b.front.spinRate = -v0 / BIKE.wheelRadius;
  b.rear.spinRate = -v0 / BIKE.wheelRadius;
  let minY = Infinity;
  for (let i = 0; i < Math.round(3 / BIKE.step); i++) {
    w.step(IDLE);
    minY = Math.min(minY, b.y, b.front.y - BIKE.wheelRadius, b.rear.y - BIKE.wheelRadius);
  }
  check('coast 3 s still rolling', Math.abs(b.vx) >= 0.5, `v = ${b.vx.toFixed(2)} m/s`);
  let stopAt = -1;
  let quiet = 0;
  let minX = b.x;
  for (let i = 0; i < 120 * 60 && stopAt < 0; i++) {
    w.step(IDLE);
    minX = Math.min(minX, b.x);
    minY = Math.min(minY, b.y, b.front.y - BIKE.wheelRadius, b.rear.y - BIKE.wheelRadius);
    if (Math.abs(b.vx) < 0.005 && Math.abs(b.front.spinRate) < 0.02 && Math.abs(b.rear.spinRate) < 0.02) {
      quiet++;
      if (quiet === Math.round(0.5 / BIKE.step)) stopAt = 3 + (i + 1) * BIKE.step;
    } else {
      quiet = 0;
    }
  }
  check('coast slows to a stop', stopAt > 0, stopAt > 0 ? `at ${stopAt.toFixed(1)} s` : 'not stopped in 63 s');
  check('no body inside the solid', minY >= -1e-6 && minX > -1, `min depth ${Math.max(0, -minY * 1000).toFixed(2)} mm`);
}

// Front spring compression of the bike, in metres.
function frontComp(w: World): number {
  const b = w.bike;
  const cos = Math.cos(b.angle);
  const sin = Math.sin(b.angle);
  const axp = b.x + (BIKE.wheelbase / 2) * cos - BIKE.anchorHeight * sin;
  const ayp = b.y + (BIKE.wheelbase / 2) * sin + BIKE.anchorHeight * cos;
  const s = (b.front.x - axp) * sin + (b.front.y - ayp) * -cos;
  return BIKE.anchorHeight + BIKE.sag - s;
}

// 5. Gas only on flat ground, each league reaches its top speed within 5 percent and does not pass it.
for (const id of Object.keys(LEAGUES) as LeagueId[]) {
  const w = flatWorld(id, 1, 400);
  const b = w.bike;
  const top = LEAGUES[id].topSpeed;
  let vmax = 0;
  for (let i = 0; i < 20 * 120; i++) {
    w.step({ throttle: 1, lean: 0 });
    vmax = Math.max(vmax, b.vx);
  }
  check(`gas reaches top speed ${id} within 5%`, b.vx >= 0.95 * top, `v = ${b.vx.toFixed(2)} m/s, top ${top.toFixed(2)}`);
  check(`gas does not pass top speed ${id} by more than 5%`, vmax <= 1.05 * top, `max ${vmax.toFixed(2)} m/s`);
}

// 6. In the air at 175cc, held lean back brings the frame spin to the limit within 5 percent, and no more.
{
  const w = new World(LEAGUES['175cc'], 1);
  const b = w.bike;
  const limit = LEAGUES['175cc'].leanSpinLimit;
  b.vy = 10;
  b.front.vy = 10;
  b.rear.vy = 10;
  let smax = 0;
  let air = true;
  for (let i = 0; i < Math.round(1.9 / BIKE.step); i++) {
    w.step({ throttle: 0, lean: -1 });
    smax = Math.max(smax, b.spin);
    if (b.contactFront || b.contactRear) air = false;
  }
  check('air lean back reaches the lean spin limit within 5%', air && b.spin >= 0.95 * limit, `spin ${b.spin.toFixed(3)} rad/s`);
  check('air lean back no more than the limit', smax <= 1.05 * limit, `max ${smax.toFixed(3)} rad/s`);
}

// 7. Gas in air lifts nose, brake in air drops it.
{
  const w = new World(LEAGUES['175cc'], 1);
  const b = w.bike;
  b.vy = 10;
  b.front.vy = 10;
  b.rear.vy = 10;
  for (let i = 0; i < 120; i++) w.step({ throttle: 1, lean: 0 });
  check('air gas lifts the nose', b.spin > 0.1, `spin ${b.spin.toFixed(3)} rad/s`);
}
{
  const w = new World(LEAGUES['175cc'], 1);
  const b = w.bike;
  b.vx = 5;
  b.front.vx = 5;
  b.rear.vx = 5;
  b.front.spinRate = -5 / BIKE.wheelRadius;
  b.rear.spinRate = -5 / BIKE.wheelRadius;
  b.vy = 8;
  b.front.vy = 8;
  b.rear.vy = 8;
  for (let i = 0; i < Math.round(0.8 / BIKE.step); i++) w.step({ throttle: -1, lean: 0 });
  check('air brake drops the nose', b.spin < -0.1, `spin ${b.spin.toFixed(3)} rad/s`);
}

// 8. Gas with lean back lifts the front wheel, lean forward keeps it down.
{
  const w = new World(LEAGUES['175cc'], 1);
  let cmin = Infinity;
  for (let i = 0; i < 2 * 120; i++) {
    w.step({ throttle: 1, lean: -1 });
    cmin = Math.min(cmin, frontComp(w));
  }
  check('gas with lean back lifts the front wheel', cmin < 0.9 * BIKE.sag, `front min ${(cmin * 1000).toFixed(1)} mm, sag ${(BIKE.sag * 1000).toFixed(1)} mm`);
}
{
  const w = new World(LEAGUES['175cc'], 1);
  let csum = 0;
  for (let i = 0; i < 2 * 120; i++) {
    w.step({ throttle: 1, lean: 1 });
    if (i >= 120) csum += frontComp(w);
  }
  // Down: the front keeps most of its static spring compression.
  const cav = csum / 120;
  check('gas with lean forward keeps the front wheel down', cav >= 0.8 * BIKE.sag, `front avg ${(cav * 1000).toFixed(1)} mm, sag ${(BIKE.sag * 1000).toFixed(1)} mm`);
}

// 9. Brake stops bike from top speed; grip limits stop.
for (const id of Object.keys(LEAGUES) as LeagueId[]) {
  const w = flatWorld(id, 1, 300);
  const b = w.bike;
  for (let i = 0; i < 6 * 120; i++) w.step({ throttle: 1, lean: 0 });
  const v0 = b.vx;
  const x0 = b.x;
  let stopT = -1;
  let stopDist = 0;
  let t = 6;
  for (let i = 0; i < 10 * 120 && stopT < 0; i++) {
    w.step({ throttle: -1, lean: 0 });
    t = 6 + (i + 1) * BIKE.step;
    if (b.vx < 0.1 * v0) {
      stopT = t - 6;
      stopDist = b.x - x0;
    }
  }
  check(`brake stops ${id} from top speed`, stopT > 0, stopT > 0 ? `in ${stopT.toFixed(1)} s` : 'not stopped in 10 s');
  const grip = BIKE.friction * GRAVITY;
  check(
    `grip limits the ${id} stop`,
    stopT > 0 && (v0 - 0.1 * v0) / stopT <= 1.05 * grip && stopDist >= 0.5 * (v0 * v0) / (2 * grip),
    stopT > 0 ? `avg ${((v0 - 0.1 * v0) / stopT / grip).toFixed(2)} g, stop ${stopDist.toFixed(1)} m` : '-',
  );
}

// 10. Held gas and lean back flip the bike; wheels keep out of the solid.
{
  const w = new World(LEAGUES['325cc'], 0.5);
  const b = w.bike;
  let flipped = false;
  let depth = 0;
  for (let i = 0; i < 8 * 120; i++) {
    w.step({ throttle: 1, lean: -1 });
    flipped = flipped || Math.abs(b.angle) > Math.PI / 2;
    depth = Math.max(depth, BIKE.wheelRadius - b.front.y, BIKE.wheelRadius - b.rear.y);
  }
  check(
    'flip keeps the wheels out of the solid',
    flipped && depth <= 1e-6,
    `flipped=${flipped}, max depth ${(depth * 1000).toFixed(2)} mm`,
  );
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

// 11. The bike passes steps, spikes, drops and rough ground with no body inside the line.
{
  const w = new World(LEAGUES['325cc'], 1);
  const b = w.bike;
  // Step up, spike, drop, rough ground ahead of flat run-in, then flat
  // run-out so bike stays on line.
  const pts: Array<[number, number]> = [
    [192, 0],
    [192.4, 0.1],
    [196, 0.1],
    [198, 0.1],
    [198.25, 0.2],
    [198.5, 0.1],
    [200, 0.1],
    [200.1, -0.2],
    [205, -0.2],
    [207, -0.2],
    [207.3, -0.15],
    [207.8, -0.18],
    [208.3, -0.13],
    [208.8, -0.17],
    [209.4, -0.12],
    [210, -0.16],
    [280, -0.16],
  ];
  for (const [x, y] of pts) w.track.addPoint(x, y);
  b.x = 150;
  b.front.x = 150 + BIKE.wheelbase / 2;
  b.rear.x = 150 - BIKE.wheelbase / 2;
  let maxDepth = 0;
  for (let i = 0; i < 15 * 120; i++) {
    w.step({ throttle: 1, lean: 0 });
    maxDepth = Math.max(maxDepth, minDepth(w));
  }
  check('terrain keeps the bodies out of the line', maxDepth <= 1e-6, `max depth ${(maxDepth * 1000).toFixed(2)} mm`);
  check('terrain pass does not crash', w.crash === null, w.crash ?? 'no crash');
  check('terrain pass reaches the far side', b.x > 215, `x ${b.x.toFixed(1)} m`);
}

// 12. Gas with lean back flips bike into head crash.
{
  const w = new World(LEAGUES['325cc'], 0.5);
  const b = w.bike;
  let rampAtCrash = -1;
  for (let i = 0; i < 12 * 120; i++) {
    w.step({ throttle: 1, lean: -1 });
    if (rampAtCrash < 0 && w.crash !== null) rampAtCrash = w.ramp;
  }
  check('flip ends in a head crash', w.crash === 'head', w.crash ?? 'no crash');
  // World steps on after crash; controls no longer act.
  let finite = true;
  for (let i = 0; i < 60; i++) {
    w.step({ throttle: 1, lean: -1 });
    finite = finite && Number.isFinite(b.x) && Number.isFinite(b.y) && Number.isFinite(b.angle);
  }
  check('world steps on after the crash', finite && w.crash === 'head', 'state finite');
  check(
    'controls do not act after the crash',
    rampAtCrash > 0 && w.ramp < rampAtCrash,
    `ramp ${rampAtCrash.toFixed(2)} to ${w.ramp.toFixed(2)}`,
  );
}

// 13. Engine frame contact does not end the ride.
{
  const w = new World(LEAGUES['175cc'], 1);
  const b = w.bike;
  // Squat: frame at 0.16 m puts engine underside on line, head stays high.
  // Belly touches as bike springs back up; head does not.
  b.y = 0.16;
  let belly = false;
  for (let i = 0; i < 10; i++) {
    w.step(IDLE);
    if (b.frameContact) belly = true;
  }
  check(
    'engine frame contact does not end the ride',
    belly && w.crash === null,
    `belly=${belly}, crash=${w.crash ?? 'none'}`,
  );
}

console.log(failed === 0 ? 'all checks pass' : `${failed} check(s) fail`);
process.exit(failed === 0 ? 0 : 1);
