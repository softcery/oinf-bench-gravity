// Headless check of the physics-01 acceptances. Node runs the TypeScript sources directly.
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

console.log(`All physics-01 acceptances pass at step ${STEP_SECONDS} s.`);
