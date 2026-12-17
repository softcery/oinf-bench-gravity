// Headless acceptance checks for physics-01. Runs the physics layer directly,
// no browser. Exits non-zero on any failed check.
import {
  DAMPING,
  DRY_MASS,
  FRAME_INERTIA,
  FREE_LENGTH,
  GRAVITY,
  LEAGUES,
  RIDER_MASS,
  ROLLING_TORQUE,
  SPRING_RATE,
  TRAVEL,
  TYRE_FRICTION,
  WHEEL_INERTIA,
  WHEEL_MASS,
  WHEEL_RADIUS,
  WHEELBASE,
} from '../src/bike-inputs.ts';
import { createWorld, STEP, stepWorld, suspensionLength } from '../src/physics.ts';

let failures = 0;
function check(name, ok, detail) {
  if (ok) {
    console.log(`PASS ${name}${detail ? ` — ${detail}` : ''}`);
  } else {
    failures += 1;
    console.log(`FAIL ${name}${detail ? ` — ${detail}` : ''}`);
  }
}
function near(a, b, tol) {
  return Math.abs(a - b) <= tol;
}
// stepOne calls stepWorld with inert controls, as the shell will from physics-02.
function stepOne(world) {
  stepWorld(world, { throttle: 0, lean: 0 });
}

const flat = [
  { x: -10, y: 0 },
  { x: 400, y: 0 },
];
const league = LEAGUES['175cc'];

// (a) sourced values hold, derived values are present and physical.
check('dry mass', DRY_MASS === 68.5, `${DRY_MASS}`);
check('wheelbase', WHEELBASE === 1.305, `${WHEELBASE}`);
check('wheel radius', WHEEL_RADIUS === 0.33, `${WHEEL_RADIUS}`);
check('rider mass', RIDER_MASS === 75, `${RIDER_MASS}`);
check('tyre friction', TYRE_FRICTION === 1.0, `${TYRE_FRICTION}`);
check('travel', TRAVEL === 0.17, `${TRAVEL}`);
check('gravity', GRAVITY === 9.81, `${GRAVITY}`);
// The four leagues of physics.yaml: power W, torque N m, top speed km/h,
// lean accel rad/s2, lean spin limit rad/s.
const leagueRows = [
  ['100cc', 4100, 236, 27, 6.2, 2.1],
  ['175cc', 7100, 413, 27, 5.0, 2.1],
  ['220cc', 9000, 519, 32, 7.5, 2.1],
  ['325cc', 13300, 766, 35, 12.5, 8.4],
];
let leaguesOk = true;
for (const [name, power, torque, kmh, accel, limit] of leagueRows) {
  const g = LEAGUES[name];
  if (
    !g ||
    g.peakPower !== power ||
    g.wheelTorque !== torque ||
    !near(g.topSpeed, kmh / 3.6, 1e-9) ||
    g.leanAccel !== accel ||
    g.leanSpinLimit !== limit
  ) {
    leaguesOk = false;
  }
}
check('league table matches physics.yaml', leaguesOk);
check('derived spring rate positive', SPRING_RATE > 0, `${SPRING_RATE.toFixed(1)} N/m`);
check('derived damping positive', DAMPING > 0, `${DAMPING.toFixed(1)} N s/m`);
check('derived wheel inertia positive', WHEEL_INERTIA > 0 && WHEEL_MASS > 0, `${WHEEL_INERTIA.toFixed(3)} kg m2`);
check('derived frame inertia positive', FRAME_INERTIA > 0, `${FRAME_INERTIA.toFixed(2)} kg m2`);
check('derived rolling torque positive', ROLLING_TORQUE > 0, `${ROLLING_TORQUE.toFixed(2)} N m`);

// (b) at rest with the rider, each spring sags one third of the travel within 10 percent.
{
  const world = createWorld(flat, league, 1);
  for (let s = 0; s < 3 * 120; s++) {
    stepOne(world);
  }
  const sagTarget = TRAVEL / 3;
  const tol = 0.1 * sagTarget;
  const sagFront = FREE_LENGTH - suspensionLength(world, 0);
  const sagRear = FREE_LENGTH - suspensionLength(world, 1);
  check('rest sag front', near(sagFront, sagTarget, tol), `${sagFront.toFixed(4)} vs ${sagTarget.toFixed(4)} m`);
  check('rest sag rear', near(sagRear, sagTarget, tol), `${sagRear.toFixed(4)} vs ${sagTarget.toFixed(4)} m`);
  const v = Math.hypot(world.bike.vx, world.bike.vy);
  check('bike at rest', v < 0.01, `speed ${v.toFixed(4)} m/s`);
}

// (c) dropped from 0.5 m, the bike comes to rest with one bounce at most.
{
  const world = createWorld(flat, league, 1);
  world.bike.y += 0.5;
  world.bike.wheels[0].y += 0.5;
  world.bike.wheels[1].y += 0.5;
  let bounces = 0;
  let wasGrounded = false;
  let landed = false;
  let restSteps = 0;
  for (let s = 0; s < 12 * 120; s++) {
    stepOne(world);
    const grounded = world.bike.wheels[0].grounded && world.bike.wheels[1].grounded;
    if (grounded) landed = true;
    if (landed && wasGrounded && !grounded) bounces += 1;
    wasGrounded = grounded;
    const v = Math.hypot(world.bike.vx, world.bike.vy) + Math.abs(world.bike.spinRate);
    if (landed && v < 0.02) restSteps += 1;
    else restSteps = 0;
    if (restSteps > 120) break;
  }
  check('drop bounces at most one', bounces <= 1, `${bounces} bounce(s)`);
  const v = Math.hypot(world.bike.vx, world.bike.vy);
  check('drop comes to rest', v < 0.02 && restSteps > 0, `speed ${v.toFixed(4)} m/s`);
  const sagFront = FREE_LENGTH - suspensionLength(world, 0);
  check('drop settles on springs', near(sagFront, TRAVEL / 3, 0.1 * (TRAVEL / 3)), `sag ${sagFront.toFixed(4)} m`);
}

// (d) pushed to 5 m/s, the bike rolls on for 3 s or more and slows to a stop.
{
  const world = createWorld(flat, league, 1);
  const v0 = 5;
  world.bike.vx = v0;
  for (const w of world.bike.wheels) {
    w.vx = v0;
    w.spinRate = -v0 / WHEEL_RADIUS;
  }
  let tStop = Infinity;
  let maxX = 0;
  for (let s = 0; s < 60 * 120; s++) {
    stepOne(world);
    maxX = Math.max(maxX, world.bike.x);
    const v = Math.hypot(world.bike.vx, world.bike.vy);
    if (tStop === Infinity && v < 0.05) tStop = s * STEP;
    if (tStop !== Infinity && s * STEP > tStop + 2) break;
  }
  check('rolls on for 3 s or more', tStop >= 3, `stops at ${tStop.toFixed(2)} s`);
  check('slows to a stop', tStop < 60, `stop time ${tStop.toFixed(2)} s`);
  check(
    'stays on the line',
    Math.abs(world.bike.angle) < 0.2 && world.bike.y > 0.3,
    `angle ${world.bike.angle.toFixed(3)}, y ${world.bike.y.toFixed(3)}`,
  );
  console.log(`     rolled ${maxX.toFixed(1)} m before stopping`);
}

console.log(failures === 0 ? 'ALL CHECKS PASSED' : `${failures} check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
