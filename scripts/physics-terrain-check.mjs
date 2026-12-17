// Headless acceptance checks for physics-03. Run: node scripts/physics-terrain-check.mjs
import assert from 'node:assert/strict';
import { FIXED_STEP, World } from '../src/physics.ts';
import { SPRING_LENGTH, WHEEL_RADIUS } from '../src/physics-inputs.ts';

const NO_CONTROL = { throttle: 0, lean: 0 };

// A body may sink this far below the line for one step at a hard contact.
// The penalty method allows a small transient sink; a body never passes through.
const TOL_WHEEL = 0.03; // m, wheel centre
const TOL_FRAME = 0.05; // m, frame point

// Ground height of the line, as the physics layer reads it.
function groundHeight(track, x) {
  const first = track[0];
  const last = track[track.length - 1];
  if (!first || !last) return 0;
  if (x <= first.x) return first.y;
  if (x >= last.x) return last.y;
  let lo = 0;
  let hi = track.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    const p = track[mid];
    if (!p) break;
    if (p.x <= x) lo = mid;
    else hi = mid;
  }
  const a = track[lo];
  const b = track[lo + 1];
  if (!a || !b) return first.y;
  return a.y + ((x - a.x) / (b.x - a.x)) * (b.y - a.y);
}

function flatTrack(x0, x1, step = 1) {
  const pts = [];
  for (let x = x0; x <= x1 + 1e-9; x += step) pts.push({ x, y: 0 });
  return pts;
}

// Bike at rest at x, pushed to v with the wheels at the matching spin.
function start(world, x, v) {
  world.placeAtRest(x);
  world.bike.vel.x = v;
  world.bike.front.spinRate = v / WHEEL_RADIUS;
  world.bike.rear.spinRate = v / WHEEL_RADIUS;
}

// Ride for seconds with the controls, and track the deepest sink of each body
// below the line. Fails when a body goes inside the line by over the tolerance.
function ride(world, controls, seconds, track) {
  let worstWheel = -Infinity;
  let worstFrame = -Infinity;
  const n = Math.round(seconds / FIXED_STEP);
  for (let i = 0; i < n; i++) {
    world.step(controls);
    const bike = world.bike;
    for (const w of [bike.front, bike.rear]) {
      const depth = groundHeight(track, w.pos.x) - w.pos.y;
      if (depth > worstWheel) worstWheel = depth;
    }
    const cos = Math.cos(bike.angle);
    const sin = Math.sin(bike.angle);
    for (const p of bike.framePoints) {
      const rx = p.local.x * cos - p.local.y * sin;
      const ry = p.local.x * sin + p.local.y * cos;
      const depth = groundHeight(track, bike.pos.x + rx) - (bike.pos.y + ry);
      if (depth > worstFrame) worstFrame = depth;
    }
  }
  assert.ok(worstWheel <= TOL_WHEEL, `wheel centre sank ${worstWheel.toFixed(3)} m inside the line`);
  assert.ok(worstFrame <= TOL_FRAME, `frame point sank ${worstFrame.toFixed(3)} m inside the line`);
  return { worstWheel, worstFrame };
}

// Step up and step down: a 0.25 m ledge with steep faces.
function stepTrack() {
  const pts = [];
  for (let x = -12; x <= -6; x += 1) pts.push({ x, y: 0 });
  pts.push({ x: -5.9, y: 0.25 });
  for (let i = 0; i <= 8; i++) pts.push({ x: -5.4 + i * 0.5, y: 0.25 });
  pts.push({ x: -1.3, y: 0 });
  for (let x = -0.8; x <= 6; x += 0.5) pts.push({ x, y: 0 });
  return pts;
}

// Row of thin spikes: base 0.05 m, height 0.15 m, one every 0.4 m.
function spikeTrack() {
  const pts = [];
  for (let x = -12; x <= -6; x += 1) pts.push({ x, y: 0 });
  for (let s = 0; s < 8; s++) {
    const x0 = -5.5 + s * 0.4;
    pts.push({ x: x0, y: 0 });
    pts.push({ x: x0 + 0.025, y: 0.15 });
    pts.push({ x: x0 + 0.05, y: 0 });
  }
  for (let x = -2; x <= 6; x += 0.5) pts.push({ x, y: 0 });
  return pts;
}

// One needle spike: base 0.008 m, height 0.15 m. A fast body must not pass through it.
function needleTrack() {
  const pts = [];
  for (let x = -12; x <= -4; x += 1) pts.push({ x, y: 0 });
  pts.push({ x: -3, y: 0 });
  pts.push({ x: -2.996, y: 0.15 });
  pts.push({ x: -2.992, y: 0 });
  for (let x = -2; x <= 6; x += 1) pts.push({ x, y: 0 });
  return pts;
}

// Drop: the line falls 1.2 m over a steep face, then runs flat below.
function dropTrack() {
  const pts = [];
  for (let x = -12; x <= -4; x += 1) pts.push({ x, y: 0 });
  pts.push({ x: -3.8, y: -1.2 });
  for (let i = 0; i <= 16; i++) pts.push({ x: -3.3 + i * 0.5, y: -1.2 });
  return pts;
}

// Rough ground: short segments with a seeded random rise and fall.
function roughTrack() {
  let s = 987654321;
  const rnd = () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const pts = [];
  for (let x = -12; x <= -6; x += 1) pts.push({ x, y: 0 });
  let x = -6;
  let y = 0;
  while (x < 4) {
    const dx = 0.15 + rnd() * 0.2;
    y = Math.max(-0.18, Math.min(0.18, y + (rnd() - 0.5) * 0.12));
    x += dx;
    pts.push({ x, y });
  }
  pts.push({ x: x + 1, y });
  for (let i = 1; i <= 4; i++) pts.push({ x: x + 1 + i, y });
  return pts;
}

// Acceptance 1: the bike passes steps, spikes, drops and rough ground with no
// body inside the line, and rides on without a crash.
function checkTerrain() {
  const gas = { throttle: 1, lean: 0 };

  const step = new World(stepTrack(), { league: '175cc' });
  start(step, -10, 5);
  ride(step, gas, 5, stepTrack());
  assert.ok(step.bike.pos.x > 1, `the bike stopped at x=${step.bike.pos.x} on the step`);
  assert.equal(step.crash, null, 'the step ended the ride');

  const spike = new World(spikeTrack(), { league: '175cc' });
  start(spike, -10, 6);
  ride(spike, gas, 5, spikeTrack());
  assert.ok(spike.bike.pos.x > 1, `the bike stopped at x=${spike.bike.pos.x} on the spikes`);
  assert.equal(spike.crash, null, 'the spikes ended the ride');

  const needle = new World(needleTrack(), { league: '175cc' });
  start(needle, -9, 9);
  ride(needle, gas, 4, needleTrack());
  assert.ok(needle.bike.pos.x > 0, `the bike stopped at x=${needle.bike.pos.x} on the needle`);

  const drop = new World(dropTrack(), { league: '175cc' });
  start(drop, -10, 6);
  ride(drop, gas, 6, dropTrack());
  assert.ok(drop.bike.pos.x > 0, `the bike stopped at x=${drop.bike.pos.x} past the drop`);
  assert.equal(drop.crash, null, 'the drop ended the ride');
  assert.ok(drop.bike.vel.x > 1, `the bike slowed to ${drop.bike.vel.x} past the drop`);

  const rough = new World(roughTrack(), { league: '175cc' });
  start(rough, -10, 6);
  ride(rough, gas, 8, roughTrack());
  assert.ok(rough.bike.pos.x > 6, `the bike stopped at x=${rough.bike.pos.x} on the rough ground`);
  assert.equal(rough.crash, null, 'the rough ground ended the ride');
}

// Acceptance 2: gas with lean back flips the bike into a head crash, and a
// frame contact under the engine does not end the ride.
function checkCrash() {
  const track = flatTrack(-10, 200);
  const world = new World(track, { league: '175cc' });
  const gasLeanBack = { throttle: 1, lean: -1 };
  let crashTime = null;
  let crashAngle = null;
  const n = Math.round(6 / FIXED_STEP);
  for (let i = 0; i < n; i++) {
    world.step(gasLeanBack);
    if (world.crash === 'head') {
      crashTime = (i + 1) * FIXED_STEP;
      crashAngle = world.bike.angle;
      break;
    }
  }
  assert.ok(crashTime !== null, 'gas with lean back never brought a head crash');
  assert.ok(crashTime < 5, `the head crash took ${crashTime} s`);
  assert.ok(crashAngle > 1, `the head crash hit at angle ${crashAngle}, the bike had not flipped`);

  // After the crash the controls no longer act and the world steps on.
  const before = { x: world.bike.pos.x, y: world.bike.pos.y, a: world.bike.angle };
  world.step({ throttle: 1, lean: -1 });
  assert.equal(world.controls.throttle, 0);
  assert.equal(world.controls.lean, 0);
  const moved =
    Math.abs(world.bike.pos.x - before.x) +
    Math.abs(world.bike.pos.y - before.y) +
    Math.abs(world.bike.angle - before.a);
  assert.ok(moved > 1e-6, 'the world stopped stepping after the crash');

  // A hard landing brings the engine points to the line, and the ride goes on.
  const drop = new World(track, { league: '175cc' });
  const bike = drop.bike;
  bike.pos.y = groundHeight(track, 0) + WHEEL_RADIUS + SPRING_LENGTH + 4;
  bike.vel = { x: 0, y: 0 };
  bike.angle = 0;
  bike.angularVel = 0;
  bike.front.len = SPRING_LENGTH;
  bike.rear.len = SPRING_LENGTH;
  bike.front.lenRate = 0;
  bike.rear.lenRate = 0;
  bike.front.spinRate = 0;
  bike.rear.spinRate = 0;
  let frameTouched = false;
  for (let i = 0; i < Math.round(8 / FIXED_STEP); i++) {
    drop.step(NO_CONTROL);
    if (drop.frameGrounded) frameTouched = true;
    assert.equal(drop.crash, null, 'a frame contact under the engine ended the ride');
  }
  assert.ok(frameTouched, 'the engine points never touched the line under the landing');
  assert.ok(Math.abs(bike.angle) < 0.6, `the bike ended at angle ${bike.angle}`);
  assert.ok(Math.abs(bike.vel.y) < 0.5, 'the bike still moves up or down after the landing');
}

checkTerrain();
checkCrash();
console.log('physics-03 checks passed');
