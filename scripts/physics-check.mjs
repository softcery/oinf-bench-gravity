// Headless acceptance checks of physics-01. Run: node scripts/physics-check.mjs
import assert from 'node:assert';
import {
  ANCHOR_LOCAL_X_M,
  ANCHOR_LOCAL_Y_M,
  DRY_MASS_KG,
  FRONT_TYRE,
  GRAVITY_BASE,
  LEAGUES,
  REAR_TYRE,
  REST_LENGTH_M,
  RIDER_MASS_KG,
  STEP_S,
  TRAVEL_M,
  TYRE_FRICTION,
  WHEEL_RADIUS_M,
  WHEELBASE_M,
} from '../src/inputs.ts';
import { createWorld } from '../src/physics.ts';

const ZERO = { throttle: 0, lean: 0 };
const MAX_LENGTH = REST_LENGTH_M + TRAVEL_M / 3;
const SAG_TARGET = TRAVEL_M / 3;

function flatLine(x0, x1) {
  const line = [];
  for (let x = x0; x <= x1; x += 1) line.push({ x, y: 0 });
  return line;
}

function suspensionLength(state, sign) {
  const cos = Math.cos(state.frame.angle);
  const sin = Math.sin(state.frame.angle);
  const anchorX = state.frame.x + sign * ANCHOR_LOCAL_X_M * cos - ANCHOR_LOCAL_Y_M * sin;
  const anchorY = state.frame.y + sign * ANCHOR_LOCAL_X_M * sin + ANCHOR_LOCAL_Y_M * cos;
  const wheel = sign > 0 ? state.front : state.rear;
  return (wheel.x - anchorX) * sin + (wheel.y - anchorY) * -cos;
}

function checkSag(state, label) {
  for (const [name, sign] of [
    ['front', 1],
    ['rear', -1],
  ]) {
    const sag = MAX_LENGTH - suspensionLength(state, sign);
    assert.ok(
      Math.abs(sag - SAG_TARGET) <= 0.1 * SAG_TARGET,
      `${label}: ${name} sag ${sag.toFixed(4)} m, target ${SAG_TARGET.toFixed(4)} m`,
    );
  }
}

// 1. The physical inputs hold the sourced values of physics.yaml.
assert.equal(DRY_MASS_KG, 68.5);
assert.equal(WHEELBASE_M, 1.305);
assert.equal(FRONT_TYRE, '2.75-21');
assert.equal(REAR_TYRE, '4.00-18');
assert.equal(WHEEL_RADIUS_M, 0.33);
assert.equal(RIDER_MASS_KG, 75);
assert.equal(TYRE_FRICTION, 1.0);
assert.equal(TRAVEL_M, 0.17);
assert.equal(GRAVITY_BASE, 9.81);
assert.equal(LEAGUES.length, 4);
const leagues = [
  ['100cc', 4100, 236, 27, 6.2, 2.1],
  ['175cc', 7100, 413, 27, 5.0, 2.1],
  ['220cc', 9000, 519, 32, 7.5, 2.1],
  ['325cc', 13300, 766, 35, 12.5, 8.4],
];
leagues.forEach(([name, power, torque, speed, lean, spin], i) => {
  const league = LEAGUES[i];
  assert.ok(league, `league ${name} is absent`);
  assert.equal(league.name, name);
  assert.equal(league.peakPowerW, power);
  assert.equal(league.wheelTorqueNm, torque);
  assert.equal(league.topSpeedKmh, speed);
  assert.equal(league.leanAccelRadS2, lean);
  assert.equal(league.leanSpinLimitRadS, spin);
});
console.log('pass: sourced inputs unchanged');

const line = flatLine(-10, 130);

// 2. At rest with the rider, each spring sags one third of the travel.
const rest = createWorld({ line, league: LEAGUES[1], gravityLevel: 1 });
const restX = rest.state.frame.x;
let restSpeed = 0;
for (let i = 0; i < Math.round(5 / STEP_S); i++) {
  rest.step(ZERO);
  const state = rest.state;
  restSpeed = Math.max(restSpeed, Math.hypot(state.frame.vx, state.frame.vy));
}
const restEnd = rest.state;
assert.ok(restSpeed < 0.02, `the bike at rest moves at ${restSpeed.toFixed(4)} m/s`);
assert.ok(Math.abs(restEnd.frame.x - restX) < 0.01, 'the bike at rest drifts');
checkSag(restEnd, 'rest');
assert.ok(restEnd.front.touching && restEnd.rear.touching, 'a wheel at rest leaves the line');
console.log('pass: at rest, sag holds one third of the travel');

// 3. Dropped from 0.5 m onto the line, the bike comes to rest with one bounce at most.
const drop = createWorld({ line, league: LEAGUES[1], gravityLevel: 1, startHeight: 0.5 });
let bounces = 0;
let prevVy = 0;
let landed = false;
for (let i = 0; i < Math.round(20 / STEP_S); i++) {
  drop.step(ZERO);
  const state = drop.state;
  if (!landed && (state.front.touching || state.rear.touching)) landed = true;
  if (landed) {
    if (prevVy <= 0 && state.frame.vy > 0.05) bounces += 1;
    prevVy = state.frame.vy;
  }
}
const dropEnd = drop.state;
assert.ok(landed, 'the bike does not land');
assert.ok(bounces <= 1, `the bike bounces ${bounces} times`);
assert.ok(Math.hypot(dropEnd.frame.vx, dropEnd.frame.vy) < 0.02, 'the frame does not come to rest');
assert.ok(Math.hypot(dropEnd.front.vx, dropEnd.front.vy) < 0.02, 'the front wheel does not come to rest');
assert.ok(Math.hypot(dropEnd.rear.vx, dropEnd.rear.vy) < 0.02, 'the rear wheel does not come to rest');
checkSag(dropEnd, 'drop');
assert.ok(dropEnd.front.touching && dropEnd.rear.touching, 'a wheel after the drop leaves the line');
assert.ok(dropEnd.front.y >= WHEEL_RADIUS_M - 0.002, 'the front wheel sinks into the line');
assert.ok(dropEnd.rear.y >= WHEEL_RADIUS_M - 0.002, 'the rear wheel sinks into the line');
console.log(`pass: 0.5 m drop rests with ${bounces} bounce(s)`);

// 4. Pushed to 5 m/s on the line, the bike rolls on for 3 s or more and slows to a stop.
const roll = createWorld({ line, league: LEAGUES[1], gravityLevel: 1, startSpeed: 5 });
const rollX = roll.state.frame.x;
let speedAt3 = null;
let stoppedAt = null;
let still = 0;
let maxAngle = 0;
let minWheelY = Infinity;
for (let i = 0; i < Math.round(70 / STEP_S); i++) {
  roll.step(ZERO);
  const state = roll.state;
  const t = (i + 1) * STEP_S;
  const speed = Math.hypot(state.frame.vx, state.frame.vy);
  maxAngle = Math.max(maxAngle, Math.abs(state.frame.angle));
  minWheelY = Math.min(minWheelY, state.front.y, state.rear.y);
  if (speedAt3 === null && t >= 3) speedAt3 = speed;
  if (speed < 0.02) still += STEP_S;
  else still = 0;
  if (stoppedAt === null && still >= 1) stoppedAt = t;
}
assert.ok(speedAt3 !== null && speedAt3 > 0.5, `the bike does not roll on, speed at 3 s: ${speedAt3}`);
assert.ok(stoppedAt !== null, 'the bike does not come to a stop');
assert.ok(maxAngle < 0.1, `the frame tilts ${maxAngle.toFixed(3)} rad while rolling`);
assert.ok(minWheelY >= WHEEL_RADIUS_M - 0.002, 'a wheel sinks into the line while rolling');
const rollEnd = roll.state;
checkSag(rollEnd, 'roll');
console.log(`pass: 5 m/s roll stops at ${stoppedAt.toFixed(1)} s over ${(rollEnd.frame.x - rollX).toFixed(1)} m`);
