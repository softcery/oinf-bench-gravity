// Headless check of the physics-01 and physics-02 acceptances. Node runs the TypeScript sources directly.
import assert from 'node:assert/strict';
import { BIKE_SPEC, GRAVITY_MS2, LEAGUES } from '../src/bike-inputs.ts';
import { createWorld, STEP_SECONDS } from '../src/physics.ts';

const FLAT = [
  { x: -60, y: 0 },
  { x: 3000, y: 0 },
];
const NEUTRAL = { throttle: 0, lean: 0 };
const TRAVEL = BIKE_SPEC.suspensionTravelM;
const HALF_BASE = BIKE_SPEC.wheelbaseM / 2;

function run(world, seconds) {
  const n = Math.round(seconds / world.stepSeconds);
  for (let i = 0; i < n; i++) world.step(NEUTRAL);
}

function speedOf(bike) {
  return Math.hypot(bike.frame.vx, bike.frame.vy);
}

function springLength(bike, side) {
  const cos = Math.cos(bike.frame.angle);
  const sin = Math.sin(bike.frame.angle);
  const ax = bike.frame.x + side * HALF_BASE * cos;
  const ay = bike.frame.y + side * HALF_BASE * sin;
  const wheel = side < 0 ? bike.rear : bike.front;
  return Math.hypot(wheel.x - ax, wheel.y - ay);
}

// Acceptance 1: the physical inputs hold the sourced values of physics.yaml unchanged.
assert.equal(BIKE_SPEC.dryMassKg, 68.5);
assert.equal(BIKE_SPEC.wheelbaseM, 1.305);
assert.equal(BIKE_SPEC.frontTyre, '2.75-21');
assert.equal(BIKE_SPEC.rearTyre, '4.00-18');
assert.equal(BIKE_SPEC.wheelRadiusM, 0.33);
assert.equal(BIKE_SPEC.riderMassKg, 75);
assert.equal(BIKE_SPEC.tyreFriction, 1.0);
assert.equal(BIKE_SPEC.suspensionTravelM, 0.17);
assert.equal(GRAVITY_MS2, 9.81);
assert.deepEqual(LEAGUES['100cc'], {
  peakPowerKw: 4.1,
  wheelTorqueNm: 236,
  topSpeedKmh: 27,
  leanAccelRadS2: 6.2,
  leanSpinLimitRadS: 2.1,
});
assert.deepEqual(LEAGUES['175cc'], {
  peakPowerKw: 7.1,
  wheelTorqueNm: 413,
  topSpeedKmh: 27,
  leanAccelRadS2: 5.0,
  leanSpinLimitRadS: 2.1,
});
assert.deepEqual(LEAGUES['220cc'], {
  peakPowerKw: 9.0,
  wheelTorqueNm: 519,
  topSpeedKmh: 32,
  leanAccelRadS2: 7.5,
  leanSpinLimitRadS: 2.1,
});
assert.deepEqual(LEAGUES['325cc'], {
  peakPowerKw: 13.3,
  wheelTorqueNm: 766,
  topSpeedKmh: 35,
  leanAccelRadS2: 12.5,
  leanSpinLimitRadS: 8.4,
});
console.log('PASS 1: sourced inputs hold the published values of physics.yaml');

// Acceptance 2: at rest with the rider, each spring sags one third of the travel within 10 percent.
{
  const world = createWorld({ line: FLAT, league: '175cc' });
  run(world, 6);
  const bike = world.getBike();
  for (const side of [-1, 1]) {
    const sag = (TRAVEL - springLength(bike, side)) / TRAVEL;
    assert.ok(Math.abs(sag - 1 / 3) <= 0.1 * (1 / 3), `sag ${sag} outside one third plus ten percent`);
  }
  assert.ok(speedOf(bike) < 0.01, `rest speed ${speedOf(bike)} not at rest`);
  assert.ok(Math.abs(bike.frame.angle) < 0.01 && Math.abs(bike.frame.omega) < 0.01, 'frame not level at rest');
  assert.ok(bike.rear.onGround && bike.front.onGround, 'wheels off the ground at rest');
  console.log('PASS 2: each spring sags one third of the travel within 10 percent');
}

// Acceptance 3: dropped from 0.5 m onto the line, the bike comes to rest with one bounce at most.
{
  const world = createWorld({ line: FLAT, league: '175cc', dropHeightM: 0.5 });
  let landed = false;
  let airRun = 0;
  let bounces = 0;
  const steps = Math.round(12 / world.stepSeconds);
  for (let i = 0; i < steps; i++) {
    world.step(NEUTRAL);
    const bike = world.getBike();
    const on = bike.rear.onGround || bike.front.onGround;
    if (!landed) {
      if (on) landed = true;
      continue;
    }
    if (on) {
      if (airRun >= 2) bounces += 1;
      airRun = 0;
    } else {
      airRun += 1;
    }
  }
  const bike = world.getBike();
  assert.ok(landed, 'dropped bike never touched the line');
  assert.ok(bounces <= 1, `${bounces} bounces over the limit of one`);
  assert.ok(speedOf(bike) < 0.05, `drop ended at speed ${speedOf(bike)}`);
  for (const side of [-1, 1]) {
    const sag = (TRAVEL - springLength(bike, side)) / TRAVEL;
    assert.ok(Math.abs(sag - 1 / 3) <= 0.15 * (1 / 3), `drop left sag ${sag} away from static`);
  }
  console.log(`PASS 3: 0.5 m drop settles with ${bounces} bounce`);
}

// Acceptance 4: pushed to 5 m/s on the line, the bike rolls on for 3 s or more and slows to a stop.
{
  const world = createWorld({ line: FLAT, league: '175cc', startSpeedMs: 5 });
  run(world, 3);
  const atThree = speedOf(world.getBike());
  assert.ok(atThree > 1, `speed ${atThree} at 3 s shows the bike does not roll on`);
  let stoppedAt = null;
  const maxSeconds = 120;
  const steps = Math.round(maxSeconds / world.stepSeconds);
  for (let i = 0; i < steps; i++) {
    world.step(NEUTRAL);
    const seconds = 3 + (i + 1) * world.stepSeconds;
    if (speedOf(world.getBike()) < 0.05) {
      stoppedAt = seconds;
      break;
    }
  }
  assert.ok(stoppedAt !== null, 'the bike never slows to a stop');
  assert.ok(stoppedAt >= 3, `stopped at ${stoppedAt} s, before the 3 s mark`);
  console.log(
    `PASS 4: 5 m/s push rolls on, speed ${atThree.toFixed(2)} m/s at 3 s, stops at ${stoppedAt.toFixed(1)} s`,
  );
}

// physics-02 acceptances.

// Acceptance: with gas only on flat ground, each league reaches its top speed within 5 percent and does not pass it.
for (const leagueName of Object.keys(LEAGUES)) {
  const world = createWorld({ line: FLAT, league: leagueName });
  const target = LEAGUES[leagueName].topSpeedKmh / 3.6;
  const gas = { throttle: 1, lean: 0 };
  let maxSpeed = 0;
  let reachedAt = null;
  const steps = Math.round(40 / world.stepSeconds);
  for (let i = 0; i < steps; i++) {
    world.step(gas);
    const v = speedOf(world.getBike());
    if (v > maxSpeed) maxSpeed = v;
    if (reachedAt === null && v >= 0.95 * target) reachedAt = (i + 1) * world.stepSeconds;
  }
  const endSpeed = speedOf(world.getBike());
  assert.ok(reachedAt !== null, `${leagueName} never reaches ninety-five percent of top speed`);
  assert.ok(maxSpeed <= 1.05 * target, `${leagueName} passes top speed by over five percent: ${maxSpeed}`);
  assert.ok(
    endSpeed >= 0.95 * target && endSpeed <= 1.05 * target,
    `${leagueName} ends outside the top speed band: ${endSpeed}`,
  );
  console.log(
    `PASS: ${leagueName} gas only reaches top speed at ${reachedAt.toFixed(1)} s, ends near it, peak over by ${(100 * (maxSpeed / target - 1)).toFixed(2)} percent`,
  );
}

// Acceptance: in the air at 175cc, held lean back brings the frame spin to 2.1 rad/s within 5 percent, and no more.
{
  const limit = LEAGUES['175cc'].leanSpinLimitRadS;
  const world = createWorld({ line: FLAT, league: '175cc', dropHeightM: 15 });
  const leanBack = { throttle: 0, lean: -1 };
  let airSteps = 0;
  let maxSpin = 0;
  let lastAirSpin = 0;
  const steps = Math.round(5 / world.stepSeconds);
  for (let i = 0; i < steps; i++) {
    world.step(leanBack);
    const bike = world.getBike();
    const airborne = !bike.rear.onGround && !bike.front.onGround;
    if (airborne) {
      airSteps += 1;
      if (bike.frame.omega > maxSpin) maxSpin = bike.frame.omega;
      lastAirSpin = bike.frame.omega;
    } else if (airSteps > 0) break;
  }
  assert.ok(airSteps * world.stepSeconds >= 1, 'the lean hold had less than one second of air');
  assert.ok(lastAirSpin >= 0.95 * limit, `held lean reached only ${lastAirSpin} of the ${limit} limit`);
  assert.ok(maxSpin <= limit * 1.001, `the lean spin passed the limit: ${maxSpin}`);
  console.log(
    `PASS: held lean back in the air settles at ${lastAirSpin.toFixed(3)} rad/s of the ${limit} limit, never above`,
  );
}

// Acceptance: gas in the air lifts the nose, and brake in the air drops it.
function airSpinSample(options, controls, maxSeconds) {
  const world = createWorld({ line: FLAT, league: '175cc', ...options });
  let minSpin = 0;
  let maxSpin = 0;
  let airSteps = 0;
  const steps = Math.round(maxSeconds / world.stepSeconds);
  for (let i = 0; i < steps; i++) {
    world.step(controls);
    const bike = world.getBike();
    const airborne = !bike.rear.onGround && !bike.front.onGround;
    if (!airborne && airSteps > 30) break;
    if (airborne) airSteps += 1;
    if (bike.frame.omega < minSpin) minSpin = bike.frame.omega;
    if (bike.frame.omega > maxSpin) maxSpin = bike.frame.omega;
  }
  return { minSpin, maxSpin, airSeconds: airSteps * world.stepSeconds };
}
{
  // Gas from rest spins the wheel up to the top spin, and the reaction lifts the nose.
  const gas = airSpinSample({ dropHeightM: 3 }, { throttle: 1, lean: 0 }, 2);
  // Brake needs wheel spin, so this sample starts with the bike already moving.
  const brake = airSpinSample({ dropHeightM: 3, startSpeedMs: 6 }, { throttle: -1, lean: 0 }, 2);
  const neutral = airSpinSample({ dropHeightM: 3 }, { throttle: 0, lean: 0 }, 2);
  assert.ok(gas.airSeconds >= 0.5, `the gas sample lost air after ${gas.airSeconds} s`);
  assert.ok(gas.maxSpin > 0.1, `gas in the air did not lift the nose: ${gas.maxSpin}`);
  assert.ok(brake.minSpin < -0.1, `brake in the air did not drop the nose: ${brake.minSpin}`);
  assert.ok(
    Math.abs(neutral.maxSpin) < 0.01 && Math.abs(neutral.minSpin) < 0.01,
    `a neutral drop spun the frame: ${neutral.minSpin} to ${neutral.maxSpin}`,
  );
  console.log(
    `PASS: gas lifts the nose to ${gas.maxSpin.toFixed(2)} rad/s in the air, brake drops it to ${brake.minSpin.toFixed(2)} rad/s`,
  );
}

// Acceptance: gas with lean back lifts the front wheel, and lean forward keeps it down.
{
  const liftWorld = createWorld({ line: FLAT, league: '175cc' });
  const liftControls = { throttle: 1, lean: -1 };
  let liftedAt = null;
  const steps = Math.round(3 / liftWorld.stepSeconds);
  for (let i = 0; i < steps; i++) {
    liftWorld.step(liftControls);
    if (!liftWorld.getBike().front.onGround) {
      liftedAt = (i + 1) * liftWorld.stepSeconds;
      break;
    }
  }
  assert.ok(liftedAt !== null, 'gas with lean back never lifted the front wheel');

  const downWorld = createWorld({ line: FLAT, league: '175cc' });
  const downControls = { throttle: 1, lean: 1 };
  let frontLeftGround = false;
  for (let i = 0; i < steps; i++) {
    downWorld.step(downControls);
    if (!downWorld.getBike().front.onGround) frontLeftGround = true;
  }
  assert.ok(!frontLeftGround, 'lean forward let the front wheel leave the ground');
  console.log(`PASS: gas with lean back lifts the front wheel at ${liftedAt.toFixed(2)} s, lean forward keeps it down`);
}

// Acceptance: the brake stops the bike from its top speed, and grip limits the stop.
{
  const target = LEAGUES['175cc'].topSpeedKmh / 3.6;
  const world = createWorld({ line: FLAT, league: '175cc' });
  const gas = { throttle: 1, lean: 0 };
  let reachSeconds = 0;
  while (reachSeconds < 60 && speedOf(world.getBike()) < 0.99 * target) {
    world.step(gas);
    reachSeconds += world.stepSeconds;
  }
  const startSpeed = speedOf(world.getBike());
  assert.ok(startSpeed >= 0.99 * target, `the bike never reached top speed before the brake: ${startSpeed}`);

  const brake = { throttle: -1, lean: 0 };
  let stoppedAfter = null;
  const steps = Math.round(8 / world.stepSeconds);
  for (let i = 0; i < steps; i++) {
    world.step(brake);
    if (speedOf(world.getBike()) < 0.05) {
      stoppedAfter = (i + 1) * world.stepSeconds;
      break;
    }
  }
  assert.ok(stoppedAfter !== null, 'the brake never stopped the bike');
  const avgDecel = startSpeed / stoppedAfter;
  const gripDecel = GRAVITY_MS2 * BIKE_SPEC.tyreFriction;
  assert.ok(avgDecel <= 1.2 * gripDecel, `the stop averaged ${avgDecel} m/s2, over the grip limit of ${gripDecel}`);
  // Grip holds the stopped bike and locks the wheels, so all motion settles to rest.
  let settled = false;
  const settleSteps = Math.round(1 / world.stepSeconds);
  for (let i = 0; i < settleSteps; i++) {
    world.step(brake);
    const after = world.getBike();
    if (speedOf(after) < 0.01 && Math.abs(after.rear.spinRate) < 0.01 && Math.abs(after.front.spinRate) < 0.01) {
      settled = true;
      break;
    }
  }
  assert.ok(settled, 'the bike and wheels never settle to rest after the stop');
  console.log(
    `PASS: the brake stops from ${startSpeed.toFixed(2)} m/s in ${stoppedAfter.toFixed(2)} s at ${avgDecel.toFixed(2)} m/s2 average, under the grip limit of ${gripDecel.toFixed(2)} m/s2, and rests`,
  );
}

console.log(`All physics-01 and physics-02 acceptances pass at step ${STEP_SECONDS} s.`);
