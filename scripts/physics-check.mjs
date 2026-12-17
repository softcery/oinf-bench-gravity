import assert from 'node:assert';
import { createWorld, stepWorld, suspensionCompressionM } from '../src/physics.ts';
import {
  DAMPING_RATIO,
  DRY_MASS_KG,
  FIXED_STEP_S,
  LEAGUES,
  RIDER_MASS_KG,
  SPRING_RATE_N_M,
  STATIC_SAG_M,
  TRAVEL_M,
  TYRE_FRICTION,
  WHEEL_MASS_FRONT_KG,
  WHEEL_MASS_REAR_KG,
  WHEEL_RADIUS_M,
  WHEELBASE_M,
} from '../src/physics-inputs.ts';

const LINE = [
  { x: -50, y: 0 },
  { x: 700, y: 0 },
];
const LEAGUE = LEAGUES['175cc'];
const IDLE = { throttle: 0, lean: 0 };
const MIN_AIR_STEPS = 12;

let failed = 0;

function check(name, fn) {
  try {
    fn();
    console.log(`ok ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL ${name}: ${err.message}`);
  }
}

function finiteBike(world) {
  for (const part of [world.bike.frame, world.bike.front, world.bike.rear]) {
    for (const key of Object.keys(part)) {
      const value = part[key];
      if (typeof value === 'number') assert.ok(Number.isFinite(value), `non-finite ${key}`);
    }
  }
}

check('sourced inputs match physics.yaml', () => {
  assert.equal(DRY_MASS_KG, 68.5);
  assert.equal(WHEELBASE_M, 1.305);
  assert.equal(WHEEL_RADIUS_M, 0.33);
  assert.equal(RIDER_MASS_KG, 75);
  assert.equal(TYRE_FRICTION, 1.0);
  assert.equal(TRAVEL_M, 0.17);
  assert.equal(STATIC_SAG_M, TRAVEL_M / 3);
  assert.equal(LEAGUES['100cc'].peakPowerW, 4100);
  assert.equal(LEAGUES['100cc'].wheelTorqueNm, 236);
  assert.equal(LEAGUES['100cc'].leanAccelRadS2, 6.2);
  assert.equal(LEAGUES['100cc'].leanSpinLimitRadS, 2.1);
  assert.equal(LEAGUES['175cc'].peakPowerW, 7100);
  assert.equal(LEAGUES['175cc'].wheelTorqueNm, 413);
  assert.equal(LEAGUES['175cc'].leanAccelRadS2, 5.0);
  assert.equal(LEAGUES['220cc'].peakPowerW, 9000);
  assert.equal(LEAGUES['220cc'].wheelTorqueNm, 519);
  assert.equal(LEAGUES['220cc'].topSpeedMs, 32 / 3.6);
  assert.equal(LEAGUES['325cc'].peakPowerW, 13300);
  assert.equal(LEAGUES['325cc'].wheelTorqueNm, 766);
  assert.equal(LEAGUES['325cc'].topSpeedMs, 35 / 3.6);
  assert.equal(LEAGUES['325cc'].leanAccelRadS2, 12.5);
  assert.equal(LEAGUES['325cc'].leanSpinLimitRadS, 8.4);
  assert.ok(WHEEL_MASS_FRONT_KG > 0 && WHEEL_MASS_REAR_KG > 0);
  assert.ok(SPRING_RATE_N_M > 0 && DAMPING_RATIO > 0);
});

check('rest sag is one third of travel within 10 percent', () => {
  const world = createWorld(LINE, LEAGUE, 1);
  for (let i = 0; i < Math.round(2 / FIXED_STEP_S); i += 1) stepWorld(world, IDLE);
  for (const side of ['front', 'rear']) {
    const comp = suspensionCompressionM(world, side);
    assert.ok(
      Math.abs(comp - STATIC_SAG_M) <= 0.1 * STATIC_SAG_M,
      `${side} sag ${comp.toFixed(4)} m, target ${STATIC_SAG_M.toFixed(4)} m`,
    );
  }
  assert.ok(Math.abs(world.bike.frame.vx) < 1e-3 && Math.abs(world.bike.frame.vy) < 1e-3, 'frame at rest');
  assert.ok(Math.abs(world.bike.frame.angle) < 1e-3, 'frame level');
  finiteBike(world);
});

check('drop from 0.5 m rests with one bounce at most', () => {
  const world = createWorld(LINE, LEAGUE, 1, { dropHeightM: 0.5 });
  let touched = false;
  let airRun = 0;
  let bounces = 0;
  for (let i = 0; i < Math.round(10 / FIXED_STEP_S); i += 1) {
    stepWorld(world, IDLE);
    const airborne = !world.bike.front.onGround && !world.bike.rear.onGround;
    if (!airborne) touched = true;
    if (touched && airborne) airRun += 1;
    else if (touched) {
      if (airRun >= MIN_AIR_STEPS) bounces += 1;
      airRun = 0;
    }
  }
  assert.ok(bounces <= 1, `bounces: ${bounces}`);
  const frame = world.bike.frame;
  assert.ok(Math.abs(frame.vx) < 0.05 && Math.abs(frame.vy) < 0.05, `speed ${Math.hypot(frame.vx, frame.vy)}`);
  assert.ok(Math.abs(frame.angle) < 0.1, `angle ${frame.angle}`);
  assert.ok(frame.y > 0.5, `height ${frame.y}`);
  for (const side of ['front', 'rear']) {
    const comp = suspensionCompressionM(world, side);
    assert.ok(Math.abs(comp - STATIC_SAG_M) <= 0.1 * STATIC_SAG_M, `${side} sag after drop ${comp}`);
  }
  finiteBike(world);
});

check('pushed to 5 m/s rolls 3 s or more and stops', () => {
  const world = createWorld(LINE, LEAGUE, 1, { startSpeedMs: 5 });
  let stopStep = -1;
  const steps = Math.round(40 / FIXED_STEP_S);
  for (let i = 0; i < steps; i += 1) {
    stepWorld(world, IDLE);
    if (stopStep < 0 && Math.abs(world.bike.frame.vx) < 0.05 && Math.abs(world.bike.front.spin) < 0.2) {
      stopStep = i;
    }
  }
  assert.ok(stopStep >= 0, 'bike never stops');
  const stopTime = (stopStep + 1) * FIXED_STEP_S;
  assert.ok(stopTime >= 3, `stop after ${stopTime.toFixed(2)} s`);
  assert.ok(world.bike.frame.x > 10, `rolled ${world.bike.frame.x.toFixed(1)} m`);
  assert.ok(Math.abs(world.bike.frame.angle) < 0.1, `angle ${world.bike.frame.angle}`);
  finiteBike(world);
});

check('controls do not act until physics-02', () => {
  const idle = createWorld(LINE, LEAGUE, 1, { startSpeedMs: 5 });
  const active = createWorld(LINE, LEAGUE, 1, { startSpeedMs: 5 });
  for (let i = 0; i < Math.round(1 / FIXED_STEP_S); i += 1) {
    stepWorld(idle, IDLE);
    stepWorld(active, { throttle: 1, lean: -1 });
  }
  assert.deepEqual(active.bike, idle.bike);
});

if (failed > 0) {
  console.log(`${failed} checks failed`);
  process.exit(1);
}
console.log('all physics checks pass');
