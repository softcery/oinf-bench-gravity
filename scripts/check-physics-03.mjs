// Headless acceptance checks for task physics-03. Runs the physics layer in Node, no DOM.
// Usage: node scripts/check-physics-03.mjs
import * as inputs from '../src/bike-inputs.ts';
import { createWorld, FRAME_POINTS, STEP_DT } from '../src/physics.ts';

const NEUTRAL = { throttle: 0, lean: 0 };
const GAS = { throttle: 1, lean: 0 };
const GAS_LEAN_BACK = { throttle: 1, lean: -1 };
// Touch band of the physics layer, in metres. A point inside it counts as touching.
const TOUCH_BAND_M = 0.02;
// Penetration tolerance for the invariant checks, in metres.
const TOL_M = 1e-3;
const results = [];

function record(name, ok, detail) {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name} — ${detail}`);
}

function flatTrack(fromX, toX) {
  const points = [];
  for (let x = fromX; x <= toX + 1e-9; x += 1) points.push({ x, y: 0 });
  return points;
}

// Gauntlet line: step up and down, a spike, a V groove, a drop ledge and rough ground.
// Every x strictly increases, as the track rule requires.
function gauntletTrack() {
  const points = [];
  const add = (x, y) => points.push({ x, y });
  for (let x = -60; x <= 4; x += 1) add(x, 0);
  add(4.03, 0.22);
  for (let x = 5; x <= 7; x += 1) add(x, 0.22);
  add(7.03, -0.06);
  for (let x = 8; x <= 9; x += 1) add(x, -0.06);
  add(9.12, 0.18);
  add(9.24, -0.06);
  for (let x = 10; x <= 11; x += 1) add(x, -0.06);
  add(11.15, -0.34);
  add(11.3, -0.06);
  for (let x = 12; x <= 13; x += 1) add(x, -0.06);
  add(13.03, -0.51);
  for (let x = 14; x <= 17; x += 1) add(x, -0.51);
  add(19.5, 0);
  for (let x = 20; x <= 22; x += 1) add(x, 0);
  let seed = 12345;
  const rnd = () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };
  let rx = 22;
  let ry = 0;
  for (let i = 0; i < 36; i++) {
    rx += 0.12 + rnd() * 0.3;
    ry += (rnd() < 0.5 ? -1 : 1) * (0.03 + rnd() * 0.09);
    ry = Math.max(-0.25, Math.min(0.25, ry));
    add(rx, ry);
  }
  add(rx + 1, ry);
  for (let x = Math.ceil(rx) + 1; x <= 500; x += 1) add(x, ry);
  for (let i = 1; i < points.length; i++) {
    const prev = points[i - 1];
    const point = points[i];
    if (!prev || !point || !(point.x > prev.x)) throw new Error(`gauntlet x fails to increase at ${i}`);
  }
  return points;
}

// Angular hump: two shoulders meeting a flat top. The chassis high-centers on it.
function humpTrack(height, topWidth, angleDeg) {
  const rise = height / Math.tan((angleDeg * Math.PI) / 180);
  const points = [];
  for (let x = -60; x <= 20 - topWidth / 2 - rise - 0.001; x += 1) points.push({ x, y: 0 });
  points.push({ x: 20 - topWidth / 2, y: height });
  points.push({ x: 20 + topWidth / 2, y: height });
  points.push({ x: 20 + topWidth / 2 + rise, y: 0 });
  for (let x = 26; x <= 500; x += 1) points.push({ x, y: 0 });
  return points;
}

function rot(v, angle) {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return { x: v.x * c - v.y * s, y: v.x * s + v.y * c };
}

function framePointPos(world, offset) {
  const frame = world.bike.frame;
  const arm = rot(offset, frame.angle);
  return { x: frame.pos.x + arm.x, y: frame.pos.y + arm.y };
}

// Distance from a point to the track polyline, brute force over segments.
function distToTrack(track, px, py) {
  let best = Infinity;
  for (let i = 0; i < track.length - 1; i++) {
    const p = track[i];
    const q = track[i + 1];
    if (!p || !q) continue;
    if (px < Math.min(p.x, q.x) - 0.6 || px > Math.max(p.x, q.x) + 0.6) continue;
    const dx = q.x - p.x;
    const dy = q.y - p.y;
    const lenSq = dx * dx + dy * dy;
    if (lenSq === 0) continue;
    const t = Math.max(0, Math.min(1, ((px - p.x) * dx + (py - p.y) * dy) / lenSq));
    const d = Math.hypot(px - (p.x + t * dx), py - (p.y + t * dy));
    if (d < best) best = d;
  }
  return best;
}

// Height of the boundary at x. The line has no overhangs, so the solid side
// lies exactly below this height.
function surfaceY(track, x) {
  const first = track[0];
  const last = track[track.length - 1];
  if (!first || !last) return 0;
  if (x <= first.x) return first.y;
  if (x >= last.x) return last.y;
  let lo = 0;
  let hi = track.length - 1;
  while (lo < hi - 1) {
    const mid = (lo + hi) >> 1;
    const point = track[mid];
    if (!point || point.x <= x) lo = mid;
    else hi = mid;
  }
  const p = track[lo];
  const q = track[lo + 1];
  if (!p || !q) return first.y;
  return p.y + ((x - p.x) / (q.x - p.x)) * (q.y - p.y);
}

// Worst signed clearance of every body over one step. Negative means inside.
function worstClearance(world, track) {
  const b = world.bike;
  let worst = 0;
  for (const wheel of [b.front, b.rear]) {
    worst = Math.min(worst, distToTrack(track, wheel.pos.x, wheel.pos.y) - wheel.radius);
  }
  for (const pt of FRAME_POINTS) {
    const pos = framePointPos(world, pt.offset);
    worst = Math.min(worst, pos.y - surfaceY(track, pos.x));
  }
  return worst;
}

function finiteWorld(world) {
  const b = world.bike;
  const nums = [
    b.frame.pos.x,
    b.frame.pos.y,
    b.frame.vel.x,
    b.frame.vel.y,
    b.frame.angle,
    b.frame.angVel,
    b.front.pos.x,
    b.front.pos.y,
    b.front.vel.x,
    b.front.vel.y,
    b.front.spin,
    b.front.spinRate,
    b.front.slide,
    b.rear.pos.x,
    b.rear.pos.y,
    b.rear.vel.x,
    b.rear.vel.y,
    b.rear.spin,
    b.rear.spinRate,
    b.rear.slide,
  ];
  return nums.every((v) => Number.isFinite(v));
}

function pushBike(world, v) {
  world.bike.frame.vel.x = v;
  world.bike.front.vel.x = v;
  world.bike.rear.vel.x = v;
  world.bike.front.spinRate = -v / inputs.WHEEL_RADIUS_M;
  world.bike.rear.spinRate = -v / inputs.WHEEL_RADIUS_M;
}

// Shift the whole bike by dx and lift by dy, keeping the rest layout.
function placeBike(world, dx, dy) {
  const b = world.bike;
  for (const body of [b.frame, b.front, b.rear]) {
    body.pos.x += dx;
    body.pos.y += dy;
  }
}

// Checks 1 and 2: the bike passes steps, spikes, drops and rough ground with
// no body inside the line, on gas at two leagues.
for (const key of ['175cc', '325cc']) {
  const track = gauntletTrack();
  const world = createWorld({ league: inputs.LEAGUES[key], gravityLevel: 1, track });
  let worst = 0;
  let worstAt = '';
  let crashedAt = null;
  const totalSteps = Math.round(20 / STEP_DT);
  for (let i = 0; i < totalSteps; i++) {
    world.step(GAS);
    const c = worstClearance(world, track);
    if (c < worst) {
      worst = c;
      worstAt = `t=${world.time.toFixed(2)} x=${world.bike.frame.pos.x.toFixed(2)}`;
    }
    if (world.crashed && crashedAt === null) crashedAt = world.time.toFixed(2);
  }
  const passed = world.bike.frame.pos.x > 35;
  const ok = worst >= -TOL_M && crashedAt === null && passed && finiteWorld(world);
  record(
    `${key} gas passes the gauntlet with no body inside`,
    ok,
    `worst clearance ${worst.toExponential(2)} m at ${worstAt || 'n/a'}, finished at x ${world.bike.frame.pos.x.toFixed(1)} m, crashed ${crashedAt ?? 'never'}`,
  );
}

// Check 3: dropped from height onto the spike, no body crosses the line and the ride goes on.
{
  const track = gauntletTrack();
  let worst = 0;
  let anyCrash = false;
  for (const lift of [1.2, 2.5]) {
    const world = createWorld({ league: inputs.LEAGUES['175cc'], gravityLevel: 1, track });
    placeBike(world, 9.2, lift);
    for (let i = 0; i < Math.round(8 / STEP_DT); i++) {
      world.step(NEUTRAL);
      worst = Math.min(worst, worstClearance(world, track));
      if (world.crashed) anyCrash = true;
    }
    if (!finiteWorld(world)) anyCrash = true;
  }
  record(
    'drops onto the spike stay outside the line',
    worst >= -TOL_M && !anyCrash,
    `worst clearance ${worst.toExponential(2)} m over drops of 1.2 m and 2.5 m, crashed ${anyCrash ? 'yes' : 'never'}`,
  );
}

// Check 4: gas with lean back flips the bike into a head crash. The engine
// points stay clear until the head ends the ride.
{
  const track = flatTrack(-60, 500);
  const world = createWorld({ league: inputs.LEAGUES['325cc'], gravityLevel: 1, track });
  let engineMin = Infinity;
  let headMin = Infinity;
  let crashTime = null;
  for (let i = 0; i < Math.round(4 / STEP_DT); i++) {
    world.step(GAS_LEAN_BACK);
    for (const pt of FRAME_POINTS) {
      const pos = framePointPos(world, pt.offset);
      const d = distToTrack(track, pos.x, pos.y);
      if (pt.name === 'head') headMin = Math.min(headMin, d);
      else engineMin = Math.min(engineMin, d);
    }
    if (world.crashed) {
      crashTime = world.time;
      break;
    }
  }
  const flipped = Math.abs(world.bike.frame.angle) > 2.5;
  const headTouched = headMin <= TOUCH_BAND_M;
  const engineClear = engineMin > TOUCH_BAND_M;
  const ok =
    world.crashed &&
    world.crashCause === 'head' &&
    crashTime !== null &&
    flipped &&
    headTouched &&
    engineClear &&
    finiteWorld(world);
  record(
    'gas with lean back flips into a head crash',
    ok,
    `crash at ${crashTime === null ? 'never' : `${crashTime.toFixed(2)} s`} cause ${world.crashCause ?? 'none'}, angle ${world.bike.frame.angle.toFixed(2)} rad, head min ${headMin.toFixed(4)} m, engine min ${engineMin.toFixed(4)} m`,
  );
}

// Check 5: a frame contact under the engine turns and slows the bike but does
// not end the ride. The hump high-centers the chassis on its flat top.
{
  const track = humpTrack(0.45, 0.5, 70);
  const world = createWorld({ league: inputs.LEAGUES['175cc'], gravityLevel: 1, track });
  pushBike(world, 4.5);
  let engineTouch = null;
  let worst = 0;
  let crashedEver = false;
  for (let i = 0; i < Math.round(12 / STEP_DT); i++) {
    world.step(NEUTRAL);
    worst = Math.min(worst, worstClearance(world, track));
    if (world.crashed) crashedEver = true;
    if (engineTouch === null && !world.crashed) {
      for (const pt of FRAME_POINTS) {
        if (pt.name === 'head') continue;
        const pos = framePointPos(world, pt.offset);
        if (distToTrack(track, pos.x, pos.y) < TOUCH_BAND_M) {
          engineTouch = { t: world.time.toFixed(2), name: pt.name, x: world.bike.frame.pos.x.toFixed(2) };
          break;
        }
      }
    }
  }
  const passed = world.bike.frame.pos.x > 22;
  const ok = engineTouch !== null && !crashedEver && passed && worst >= -TOL_M && finiteWorld(world);
  record(
    'engine contact does not end the ride',
    ok,
    `touch ${JSON.stringify(engineTouch ?? null)}, crashed ${crashedEver ? 'yes' : 'never'}, finished at x ${world.bike.frame.pos.x.toFixed(1)} m, worst clearance ${worst.toExponential(2)} m`,
  );
}

// Check 6: after the crash the world keeps stepping and the controls act no more.
{
  function crashRun() {
    const track = flatTrack(-60, 500);
    const world = createWorld({ league: inputs.LEAGUES['325cc'], gravityLevel: 1, track });
    let crashState = null;
    for (let i = 0; i < Math.round(4 / STEP_DT); i++) {
      world.step(GAS_LEAN_BACK);
      if (world.crashed) {
        crashState = JSON.stringify(world.bike);
        break;
      }
    }
    return { world, crashState };
  }
  const held = crashRun();
  const idle = crashRun();
  for (let i = 0; i < Math.round(1 / STEP_DT); i++) {
    held.world.step(GAS_LEAN_BACK);
    idle.world.step(NEUTRAL);
  }
  const sameAfter = JSON.stringify(held.world.bike) === JSON.stringify(idle.world.bike);
  const keptStepping = held.crashState !== null && JSON.stringify(held.world.bike) !== held.crashState;
  const ok =
    held.world.crashed &&
    idle.world.crashed &&
    sameAfter &&
    keptStepping &&
    finiteWorld(held.world) &&
    finiteWorld(idle.world);
  record(
    'controls stop acting after the crash',
    ok,
    `one second after the crash, held gas and lean match neutral controls: ${sameAfter}, world kept stepping: ${keptStepping}`,
  );
}

// Check 7: the wheel contact flags follow the ground.
{
  const track = flatTrack(-60, 500);
  const world = createWorld({ league: inputs.LEAGUES['175cc'], gravityLevel: 1, track });
  for (let i = 0; i < Math.round(0.5 / STEP_DT); i++) world.step(NEUTRAL);
  const restContact = world.bike.front.contact && world.bike.rear.contact;
  world.bike.frame.vel.y = 9;
  world.bike.front.vel.y = 9;
  world.bike.rear.vel.y = 9;
  for (let i = 0; i < Math.round(0.3 / STEP_DT); i++) world.step(NEUTRAL);
  const airContact = world.bike.front.contact || world.bike.rear.contact;
  const ok = restContact && !airContact && finiteWorld(world);
  record(
    'wheel contact flags follow the ground',
    ok,
    `at rest both flags true: ${restContact}, in flight any flag true: ${airContact}`,
  );
}

// Check 8: the same control sequence gives the same ride over the gauntlet.
{
  function scripted() {
    const world = createWorld({ league: inputs.LEAGUES['325cc'], gravityLevel: 1, track: gauntletTrack() });
    const phases = [
      [GAS, 3],
      [GAS_LEAN_BACK, 1],
      [{ throttle: -1, lean: 0 }, 2],
      [NEUTRAL, 3],
    ];
    for (const [controls, seconds] of phases) {
      const count = Math.round(seconds / STEP_DT);
      for (let i = 0; i < count; i++) world.step(controls);
    }
    return JSON.stringify({ bike: world.bike, crashed: world.crashed, cause: world.crashCause });
  }
  const first = scripted();
  const second = scripted();
  record('deterministic gauntlet rollout', first === second, 'two identical runs give identical states after 9 s');
}

const failed = results.filter((r) => !r.ok);
console.log(`${results.length - failed.length}/${results.length} checks pass`);
process.exit(failed.length === 0 ? 0 : 1);
