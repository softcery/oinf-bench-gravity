// Headless acceptance checks for task physics-01. Runs the physics layer in Node, no DOM.
// Usage: node scripts/check-physics-01.mjs
import * as inputs from '../src/bike-inputs.ts';
import { createWorld, STEP_DT } from '../src/physics.ts';

const NEUTRAL = { throttle: 0, lean: 0 };
const results = [];

function record(name, ok, detail) {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name} — ${detail}`);
}

function flatTrack(fromX, toX, stepX = 1) {
  const points = [];
  for (let x = fromX; x <= toX + 1e-9; x += stepX) points.push({ x, y: 0 });
  return points;
}

function makeWorld() {
  return createWorld({ league: inputs.LEAGUES['175cc'], gravityLevel: 1, track: flatTrack(-60, 500) });
}

function steps(world, count) {
  for (let i = 0; i < count; i++) world.step(NEUTRAL);
}

function speedOf(world) {
  const b = world.bike;
  return Math.max(
    Math.hypot(b.frame.vel.x, b.frame.vel.y),
    Math.hypot(b.front.vel.x, b.front.vel.y),
    Math.hypot(b.rear.vel.x, b.rear.vel.y),
  );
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

// Check 1: sourced values of physics.yaml, unchanged.
{
  const sourced = [
    ['DRY_MASS_KG', inputs.DRY_MASS_KG, 68.5],
    ['WHEELBASE_M', inputs.WHEELBASE_M, 1.305],
    ['WHEEL_RADIUS_M', inputs.WHEEL_RADIUS_M, 0.33],
    ['RIDER_MASS_KG', inputs.RIDER_MASS_KG, 75],
    ['TYRE_FRICTION', inputs.TYRE_FRICTION, 1.0],
    ['TRAVEL_M', inputs.TRAVEL_M, 0.17],
    ['STANDARD_GRAVITY_MS2', inputs.STANDARD_GRAVITY_MS2, 9.81],
  ];
  const badSourced = sourced.filter(([, actual, value]) => actual !== value);
  const leagues = [
    ['100cc', 4100, 236, 27 / 3.6, 6.2, 2.1],
    ['175cc', 7100, 413, 27 / 3.6, 5.0, 2.1],
    ['220cc', 9000, 519, 32 / 3.6, 7.5, 2.1],
    ['325cc', 13300, 766, 35 / 3.6, 12.5, 8.4],
  ];
  const badLeagues = [];
  for (const [key, power, torque, topSpeed, leanAccel, leanSpin] of leagues) {
    const league = inputs.LEAGUES[key];
    if (
      !league ||
      league.peakPowerW !== power ||
      league.wheelTorqueNm !== torque ||
      league.topSpeedMs !== topSpeed ||
      league.leanAccelRadS2 !== leanAccel ||
      league.leanSpinLimitRadS !== leanSpin
    ) {
      badLeagues.push(key);
    }
  }
  record(
    'sourced values unchanged',
    badSourced.length === 0 && badLeagues.length === 0,
    badSourced.length === 0 && badLeagues.length === 0
      ? 'all sourced constants and all four leagues match physics.yaml'
      : `mismatched: ${[...badSourced.map(([k]) => k), ...badLeagues].join(', ')}`,
  );
}

// Check 2: at rest with the rider, each spring sags one third of the travel within 10 percent.
{
  const world = makeWorld();
  // The world starts with the bike at rest on the line: it must hold its place.
  steps(world, Math.round(0.25 / STEP_DT));
  const drift = Math.abs(world.bike.frame.pos.x);
  steps(world, Math.round((3 - 0.25) / STEP_DT));
  const sagFront = inputs.SPRING_FREE_LENGTH_M - world.bike.front.slide;
  const sagRear = inputs.SPRING_FREE_LENGTH_M - world.bike.rear.slide;
  const target = inputs.TRAVEL_M / 3;
  const tol = 0.1 * target;
  const ok =
    Math.abs(sagFront - target) <= tol && Math.abs(sagRear - target) <= tol && drift < 0.01 && finiteWorld(world);
  record(
    'rest sag one third of travel',
    ok,
    `front sag ${sagFront.toFixed(5)} m, rear sag ${sagRear.toFixed(5)} m, target ${target.toFixed(5)} +/- ${tol.toFixed(5)} m, drift ${drift.toExponential(2)} m`,
  );
}

// Check 3: dropped from 0.5 m onto the line, the bike comes to rest with one bounce at most.
{
  const world = makeWorld();
  const lift = 0.5;
  world.bike.frame.pos.y += lift;
  world.bike.front.pos.y += lift;
  world.bike.rear.pos.y += lift;
  const airEpsilon = 0.002;
  const grounded = (w) => w.pos.y <= w.radius + airEpsilon;
  const totalSteps = Math.round(12 / STEP_DT);
  // The first air episode is the drop itself; later ones are bounces.
  const episodes = [];
  let runStart = -1;
  let apex = 0;
  for (let i = 0; i < totalSteps; i++) {
    world.step(NEUTRAL);
    const onGround = grounded(world.bike.front) || grounded(world.bike.rear);
    const highest = Math.max(
      world.bike.front.pos.y - world.bike.front.radius,
      world.bike.rear.pos.y - world.bike.rear.radius,
    );
    if (!onGround) {
      if (runStart < 0) {
        runStart = i;
        apex = 0;
      }
      apex = Math.max(apex, highest);
    } else if (runStart >= 0) {
      episodes.push({ start: runStart, length: i - runStart, apex });
      runStart = -1;
    }
  }
  if (runStart >= 0) episodes.push({ start: runStart, length: totalSteps - runStart, apex });
  const postTouchdown = episodes.filter((e) => e.start > 0 && e.apex > 0.005 && e.length >= 2);
  const restWindow = Math.round(0.5 / STEP_DT);
  // Rest must hold over the last half second of the run.
  let maxLate = 0;
  for (let i = 0; i < restWindow; i++) {
    maxLate = Math.max(maxLate, speedOf(world));
    world.step(NEUTRAL);
  }
  maxLate = Math.max(maxLate, speedOf(world));
  const angLate = Math.abs(world.bike.frame.angVel);
  const sagFront = inputs.SPRING_FREE_LENGTH_M - world.bike.front.slide;
  const sagRear = inputs.SPRING_FREE_LENGTH_M - world.bike.rear.slide;
  const target = inputs.TRAVEL_M / 3;
  const sagOk = Math.abs(sagFront - target) <= 0.1 * target && Math.abs(sagRear - target) <= 0.1 * target;
  const restOk = maxLate < 0.05 && angLate < 0.05 && sagOk && finiteWorld(world);
  record(
    'drop from 0.5 m rests with one bounce at most',
    postTouchdown.length <= 1 && restOk,
    `bounces ${postTouchdown.length} (${JSON.stringify(postTouchdown)}), late speed ${maxLate.toFixed(4)} m/s, sag ${sagFront.toFixed(5)}/${sagRear.toFixed(5)} m`,
  );
}

// Check 4: pushed to 5 m/s on the line, the bike rolls on for 3 s or more and slows to a stop.
{
  const world = makeWorld();
  const push = 5;
  world.bike.frame.vel.x = push;
  world.bike.front.vel.x = push;
  world.bike.rear.vel.x = push;
  world.bike.front.spinRate = -push / inputs.WHEEL_RADIUS_M;
  world.bike.rear.spinRate = -push / inputs.WHEEL_RADIUS_M;
  const maxSteps = Math.round(60 / STEP_DT);
  let stopTime = null;
  let distanceAt3s = null;
  let backwards = 0;
  let lastX = world.bike.frame.pos.x;
  for (let i = 1; i <= maxSteps; i++) {
    world.step(NEUTRAL);
    const x = world.bike.frame.pos.x;
    if (x < lastX - 1e-9) backwards += 1;
    lastX = x;
    if (distanceAt3s === null && world.time >= 3) distanceAt3s = x;
    if (stopTime === null && speedOf(world) < 0.05) {
      stopTime = world.time;
      break;
    }
  }
  const stopped = stopTime !== null && speedOf(world) < 0.05;
  const rolls = stopTime !== null && stopTime >= 3;
  record(
    'push to 5 m/s rolls 3 s or more then stops',
    rolls && stopped && backwards === 0 && finiteWorld(world),
    `stop time ${stopTime === null ? 'over 60 s' : `${stopTime.toFixed(2)} s`}, distance at 3 s ${distanceAt3s === null ? 'n/a' : `${distanceAt3s.toFixed(2)} m`}, final x ${world.bike.frame.pos.x.toFixed(2)} m, backward steps ${backwards}`,
  );
}

// Check 5: the same control sequence gives the same ride.
{
  function rollout() {
    const world = makeWorld();
    world.bike.frame.vel.x = 5;
    world.bike.front.vel.x = 5;
    world.bike.rear.vel.x = 5;
    world.bike.front.spinRate = -5 / inputs.WHEEL_RADIUS_M;
    world.bike.rear.spinRate = -5 / inputs.WHEEL_RADIUS_M;
    steps(world, Math.round(5 / STEP_DT));
    return JSON.stringify(world.bike);
  }
  const firstRun = rollout();
  const secondRun = rollout();
  record('deterministic rollout', firstRun === secondRun, 'two identical runs give identical states after 5 s');
}

// Check 6: the track line accepts appended points and refuses broken ones.
{
  const world = makeWorld();
  const lastX = world.track[world.track.length - 1].x;
  world.addTrackPoints([
    { x: lastX + 1, y: 0 },
    { x: lastX + 2, y: 0 },
  ]);
  const appended = world.track[world.track.length - 1].x === lastX + 2;
  let refused = false;
  try {
    world.addTrackPoints([{ x: lastX + 1, y: 0 }]);
  } catch {
    refused = true;
  }
  record(
    'track line appends and validates',
    appended && refused,
    `appended to x ${world.track[world.track.length - 1].x}, decreasing x refused: ${refused}`,
  );
}

const failed = results.filter((r) => !r.ok);
console.log(`${results.length - failed.length}/${results.length} checks pass`);
process.exit(failed.length === 0 ? 0 : 1);
