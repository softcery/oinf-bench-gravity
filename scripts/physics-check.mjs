// Headless acceptance checks for physics-01, physics-02 and physics-03: rest sag, the 60 s stillness,
// the drop, the roll, the top speed per league, the lean spin limit, the nose in the air, the front
// wheel, the brake stop at each gravity, riding steps, spikes, drops and rough ground with no body
// inside the line, and the head crash.
// Usage: node scripts/physics-check.mjs
import { BIKE, GRAVITY_LEVELS, LEAGUES } from '../src/inputs.ts';
import { FRAME_POINTS, STEP_DT, World } from '../src/physics.ts';

const NO_CONTROLS = { throttle: 0, lean: 0 };
const GAS = { throttle: 1, lean: 0 };
const BRAKE = { throttle: -1, lean: 0 };
const JUMP = 12; // m/s up, about 2.4 s of air for the in-air checks
let failures = 0;

function check(name, ok, detail) {
  console.log(`${ok ? 'pass' : 'FAIL'} ${name}: ${detail}`);
  if (!ok) failures += 1;
}

function run(world, seconds, controls = NO_CONTROLS) {
  const steps = Math.round(seconds / STEP_DT);
  for (let i = 0; i < steps; i += 1) world.step(controls);
}

function speed(world) {
  const f = world.frame;
  return Math.hypot(f.vel.x, f.vel.y);
}

const league = LEAGUES['175cc'];

// At rest: each spring sags one third of the travel within 10 percent.
const rest = new World({ league });
run(rest, 5);
const sag = BIKE.staticSag;
const nearSag = (z) => Math.abs(z - sag) <= 0.1 * sag;
check(
  'rest front sag',
  nearSag(rest.front.compression),
  `z=${(rest.front.compression * 1e3).toFixed(1)} mm, target ${(sag * 1e3).toFixed(1)} mm`,
);
check('rest rear sag', nearSag(rest.rear.compression), `z=${(rest.rear.compression * 1e3).toFixed(1)} mm`);
check(
  'rest is quiet',
  speed(rest) < 0.02 && Math.abs(rest.frame.angularVelocity) < 0.02,
  `speed=${speed(rest).toFixed(4)} m/s`,
);

// The 60 s rest of physics-01: after 5 s the residual frame speed stays under 1e-14 m/s to 60 s.
let lateSpeed = 0;
for (let i = 0; i < Math.round(55 / STEP_DT); i += 1) {
  rest.step(NO_CONTROLS);
  lateSpeed = Math.max(lateSpeed, speed(rest));
}
check('rest holds 60 s', lateSpeed < 1e-14, `max frame speed over the last 55 s=${lateSpeed.toExponential(1)} m/s`);

// Dropped from 0.5 m: comes to rest with at most one bounce. A bounce lifts both wheels 20 mm off the line.
const drop = new World({ league, lift: 0.5 });
let landed = false;
let bounces = 0;
let wasAir = true;
const lifted = (w) => w.front.pos.y - w.front.radius > 0.02 && w.rear.pos.y - w.rear.radius > 0.02;
for (let i = 0; i < Math.round(4 / STEP_DT); i += 1) {
  drop.step(NO_CONTROLS);
  const air = lifted(drop);
  if (landed && wasAir && !air) bounces += 1;
  if (drop.front.onGround || drop.rear.onGround) landed = true;
  wasAir = air;
}
check('drop bounces', bounces <= 1, `bounces=${bounces}`);
check('drop settles', speed(drop) < 0.02, `speed=${speed(drop).toFixed(4)} m/s at 4 s`);
check(
  'drop rest sag',
  nearSag(drop.front.compression) && nearSag(drop.rear.compression),
  `z=${(drop.front.compression * 1e3).toFixed(1)}/${(drop.rear.compression * 1e3).toFixed(1)} mm`,
);

// Pushed to 5 m/s on the line: rolls at least 3 s and slows to a stop.
const roll = new World({ league });
const v0 = 5;
roll.frame.vel.x = v0;
for (const w of [roll.front, roll.rear]) {
  w.vel.x = v0;
  w.spinRate = -v0 / BIKE.wheelRadius;
}
let rolled = 0;
while (Math.abs(roll.frame.vel.x) > 1e-3 && rolled < 120) {
  roll.step(NO_CONTROLS);
  rolled += STEP_DT;
}
const stopped = Math.abs(roll.frame.vel.x) <= 1e-3;
const xAt = roll.frame.pos.x;
run(roll, 2);
const still = Math.abs(roll.frame.pos.x - xAt) < 0.01;
check(
  'roll stops',
  stopped && still,
  `stop time=${rolled.toFixed(1)} s from ${v0} m/s, drift after 2s=${((roll.frame.pos.x - xAt) * 1e3).toFixed(2)} mm`,
);
check('roll lasts', rolled >= 3, `rolled ${rolled.toFixed(1)} s`);
check('roll stays on the line', roll.front.onGround && roll.rear.onGround, 'both wheels on the line at the stop');

// jump sets the whole bike rising so a check has air under it.
function jump(w, speed = 0) {
  w.frame.vel.x = speed;
  w.frame.vel.y = JUMP;
  for (const wheel of [w.front, w.rear]) {
    wheel.vel.x = speed;
    wheel.vel.y = JUMP;
    wheel.spinRate = -speed / BIKE.wheelRadius;
  }
}

// Gas only on flat ground: each league holds its top speed within 5 percent and never passes it.
for (const [name, one] of Object.entries(LEAGUES)) {
  const w = new World({ league: one });
  const steps = Math.round(12 / STEP_DT);
  let max = 0;
  const late = [];
  for (let i = 0; i < steps; i += 1) {
    w.step(GAS);
    max = Math.max(max, w.frame.vel.x);
    if (i >= steps - 480) late.push(w.frame.vel.x);
  }
  const avg = late.reduce((a, b) => a + b, 0) / late.length;
  check(
    `top speed ${name}`,
    Math.abs(avg - one.topSpeed) <= 0.05 * one.topSpeed && max <= 1.001 * one.topSpeed,
    `avg=${avg.toFixed(2)} m/s, max=${max.toFixed(2)} m/s, top=${one.topSpeed.toFixed(2)} m/s`,
  );
}

// In the air at 175cc, held lean back brings the frame spin to 2.1 rad/s within 5 percent, and no more.
const leanAir = new World({ league });
jump(leanAir);
let maxSpin = 0;
for (let i = 0; i < Math.round(1.8 / STEP_DT); i += 1) {
  leanAir.step({ throttle: 0, lean: -1 });
  maxSpin = Math.max(maxSpin, leanAir.frame.angularVelocity);
}
check(
  'lean spin limit',
  maxSpin >= 0.95 * league.leanSpinLimit && maxSpin <= league.leanSpinLimit,
  `max frame spin=${maxSpin.toFixed(3)} rad/s, limit=${league.leanSpinLimit} rad/s`,
);

// Gas in the air lifts the nose, and brake in the air drops it.
const gasAir = new World({ league });
jump(gasAir);
run(gasAir, 0.5, GAS);
check(
  'gas lifts the nose in the air',
  gasAir.frame.angle > 0.02 && gasAir.frame.angularVelocity > 0,
  `angle=${gasAir.frame.angle.toFixed(3)} rad, spin=${gasAir.frame.angularVelocity.toFixed(3)} rad/s`,
);
const brakeAir = new World({ league });
jump(brakeAir, league.topSpeed);
run(brakeAir, 0.5, BRAKE);
check(
  'brake drops the nose in the air',
  brakeAir.frame.angle < -0.02 && brakeAir.frame.angularVelocity < 0,
  `angle=${brakeAir.frame.angle.toFixed(3)} rad, spin=${brakeAir.frame.angularVelocity.toFixed(3)} rad/s`,
);

// Gas with lean back lifts the front wheel, and lean forward keeps it down. 325cc has the torque for it.
for (const [name, controls, lifts] of [
  ['325cc', { throttle: 1, lean: -1 }, true],
  ['325cc', { throttle: 1, lean: 1 }, false],
]) {
  const w = new World({ league: LEAGUES[name] });
  let lift = 0;
  for (let i = 0; i < Math.round(3 / STEP_DT); i += 1) {
    w.step(controls);
    lift = Math.max(lift, w.front.pos.y - w.front.radius);
  }
  const label = lifts ? 'gas with lean back lifts the front wheel' : 'lean forward keeps the front wheel down';
  check(label, lifts ? lift > 0.02 : lift <= 0.005, `front lift=${lift.toFixed(3)} m`);
}

// The brake stops the bike from its top speed at each gravity level, and grip limits the stop.
for (const gl of GRAVITY_LEVELS) {
  const braked = new World({ league, gravityLevel: gl });
  const gripWeight = BIKE.frameMass + BIKE.frontWheelMass + BIKE.rearWheelMass;
  const wanted = BIKE.frictionCoefficient * gripWeight * BIKE.gravity * gl * BIKE.wheelRadius;
  run(braked, 12, GAS);
  const vTop = braked.frame.vel.x;
  const x0 = braked.frame.pos.x;
  let stopT = 0;
  while (Math.abs(braked.frame.vel.x) > 0.05 && stopT < 5) {
    braked.step(BRAKE);
    stopT += STEP_DT;
  }
  const gripStop = BIKE.frictionCoefficient * BIKE.gravity * gl;
  const decel = vTop / stopT;
  check(
    `brake stop is grip limited at ${gl}G`,
    Math.abs(braked.brakeTorque / wanted - 1) < 1e-9 &&
      Math.abs(braked.frame.vel.x) <= 0.05 &&
      decel <= 1.05 * gripStop &&
      decel >= 0.75 * gripStop,
    `torque=${braked.brakeTorque.toFixed(1)} N m wanted=${wanted.toFixed(1)} N m, from ${vTop.toFixed(2)} m/s in ${stopT.toFixed(2)} s over ${(braked.frame.pos.x - x0).toFixed(2)} m, mean decel=${decel.toFixed(2)} m/s2, grip=${gripStop.toFixed(2)} m/s2`,
  );
}

// Terrain helpers of physics-03: the line height at x, the distance from a point to the line,
// and the count of bodies inside the solid side.
function lineY(track, x) {
  const first = track[0];
  const last = track[track.length - 1];
  if (x <= first.x) return first.y;
  if (x >= last.x) return last.y;
  for (let i = 0; i < track.length - 1; i += 1) {
    const a = track[i];
    const b = track[i + 1];
    if (x >= a.x && x <= b.x) return a.y + ((x - a.x) / (b.x - a.x)) * (b.y - a.y);
  }
  return last.y;
}

function segDist(p, a, b) {
  const ex = b.x - a.x;
  const ey = b.y - a.y;
  const len2 = ex * ex + ey * ey;
  let t = len2 > 0 ? ((p.x - a.x) * ex + (p.y - a.y) * ey) / len2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p.x - (a.x + t * ex), p.y - (a.y + t * ey));
}

const INSIDE_TOL = 0.002;
function insideCount(w) {
  let n = 0;
  for (const wheel of [w.front, w.rear]) {
    let d = Number.POSITIVE_INFINITY;
    for (let i = 0; i < w.track.length - 1; i += 1) {
      d = Math.min(d, segDist(wheel.pos, w.track[i], w.track[i + 1]));
    }
    if (d < wheel.radius - INSIDE_TOL) n += 1;
  }
  for (let i = 0; i < FRAME_POINTS.length; i += 1) {
    const p = w.pointWorld(i);
    if (p.y < lineY(w.track, p.x) - INSIDE_TOL) n += 1;
  }
  return n;
}

// Enter one terrain track with a set speed and hold, and report the worst inside count.
function ride(w, vx, controls, seconds) {
  w.frame.vel.x = vx;
  for (const wheel of [w.front, w.rear]) {
    wheel.vel.x = vx;
    wheel.spinRate = -vx / BIKE.wheelRadius;
  }
  let worst = 0;
  for (let i = 0; i < Math.round(seconds / STEP_DT); i += 1) {
    w.step(controls);
    worst = Math.max(worst, insideCount(w));
  }
  return worst;
}

// Steps: a 0.4 m step up and a 0.6 m step down, both with sharp corners.
{
  const track = [
    { x: -10, y: 0 },
    { x: 3, y: 0 },
    { x: 3.5, y: 0.4 },
    { x: 5.5, y: 0.4 },
    { x: 5.8, y: -0.2 },
    { x: 20, y: -0.2 },
  ];
  const w = new World({ league: LEAGUES['220cc'], track, x: 0 });
  const worst = ride(w, 5, GAS, 3);
  check(
    'steps pass',
    worst === 0 && w.crashCause === null && w.frame.pos.x > 13,
    `x=${w.frame.pos.x.toFixed(1)} inside=${worst} crash=${w.crashCause}`,
  );
}

// Spikes: 0.1 m needles, 0.1 m apart at the base, every 2 m, and knife edges every 2 m past x 12.
{
  const track = [{ x: -10, y: 0 }];
  for (let sx = 2; sx <= 10; sx += 2) {
    track.push({ x: sx - 0.05, y: 0 }, { x: sx, y: 0.1 }, { x: sx + 0.05, y: 0 });
  }
  for (let sx = 14; sx <= 22; sx += 2) {
    track.push({ x: sx - 0.01, y: 0 }, { x: sx, y: 0.15 }, { x: sx + 0.01, y: 0 });
  }
  track.push({ x: 30, y: 0 });
  const w = new World({ league: LEAGUES['220cc'], track, x: -2 });
  const worst = ride(w, 4, GAS, 5);
  check(
    'spikes pass',
    worst === 0 && w.crashCause === null && w.frame.pos.x > 20,
    `x=${w.frame.pos.x.toFixed(1)} inside=${worst} crash=${w.crashCause}`,
  );
}

// Drops: an almost vertical cliff of 1.2 m, entered at 8 m/s with no controls.
{
  const track = [
    { x: -10, y: 0 },
    { x: 0, y: 0 },
    { x: 0.15, y: -1.2 },
    { x: 20, y: -1.2 },
  ];
  const w = new World({ league: LEAGUES['220cc'], track, x: -3 });
  const worst = ride(w, 8, NO_CONTROLS, 2.5);
  check(
    'drop passes',
    worst === 0 && w.crashCause === null && w.frame.pos.x > 12,
    `x=${w.frame.pos.x.toFixed(1)} inside=${worst} crash=${w.crashCause}`,
  );
}

// Rough ground: 0.1 m waves every 1.2 m from x 0 to x 24, entered calmly at 4 m/s.
{
  const track = [{ x: -10, y: 0 }];
  for (let x = 0; x <= 24; x += 0.1) {
    track.push({ x, y: 0.1 * Math.sin((2 * Math.PI * x) / 1.2) });
  }
  track.push({ x: 40, y: 0 });
  const w = new World({ league: LEAGUES['220cc'], track, x: -3 });
  const worst = ride(w, 4, GAS, 15);
  check(
    'rough ground passes',
    worst === 0 && w.crashCause === null && w.frame.pos.x > 26,
    `x=${w.frame.pos.x.toFixed(1)} inside=${worst} crash=${w.crashCause}`,
  );
}

// A fall straight onto a 0.3 m spike tip lands beside it without any body inside the line.
{
  const track = [
    { x: -10, y: 0 },
    { x: 2.97, y: 0 },
    { x: 3, y: 0.3 },
    { x: 3.03, y: 0 },
    { x: 20, y: 0 },
  ];
  const w = new World({ league: LEAGUES['220cc'], track, x: 3, lift: 0.8 });
  let worst = 0;
  for (let i = 0; i < Math.round(4 / STEP_DT); i += 1) {
    w.step(NO_CONTROLS);
    worst = Math.max(worst, insideCount(w));
  }
  check(
    'spike tip landing',
    worst === 0 && w.crashCause === null,
    `x=${w.frame.pos.x.toFixed(1)} inside=${worst} crash=${w.crashCause}`,
  );
}

// An 18 m/s fall straight onto a knife edge, a 0.02 m spike base, passes with no body inside.
{
  const track = [
    { x: -10, y: 0 },
    { x: 2.99, y: 0 },
    { x: 3, y: 0.2 },
    { x: 3.01, y: 0 },
    { x: 20, y: 0 },
  ];
  const w = new World({ league: LEAGUES['325cc'], track, x: 3, lift: 2.5 });
  w.frame.vel.y = -18;
  for (const wheel of [w.front, w.rear]) {
    wheel.vel.y = -18;
  }
  let worst = 0;
  for (let i = 0; i < Math.round(4 / STEP_DT); i += 1) {
    w.step(NO_CONTROLS);
    worst = Math.max(worst, insideCount(w));
  }
  check(
    'knife edge fall',
    worst === 0 && w.crashCause === null,
    `x=${w.frame.pos.x.toFixed(2)} inside=${worst} crash=${w.crashCause}`,
  );
}

// A frame contact under the engine on a 0.36 m block between the wheels does not end the ride.
{
  const track = [
    { x: -10, y: 0 },
    { x: -0.3, y: 0 },
    { x: -0.05, y: 0.36 },
    { x: 0.25, y: 0.36 },
    { x: 0.3, y: 0 },
    { x: 20, y: 0 },
  ];
  const w = new World({ league: LEAGUES['220cc'], track, x: 0, lift: 0.3 });
  let worst = 0;
  let clearance = Number.POSITIVE_INFINITY;
  for (let i = 0; i < Math.round(3 / STEP_DT); i += 1) {
    w.step(NO_CONTROLS);
    worst = Math.max(worst, insideCount(w));
    for (let p = 1; p < FRAME_POINTS.length; p += 1) {
      const q = w.pointWorld(p);
      clearance = Math.min(clearance, q.y - lineY(w.track, q.x));
    }
  }
  check(
    'engine contact does not crash',
    worst === 0 && w.crashCause === null && w.frame.pos.y > 0.38,
    `frame rests on the block at y=${w.frame.pos.y.toFixed(3)} m, engine low point reached ${(clearance * 1e3).toFixed(1)} mm, inside=${worst} crash=${w.crashCause}`,
  );
}

// Gas with lean back flips the bike in the air into a head crash, and the controls stop acting.
{
  const w = new World({ league: LEAGUES['325cc'] });
  w.frame.vel.y = JUMP;
  for (const wheel of [w.front, w.rear]) {
    wheel.vel.y = JUMP;
  }
  const HOLD = { throttle: 1, lean: -1 };
  let worst = 0;
  let t = 0;
  while (t < 5 && w.crashCause === null) {
    w.step(HOLD);
    t += STEP_DT;
    worst = Math.max(worst, insideCount(w));
  }
  const p0 = { x: w.frame.pos.x, y: w.frame.pos.y };
  const a0 = w.frame.angle;
  for (let i = 0; i < Math.round(1 / STEP_DT); i += 1) {
    w.step(HOLD);
    worst = Math.max(worst, insideCount(w));
  }
  const moved = Math.hypot(w.frame.pos.x - p0.x, w.frame.pos.y - p0.y);
  check(
    'head crash ends the ride',
    w.crashCause === 'head' && worst === 0 && w.ramp === 0 && moved > 0.05,
    `crash=${w.crashCause} at t=${t.toFixed(2)} s, angle=${(a0 / Math.PI).toFixed(2)} turns, inside=${worst}, ramp after 1s=${w.ramp}, world moved ${moved.toFixed(2)} m after the crash`,
  );
}

console.log(`${failures} failures`);
process.exit(failures === 0 ? 0 : 1);
