import {
  FRAME_POINTS,
  FRICTION_COEFFICIENT,
  GRAVITY,
  LEAGUES,
  REST_SAG,
  SUSPENSION_TRAVEL,
  WHEEL_RADIUS,
} from '../src/inputs.ts';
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

function airWorld(leagueName) {
  const world = new World(flatLine, leagueName, 1);
  world.frame.position.y += 100;
  world.frame.velocity = { x: 0, y: 0 };
  world.frame.angularVelocity = 0;
  for (const wheel of world.wheels) {
    wheel.travelRate = 0;
    wheel.spinRate = 0;
  }
  return world;
}

for (const name of Object.keys(LEAGUES)) {
  const world = new World(flatLine, name, 1);
  const top = LEAGUES[name].topSpeed;
  let fastest = 0;
  const steps = Math.round(20 / world.stepSeconds);
  for (let step = 0; step < steps; step += 1) {
    world.step({ throttle: 1, lean: 0 });
    fastest = Math.max(fastest, world.frame.velocity.x);
  }
  report(
    `${name} top speed`,
    fastest <= top * 1.05 && world.frame.velocity.x >= top * 0.95,
    `final ${world.frame.velocity.x.toFixed(3)} m/s, fastest ${fastest.toFixed(3)} m/s, top ${top.toFixed(3)} m/s`,
  );
}

{
  const world = airWorld('175cc');
  const limit = LEAGUES['175cc'].leanSpinLimit;
  let fastest = 0;
  const steps = Math.round(2 / world.stepSeconds);
  for (let step = 0; step < steps; step += 1) {
    world.step({ throttle: 0, lean: -1 });
    fastest = Math.max(fastest, world.frame.angularVelocity);
  }
  report(
    'air lean back',
    fastest >= limit * 0.95 && fastest <= limit * 1.001,
    `spin ${fastest.toFixed(3)} rad/s, limit ${limit} rad/s`,
  );
}

{
  const world = airWorld('175cc');
  run(world, 0.5, { throttle: 1, lean: 0 });
  report(
    'air gas nose',
    world.frame.angularVelocity > 0.1 && world.frame.angle > 0,
    `spin ${world.frame.angularVelocity.toFixed(3)} rad/s`,
  );
}

{
  const world = airWorld('175cc');
  for (const wheel of world.wheels) wheel.spinRate = -20;
  run(world, 0.3, { throttle: -1, lean: 0 });
  report(
    'air brake nose',
    world.frame.angularVelocity < -0.1 && world.frame.angle < 0,
    `spin ${world.frame.angularVelocity.toFixed(3)} rad/s`,
  );
}

function frontLift(leagueName, lean) {
  const world = new World(flatLine, leagueName, 1);
  let highest = 0;
  const steps = Math.round(2 / world.stepSeconds);
  for (let step = 0; step < steps; step += 1) {
    world.step({ throttle: 1, lean });
    highest = Math.max(highest, world.wheels[0].position.y);
  }
  return highest - WHEEL_RADIUS;
}

{
  const liftBack = frontLift('220cc', -1);
  const liftForward = frontLift('220cc', 1);
  report('gas lean back wheelie', liftBack > 0.2, `front wheel ${liftBack.toFixed(3)} m up`);
  report('gas lean forward wheelie', liftForward < 0.02, `front wheel ${liftForward.toFixed(3)} m up`);
}

for (const name of Object.keys(LEAGUES)) {
  const world = new World(flatLine, name, 1);
  run(world, 20, { throttle: 1, lean: 0 });
  const startSpeed = world.frame.velocity.x;
  let stopTime = 0;
  let locked = false;
  const steps = Math.round(5 / world.stepSeconds);
  for (let step = 0; step < steps; step += 1) {
    world.step({ throttle: -1, lean: 0 });
    if (Math.abs(world.wheels[0].spinRate) < 0.1 || Math.abs(world.wheels[1].spinRate) < 0.1) locked = true;
    if (world.frame.velocity.x < 0.05) {
      stopTime = (step + 1) * world.stepSeconds;
      break;
    }
  }
  const deceleration = stopTime > 0 ? startSpeed / stopTime : Number.POSITIVE_INFINITY;
  report(
    `${name} brake stop`,
    stopTime > 0 && locked && deceleration <= FRICTION_COEFFICIENT * GRAVITY * 1.05,
    `stopped in ${stopTime.toFixed(2)} s at ${deceleration.toFixed(2)} m/s2, grip limit ${(FRICTION_COEFFICIENT * GRAVITY).toFixed(2)} m/s2`,
  );
}

function distanceToLine(point, track) {
  let best = Number.POSITIVE_INFINITY;
  for (let index = 0; index < track.length - 1; index += 1) {
    const start = track[index];
    const end = track[index + 1];
    const delta = { x: end.x - start.x, y: end.y - start.y };
    const lengthSquared = delta.x * delta.x + delta.y * delta.y;
    const projection =
      lengthSquared > 0
        ? Math.min(1, Math.max(0, ((point.x - start.x) * delta.x + (point.y - start.y) * delta.y) / lengthSquared))
        : 0;
    best = Math.min(
      best,
      Math.hypot(point.x - (start.x + delta.x * projection), point.y - (start.y + delta.y * projection)),
    );
  }
  return best;
}

function worstPenetration(world) {
  const bodies = [];
  for (const wheel of world.wheels) bodies.push({ where: 'wheel', point: wheel.position, radius: WHEEL_RADIUS });
  const cos = Math.cos(world.frame.angle);
  const sin = Math.sin(world.frame.angle);
  for (const [index, framePoint] of FRAME_POINTS.entries()) {
    const local = framePoint.local;
    bodies.push({
      where: framePoint.head ? 'head' : `frame ${index}`,
      point: {
        x: world.frame.position.x + local.x * cos - local.y * sin,
        y: world.frame.position.y + local.x * sin + local.y * cos,
      },
      radius: 0,
    });
  }
  let worst = { depth: Number.NEGATIVE_INFINITY, where: 'none' };
  for (const body of bodies) {
    const depth = body.radius - distanceToLine(body.point, world.track);
    if (depth > worst.depth) worst = { depth, where: body.where };
  }
  return worst;
}

const terrain = {
  step: [
    { x: 0, y: 0 },
    { x: 6, y: 0 },
    { x: 6.06, y: 0.2 },
    { x: 30, y: 0.2 },
  ],
  spike: [
    { x: 0, y: 0 },
    { x: 6, y: 0 },
    { x: 6.2, y: 0.2 },
    { x: 6.4, y: 0 },
    { x: 30, y: 0 },
  ],
  drop: [
    { x: 0, y: 0 },
    { x: 6, y: 0 },
    { x: 6.06, y: -0.8 },
    { x: 30, y: -0.8 },
  ],
  rough: [
    { x: 0, y: 0 },
    ...Array.from({ length: 31 }, (_, index) => ({ x: 3 + index * 0.4, y: Math.sin(index * 1.7) * 0.1 })),
    { x: 15.4, y: 0 },
    { x: 30, y: 0 },
  ],
};

for (const [name, track] of Object.entries(terrain)) {
  for (const league of ['175cc', '325cc']) {
    const world = new World(track, league, 1);
    let worst = { depth: 0, where: 'none' };
    const steps = Math.round(9 / world.stepSeconds);
    for (let step = 0; step < steps; step += 1) {
      const throttle = world.frame.velocity.x < 5 ? 1 : 0;
      world.step({ throttle, lean: 1 });
      const current = worstPenetration(world);
      if (current.depth > worst.depth) worst = current;
    }
    report(`${name} ${league} line`, worst.depth < 1e-3, `deepest ${worst.depth.toExponential(2)} m at ${worst.where}`);
    report(
      `${name} ${league} pass`,
      world.frame.position.x > 20 && world.crash === 'none',
      `x ${world.frame.position.x.toFixed(1)} m, crash ${world.crash}`,
    );
  }
}

{
  const world = new World(flatLine, '220cc', 1);
  let crashTime = 0;
  const steps = Math.round(5 / world.stepSeconds);
  for (let step = 0; step < steps; step += 1) {
    world.step({ throttle: 1, lean: -1 });
    if (world.crash === 'head') {
      crashTime = (step + 1) * world.stepSeconds;
      break;
    }
  }
  report('lean back flip crash', world.crash === 'head', `cause ${world.crash} after ${crashTime.toFixed(2)} s`);
}

{
  const gas = { throttle: 1, lean: -1 };
  const ridden = new World(flatLine, '220cc', 1);
  const coasted = new World(flatLine, '220cc', 1);
  const steps = Math.round(5 / ridden.stepSeconds);
  for (let step = 0; step < steps && ridden.crash === 'none'; step += 1) {
    ridden.step(gas);
    coasted.step(gas);
  }
  for (let step = 0; step < 120; step += 1) {
    ridden.step(gas);
    coasted.step(neutral);
  }
  const same =
    ridden.crash === 'head' &&
    ridden.frame.position.x === coasted.frame.position.x &&
    ridden.frame.position.y === coasted.frame.position.y &&
    ridden.frame.angle === coasted.frame.angle &&
    ridden.crash === coasted.crash;
  report(
    'crash stops the controls',
    same,
    `cause ${ridden.crash}, spin ${ridden.frame.angularVelocity.toExponential(2)}`,
  );
  const worst = worstPenetration(ridden);
  report('crash line', worst.depth < 1e-3, `deepest ${worst.depth.toExponential(2)} m at ${worst.where}`);
}

{
  // spike apex under the frame centre, where the engine points sit on a flat start
  const probe = new World(flatLine, '175cc', 1);
  const centre = probe.frame.position.x;
  const track = [
    { x: 0, y: 0 },
    { x: centre, y: 0.5 },
    { x: centre + 1, y: 0 },
    { x: 30, y: 0 },
  ];
  const world = new World(track, '175cc', 1);
  let touched = false;
  for (let step = 0; step < 24; step += 1) {
    world.step(neutral);
    touched = touched || world.frameContact;
  }
  report(
    'engine contact rides on',
    touched && world.crash === 'none',
    `frame contact ${touched}, cause ${world.crash}`,
  );
}
