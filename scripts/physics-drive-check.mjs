// Headless acceptance checks for physics-02. Run: node scripts/physics-drive-check.mjs
import assert from 'node:assert/strict';
import { FIXED_STEP, World } from '../src/physics.ts';
import { GRAVITY, LEAGUES, SAG, SPRING_LENGTH, TYRE_FRICTION, WHEEL_RADIUS } from '../src/physics-inputs.ts';

function flatTrack(x0, x1, step = 1) {
  const pts = [];
  for (let x = x0; x <= x1; x += step) pts.push({ x, y: 0 });
  return pts;
}

const TRACK = flatTrack(-20, 800);

// Bike at rest in the air, height metres above the line, springs at static sag.
function airWorld(league, height) {
  const world = new World(TRACK, { league });
  const bike = world.bike;
  bike.pos.y = WHEEL_RADIUS + SPRING_LENGTH + height;
  bike.vel = { x: 0, y: 0 };
  bike.angle = 0;
  bike.angularVel = 0;
  for (const w of [bike.front, bike.rear]) {
    w.len = SPRING_LENGTH - SAG;
    w.lenRate = 0;
    w.spin = 0;
    w.spinRate = 0;
  }
  return world;
}

// Acceptance 1: with gas only on flat ground, each league reaches its top speed
// within 5 percent and does not pass it.
function checkTopSpeed() {
  for (const [name, league] of Object.entries(LEAGUES)) {
    const world = new World(TRACK, { league: name });
    const gas = { throttle: 1, lean: 0 };
    let maxV = 0;
    const n = Math.round(20 / FIXED_STEP);
    for (let i = 0; i < n; i++) {
      world.step(gas);
      if (world.bike.vel.x > maxV) maxV = world.bike.vel.x;
    }
    const v = world.bike.vel.x;
    const top = league.topSpeed;
    assert.ok(maxV >= 0.95 * top, `${name}: reached ${maxV}, below 95% of top ${top}`);
    assert.ok(maxV <= 1.05 * top, `${name}: peak ${maxV} over top ${top} by more than 5%`);
    assert.ok(v >= 0.95 * top && v <= 1.05 * top, `${name}: final ${v} outside the 5% band of ${top}`);
  }
}

// Acceptance 2: in the air at 175cc, held lean back brings the frame spin to
// 2.1 rad/s within 5 percent, and no more.
function checkLeanSpin() {
  const world = airWorld('175cc', 10);
  const bike = world.bike;
  let maxSpin = 0;
  const n = Math.round(1 / FIXED_STEP);
  for (let i = 0; i < n; i++) {
    world.step({ throttle: 0, lean: -1 });
    if (bike.angularVel > maxSpin) maxSpin = bike.angularVel;
  }
  const limit = LEAGUES['175cc'].leanSpinLimit;
  assert.ok(bike.pos.y - WHEEL_RADIUS - SPRING_LENGTH > 0.5, 'bike left the air window');
  assert.ok(maxSpin >= 0.95 * limit, `spin ${maxSpin} below 95% of limit ${limit}`);
  assert.ok(maxSpin <= limit * 1.001, `spin ${maxSpin} over limit ${limit}`);
}

// Acceptance 3: gas in the air lifts the nose, and brake in the air drops it.
function checkAirReaction() {
  const gas = airWorld('175cc', 10);
  for (let i = 0; i < Math.round(1 / FIXED_STEP); i++) gas.step({ throttle: 1, lean: 0 });
  assert.ok(gas.bike.angularVel > 0.05, `gas in the air did not lift the nose: ${gas.bike.angularVel}`);

  const brake = airWorld('175cc', 10);
  // The wheels carry the spin of the run-up before the bike leaves the ground.
  brake.bike.front.spinRate = 12;
  brake.bike.rear.spinRate = 12;
  for (let i = 0; i < Math.round(0.5 / FIXED_STEP); i++) brake.step({ throttle: -1, lean: 0 });
  assert.ok(brake.bike.angularVel < -0.05, `brake in the air did not drop the nose: ${brake.bike.angularVel}`);
}

// Acceptance 4: gas with lean back lifts the front wheel, and lean forward keeps it down.
function checkWheelie() {
  const n = Math.round(4 / FIXED_STEP);

  const lift = new World(TRACK, { league: '175cc' });
  let maxFront = 0;
  let offTime = 0;
  for (let i = 0; i < n; i++) {
    lift.step({ throttle: 1, lean: -1 });
    const front = lift.bike.front.pos.y - lift.bike.front.radius;
    if (front > maxFront) maxFront = front;
    if (front > 0.01) offTime += FIXED_STEP;
  }
  assert.ok(maxFront > 0.05, `front wheel lifted only ${maxFront} m`);
  assert.ok(offTime >= 0.5, `front wheel off the ground for ${offTime} s`);

  const down = new World(TRACK, { league: '175cc' });
  for (let i = 0; i < n; i++) {
    down.step({ throttle: 1, lean: 1 });
    const front = down.bike.front.pos.y - down.bike.front.radius;
    assert.ok(front <= 0.01, `front wheel lifted with lean forward: ${front}`);
    assert.ok(down.bike.angle < 0.05, `nose rose with lean forward: ${down.bike.angle}`);
  }
}

// Acceptance 5: the brake stops the bike from its top speed, and grip limits the stop.
function checkBrakeStop() {
  const world = new World(TRACK, { league: '175cc' });
  for (let i = 0; i < Math.round(15 / FIXED_STEP); i++) world.step({ throttle: 1, lean: 0 });
  const v0 = world.bike.vel.x;
  const top = LEAGUES['175cc'].topSpeed;
  assert.ok(v0 >= 0.9 * top, `bike reached only ${v0} of top ${top}`);

  let peakDecel = 0;
  let prevV = v0;
  let stopTime = null;
  let elapsed = 0;
  const n = Math.round(10 / FIXED_STEP);
  for (let i = 0; i < n; i++) {
    world.step({ throttle: -1, lean: 0 });
    elapsed += FIXED_STEP;
    const decel = (prevV - world.bike.vel.x) / FIXED_STEP;
    if (decel > peakDecel) peakDecel = decel;
    prevV = world.bike.vel.x;
    if (stopTime === null && Math.abs(world.bike.vel.x) < 0.05) stopTime = elapsed;
  }
  assert.ok(stopTime !== null, 'brake never stopped the bike');
  assert.ok(stopTime <= 5, `brake took ${stopTime} s to stop the bike`);
  const gripLimit = TYRE_FRICTION * GRAVITY;
  assert.ok(peakDecel <= gripLimit * 1.1, `peak decel ${peakDecel} over the grip limit ${gripLimit}`);
  assert.ok(Math.abs(world.bike.vel.x) < 0.05, `bike still moving after the stop: ${world.bike.vel.x}`);
}

checkTopSpeed();
checkLeanSpin();
checkAirReaction();
checkWheelie();
checkBrakeStop();
console.log('physics-02 checks passed');
