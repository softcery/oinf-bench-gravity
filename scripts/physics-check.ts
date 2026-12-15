// Headless acceptance check of physics-01. Run: node scripts/physics-check.ts
import { derived, derivations, leagues, sourced, type League } from '../src/inputs.ts';
import { suspensionGap, World, type BikeState, type Controls, type TrackPoint } from '../src/physics.ts';

const NEUTRAL: Controls = { throttle: 0, lean: 0 };

function fail(message: string): never {
  throw new Error(message);
}

function check(ok: boolean, message: string): void {
  if (!ok) fail(message);
}

function done(name: string): void {
  console.log(`pass: ${name}`);
}

function leagueAt(index: number): League {
  const league = leagues[index];
  if (!league) fail(`missing league at index ${index}`);
  return league;
}

function flatLine(): TrackPoint[] {
  return [
    { x: -10, y: 0 },
    { x: 400, y: 0 },
  ];
}

function speedOf(bike: BikeState): number {
  return Math.max(
    Math.hypot(bike.frame.vel.x, bike.frame.vel.y),
    Math.hypot(bike.front.vel.x, bike.front.vel.y),
    Math.hypot(bike.rear.vel.x, bike.rear.vel.y),
  );
}

function checkInputs(): void {
  const expected: Array<[keyof typeof sourced, number]> = [
    ['dryMassKg', 68.5],
    ['wheelbaseM', 1.305],
    ['wheelRadiusM', 0.33],
    ['riderMassKg', 75],
    ['tyreFriction', 1.0],
    ['suspensionTravelM', 0.17],
    ['gravityBaseMps2', 9.81],
  ];
  for (const [key, value] of expected) {
    check(sourced[key] === value, `sourced input ${key} changed`);
  }
  const expectedLeagues = [
    ['100cc', 4100, 236, 27, 6.2, 2.1],
    ['175cc', 7100, 413, 27, 5.0, 2.1],
    ['220cc', 9000, 519, 32, 7.5, 2.1],
    ['325cc', 13300, 766, 35, 12.5, 8.4],
  ] as const;
  check(leagues.length === 4, 'league table must hold four leagues');
  for (let i = 0; i < expectedLeagues.length; i++) {
    const row = expectedLeagues[i];
    const league = leagueAt(i);
    if (!row) continue;
    check(
      league.name === row[0] &&
        league.peakPowerW === row[1] &&
        league.wheelTorqueNm === row[2] &&
        league.topSpeedKmh === row[3] &&
        league.leanAccRadS2 === row[4] &&
        league.leanSpinLimitRadS === row[5],
      `league ${row[0]} values changed`,
    );
  }
  for (const key of Object.keys(derived)) {
    const note = derivations[key as keyof typeof derivations];
    check(typeof note === 'string' && note.length > 0, `no derivation stated for ${key}`);
  }
  done('sourced inputs and league table match physics.yaml');
}

function checkRest(): void {
  const world = new World(flatLine(), leagueAt(1), 1);
  for (let i = 0; i < 240; i++) world.step(NEUTRAL);
  const target = sourced.suspensionTravelM / 3;
  for (const wheel of ['front', 'rear'] as const) {
    const sag = derived.gapMaxM - suspensionGap(world.bike, wheel);
    check(Math.abs(sag - target) <= 0.1 * target, `${wheel} spring sags ${sag}, target ${target}`);
  }
  const speed = speedOf(world.bike);
  check(speed < 0.02, `bike at rest must hold still, speed ${speed}`);
  check(Math.abs(world.bike.frame.pos.x) < 0.01, 'bike at rest must not drift');
  done('rest: each spring sags one third of the travel within 10 percent');
}

function checkDrop(): void {
  const world = new World(flatLine(), leagueAt(1), 1);
  for (const body of [world.bike.frame, world.bike.front, world.bike.rear]) {
    body.pos.y += 0.5;
    body.vel.x = 0;
    body.vel.y = 0;
  }
  const steps = Math.round(6 / derived.stepS);
  let landings = 0;
  let wasGrounded = false;
  let airRun = 0;
  let restSpeed = 0;
  for (let i = 0; i < steps; i++) {
    world.step(NEUTRAL);
    const grounded = world.bike.front.grounded || world.bike.rear.grounded;
    if (grounded) {
      if (!wasGrounded) {
        if (landings === 0 || airRun >= 3) landings++;
        airRun = 0;
      }
      wasGrounded = true;
    } else {
      airRun = wasGrounded ? 1 : airRun + 1;
      wasGrounded = false;
    }
    if (i >= steps - 120) restSpeed = Math.max(restSpeed, speedOf(world.bike));
  }
  check(landings <= 2, `drop gives ${landings - 1} bounce(s), limit 1`);
  check(restSpeed < 0.02, `bike must come to rest, speed ${restSpeed}`);
  done('drop from 0.5 m: one bounce at most, then rest');
}

function checkRoll(): void {
  const world = new World(flatLine(), leagueAt(1), 1);
  const push = 5;
  const rollRate = push / sourced.wheelRadiusM;
  world.bike.frame.vel.x = push;
  world.bike.front.vel.x = push;
  world.bike.front.spinRate = rollRate;
  world.bike.rear.vel.x = push;
  world.bike.rear.spinRate = rollRate;
  const stopSpeed = 0.02;
  const capSteps = Math.round(120 / derived.stepS);
  let stopStep = -1;
  let maxAngle = 0;
  const samples: number[] = [];
  for (let i = 1; i <= capSteps; i++) {
    world.step(NEUTRAL);
    const v = Math.abs(world.bike.frame.vel.x);
    maxAngle = Math.max(maxAngle, Math.abs(world.bike.frame.angle));
    if (i % 60 === 0) samples.push(v);
    const spinSpeed = Math.abs(world.bike.front.spinRate) * sourced.wheelRadiusM;
    if (stopStep < 0 && v < stopSpeed && spinSpeed < stopSpeed) stopStep = i;
    if (stopStep > 0 && i > stopStep + 60) break;
  }
  const at3s = samples[5];
  check(at3s !== undefined && at3s >= 4, `bike must roll on past 3 s, speed at 3 s is ${at3s}`);
  check(stopStep > 0, 'bike must slow to a stop');
  const distance = world.bike.frame.pos.x;
  check(distance > 40, `bike must roll on, distance ${distance}`);
  for (let i = 1; i < samples.length; i++) {
    const prev = samples[i - 1];
    const cur = samples[i];
    if (prev === undefined || cur === undefined) continue;
    check(cur <= prev + 1e-3, `speed must fall, ${prev} then ${cur}`);
  }
  check(maxAngle < 0.05, `bike must stay upright, angle ${maxAngle}`);
  done(`roll: past 3 s at speed, stop at step ${stopStep}, distance ${distance.toFixed(1)} m`);
}

checkInputs();
checkRest();
checkDrop();
checkRoll();
console.log('physics-01: all checks pass');