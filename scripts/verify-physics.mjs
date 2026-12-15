import { REST_SAG, SUSPENSION_TRAVEL, WHEEL_RADIUS } from '../src/inputs.ts';
import { World } from '../src/physics.ts';

const neutral = { throttle: 0, lean: 0 };
const flatLine = [
  { x: 0, y: 0 },
  { x: 2000, y: 0 },
];

function run(world, seconds, controls = neutral) {
  const steps = Math.round(seconds / world.stepSeconds);
  for (let step = 0; step < steps; step += 1) world.step(controls);
}

function report(name, ok, detail) {
  process.stdout.write(`${ok ? 'ok' : 'FAIL'} ${name}: ${detail}\n`);
  if (!ok) process.exitCode = 1;
}

{
  const world = new World(flatLine, '175cc', 1);
  run(world, 10);
  const front = world.wheels[0].travel;
  const rear = world.wheels[1].travel;
  const low = REST_SAG * 0.9;
  const high = REST_SAG * 1.1;
  report(
    'rest sag',
    front >= low && front <= high && rear >= low && rear <= high,
    `front ${front.toFixed(4)} m rear ${rear.toFixed(4)} m target ${REST_SAG.toFixed(4)} m travel ${SUSPENSION_TRAVEL} m`,
  );
  report(
    'rest speed',
    Math.abs(world.frame.velocity.y) < 0.02 && Math.abs(world.frame.velocity.x) < 0.02,
    `frame ${world.frame.velocity.x.toFixed(4)}, ${world.frame.velocity.y.toFixed(4)} m/s`,
  );
}

{
  const world = new World(flatLine, '175cc', 1);
  world.frame.position.y += 0.5;
  world.frame.velocity = { x: 0, y: 0 };
  world.frame.angularVelocity = 0;
  for (const wheel of world.wheels) {
    wheel.travelRate = 0;
    wheel.spinRate = 0;
  }
  const steps = Math.round(10 / world.stepSeconds);
  let touched = false;
  let bounces = 0;
  let vertical = 0;
  let deepest = 0;
  for (let step = 0; step < steps; step += 1) {
    world.step(neutral);
    for (const wheel of world.wheels) deepest = Math.max(deepest, WHEEL_RADIUS - wheel.position.y);
    const contact = world.wheels[0].contact || world.wheels[1].contact;
    if (contact) touched = true;
    if (touched && world.frame.velocity.y > 0.01 && vertical <= 0) bounces += 1;
    vertical = world.frame.velocity.y;
  }
  const resting = Math.abs(world.frame.velocity.y) < 0.02;
  report(
    'drop bounce',
    bounces <= 1 && resting,
    `${bounces} bounce(s), vertical ${world.frame.velocity.y.toFixed(4)} m/s`,
  );
  report('drop penetration', deepest < 1e-5, `${deepest.toExponential(2)} m`);
}

{
  const world = new World(flatLine, '175cc', 1);
  const speed = 5;
  world.frame.velocity.x = speed;
  for (const wheel of world.wheels) wheel.spinRate = -speed / WHEEL_RADIUS;
  let stopTime = 0;
  let distance = 0;
  let deepest = 0;
  const steps = Math.round(120 / world.stepSeconds);
  for (let step = 0; step < steps; step += 1) {
    world.step(neutral);
    for (const wheel of world.wheels) deepest = Math.max(deepest, WHEEL_RADIUS - wheel.position.y);
    const current = world.wheels[0].position.x - flatLine[0].x;
    distance = current;
    if (Math.abs(world.frame.velocity.x) < 0.05) {
      stopTime = (step + 1) * world.stepSeconds;
      break;
    }
  }
  report('roll out', stopTime >= 3, `stopped at ${stopTime.toFixed(2)} s, ${distance.toFixed(2)} m`);
  report('roll penetration', deepest < 1e-5, `${deepest.toExponential(2)} m`);
}
