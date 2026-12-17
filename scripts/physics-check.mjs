import assert from 'node:assert';
import { createWorld, insideDepthM, stepWorld, suspensionCompressionM } from '../src/physics.ts';
import {
  DAMPING_RATIO,
  DRY_MASS_KG,
  FIXED_STEP_S,
  GRAVITY_MS2,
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
// Float noise only; a body one step inside the line fails the check.
const INSIDE_TOL_M = 0.001;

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

// Angular terrain: step up, spike, drop and rough ground on one line.
function terrainLine() {
  const pts = [
    { x: -20, y: 0 },
    { x: 0, y: 0 },
  ];
  let x = 0;
  let y = 0;
  const add = (dx, dy) => {
    x += dx;
    y += dy;
    pts.push({ x, y });
  };
  add(2, 0); // run-in
  add(0.5, 0.22); // step up
  add(1.5, 0);
  add(0.05, 0.2); // spike up
  add(0.05, -0.2); // spike down
  add(1.0, 0);
  add(0.1, -0.35); // drop
  add(1.2, 0);
  for (let i = 0; i < 12; i += 1) add(0.3, i % 2 === 0 ? 0.06 : -0.06); // rough ground
  add(2, 0);
  add(110, 0); // run-out
  return pts;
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

check('gas alone reaches top speed of 100cc 175cc 220cc within 5 percent and no more', () => {
  for (const name of ['100cc', '175cc', '220cc']) {
    const league = LEAGUES[name];
    const world = createWorld(LINE, league, 1);
    let top = 0;
    for (let i = 0; i < Math.round(20 / FIXED_STEP_S); i += 1) {
      stepWorld(world, { throttle: 1, lean: 0 });
      top = Math.max(top, world.bike.frame.vx);
    }
    const ratio = top / league.topSpeedMs;
    assert.ok(ratio >= 0.95, `${name} reaches ${(ratio * 100).toFixed(1)} percent of top speed`);
    assert.ok(ratio <= 1.05, `${name} passes top speed at ${(ratio * 100).toFixed(1)} percent`);
    assert.equal(world.crashCause, null, `${name} crashes with gas alone`);
    finiteBike(world);
  }
});

// The 325cc turns the flat into a loop-out; the head crash ends the ride there.
check('325cc loops out with gas alone and crashes before top speed', () => {
  const world = createWorld(LINE, LEAGUES['325cc'], 1);
  let top = 0;
  let maxAngle = 0;
  let deepest = 0;
  for (let i = 0; i < Math.round(20 / FIXED_STEP_S); i += 1) {
    stepWorld(world, { throttle: 1, lean: 0 });
    top = Math.max(top, world.bike.frame.vx);
    maxAngle = Math.max(maxAngle, Math.abs(world.bike.frame.angle));
    deepest = Math.max(deepest, insideDepthM(world));
    if (world.crashCause === 'head') break;
  }
  assert.equal(world.crashCause, 'head', 'no head crash in the loop-out');
  assert.ok(maxAngle > 2, `loop-out angle ${maxAngle.toFixed(2)} rad`);
  assert.ok(
    top < 0.95 * LEAGUES['325cc'].topSpeedMs,
    `reaches ${(top / LEAGUES['325cc'].topSpeedMs).toFixed(3)} of top speed`,
  );
  assert.ok(deepest <= INSIDE_TOL_M, `body inside by ${(deepest * 1000).toFixed(1)} mm`);
  finiteBike(world);
});

check('held lean back in the air reaches the 175cc spin limit and no more', () => {
  const world = createWorld(LINE, LEAGUES['175cc'], 1, { dropHeightM: 20 });
  const limit = LEAGUES['175cc'].leanSpinLimitRadS;
  let maxOmega = 0;
  let reached = false;
  for (let i = 0; i < Math.round(3 / FIXED_STEP_S); i += 1) {
    stepWorld(world, { throttle: 0, lean: -1 });
    if (world.crashCause !== null || world.bike.front.onGround || world.bike.rear.onGround) break;
    const omega = world.bike.frame.omega;
    maxOmega = Math.max(maxOmega, omega);
    if (omega >= 0.95 * limit) reached = true;
  }
  assert.ok(reached, `lean spin reaches ${(maxOmega / limit).toFixed(3)} of the limit`);
  assert.ok(maxOmega <= 1.05 * limit, `lean spin passes the limit at ${maxOmega.toFixed(3)} rad/s`);
  finiteBike(world);
});

check('gas in the air lifts the nose and brake in the air drops it', () => {
  const gas = createWorld(LINE, LEAGUE, 1, { dropHeightM: 10 });
  const brake = createWorld(LINE, LEAGUE, 1, { dropHeightM: 10, startSpeedMs: 5 });
  let gasOmega = 0;
  let brakeOmega = 0;
  for (let i = 0; i < Math.round(0.6 / FIXED_STEP_S); i += 1) {
    stepWorld(gas, { throttle: 1, lean: 0 });
    stepWorld(brake, { throttle: -1, lean: 0 });
    gasOmega = gas.bike.frame.omega;
    brakeOmega = brake.bike.frame.omega;
  }
  assert.ok(gasOmega > 0.05, `gas nose omega ${gasOmega.toFixed(3)} rad/s`);
  assert.ok(brakeOmega < -0.05, `brake nose omega ${brakeOmega.toFixed(3)} rad/s`);
  finiteBike(gas);
  finiteBike(brake);
});

check('gas with lean back lifts the front wheel and lean forward keeps it down', () => {
  const back = createWorld(LINE, LEAGUES['220cc'], 1);
  const forward = createWorld(LINE, LEAGUES['220cc'], 1);
  let airRun = 0;
  let maxAir = 0;
  let frontRun = 0;
  let maxFrontAir = 0;
  for (let i = 0; i < Math.round(3 / FIXED_STEP_S); i += 1) {
    stepWorld(back, { throttle: 1, lean: -1 });
    stepWorld(forward, { throttle: 1, lean: 1 });
    if (!back.bike.front.onGround) {
      airRun += 1;
      maxAir = Math.max(maxAir, airRun);
    } else airRun = 0;
    if (!forward.bike.front.onGround) {
      frontRun += 1;
      maxFrontAir = Math.max(maxFrontAir, frontRun);
    } else frontRun = 0;
  }
  assert.ok(maxAir * FIXED_STEP_S >= 0.25, `front lifted ${(maxAir * FIXED_STEP_S).toFixed(2)} s`);
  assert.ok(
    maxFrontAir * FIXED_STEP_S < 0.1,
    `front air with lean forward ${(maxFrontAir * FIXED_STEP_S).toFixed(2)} s`,
  );
  finiteBike(back);
  finiteBike(forward);
});

check('brake stops the bike from top speed and grip limits the stop', () => {
  const world = createWorld(LINE, LEAGUE, 1, { startSpeedMs: LEAGUE.topSpeedMs });
  const startX = world.bike.frame.x;
  let lastVx = world.bike.frame.vx;
  let stopTime = -1;
  let maxDecel = 0;
  let minSpin = Infinity;
  let locked = false;
  for (let i = 0; i < Math.round(10 / FIXED_STEP_S); i += 1) {
    stepWorld(world, { throttle: -1, lean: 0 });
    const frame = world.bike.frame;
    maxDecel = Math.max(maxDecel, (lastVx - frame.vx) / FIXED_STEP_S);
    lastVx = frame.vx;
    minSpin = Math.min(minSpin, world.bike.front.spin, world.bike.rear.spin);
    if (world.bike.rear.spin <= 0.01 && frame.vx > 0.5) locked = true;
    if (stopTime < 0 && Math.abs(frame.vx) < 0.05) stopTime = (i + 1) * FIXED_STEP_S;
  }
  assert.ok(stopTime > 0, 'bike never stops');
  assert.ok(stopTime <= 5, `stop takes ${stopTime.toFixed(2)} s`);
  assert.ok(world.bike.frame.x - startX < 20, `stop distance ${(world.bike.frame.x - startX).toFixed(1)} m`);
  assert.ok(locked, 'no wheel locks against grip');
  assert.ok(maxDecel <= 2 * TYRE_FRICTION * GRAVITY_MS2, `decel ${maxDecel.toFixed(2)} m/s2 exceeds the grip scale`);
  // Rest jitter after the brake dive stays near 0.05 rad/s; a real backward roll is far larger.
  assert.ok(minSpin >= -0.1, `spin reverses to ${minSpin.toFixed(3)} rad/s`);
  finiteBike(world);
});

check('the bike passes steps spikes drops and rough ground with no body inside', () => {
  const line = terrainLine();
  for (const name of Object.keys(LEAGUES)) {
    for (const speed of [2, 5]) {
      const world = createWorld(line, LEAGUES[name], 1, { startSpeedMs: speed });
      let deepest = 0;
      for (let i = 0; i < Math.round(10 / FIXED_STEP_S); i += 1) {
        stepWorld(world, { throttle: 1, lean: 0 });
        deepest = Math.max(deepest, insideDepthM(world));
      }
      assert.equal(world.crashCause, null, `${name} at ${speed} m/s crashes on the terrain`);
      assert.ok(world.bike.frame.x > 12, `${name} at ${speed} m/s stops at ${world.bike.frame.x.toFixed(1)} m`);
      assert.ok(deepest <= INSIDE_TOL_M, `${name} at ${speed} m/s: body inside by ${(deepest * 1000).toFixed(1)} mm`);
      finiteBike(world);
    }
  }
});

check('gas with lean back flips the bike into a head crash and controls act on nothing', () => {
  const gasBack = { throttle: 1, lean: -1 };
  const crash = createWorld(LINE, LEAGUES['220cc'], 1);
  const twin = createWorld(LINE, LEAGUES['220cc'], 1);
  let crashed = false;
  let deepest = 0;
  for (let i = 0; i < Math.round(6 / FIXED_STEP_S); i += 1) {
    stepWorld(crash, gasBack);
    stepWorld(twin, gasBack);
    deepest = Math.max(deepest, insideDepthM(crash), insideDepthM(twin));
    if (crash.crashCause === 'head') {
      crashed = true;
      break;
    }
  }
  assert.ok(crashed, 'no head crash from gas with lean back');
  const rampAtCrash = crash.engineRamp;
  const x0 = crash.bike.frame.x;
  const y0 = crash.bike.frame.y;
  for (let i = 0; i < Math.round(1 / FIXED_STEP_S); i += 1) {
    stepWorld(crash, IDLE);
    stepWorld(twin, gasBack);
    deepest = Math.max(deepest, insideDepthM(crash), insideDepthM(twin));
  }
  assert.ok(rampAtCrash > 0.9, `engine ramp at crash ${rampAtCrash}`);
  assert.equal(crash.engineRamp, 0, 'engine ramp lives on after the crash');
  assert.ok(
    Math.abs(crash.bike.frame.x - x0) + Math.abs(crash.bike.frame.y - y0) > 0.001,
    'world froze after the crash',
  );
  assert.equal(JSON.stringify(crash.bike), JSON.stringify(twin.bike), 'controls act on a crashed bike');
  assert.equal(crash.engineRamp, twin.engineRamp);
  assert.equal(crash.brakeRamp, twin.brakeRamp);
  assert.ok(deepest <= INSIDE_TOL_M, `body inside by ${(deepest * 1000).toFixed(1)} mm`);
  finiteBike(crash);
  finiteBike(twin);
});

check('a frame contact under the engine does not end the ride', () => {
  const world = createWorld(LINE, LEAGUES['220cc'], 1, { dropHeightM: 8 });
  let engineTouch = false;
  let deepest = 0;
  for (let i = 0; i < Math.round(10 / FIXED_STEP_S); i += 1) {
    stepWorld(world, IDLE);
    if (world.frameTouches.engineRear || world.frameTouches.engineFront) engineTouch = true;
    deepest = Math.max(deepest, insideDepthM(world));
  }
  assert.ok(engineTouch, 'no engine contact on the drop');
  assert.equal(world.crashCause, null, 'engine contact ends the ride');
  assert.ok(deepest <= INSIDE_TOL_M, `body inside by ${(deepest * 1000).toFixed(1)} mm`);
  const frame = world.bike.frame;
  assert.ok(Math.abs(frame.vx) < 0.05 && Math.abs(frame.vy) < 0.05, `speed ${Math.hypot(frame.vx, frame.vy)}`);
  assert.ok(Math.abs(frame.angle) < 0.1, `angle ${frame.angle}`);
  finiteBike(world);
});

if (failed > 0) {
  console.log(`${failed} checks failed`);
  process.exit(1);
}
console.log('all physics checks pass');
