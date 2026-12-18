// Headless acceptance checks for physics-01: rest sag, the 0.5 m drop, and the roll from 5 m/s.
// Usage: node scripts/physics-check.mjs
import { BIKE, LEAGUES } from '../src/inputs.ts';
import { STEP_DT, World } from '../src/physics.ts';

const NO_CONTROLS = { throttle: 0, lean: 0 };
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

console.log(`${failures} failures`);
process.exit(failures === 0 ? 0 : 1);
