import * as inputs from '../src/inputs.ts';
import {
  FRAME_POINTS,
  FRICTION_COEFFICIENT,
  GRAVITY,
  GRAVITY_LEVELS,
  HEAD_POINT,
  LEAGUES,
  physicsSettings,
  REST_SAG,
  SUSPENSION_TRAVEL,
  WHEEL_RADIUS,
} from '../src/inputs.ts';
import { lineHeightAt } from '../src/line.ts';
import { findContacts, World } from '../src/physics.ts';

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

function sagAt(gravityLevel) {
  return REST_SAG * gravityLevel;
}

for (const gravityLevel of GRAVITY_LEVELS) {
  const world = new World(flatLine, physicsSettings('175cc', gravityLevel));
  const start = world.wheels.map((wheel) => wheel.travel);
  run(world, 10);
  const target = sagAt(gravityLevel);
  const front = world.wheels[0].travel;
  const rear = world.wheels[1].travel;
  const low = target * 0.9;
  const high = target * 1.1;
  report(
    `${gravityLevel}G start sag`,
    start.every((travel) => Math.abs(travel - target) < 1e-12),
    `front ${start[0].toFixed(4)} m rear ${start[1].toFixed(4)} m target ${target.toFixed(4)} m`,
  );
  report(
    `${gravityLevel}G rest sag`,
    front >= low && front <= high && rear >= low && rear <= high,
    `front ${front.toFixed(4)} m rear ${rear.toFixed(4)} m target ${target.toFixed(4)} m travel ${SUSPENSION_TRAVEL} m`,
  );
  report(
    `${gravityLevel}G rest speed`,
    Math.abs(world.frame.velocity.y) < 0.02 && Math.abs(world.frame.velocity.x) < 0.02,
    `frame ${world.frame.velocity.x.toFixed(4)}, ${world.frame.velocity.y.toFixed(4)} m/s`,
  );
  report(`${gravityLevel}G rest solver`, !world.solverFailed && !world.penetrationExhausted, 'the solver settles');
}

for (const gravityLevel of [0.5, 1, 1.5]) {
  const world = new World(flatLine, physicsSettings('175cc', gravityLevel));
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
    `${gravityLevel}G drop bounce`,
    bounces <= 1 && resting,
    `${bounces} bounce(s), vertical ${world.frame.velocity.y.toFixed(4)} m/s`,
  );
  report(`${gravityLevel}G drop penetration`, deepest < 1e-5, `${deepest.toExponential(2)} m`);
  report(`${gravityLevel}G drop solver`, !world.solverFailed, 'the solver holds');
}

const rollStops = [];
for (const gravityLevel of [0.5, 1, 1.5]) {
  const world = new World(flatLine, physicsSettings('175cc', gravityLevel));
  const speed = 5;
  world.frame.velocity.x = speed;
  for (const wheel of world.wheels) wheel.spinRate = -speed / WHEEL_RADIUS;
  let stopTime = 0;
  let distance = 0;
  let deepest = 0;
  const steps = Math.round(180 / world.stepSeconds);
  for (let step = 0; step < steps; step += 1) {
    world.step(neutral);
    for (const wheel of world.wheels) deepest = Math.max(deepest, WHEEL_RADIUS - wheel.position.y);
    distance = world.wheels[0].position.x - flatLine[0].x;
    if (Math.abs(world.frame.velocity.x) < 0.05) {
      stopTime = (step + 1) * world.stepSeconds;
      break;
    }
  }
  rollStops.push({ gravityLevel, stopTime });
  report(`${gravityLevel}G roll out`, stopTime >= 3, `stopped at ${stopTime.toFixed(2)} s, ${distance.toFixed(2)} m`);
  report(`${gravityLevel}G roll penetration`, deepest < 1e-5, `${deepest.toExponential(2)} m`);
}
report(
  'roll follows gravity',
  rollStops[0].stopTime > rollStops[1].stopTime && rollStops[1].stopTime > rollStops[2].stopTime,
  rollStops.map((stop) => `${stop.gravityLevel}G ${stop.stopTime.toFixed(2)} s`).join(', '),
);

for (const name of Object.keys(LEAGUES)) {
  for (const gravityLevel of GRAVITY_LEVELS) {
    const world = new World(flatLine, physicsSettings(name, gravityLevel));
    const top = LEAGUES[name].topSpeed;
    let fastest = 0;
    const steps = Math.round(14 / world.stepSeconds);
    for (let step = 0; step < steps; step += 1) {
      world.step({ throttle: 1, lean: 0 });
      fastest = Math.max(fastest, world.frame.velocity.x);
      if (world.crash !== 'none') break;
    }
    report(
      `${name} ${gravityLevel}G top speed`,
      world.crash === 'none' && fastest <= top * 1.05 && world.frame.velocity.x >= top * 0.95,
      `final ${world.frame.velocity.x.toFixed(3)} m/s, fastest ${fastest.toFixed(3)} m/s, top ${top.toFixed(3)} m/s, crash ${world.crash}`,
    );
  }
}

function airWorld(leagueName, gravityLevel = 1) {
  const world = new World(flatLine, physicsSettings(leagueName, gravityLevel));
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
  const world = airWorld(name);
  const limit = LEAGUES[name].leanSpinLimit;
  let fastest = 0;
  const steps = Math.round(3 / world.stepSeconds);
  for (let step = 0; step < steps; step += 1) {
    world.step({ throttle: 0, lean: -1 });
    fastest = Math.max(fastest, world.frame.angularVelocity);
  }
  report(
    `${name} air lean back`,
    fastest >= limit * 0.95 && fastest <= limit * 1.001,
    `spin ${fastest.toFixed(3)} rad/s, limit ${limit} rad/s`,
  );
}

for (const name of Object.keys(LEAGUES)) {
  const leaned = airWorld(name);
  const still = airWorld(name);
  leaned.step({ throttle: 0, lean: -1 });
  still.step({ throttle: 0, lean: 0 });
  const acceleration = (leaned.frame.angularVelocity - still.frame.angularVelocity) / leaned.stepSeconds;
  report(
    `${name} first step lean acceleration`,
    Math.abs(acceleration - LEAGUES[name].leanAcceleration) <= LEAGUES[name].leanAcceleration * 0.05,
    `acceleration ${acceleration.toFixed(3)} rad/s2, league ${LEAGUES[name].leanAcceleration} rad/s2`,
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

function frontLift(leagueName, lean, gravityLevel = 1) {
  const world = new World(flatLine, physicsSettings(leagueName, gravityLevel));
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
  const world = new World(flatLine, physicsSettings(name, 1));
  run(world, 20, { throttle: 1, lean: 0 });
  const startSpeed = world.frame.velocity.x;
  let stopTime = 0;
  let lockSpeed = 0;
  const steps = Math.round(6 / world.stepSeconds);
  for (let step = 0; step < steps; step += 1) {
    world.step({ throttle: -1, lean: 0 });
    const locked = Math.abs(world.wheels[1].spinRate) < 0.2;
    if (locked && lockSpeed === 0) lockSpeed = world.frame.velocity.x;
    if (world.frame.velocity.x < 0.05) {
      stopTime = (step + 1) * world.stepSeconds;
      break;
    }
  }
  const deceleration = stopTime > 0 ? startSpeed / stopTime : Number.POSITIVE_INFINITY;
  report(
    `${name} brake stop`,
    stopTime > 0 && lockSpeed > 1 && deceleration <= FRICTION_COEFFICIENT * GRAVITY * 1.05,
    `stopped in ${stopTime.toFixed(2)} s at ${deceleration.toFixed(2)} m/s2, locked at ${lockSpeed.toFixed(2)} m/s, grip limit ${(FRICTION_COEFFICIENT * GRAVITY).toFixed(2)} m/s2`,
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
  const places = [
    { where: 'head', point: HEAD_POINT },
    ...inputs.ENGINE_POINTS.map((point, index) => ({ where: `frame ${index}`, point })),
  ];
  for (const place of places) {
    bodies.push({
      where: place.where,
      point: {
        x: world.frame.position.x + place.point.x * cos - place.point.y * sin,
        y: world.frame.position.y + place.point.x * sin + place.point.y * cos,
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
    for (const gravityLevel of [0.5, 1, 1.5]) {
      const world = new World(track, physicsSettings(league, gravityLevel));
      let worst = { depth: 0, where: 'none' };
      let exhausted = false;
      const steps = Math.round(9 / world.stepSeconds);
      for (let step = 0; step < steps; step += 1) {
        const throttle = world.frame.velocity.x < 5 ? 1 : 0;
        world.step({ throttle, lean: 0 });
        exhausted = exhausted || world.penetrationExhausted;
        const current = worstPenetration(world);
        if (current.depth > worst.depth) worst = current;
      }
      report(
        `${name} ${league} ${gravityLevel}G line`,
        worst.depth < 1e-3 && !exhausted,
        `deepest ${worst.depth.toExponential(2)} m at ${worst.where}`,
      );
      report(
        `${name} ${league} ${gravityLevel}G pass`,
        world.frame.position.x > 20 && world.crash === 'none',
        `x ${world.frame.position.x.toFixed(1)} m, crash ${world.crash}`,
      );
    }
  }
}

{
  const world = new World(flatLine, physicsSettings('220cc', 1));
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
  const ridden = new World(flatLine, physicsSettings('220cc', 1));
  const coasted = new World(flatLine, physicsSettings('220cc', 1));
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
  const probe = new World(flatLine, physicsSettings('175cc', 1));
  const centre = probe.frame.position.x;
  const track = [
    { x: 0, y: 0 },
    { x: centre, y: 0.5 },
    { x: centre + 1, y: 0 },
    { x: 30, y: 0 },
  ];
  const world = new World(track, physicsSettings('175cc', 1));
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

{
  const short = [
    { x: 0, y: 0 },
    { x: 10, y: 0 },
  ];
  const before = findContacts({ x: -5, y: 0 }, WHEEL_RADIUS, short, 0);
  const after = findContacts({ x: 20, y: 0 }, WHEEL_RADIUS, short, 0);
  report('track end contact', before.length > 0 && after.length > 0, `before ${before.length}, after ${after.length}`);
}

{
  const vertex = [
    { x: 0, y: 0 },
    { x: 6, y: 0 },
    { x: 6.06, y: 0.2 },
    { x: 30, y: 0.2 },
  ];
  let duplicated = false;
  for (const x of [5.99, 6, 6.01, 6.06]) {
    for (const y of [0.2, 0.25, 0.3]) {
      const contacts = findContacts({ x, y }, WHEEL_RADIUS, vertex, 0);
      for (let i = 0; i < contacts.length; i += 1) {
        for (let j = i + 1; j < contacts.length; j += 1) {
          if (Math.hypot(contacts[i].point.x - contacts[j].point.x, contacts[i].point.y - contacts[j].point.y) < 1e-9) {
            duplicated = true;
          }
        }
      }
    }
  }
  report('vertex contact dedupe', !duplicated, 'each vertex gives one contact');
}

{
  const first = new World(flatLine, physicsSettings('220cc', 1));
  const second = new World(flatLine, physicsSettings('220cc', 1));
  const sequence = [
    { throttle: 1, lean: 0 },
    { throttle: 1, lean: -1 },
    { throttle: 0, lean: 1 },
    { throttle: -1, lean: 0 },
    { throttle: 1, lean: 1 },
    { throttle: 0, lean: 0 },
  ];
  let same = true;
  for (let step = 0; step < 600; step += 1) {
    const controls = sequence[Math.floor(step / 100) % sequence.length];
    first.step(controls);
    second.step(controls);
    same =
      same &&
      first.frame.position.x === second.frame.position.x &&
      first.frame.position.y === second.frame.position.y &&
      first.frame.angle === second.frame.angle &&
      first.frame.velocity.x === second.frame.velocity.x &&
      first.frame.velocity.y === second.frame.velocity.y &&
      first.frame.angularVelocity === second.frame.angularVelocity;
  }
  report('lockstep determinism', same, 'two worlds with one control sequence match bit for bit');
}

{
  const track = [
    { x: 0, y: 0 },
    { x: 1, y: 1 },
  ];
  const world = new World(track, physicsSettings('175cc', 1));
  const expected = Math.atan2(1.305, 1.305);
  report(
    'line beyond the last point',
    Math.abs(world.frame.angle - expected) < 1e-9 && lineHeightAt(track, 3) > 1,
    `angle ${world.frame.angle.toFixed(4)} rad, height ${lineHeightAt(track, 3).toFixed(3)} m`,
  );
}

{
  const missing = Object.keys(inputs.DERIVATIONS).filter((name) => !(name in inputs));
  report(
    'derivation names resolve',
    missing.length === 0,
    missing.length === 0 ? 'each name is an export' : missing.join(', '),
  );
}

{
  const world = new World(flatLine, physicsSettings('325cc', 0.5));
  run(world, 5, { throttle: 1, lean: 0 });
  report(
    'fastest pair at low gravity',
    world.crash === 'none',
    `crash ${world.crash} at x ${world.frame.position.x.toFixed(1)} m`,
  );
}

report(
  'frame points',
  FRAME_POINTS.length === 4,
  `${FRAME_POINTS.length} points, head at ${HEAD_POINT.x}, ${HEAD_POINT.y}`,
);
