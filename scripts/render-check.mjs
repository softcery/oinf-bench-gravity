// Headless check of the render-01 acceptance support: interpolation, camera spring and line span.
// Node runs the TypeScript sources directly.
import assert from 'node:assert/strict';
import { BIKE_SPEC } from '../src/bike-inputs.ts';
import { interpolateBike, lerpAngle, lineRange, springStep, VIEW_HEIGHT_M, wrapAngle } from '../src/render.ts';

const PI = Math.PI;

function near(actual, expected) {
  assert.ok(Math.abs(actual - expected) < 1e-9, `got ${actual}, want ${expected}`);
}

function mkBike(x, y, angle, vx) {
  return {
    frame: { x, y, angle, vx, vy: 0, omega: 0 },
    rear: { x: x - 0.6, y: y - 0.2, spinAngle: 0, spinRate: 0, onGround: true },
    front: { x: x + 0.6, y: y - 0.2, spinAngle: 0, spinRate: 0, onGround: true },
    points: [],
  };
}

// Acceptance support 1: angle wrap lands in (-pi, pi] and blends along the short way.
near(wrapAngle(0), 0);
assert.equal(wrapAngle(PI / 2), PI / 2);
assert.ok(Math.abs(wrapAngle(2 * PI + 0.1) - 0.1) < 1e-12);
assert.ok(Math.abs(wrapAngle(-2 * PI - 0.1) + 0.1) < 1e-12);
assert.ok(Math.abs(wrapAngle(3 * PI) - PI) < 1e-12 || Math.abs(wrapAngle(3 * PI) + PI) < 1e-12);
assert.ok(Math.abs(lerpAngle(0.1, 0.2, 0.5) - 0.15) < 1e-12);
// From +3.0 to -3.0 the short way crosses pi, not zero.
const crossed = lerpAngle(3.0, -3.0, 0.5);
assert.ok(Math.abs(Math.abs(crossed) - PI) < 1e-9, `midpoint on long way: ${crossed}`);
const atStart = lerpAngle(3.0, -3.0, 0);
assert.ok(Math.abs(atStart - 3.0) < 1e-12);

// Acceptance support 2: the interpolated pose blends positions and angles by the fraction.
const prev = mkBike(0, 1, 0.2, 4);
const next = mkBike(2, 3, -0.2, 6);
const atPrev = interpolateBike(prev, next, 0);
near(atPrev.frameX, 0);
near(atPrev.frameY, 1);
near(atPrev.frameAngle, 0.2);
near(atPrev.rearX, -0.6);
const atNext = interpolateBike(prev, next, 1);
near(atNext.frameX, 2);
near(atNext.frameY, 3);
near(atNext.frameAngle, -0.2);
near(atNext.frontX, 2.6);
const mid = interpolateBike(prev, next, 0.5);
near(mid.frameX, 1);
near(mid.frameY, 2);
near(mid.rearX, 0.4);
near(mid.frontY, 1.8);
near(mid.frameVx, 6);
// A fraction outside [0, 1] clamps instead of extrapolating.
const over = interpolateBike(prev, next, 1.5);
near(over.frameX, 2);
const under = interpolateBike(prev, next, -0.5);
near(under.frameX, 0);

// Acceptance support 3: the camera spring is critically damped and exact per step.
const OMEGA = 4;
function closedForm(t) {
  // Exact solution from rest at 0 toward target 1.
  return 1 - (1 + OMEGA * t) * Math.exp(-OMEGA * t);
}
{
  const state = { x: 0, y: 0, vx: 0, vy: 0 };
  const dt = 1 / 240;
  let peak = 0;
  let t = 0;
  for (let i = 0; i < 240 * 5; i++) {
    springStep(state, 1, 1, OMEGA, dt);
    t += dt;
    peak = Math.max(peak, state.x);
    if (i % 60 === 0) {
      assert.ok(Math.abs(state.x - closedForm(t)) < 1e-9, `spring drift at t=${t}: ${state.x}`);
    }
  }
  // No overshoot past the target, then convergence onto it.
  assert.ok(peak <= 1 + 1e-12, `overshoot: ${peak}`);
  assert.ok(Math.abs(state.x - 1) < 1e-6, `no convergence: ${state.x}`);
  assert.ok(Math.abs(state.vx) < 1e-6);
}
// Zero time leaves the state alone.
{
  const state = { x: 3, y: -2, vx: 1, vy: -1 };
  springStep(state, 0, 0, OMEGA, 0);
  near(state.x, 3);
  near(state.vx, 1);
}

// Acceptance support 4: the visible line span covers the query and widens by one point.
{
  const line = Array.from({ length: 11 }, (_, i) => ({ x: i, y: 0 }));
  const span = lineRange(line, 3, 6);
  assert.deepEqual(span, { lo: 2, hi: 7 });
  const edge = lineRange(line, -5, 0.5);
  assert.deepEqual(edge, { lo: 0, hi: 1 });
  assert.equal(lineRange(line, 20, 30), null);
  assert.equal(lineRange(line, 5, 4), null);
  assert.equal(lineRange([], 0, 1), null);
}

// Acceptance support 5: the fixed view height lets the bike take about one eighth of it.
{
  const bikeHeightM = 2 * BIKE_SPEC.wheelRadiusM + 0.45;
  const share = bikeHeightM / VIEW_HEIGHT_M;
  assert.ok(share > 0.1 && share < 0.15, `bike share of view: ${share}`);
}

process.stdout.write('render-check ok\n');
