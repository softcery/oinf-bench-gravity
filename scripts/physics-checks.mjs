// Headless acceptance checks of the physics-01 task. Node runs the sources by type
// stripping, so this checks the physics with no build and no browser.
// Usage: node scripts/physics-checks.mjs
import { appendTrackPoint, World } from '../src/physics.ts';
import {
  DRY_MASS,
  GRAVITY_BASE,
  LEAGUES,
  RIDER_MASS,
  STATIC_SAG,
  TRAVEL,
  TYRE_FRICTION,
  WHEEL_RADIUS,
  WHEELBASE,
} from '../src/physics-inputs.ts';

const IDLE = { throttle: 0, lean: 0 };
let failures = 0;

function report(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail === '' ? '' : `  (${detail})`}`);
  if (!ok) failures += 1;
}

function near(a, b, tol) {
  return Math.abs(a - b) <= tol;
}

function flatLine(x0, x1) {
  const line = [];
  appendTrackPoint(line, x0, 0);
  appendTrackPoint(line, x1, 0);
  return line;
}

// The sourced values of physics.yaml stay unchanged.
report('dry mass 68.5 kg', DRY_MASS === 68.5);
report('rider mass 75 kg', RIDER_MASS === 75);
report('wheelbase 1.305 m', WHEELBASE === 1.305);
report('wheel radius 0.33 m', WHEEL_RADIUS === 0.33);
report('tyre friction 1.0', TYRE_FRICTION === 1.0);
report('gravity base 9.81', GRAVITY_BASE === 9.81);
report('travel 0.17 m', TRAVEL === 0.17);
report('static sag one third of travel', near(STATIC_SAG, TRAVEL / 3, 1e-12));

const leagueTable = [
  ['100cc', 4.1, 236, 27, 6.2, 2.1],
  ['175cc', 7.1, 413, 27, 5.0, 2.1],
  ['220cc', 9.0, 519, 32, 7.5, 2.1],
  ['325cc', 13.3, 766, 35, 12.5, 8.4],
];
report('four leagues', LEAGUES.length === 4);
for (const [name, kw, torque, speed, lean, leanSpin] of leagueTable) {
  const league = LEAGUES.find((l) => l.name === name);
  const ok =
    league !== undefined &&
    league.peakPowerKw === kw &&
    league.wheelTorqueNm === torque &&
    league.topSpeedKmh === speed &&
    league.leanAccelRadS2 === lean &&
    league.leanSpinLimitRadS === leanSpin;
  report(`league ${name}`, ok);
}

// At rest with the rider, each spring sags one third of the travel within 10 percent.
{
  const world = new World(flatLine(-100, 1000), LEAGUES[1], 1);
  let sagMinF = Infinity;
  let sagMaxF = -Infinity;
  let sagMinR = Infinity;
  let sagMaxR = -Infinity;
  for (let i = 0; i < 2400; i += 1) {
    world.step(IDLE);
    if (i >= 2160) {
      sagMinF = Math.min(sagMinF, world.bike.front.sag);
      sagMaxF = Math.max(sagMaxF, world.bike.front.sag);
      sagMinR = Math.min(sagMinR, world.bike.rear.sag);
      sagMaxR = Math.max(sagMaxR, world.bike.rear.sag);
    }
  }
  const tol = 0.1 * STATIC_SAG;
  const midF = (sagMinF + sagMaxF) / 2;
  const midR = (sagMinR + sagMaxR) / 2;
  report(
    'front spring sags one third of travel',
    near(midF, STATIC_SAG, tol),
    `sag ${midF.toFixed(4)} m, band ${sagMinF.toFixed(4)}..${sagMaxF.toFixed(4)}`,
  );
  report(
    'rear spring sags one third of travel',
    near(midR, STATIC_SAG, tol),
    `sag ${midR.toFixed(4)} m, band ${sagMinR.toFixed(4)}..${sagMaxR.toFixed(4)}`,
  );
  const frame = world.bike.frame;
  report(
    'bike stays at rest',
    Math.abs(frame.vx) < 0.01 && Math.abs(frame.vy) < 0.01,
    `vx ${frame.vx.toFixed(4)} vy ${frame.vy.toFixed(4)}`,
  );
}

// Dropped from 0.5 m onto the line, the bike comes to rest with one bounce at most.
{
  const world = new World(flatLine(-100, 1000), LEAGUES[1], 1);
  const bike = world.bike;
  bike.frame.y += 0.5;
  bike.front.y += 0.5;
  bike.rear.y += 0.5;
  let landed = false;
  let bounces = 0;
  let wasAir = false;
  let topAir = 0;
  for (let i = 0; i < 3600; i += 1) {
    world.step(IDLE);
    const air = bike.front.y > WHEEL_RADIUS + 0.01 || bike.rear.y > WHEEL_RADIUS + 0.01;
    if (!landed && !air) landed = true;
    if (landed) {
      if (air && !wasAir) bounces += 1;
      topAir = Math.max(topAir, Math.min(bike.front.y, bike.rear.y) - WHEEL_RADIUS);
    }
    wasAir = air;
  }
  const frame = world.bike.frame;
  const rest = Math.abs(frame.vx) < 0.05 && Math.abs(frame.vy) < 0.05 && Math.abs(frame.spinRate) < 0.05;
  report('drop: one bounce at most', bounces <= 1, `bounces ${bounces}, top air ${topAir.toFixed(4)} m`);
  report(
    'drop: comes to rest',
    rest,
    `vx ${frame.vx.toFixed(4)} vy ${frame.vy.toFixed(4)} spin ${frame.spinRate.toFixed(4)}`,
  );
}

// Pushed to 5 m/s on the line, the bike rolls on for 3 s or more and slows to a stop.
{
  const world = new World(flatLine(-100, 3000), LEAGUES[1], 1);
  const bike = world.bike;
  const v0 = 5;
  bike.frame.vx = v0;
  bike.front.vx = v0;
  bike.rear.vx = v0;
  bike.front.spinRate = -v0 / WHEEL_RADIUS;
  bike.rear.spinRate = -v0 / WHEEL_RADIUS;
  let speedAt3 = null;
  let stopTime = -1;
  for (let i = 0; i < 240 * 120; i += 1) {
    world.step(IDLE);
    if (speedAt3 === null && world.time >= 3) speedAt3 = bike.frame.vx;
    if (stopTime < 0 && Math.abs(bike.frame.vx) < 0.05) stopTime = world.time;
  }
  report(
    'roll: rolls on for 3 s',
    speedAt3 !== null && speedAt3 > 0.5,
    `speed at 3 s ${speedAt3 === null ? 'none' : speedAt3.toFixed(3)} m/s`,
  );
  report('roll: slows to a stop', stopTime > 3, `stops at ${stopTime.toFixed(1)} s`);
}

console.log(failures === 0 ? 'ALL CHECKS PASSED' : `${failures} FAILURES`);
process.exit(failures === 0 ? 0 : 1);
