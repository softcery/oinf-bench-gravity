// Headless acceptance checks for task physics-02. Runs the physics layer in Node, no DOM.
// Usage: node scripts/check-physics-02.mjs
import * as inputs from '../src/bike-inputs.ts';
import { createWorld, STEP_DT } from '../src/physics.ts';

const NEUTRAL = { throttle: 0, lean: 0 };
const GAS = { throttle: 1, lean: 0 };
const BRAKE = { throttle: -1, lean: 0 };
const LEAN_BACK = { throttle: 0, lean: -1 };
const MU_G = inputs.TYRE_FRICTION * inputs.STANDARD_GRAVITY_MS2;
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

function makeWorld(leagueKey) {
  return createWorld({ league: inputs.LEAGUES[leagueKey], gravityLevel: 1, track: flatTrack(-60, 1500) });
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

function launch(world, vy) {
  world.bike.frame.vel.y = vy;
  world.bike.front.vel.y = vy;
  world.bike.rear.vel.y = vy;
}

function airborne(world) {
  return (
    world.bike.front.pos.y - world.bike.front.radius > 0.01 && world.bike.rear.pos.y - world.bike.rear.radius > 0.01
  );
}

// Front wheel clearance above the line, in metres.
function frontLift(world) {
  return world.bike.front.pos.y - world.bike.front.radius;
}

// System momentum along x, in kg m/s.
function momentumX(world) {
  const b = world.bike;
  return inputs.FRAME_MASS_KG * b.frame.vel.x + inputs.WHEEL_MASS_KG * (b.front.vel.x + b.rear.vel.x);
}

// Check 1 to 4: with gas only on flat ground, each league reaches its top speed within 5 percent and does not pass it.
for (const key of ['100cc', '175cc', '220cc', '325cc']) {
  const world = makeWorld(key);
  const target = inputs.LEAGUES[key].topSpeedMs;
  const totalSteps = Math.round(30 / STEP_DT);
  const windowSteps = Math.round(2 / STEP_DT);
  let maxSpeed = 0;
  let lateSum = 0;
  let lateCount = 0;
  let reachTime = null;
  for (let i = 0; i < totalSteps; i++) {
    world.step(GAS);
    const v = world.bike.frame.vel.x;
    if (i > Math.round(1 / STEP_DT)) maxSpeed = Math.max(maxSpeed, v);
    if (reachTime === null && v >= 0.95 * target) reachTime = world.time;
    if (i >= totalSteps - windowSteps) {
      lateSum += v;
      lateCount += 1;
    }
  }
  const lateMean = lateSum / lateCount;
  const ok = lateMean >= 0.95 * target && lateMean <= 1.05 * target && maxSpeed <= 1.05 * target && finiteWorld(world);
  record(
    `${key} gas only holds top speed`,
    ok,
    `target ${target.toFixed(3)} m/s, late mean ${lateMean.toFixed(3)} (${((lateMean / target - 1) * 100).toFixed(2)} pct), max ${maxSpeed.toFixed(3)} (${((maxSpeed / target - 1) * 100).toFixed(2)} pct), reach 95 pct at ${reachTime === null ? 'never' : `${reachTime.toFixed(2)} s`}`,
  );
}

// Check 5: in the air at 175cc, held lean back brings the frame spin to the limit within 5 percent, and no more.
{
  const world = makeWorld('175cc');
  launch(world, 11);
  const limit = inputs.LEAGUES['175cc'].leanSpinLimitRadS;
  const maxSteps = Math.round(2.3 / STEP_DT);
  let peak = 0;
  let airSteps = 0;
  for (let i = 0; i < maxSteps; i++) {
    world.step(LEAN_BACK);
    if (!airborne(world)) break;
    airSteps += 1;
    peak = Math.max(peak, world.bike.frame.angVel);
  }
  const ok = airSteps > 0 && peak >= 0.95 * limit && peak <= limit + 1e-9 && finiteWorld(world);
  record(
    'air lean back settles at the spin limit',
    ok,
    `limit ${limit} rad/s, peak ${peak.toFixed(4)} rad/s (${((peak / limit - 1) * 100).toFixed(2)} pct), air steps ${airSteps}`,
  );
}

// Check 6: gas in the air lifts the nose, and brake in the air drops it.
{
  function flight(mode) {
    const world = makeWorld('175cc');
    launch(world, 12);
    const gasEnd = Math.round(0.4 / STEP_DT);
    const brakeEnd = gasEnd + Math.round(0.6 / STEP_DT);
    const maxSteps = Math.round(2.4 / STEP_DT);
    let maxAng = -Infinity;
    let endAng = 0;
    for (let i = 0; i < maxSteps; i++) {
      let controls = NEUTRAL;
      if (mode !== 'ctrl') {
        if (i < gasEnd) controls = GAS;
        else if (mode === 'gasbrake' && i < brakeEnd) controls = BRAKE;
      }
      world.step(controls);
      if (!airborne(world)) break;
      maxAng = Math.max(maxAng, world.bike.frame.angVel);
      endAng = world.bike.frame.angVel;
    }
    return { maxAng, endAng, world };
  }
  const ctrl = flight('ctrl');
  const gas = flight('gas');
  const gasBrake = flight('gasbrake');
  const lift = gas.maxAng - ctrl.maxAng;
  const drop = gas.endAng - gasBrake.endAng;
  const ok =
    Math.abs(ctrl.maxAng) < 0.1 &&
    lift > 0.2 &&
    drop > 0.2 &&
    finiteWorld(ctrl.world) &&
    finiteWorld(gas.world) &&
    finiteWorld(gasBrake.world);
  record(
    'air gas lifts the nose and brake drops it',
    ok,
    `control peak ${ctrl.maxAng.toFixed(4)}, gas peak ${gas.maxAng.toFixed(4)} (lift ${lift.toFixed(4)}), gas then brake ends ${gasBrake.endAng.toFixed(4)} (drop ${drop.toFixed(4)}) rad/s`,
  );
}

// Check 7: gas with lean back lifts the front wheel, and lean forward keeps it down, at 325cc.
{
  function liftRun(controls, seconds) {
    const world = makeWorld('325cc');
    const totalSteps = Math.round(seconds / STEP_DT);
    let maxLift = 0;
    for (let i = 0; i < totalSteps; i++) {
      world.step(controls);
      maxLift = Math.max(maxLift, frontLift(world));
    }
    return { maxLift, world };
  }
  const back = liftRun({ throttle: 1, lean: -1 }, 1.5);
  const fwd = liftRun({ throttle: 1, lean: 1 }, 1.5);
  const gasOnly = liftRun(GAS, 1.5);
  record(
    'gas with lean back lifts the front wheel',
    back.maxLift >= 0.3 && finiteWorld(back.world),
    `back lift ${back.maxLift.toFixed(4)} m, gas only lift ${gasOnly.maxLift.toFixed(4)} m`,
  );
  record(
    'gas with lean forward keeps the front wheel down',
    fwd.maxLift <= 0.02 && finiteWorld(fwd.world),
    `forward lift ${fwd.maxLift.toFixed(4)} m against gas at 325cc`,
  );
}

// Check 8: the brake stops the bike from its top speed, and grip limits the stop.
{
  const world = makeWorld('175cc');
  const target = inputs.LEAGUES['175cc'].topSpeedMs;
  let reachedAt = null;
  let startMomentum = 0;
  for (let i = 0; i < Math.round(30 / STEP_DT); i++) {
    world.step(GAS);
    if (world.bike.frame.vel.x >= 0.97 * target) {
      reachedAt = world.time;
      startMomentum = momentumX(world);
      break;
    }
  }
  let stopTime = null;
  let peakDecel = 0;
  let prevMomentum = startMomentum;
  if (reachedAt !== null) {
    for (let i = 0; i < Math.round(5 / STEP_DT); i++) {
      world.step(BRAKE);
      const momentum = momentumX(world);
      const decel = (prevMomentum - momentum) / STEP_DT / inputs.TOTAL_MASS_KG;
      if (decel > peakDecel) peakDecel = decel;
      prevMomentum = momentum;
      if (stopTime === null && speedOf(world) < 0.05) {
        stopTime = world.time;
        break;
      }
    }
  }
  const meanDecel =
    stopTime === null || reachedAt === null
      ? 0
      : (startMomentum - momentumX(world)) / ((stopTime - reachedAt) * inputs.TOTAL_MASS_KG);
  const started = reachedAt !== null && stopTime !== null;
  const stopSeconds = started ? stopTime - reachedAt : Infinity;
  const ok = started && stopSeconds <= 3 && meanDecel >= 0.4 * MU_G && meanDecel <= 1.15 * MU_G && finiteWorld(world);
  record(
    'brake stops the bike within the grip limit',
    ok,
    `from ${(startMomentum / inputs.TOTAL_MASS_KG).toFixed(3)} m/s: stop in ${started ? `${stopSeconds.toFixed(2)} s` : 'over 5 s'}, mean decel ${started ? meanDecel.toFixed(2) : 'n/a'} m/s^2 against mu g ${MU_G.toFixed(2)}, peak ${peakDecel.toFixed(2)}`,
  );
}

// Check 9: the throttle ramp delays the torque; a short tap moves the bike much less than a hold.
{
  function distanceRun(gasUntil) {
    const world = makeWorld('175cc');
    const totalSteps = Math.round(1 / STEP_DT);
    for (let i = 0; i < totalSteps; i++) {
      world.step(gasUntil === null || i * STEP_DT < gasUntil ? GAS : NEUTRAL);
    }
    return { x: world.bike.frame.pos.x, world };
  }
  const held = distanceRun(null);
  const tapped = distanceRun(0.1);
  const ok =
    held.x > 0 && tapped.x > 0 && held.x >= 3 * tapped.x && finiteWorld(held.world) && finiteWorld(tapped.world);
  record(
    'throttle ramp shapes the early drive',
    ok,
    `held gas runs ${held.x.toFixed(3)} m in 1 s, a 0.1 s tap runs ${tapped.x.toFixed(3)} m`,
  );
}

// Check 10: the same control sequence gives the same ride.
{
  function scripted() {
    const world = makeWorld('175cc');
    const phases = [
      [GAS, 2],
      [{ throttle: 1, lean: -1 }, 2],
      [BRAKE, 2],
      [NEUTRAL, 2],
    ];
    for (const [controls, seconds] of phases) {
      const count = Math.round(seconds / STEP_DT);
      for (let i = 0; i < count; i++) world.step(controls);
    }
    return JSON.stringify(world.bike);
  }
  const first = scripted();
  const second = scripted();
  record('deterministic controlled rollout', first === second, 'two identical runs give identical states after 8 s');
}

const failed = results.filter((r) => !r.ok);
console.log(`${results.length - failed.length}/${results.length} checks pass`);
process.exit(failed.length === 0 ? 0 : 1);
