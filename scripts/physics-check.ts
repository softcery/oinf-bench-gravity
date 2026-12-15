// Headless check of the physics acceptance. Run: node scripts/physics-check.ts
import { readFileSync } from 'node:fs';
import { BIKE, GRAVITY, LEAGUES, type LeagueId } from '../src/inputs.ts';
import { World, type Controls } from '../src/physics.ts';

const IDLE: Controls = { throttle: 0, lean: 0 };
let failed = 0;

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
  const w = new World(LEAGUES['175cc'], 1);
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

console.log(failed === 0 ? 'all checks pass' : `${failed} check(s) fail`);
process.exit(failed === 0 ? 0 : 1);
