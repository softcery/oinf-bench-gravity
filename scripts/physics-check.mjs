// Headless acceptance checks for physics-01. Run: node scripts/physics-check.mjs
import assert from 'node:assert/strict';
import { FIXED_STEP, World } from '../src/physics.ts';
import * as inputs from '../src/physics-inputs.ts';

const NO_CONTROL = { throttle: 0, lean: 0 };

function flatTrack(x0, x1, step = 1) {
  const pts = [];
  for (let x = x0; x <= x1; x += step) pts.push({ x, y: 0 });
  return pts;
}

function settle(world, seconds) {
  const n = Math.round(seconds / FIXED_STEP);
  for (let i = 0; i < n; i++) world.step(NO_CONTROL);
}

// Acceptance 1: sourced values held unchanged.
function checkSourcedValues() {
  assert.equal(inputs.DRY_MASS, 68.5);
  assert.equal(inputs.WHEELBASE, 1.305);
  assert.equal(inputs.WHEEL_RADIUS, 0.33);
  assert.equal(inputs.RIDER_MASS, 75);
  assert.equal(inputs.TYRE_FRICTION, 1.0);
  assert.equal(inputs.TRAVEL, 0.17);
  assert.equal(inputs.GRAVITY, 9.81);
  const leagues = inputs.LEAGUES;
  assert.equal(leagues['100cc'].peakPower, 4100);
  assert.equal(leagues['100cc'].wheelTorque, 236);
  assert.ok(Math.abs(leagues['100cc'].topSpeed - 27 / 3.6) < 1e-9);
  assert.equal(leagues['100cc'].leanAccel, 6.2);
  assert.equal(leagues['100cc'].leanSpinLimit, 2.1);
  assert.equal(leagues['325cc'].peakPower, 13300);
  assert.equal(leagues['325cc'].wheelTorque, 766);
  assert.ok(Math.abs(leagues['325cc'].topSpeed - 35 / 3.6) < 1e-9);
  assert.equal(leagues['325cc'].leanAccel, 12.5);
  assert.equal(leagues['325cc'].leanSpinLimit, 8.4);
}

// Acceptance 2: at rest with rider, each spring sags one third of travel within 10%.
function checkStaticSag() {
  const world = new World(flatTrack(-20, 200), { league: '175cc', gravityLevel: 1 });
  settle(world, 2);
  for (const w of [world.bike.front, world.bike.rear]) {
    const sag = inputs.SPRING_LENGTH - w.len;
    const err = Math.abs(sag - inputs.SAG) / inputs.SAG;
    assert.ok(err < 0.1, `sag ${sag} off SAG ${inputs.SAG} by ${(err * 100).toFixed(1)}%`);
  }
  // Also settle from natural length to confirm the equilibrium is the sag.
  const w2 = new World(flatTrack(-20, 200), { league: '175cc', gravityLevel: 1 });
  w2.bike.front.len = inputs.SPRING_LENGTH;
  w2.bike.rear.len = inputs.SPRING_LENGTH;
  settle(w2, 3);
  for (const w of [w2.bike.front, w2.bike.rear]) {
    const sag = inputs.SPRING_LENGTH - w.len;
    const err = Math.abs(sag - inputs.SAG) / inputs.SAG;
    assert.ok(err < 0.1, `settled sag ${sag} off SAG by ${(err * 100).toFixed(1)}%`);
  }
}

// Acceptance 3: dropped from 0.5 m, comes to rest with one bounce at most.
function checkDrop() {
  const world = new World(flatTrack(-20, 200), { league: '175cc', gravityLevel: 1 });
  const bike = world.bike;
  // Release from 0.5 m above the line, springs at natural length, at rest.
  bike.pos.y = inputs.WHEEL_RADIUS + inputs.SPRING_LENGTH + 0.5;
  bike.vel = { x: 0, y: 0 };
  bike.angle = 0;
  bike.angularVel = 0;
  bike.front.len = inputs.SPRING_LENGTH;
  bike.rear.len = inputs.SPRING_LENGTH;
  bike.front.lenRate = 0;
  bike.rear.lenRate = 0;
  bike.front.spinRate = 0;
  bike.rear.spinRate = 0;

  let contacted = false;
  let bounces = 0;
  let wasRising = false;
  const seconds = 6;
  const n = Math.round(seconds / FIXED_STEP);
  for (let i = 0; i < n; i++) {
    world.step(NO_CONTROL);
    const touching =
      world.bike.front.pos.y - world.bike.front.radius <= 1e-3 &&
      world.bike.rear.pos.y - world.bike.rear.radius <= 1e-3;
    if (touching) contacted = true;
    if (contacted) {
      const rising = bike.vel.y > 0.1;
      if (rising && !wasRising) bounces++;
      wasRising = rising;
    }
  }
  assert.ok(contacted, 'bike never touched the line');
  assert.ok(bounces <= 1, `bike bounced ${bounces} times, at most 1 allowed`);
  assert.ok(Math.abs(bike.vel.y) < 0.05, `bike still moving up/down: ${bike.vel.y}`);
  assert.ok(Math.abs(bike.vel.x) < 0.05, `bike drifting: ${bike.vel.x}`);
  for (const w of [bike.front, bike.rear]) {
    const sag = inputs.SPRING_LENGTH - w.len;
    const err = Math.abs(sag - inputs.SAG) / inputs.SAG;
    assert.ok(err < 0.15, `after drop sag ${sag} off SAG by ${(err * 100).toFixed(1)}%`);
  }
}

// Acceptance 4: pushed to 5 m/s, rolls on for 3 s or more and slows to a stop.
function checkRoll() {
  const world = new World(flatTrack(-20, 400), { league: '175cc', gravityLevel: 1 });
  const bike = world.bike;
  bike.vel.x = 5;
  bike.front.spinRate = 5 / inputs.WHEEL_RADIUS;
  bike.rear.spinRate = 5 / inputs.WHEEL_RADIUS;
  bike.front.spin = 0;
  bike.rear.spin = 0;

  let stopTime = null;
  const maxSeconds = 60;
  const n = Math.round(maxSeconds / FIXED_STEP);
  let elapsed = 0;
  for (let i = 0; i < n; i++) {
    world.step(NO_CONTROL);
    elapsed += FIXED_STEP;
    if (stopTime === null && Math.abs(bike.vel.x) < 0.05) stopTime = elapsed;
  }
  assert.ok(stopTime !== null, 'bike never slowed to a stop');
  assert.ok(stopTime >= 3, `bike stopped after ${stopTime.toFixed(2)} s, needs at least 3 s`);
  assert.ok(Math.abs(bike.vel.x) < 0.05, `bike not stopped at end: ${bike.vel.x}`);
  // It should have rolled a real distance, not stalled.
  assert.ok(bike.pos.x > 5, `bike only rolled to x=${bike.pos.x}`);
}

checkSourcedValues();
checkStaticSag();
checkDrop();
checkRoll();
console.log('physics-01 checks passed');
