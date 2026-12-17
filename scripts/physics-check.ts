// Headless acceptance checks for the physics task. Node runs this file:
// node scripts/physics-check.ts

import { bikeInputs, leagues, type League } from '../src/inputs.ts';
import { World, stepTime, anchors, type Controls, type TrackPoint } from '../src/physics.ts';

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
  const anchor = front ? anchors.front : anchors.rear;
  const cos = Math.cos(world.frame.angle);
  const sin = Math.sin(world.frame.angle);
  const ax = world.frame.x + anchor.x * cos - anchor.y * sin;
  const ay = world.frame.y + anchor.x * sin + anchor.y * cos;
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

// 5. Gas only on flat ground: each league reaches top speed within 5 percent
// and does not pass it.
for (const league of leagues) {
  const world = new World(flatLine(-20, 1200), league, 1);
  const gas: Controls = { throttle: 1, lean: 0 };
  let maxSpeed = 0;
  for (let i = 0; i < 6000; i += 1) {
    // 30 s, long enough for the speed to settle under the top spin cut.
    world.step(gas);
    if (world.frame.vx > maxSpeed) maxSpeed = world.frame.vx;
  }
  const pct = (100 * maxSpeed) / league.topSpeedMs;
  const settledPct = (100 * world.frame.vx) / league.topSpeedMs;
  check(`${league.name} reaches top speed`, maxSpeed >= 0.95 * league.topSpeedMs, `max ${maxSpeed.toFixed(3)} m/s, ${pct.toFixed(1)}% of top`);
  check(`${league.name} settles under top speed`, world.frame.vx <= league.topSpeedMs, `settled ${settledPct.toFixed(1)}% of top`);
  check(`${league.name} does not pass top speed`, maxSpeed <= 1.05 * league.topSpeedMs, `max ${pct.toFixed(1)}%`);
}

// 6. Air at 175cc: held lean back brings frame spin to lean spin limit
// within 5 percent, and no more.
{
  const league = leagueByName('175cc');
  const world = new World(flatLine(-20, 1200), league, 1);
  world.frame.y += 30;
  world.front.y += 30;
  world.rear.y += 30;
  const back: Controls = { throttle: 0, lean: -1 };
  let maxSpin = 0;
  let t = 0;
  let air = true;
  for (let i = 0; i < 1400 && air; i += 1) {
    world.step(back);
    t += stepTime;
    if (world.front.contact || world.rear.contact) {
      air = false;
      break;
    }
    if (world.frame.omega > maxSpin) maxSpin = world.frame.omega;
  }
  const limit = league.leanSpinLimit;
  check('air lean reaches the spin limit', maxSpin >= 0.95 * limit, `max spin ${maxSpin.toFixed(4)} rad/s after ${t.toFixed(2)} s, limit ${limit}`);
  check('air lean holds the spin limit', maxSpin <= limit, `max spin ${maxSpin.toFixed(4)} rad/s, limit ${limit}`);
}

// 7. Gas in air lifts nose, brake in air drops it. Bike rolls at 5 m/s, drops
// from 30 m; effect reads at 0.5 s of flight, before landing.
{
  const run = (throttle: number): number => {
    const world = new World(flatLine(-20, 1200), leagueByName('175cc'), 1);
    const v0 = 5;
    world.frame.vx = v0;
    world.front.vx = v0;
    world.rear.vx = v0;
    world.front.spin = v0 / bikeInputs.wheelRadius;
    world.rear.spin = v0 / bikeInputs.wheelRadius;
    world.frame.y += 30;
    world.front.y += 30;
    world.rear.y += 30;
    const c: Controls = { throttle, lean: 0 };
    // 0.5 s of flight; the landing falls at about 2.5 s.
    for (let i = 0; i < 100; i += 1) world.step(c);
    return world.frame.omega;
  };
  const gas = run(1);
  const brake = run(-1);
  const none = run(0);
  check('gas lifts the nose in the air', gas > 0.05, `frame spin ${gas.toFixed(4)} rad/s at 0.5 s`);
  check('brake drops the nose in the air', brake < -0.05, `frame spin ${brake.toFixed(4)} rad/s at 0.5 s`);
  check('no control leaves the frame unturned', Math.abs(none) < 0.01, `frame spin ${none.toFixed(4)} rad/s at 0.5 s`);
}

// 8. Gas with lean back lifts front wheel; lean forward keeps it down. Both
// run 2 s on flat ground, 175cc, 1G.
{
  const run = (lean: number): { maxRise: number; lost: boolean } => {
    const world = new World(flatLine(-20, 1200), leagueByName('175cc'), 1);
    const c: Controls = { throttle: 1, lean };
    const restY = world.front.y;
    let maxRise = 0;
    let lost = false;
    for (let i = 0; i < 400; i += 1) {
      world.step(c);
      if (!world.front.contact) lost = true;
      const rise = world.front.y - restY;
      if (rise > maxRise) maxRise = rise;
    }
    return { maxRise, lost };
  };
  const back = run(-1);
  const forward = run(1);
  check('gas with lean back lifts the front wheel', back.lost || back.maxRise > 0.05, `rise ${back.maxRise.toFixed(3)} m, contact lost ${back.lost}`);
  check('lean forward keeps the front wheel down', !forward.lost && forward.maxRise < 0.02, `rise ${forward.maxRise.toFixed(3)} m, contact lost ${forward.lost}`);
}

// 9. Brake stops bike from top speed; grip limits stop.
{
  const world = new World(flatLine(-20, 1200), leagueByName('175cc'), 1);
  const gas: Controls = { throttle: 1, lean: 0 };
  const brake: Controls = { throttle: -1, lean: 0 };
  let t = 0;
  while (world.frame.vx < 0.95 * world.league.topSpeedMs && t < 30) {
    world.step(gas);
    t += stepTime;
  }
  const vStart = world.frame.vx;
  let brakeT = 0;
  let stopT = -1;
  let locked = false;
  while (brakeT < 10) {
    world.step(brake);
    brakeT += stepTime;
    const v = world.frame.vx;
    if (!locked && Math.abs(world.rear.spin) < 0.5 && v > 1) locked = true;
    if (stopT < 0 && v < 0.05) stopT = brakeT;
    if (stopT > 0 && brakeT > stopT + 0.5) break;
  }
  const avgDecel = vStart / Math.max(stopT, 0.01);
  const gripLimit = bikeInputs.tyreFriction * world.gravity;
  check('brake stops the bike from top speed', stopT > 0 && stopT < 5, `from ${vStart.toFixed(3)} m/s, stop after ${stopT.toFixed(2)} s`);
  check('grip limits the stop', avgDecel <= gripLimit * 1.05, `avg decel ${avgDecel.toFixed(2)} m/s2, grip limit ${gripLimit.toFixed(2)} m/s2`);
  check('brake torque can lock a wheel', locked, `rear spin under 0.5 rad/s while moving`);
}

if (failures === 0) console.log('all checks pass');
else throw new Error(`${failures} check(s) failed`);