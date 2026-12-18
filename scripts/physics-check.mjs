// Headless acceptance checks for physics-01 and physics-02: rest sag, the drop, the roll,
// the top speed per league, the lean spin limit, the nose in the air, the front wheel, the brake stop.
// Usage: node scripts/physics-check.mjs
import { BIKE, LEAGUES } from '../src/inputs.ts';
import { STEP_DT, World } from '../src/physics.ts';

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

// The brake stops the bike from its top speed, and grip limits the stop.
const braked = new World({ league });
run(braked, 12, GAS);
const vTop = braked.frame.vel.x;
const x0 = braked.frame.pos.x;
let stopT = 0;
while (Math.abs(braked.frame.vel.x) > 0.05 && stopT < 5) {
  braked.step(BRAKE);
  stopT += STEP_DT;
}
const gripStop = BIKE.frictionCoefficient * BIKE.gravity;
const decel = vTop / stopT;
check(
  'brake stop is grip limited',
  Math.abs(braked.frame.vel.x) <= 0.05 && decel <= 1.05 * gripStop && decel >= 0.5 * gripStop,
  `from ${vTop.toFixed(2)} m/s in ${stopT.toFixed(2)} s over ${(braked.frame.pos.x - x0).toFixed(2)} m, mean decel=${decel.toFixed(2)} m/s2, grip=${gripStop.toFixed(2)} m/s2`,
);

console.log(`${failures} failures`);
process.exit(failures === 0 ? 0 : 1);
