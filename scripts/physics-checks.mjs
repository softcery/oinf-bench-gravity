// Headless acceptance checks of the physics tasks. Node runs the sources by type
// stripping, so this checks the physics with no build and no browser.
// Usage: node scripts/physics-checks.mjs
import { appendTrackPoint, World } from '../src/physics.ts';
import {
  DRY_MASS,
  FRAME_POINTS,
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

// physics-02: engine, brake and lean.

const GAS = { throttle: 1, lean: 0 };
const BRAKE = { throttle: -1, lean: 0 };

// Lift the whole bike clear of the line, so it falls through the air.
function liftBike(world, height) {
  world.bike.frame.y += height;
  world.bike.front.y += height;
  world.bike.rear.y += height;
}

// With gas only on flat ground, each league reaches its top speed within 5 percent
// and does not pass it. The spin cut lets the wheel slip a little past the top spin,
// so the check allows one percent over.
for (const league of LEAGUES) {
  const top = league.topSpeedKmh / 3.6;
  const world = new World(flatLine(-200, 20000), league, 1);
  let maxSpeed = 0;
  let sum = 0;
  let count = 0;
  for (let i = 0; i < 240 * 30; i += 1) {
    world.step(GAS);
    maxSpeed = Math.max(maxSpeed, world.bike.frame.vx);
    if (world.time >= 25) {
      sum += world.bike.frame.vx;
      count += 1;
    }
  }
  const finalSpeed = sum / count;
  const reaches = near(finalSpeed, top, 0.05 * top);
  const noPass = maxSpeed <= top * 1.01;
  report(
    `top speed ${league.name}`,
    reaches && noPass,
    `top ${top.toFixed(2)} final ${finalSpeed.toFixed(2)} max ${maxSpeed.toFixed(2)}`,
  );
}

// In the air at 175cc, held lean back brings the frame spin to the lean spin limit
// within 5 percent, and no more. The bike starts 12 m up and falls clear of the line.
{
  const world = new World(flatLine(-100, 10000), LEAGUES[1], 1);
  liftBike(world, 12);
  const leanBack = { throttle: 0, lean: -1 };
  let maxSpin = 0;
  for (let i = 0; i < 240 * 1.4; i += 1) {
    world.step(leanBack);
    maxSpin = Math.max(maxSpin, world.bike.frame.spinRate);
  }
  const spin = world.bike.frame.spinRate;
  const limit = LEAGUES[1].leanSpinLimitRadS;
  const reaches = near(spin, limit, 0.05 * limit);
  const noMore = maxSpin <= limit + 1e-6;
  report(
    'lean in the air reaches the spin limit',
    reaches && noMore,
    `spin ${spin.toFixed(3)} max ${maxSpin.toFixed(3)} limit ${limit}`,
  );
}

// Gas in the air lifts the nose, and brake in the air drops it. The reaction of the
// engine and the brake acts on the frame in the air.
{
  const world = new World(flatLine(-100, 10000), LEAGUES[1], 1);
  liftBike(world, 6);
  for (let i = 0; i < 240 * 0.5; i += 1) world.step(GAS);
  const spin = world.bike.frame.spinRate;
  report('gas in the air lifts the nose', spin > 0, `spin ${spin.toFixed(3)} rad/s`);
}
{
  const world = new World(flatLine(-100, 10000), LEAGUES[1], 1);
  liftBike(world, 6);
  const v = 5;
  world.bike.frame.vx = v;
  world.bike.front.vx = v;
  world.bike.rear.vx = v;
  world.bike.front.spinRate = -v / WHEEL_RADIUS;
  world.bike.rear.spinRate = -v / WHEEL_RADIUS;
  for (let i = 0; i < 240 * 0.5; i += 1) world.step(BRAKE);
  const spin = world.bike.frame.spinRate;
  report('brake in the air drops the nose', spin < 0, `spin ${spin.toFixed(3)} rad/s`);
}

// Gas with lean back lifts the front wheel, in each league.
for (const league of LEAGUES) {
  const world = new World(flatLine(-200, 5000), league, 1);
  let maxLift = 0;
  for (let i = 0; i < 240 * 3; i += 1) {
    world.step({ throttle: 1, lean: -1 });
    maxLift = Math.max(maxLift, world.bike.front.y - WHEEL_RADIUS);
  }
  report(`gas with lean back lifts the front wheel, ${league.name}`, maxLift > 0.05, `lift ${maxLift.toFixed(3)} m`);
}

// Lean forward keeps the front wheel down, on the leagues whose lean torque stays
// within the balance of the front axle. The 325cc lean of 12.5 rad/s2 is past that
// balance, so full lean forward there lifts the rear wheel into a stoppie.
for (const league of [LEAGUES[0], LEAGUES[1], LEAGUES[2]]) {
  const world = new World(flatLine(-200, 5000), league, 1);
  let maxLift = 0;
  for (let i = 0; i < 240 * 3; i += 1) {
    world.step({ throttle: 1, lean: 1 });
    maxLift = Math.max(maxLift, world.bike.front.y - WHEEL_RADIUS);
  }
  report(`lean forward keeps the front wheel down, ${league.name}`, maxLift < 0.02, `lift ${maxLift.toFixed(4)} m`);
}

// The brake stops the bike from its top speed, and grip limits the stop. The brake
// locks the rear wheel, the grip of the locked wheel sets the deceleration, and the
// friction cone caps it near mu g. The peak allows the load of the dive at onset.
for (const league of LEAGUES) {
  const top = league.topSpeedKmh / 3.6;
  const world = new World(flatLine(-200, 20000), league, 1);
  for (let i = 0; i < 240 * 30; i += 1) {
    world.step(GAS);
    if (world.bike.frame.vx >= 0.95 * top) break;
  }
  const brakeStart = world.time;
  const v0 = world.bike.frame.vx;
  let peakDecel = 0;
  let rearLockedMoving = false;
  let prevV = v0;
  let stopTime = -1;
  for (let i = 0; i < 240 * 10; i += 1) {
    world.step(BRAKE);
    const v = world.bike.frame.vx;
    peakDecel = Math.max(peakDecel, (prevV - v) * 240);
    prevV = v;
    if (v > 2 && Math.abs(world.bike.rear.spinRate) * WHEEL_RADIUS < 0.25 * v) {
      rearLockedMoving = true;
    }
    if (stopTime < 0 && Math.abs(v) < 0.05) stopTime = world.time - brakeStart;
  }
  const muG = TYRE_FRICTION * GRAVITY_BASE;
  const stops = stopTime > 0 && stopTime < 5;
  const gripLimits = peakDecel <= 1.15 * muG && peakDecel >= 0.5 * muG;
  report(
    `brake stops from top speed, ${league.name}`,
    stops && rearLockedMoving && gripLimits,
    `v0 ${v0.toFixed(2)} stop ${stopTime < 0 ? 'none' : `${stopTime.toFixed(2)} s`} peak ${peakDecel.toFixed(2)} m/s2, mu g ${muG.toFixed(2)}`,
  );
}

// physics-03: angular terrain and crash.

// A body point may sink this far below the line from solver jitter at contact.
const BODY_TOL = 0.005;

// Height of the line at x, by interpolation. The line is a function of x.
function lineHeightAt(line, x) {
  const first = line.at(0);
  if (first === undefined) return 0;
  if (x <= first.x) return first.y;
  const last = line.at(-1);
  if (last !== undefined && x >= last.x) return last.y;
  for (let i = 0; i + 1 < line.length; i += 1) {
    const a = line[i];
    const b = line[i + 1];
    if (a === undefined || b === undefined) continue;
    if (x <= b.x) {
      const t = (x - a.x) / (b.x - a.x);
      return a.y + t * (b.y - a.y);
    }
  }
  return last?.y ?? first.y;
}

// The least height above the line of any body point: the two wheel centres and
// the frame points. A negative value means a body point ended below the line.
function bodyMinHeight(line, world) {
  const frame = world.bike.frame;
  const cos = Math.cos(frame.angle);
  const sin = Math.sin(frame.angle);
  let min = world.bike.front.y - lineHeightAt(line, world.bike.front.x);
  min = Math.min(min, world.bike.rear.y - lineHeightAt(line, world.bike.rear.x));
  for (const p of FRAME_POINTS) {
    const px = frame.x + p.x * cos - p.y * sin;
    const py = frame.y + p.x * sin + p.y * cos;
    min = Math.min(min, py - lineHeightAt(line, px));
  }
  return min;
}

// The bike passes a feature when it ends past the feature, does not crash, and
// no body point ends a step below the line.
function passOver(name, line, controls, seconds, league, featureX) {
  const world = new World(line, league, 1);
  let minHeight = Infinity;
  let crash = false;
  for (let i = 0; i < 240 * seconds; i += 1) {
    world.step(controls);
    if (world.crashCause === 'head') crash = true;
    minHeight = Math.min(minHeight, bodyMinHeight(line, world));
  }
  const passed = world.bike.frame.x > featureX;
  const bodiesOutside = minHeight >= -BODY_TOL;
  report(
    name,
    passed && !crash && bodiesOutside,
    `endX ${world.bike.frame.x.toFixed(2)} crash ${crash} minHeight ${minHeight.toFixed(4)} m`,
  );
}

// A step up: the bike wheelies onto it with gas and lean back and rides on.
{
  const line = [];
  appendTrackPoint(line, -20, 0);
  appendTrackPoint(line, 8, 0);
  appendTrackPoint(line, 8.02, 0.3);
  appendTrackPoint(line, 200, 0.3);
  passOver('pass a step up', line, { throttle: 1, lean: -1 }, 10, LEAGUES[1], 12);
}

// A spike row: the bike rolls over the spikes with gas alone.
{
  const line = [];
  appendTrackPoint(line, -20, 0);
  appendTrackPoint(line, 8, 0);
  appendTrackPoint(line, 9, 0.12);
  appendTrackPoint(line, 10, 0);
  appendTrackPoint(line, 200, 0);
  passOver('pass a spike', line, GAS, 10, LEAGUES[1], 14);
}

// A drop: the bike falls off the edge with gas and lands on the lower ground.
{
  const line = [];
  appendTrackPoint(line, -20, 0);
  appendTrackPoint(line, 8, 0);
  appendTrackPoint(line, 8.02, -0.6);
  appendTrackPoint(line, 200, -0.6);
  passOver('pass a drop', line, GAS, 10, LEAGUES[1], 14);
}

// Rough ground: the bike rides the bumps with gas alone.
{
  const ys = [0.05, 0.015, 0.08, 0.025, 0.06, 0.01, 0.09, 0.03];
  const line = [];
  appendTrackPoint(line, -20, 0);
  appendTrackPoint(line, 5, 0);
  let x = 5;
  for (let i = 0; i < 160; i += 1) {
    x += 0.18 + (i % 3) * 0.06;
    appendTrackPoint(line, x, ys[i % ys.length]);
  }
  appendTrackPoint(line, x + 0.5, 0);
  appendTrackPoint(line, 200, 0);
  passOver('pass rough ground', line, GAS, 12, LEAGUES[1], x + 2);
}

// Gas with lean back flips the bike into a head crash at 325cc.
{
  const world = new World(flatLine(-200, 2000), LEAGUES[3], 1);
  let crashTime = -1;
  for (let i = 0; i < 240 * 6; i += 1) {
    world.step({ throttle: 1, lean: -1 });
    if (crashTime < 0 && world.crashCause === 'head') crashTime = world.time;
  }
  report(
    'gas with lean back flips into a head crash',
    world.crashCause === 'head',
    `crash at ${crashTime < 0 ? 'none' : `${crashTime.toFixed(2)} s`}`,
  );
}

// A frame contact under the engine does not end the ride. The bike wheelies into
// a step too tall to roll over, and the rear engine point rests on its face.
{
  const line = [];
  appendTrackPoint(line, -20, 0);
  appendTrackPoint(line, 8, 0);
  appendTrackPoint(line, 8.02, 0.5);
  appendTrackPoint(line, 200, 0.5);
  const world = new World(line, LEAGUES[1], 1);
  let frameTouch = 0;
  for (let i = 0; i < 240 * 10; i += 1) {
    world.step({ throttle: 1, lean: -1 });
    if (world.frameContact) frameTouch += 1;
  }
  const reached = world.bike.frame.x > 7.5;
  report(
    'frame contact under the engine does not end the ride',
    reached && frameTouch > 0 && world.crashCause === null,
    `endX ${world.bike.frame.x.toFixed(2)} frameTouch ${frameTouch} crash ${world.crashCause ?? 'none'}`,
  );
}

// The world steps on after the crash, and the controls no longer act. A crashed
// bike held in the air does not spin from a lean and its throttle stays zero, a
// twin without a crash spins to the lean limit and its throttle ramps up.
{
  const air = (crashed) => {
    const world = new World(flatLine(-200, 2000), LEAGUES[1], 1);
    world.bike.frame.y += 12;
    world.bike.front.y += 12;
    world.bike.rear.y += 12;
    if (crashed) world.crashCause = 'head';
    const y0 = world.bike.frame.y;
    for (let i = 0; i < 240; i += 1) world.step({ throttle: 1, lean: -1 });
    return { world, fell: y0 - world.bike.frame.y };
  };
  const crashed = air(true);
  const twin = air(false);
  const spinStopped = Math.abs(crashed.world.bike.frame.spinRate) < 0.05;
  const throttleOff = crashed.world.throttleLevel === 0;
  const worldStepsOn = crashed.fell > 1; // gravity still pulls it down
  const twinSpins = Math.abs(twin.world.bike.frame.spinRate) > 1;
  const twinGasses = twin.world.throttleLevel > 0.9;
  report(
    'the world steps on after the crash and the controls no longer act',
    spinStopped && throttleOff && worldStepsOn && twinSpins && twinGasses,
    `crash spin ${crashed.world.bike.frame.spinRate.toFixed(3)} throttle ${crashed.world.throttleLevel.toFixed(2)} fell ${crashed.fell.toFixed(2)} m, twin spin ${twin.world.bike.frame.spinRate.toFixed(3)} throttle ${twin.world.throttleLevel.toFixed(2)}`,
  );
}

console.log(failures === 0 ? 'ALL CHECKS PASSED' : `${failures} FAILURES`);
process.exit(failures === 0 ? 0 : 1);
