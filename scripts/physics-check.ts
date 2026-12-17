// Headless acceptance checks for the physics task. Node runs this file:
// node scripts/physics-check.ts

import { bikeInputs, leagues, type League } from '../src/inputs.ts';
import { World, stepTime, type Controls, type TrackPoint } from '../src/physics.ts';

const ZERO: Controls = { throttle: 0, lean: 0 };
let failures = 0;

function check(name: string, ok: boolean, detail: string): void {
  if (!ok) failures += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}: ${detail}`);
}

function flatLine(x0: number, x1: number, dx = 1): TrackPoint[] {
  const points: TrackPoint[] = [];
  for (let x = x0; x <= x1; x += dx) points.push({ x, y: 0 });
  return points;
}

function leagueByName(name: string): League {
  const league = leagues.find((l) => l.name === name);
  if (!league) throw new Error(`league ${name} missing`);
  return league;
}

function springSag(world: World, front: boolean): number {
  const anchorX = front ? bikeInputs.wheelbase / 2 : -bikeInputs.wheelbase / 2;
  const cos = Math.cos(world.frame.angle);
  const sin = Math.sin(world.frame.angle);
  const ax = world.frame.x + anchorX * cos - bikeInputs.restLength * sin;
  const ay = world.frame.y + anchorX * sin + bikeInputs.restLength * cos;
  const wheel = front ? world.front : world.rear;
  return bikeInputs.springFreeLength - Math.hypot(wheel.x - ax, wheel.y - ay);
}

// 1. Sourced values of physics.yaml, unchanged.
check('dry mass', bikeInputs.dryMass === 68.5, String(bikeInputs.dryMass));
check('wheelbase', bikeInputs.wheelbase === 1.305, String(bikeInputs.wheelbase));
check('wheel radius', bikeInputs.wheelRadius === 0.33, String(bikeInputs.wheelRadius));
check('rider mass', bikeInputs.riderMass === 75, String(bikeInputs.riderMass));
check('tyre friction', bikeInputs.tyreFriction === 1.0, String(bikeInputs.tyreFriction));
check('travel', bikeInputs.travel === 0.17, String(bikeInputs.travel));
check('sag fraction', bikeInputs.sagFraction === 1 / 3, String(bikeInputs.sagFraction));
check('gravity base', bikeInputs.gravityBase === 9.81, String(bikeInputs.gravityBase));
check('throttle ramp', bikeInputs.throttleRamp === 0.2, String(bikeInputs.throttleRamp));
const sourced: [string, number, number, number, number, number][] = [
  ['100cc', 4100, 236, 27, 6.2, 2.1],
  ['175cc', 7100, 413, 27, 5.0, 2.1],
  ['220cc', 9000, 519, 32, 7.5, 2.1],
  ['325cc', 13300, 766, 35, 12.5, 8.4],
];
for (const [name, power, torque, top, lean, limit] of sourced) {
  const league = leagueByName(name);
  const ok =
    league.peakPower === power &&
    league.wheelTorque === torque &&
    league.topSpeed === top &&
    league.leanAccel === lean &&
    league.leanSpinLimit === limit;
  check(`league ${name}`, ok, `${league.peakPower} W, ${league.wheelTorque} N m, ${league.topSpeed} km/h, ${league.leanAccel} rad/s2, ${league.leanSpinLimit} rad/s`);
}

// 2. At rest with the rider, each spring sags one third of the travel.
{
  const world = new World(flatLine(-20, 400), leagueByName('175cc'), 1);
  for (let i = 0; i < 200; i += 1) world.step(ZERO); // 1 s
  const target = bikeInputs.travel * bikeInputs.sagFraction;
  for (const [name, front] of [['front', true], ['rear', false]] as const) {
    const sag = springSag(world, front);
    const ok = Math.abs(sag - target) <= 0.1 * target;
    check(`${name} spring sag`, ok, `sag ${sag.toFixed(4)} m, target ${target.toFixed(4)} m`);
  }
  const speed = Math.hypot(world.frame.vx, world.frame.vy);
  check('bike stays at rest', speed < 0.02, `frame speed ${speed.toFixed(4)} m/s`);
}

// 3. Dropped from 0.5 m, the bike comes to rest with one bounce at most.
{
  const world = new World(flatLine(-20, 400), leagueByName('175cc'), 1);
  const restY = world.frame.y;
  world.frame.y += 0.5;
  world.front.y += 0.5;
  world.rear.y += 0.5;
  let bounces = 0;
  let prevVy = 0;
  let landed = false;
  let settled = false;
  let t = 0;
  for (let i = 0; i < 2400 && !settled; i += 1) {
    world.step(ZERO);
    t += stepTime;
    if (!landed && (world.front.contact || world.rear.contact)) landed = true;
    if (landed) {
      if (prevVy > 0 && world.frame.vy <= 0 && world.frame.y > restY + 0.005) bounces += 1;
      prevVy = world.frame.vy;
    }
    const speed = Math.hypot(world.frame.vx, world.frame.vy);
    if (t > 2 && speed < 0.02 && Math.abs(world.frame.omega) < 0.02 && Math.abs(world.frame.y - restY) < 0.005) settled = true;
  }
  check('drop comes to rest', settled, `after ${t.toFixed(2)} s`);
  const sagTarget = bikeInputs.travel * bikeInputs.sagFraction;
  for (const [name, front] of [['front', true], ['rear', false]] as const) {
    const sag = springSag(world, front);
    check(`drop rest sag ${name}`, Math.abs(sag - sagTarget) <= 0.1 * sagTarget, `sag ${sag.toFixed(4)} m, target ${sagTarget.toFixed(4)} m`);
  }
  check('drop bounces at most once', bounces <= 1, `${bounces} bounce(s)`);
}

// 4. Pushed to 5 m/s, the bike rolls on for 3 s or more and slows to a stop.
{
  const world = new World(flatLine(-20, 400), leagueByName('175cc'), 1);
  const v0 = 5;
  world.frame.vx = v0;
  world.front.vx = v0;
  world.rear.vx = v0;
  world.front.spin = v0 / bikeInputs.wheelRadius;
  world.rear.spin = v0 / bikeInputs.wheelRadius;
  let t = 0;
  let speedAt3 = 0;
  let stopTime = -1;
  for (let i = 0; i < 24000; i += 1) {
    world.step(ZERO);
    t += stepTime;
    const speed = Math.hypot(world.frame.vx, world.frame.vy);
    if (t >= 3 && speedAt3 === 0) speedAt3 = speed;
    if (stopTime < 0 && speed < 0.01 && Math.abs(world.front.spin) < 0.05 && Math.abs(world.rear.spin) < 0.05) stopTime = t;
    if (stopTime >= 0 && t > stopTime + 1) break;
  }
  check('rolls on for 3 s', speedAt3 > 0.1, `speed at 3 s: ${speedAt3.toFixed(3)} m/s`);
  check('slows to a stop', stopTime > 3, `stop time ${stopTime.toFixed(1)} s`);
}

if (failures === 0) console.log('all checks pass');
else throw new Error(`${failures} check(s) failed`);