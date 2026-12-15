// Headless acceptance check of physics-01 and physics-02. Run: node scripts/physics-check.ts
import { derived, derivations, leagues, sourced, type League } from '../src/inputs.ts';
import { framePointWorlds, suspensionGap, World, type BikeState, type Controls, type TrackPoint } from '../src/physics.ts';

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

function liftBike(world: World, metres: number): void {
  for (const body of [world.bike.frame, world.bike.front, world.bike.rear]) {
    body.pos.y += metres;
    body.vel.x = 0;
    body.vel.y = 0;
  }
}

function checkTopSpeed(): void {
  for (const league of leagues) {
    const world = new World(flatLine(), league, 1);
    const gas: Controls = { throttle: 1, lean: 0 };
    const topMps = league.topSpeedKmh / 3.6;
    const steps = Math.round(20 / derived.stepS);
    let maxSpeed = 0;
    for (let i = 0; i < steps; i++) {
      world.step(gas);
      maxSpeed = Math.max(maxSpeed, world.bike.frame.vel.x);
    }
    check(
      maxSpeed >= 0.95 * topMps,
      `${league.name}: speed ${maxSpeed.toFixed(2)} m/s is under 95 percent of the top speed ${topMps.toFixed(2)}`,
    );
    check(maxSpeed <= topMps * 1.001, `${league.name}: speed ${maxSpeed.toFixed(2)} m/s passes the top speed ${topMps.toFixed(2)}`);
  }
  done('top speed: each league reaches its top speed within 5 percent and does not pass it');
}

function checkAirLean(): void {
  const league = leagueAt(1);
  const world = new World(flatLine(), league, 1);
  liftBike(world, 200);
  const leanBack: Controls = { throttle: 0, lean: -1 };
  const limit = league.leanSpinLimitRadS;
  const steps = Math.round(3 / derived.stepS);
  let maxSpin = 0;
  let endSpin = 0;
  for (let i = 0; i < steps; i++) {
    world.step(leanBack);
    maxSpin = Math.max(maxSpin, world.bike.frame.angVel);
    endSpin = world.bike.frame.angVel;
  }
  check(endSpin >= 0.95 * limit, `air lean reaches ${endSpin.toFixed(2)} rad/s, the limit is ${limit}`);
  check(maxSpin <= limit * 1.001, `air lean passes the spin limit, ${maxSpin.toFixed(2)} rad/s`);
  done('air lean: held lean back brings the frame spin to the lean spin limit and no more');
}

function checkAirReaction(): void {
  const league = leagueAt(1);
  const half = Math.round(0.5 / derived.stepS);
  // Gas in the air lifts the nose.
  const gasWorld = new World(flatLine(), league, 1);
  liftBike(gasWorld, 200);
  const gas: Controls = { throttle: 1, lean: 0 };
  for (let i = 0; i < half; i++) gasWorld.step(gas);
  check(
    gasWorld.bike.frame.angVel > 0.05,
    `gas in the air must lift the nose, the spin is ${gasWorld.bike.frame.angVel.toFixed(3)}`,
  );
  // Brake in air drops the nose from spinning wheels.
  const brakeWorld = new World(flatLine(), league, 1);
  liftBike(brakeWorld, 200);
  brakeWorld.bike.front.spinRate = 10;
  brakeWorld.bike.rear.spinRate = 10;
  const brake: Controls = { throttle: -1, lean: 0 };
  for (let i = 0; i < half; i++) brakeWorld.step(brake);
  check(
    brakeWorld.bike.frame.angVel < -0.05,
    `brake in the air must drop the nose, the spin is ${brakeWorld.bike.frame.angVel.toFixed(3)}`,
  );
  done('air reaction: gas in the air lifts the nose and brake in the air drops it');
}

function checkWheelie(): void {
  const league = leagueAt(3);
  const steps = Math.round(3 / derived.stepS);
  const liftHeight = sourced.wheelRadiusM + 0.05;
  // Gas with lean back lifts the front wheel.
  const back = new World(flatLine(), league, 1);
  const leanBack: Controls = { throttle: 1, lean: -1 };
  let lifted = false;
  for (let i = 0; i < steps; i++) {
    back.step(leanBack);
    if (!back.bike.front.grounded || back.bike.front.pos.y > liftHeight) lifted = true;
  }
  check(lifted, 'gas with lean back must lift the front wheel');
  // Gas with lean forward keeps the front wheel down.
  const forward = new World(flatLine(), league, 1);
  const leanFwd: Controls = { throttle: 1, lean: 1 };
  let down = true;
  for (let i = 0; i < steps; i++) {
    forward.step(leanFwd);
    if (!forward.bike.front.grounded || forward.bike.front.pos.y > liftHeight) down = false;
  }
  check(down, 'gas with lean forward must keep the front wheel down');
  done('wheelie: gas with lean back lifts the front wheel at the 325cc league, lean forward keeps it down');
}

function checkBrake(): void {
  const league = leagueAt(1);
  const world = new World(flatLine(), league, 1);
  const gas: Controls = { throttle: 1, lean: 0 };
  const spinUp = Math.round(15 / derived.stepS);
  for (let i = 0; i < spinUp; i++) world.step(gas);
  const startSpeed = world.bike.frame.vel.x;
  check(
    startSpeed >= 0.95 * (league.topSpeedKmh / 3.6),
    `the bike must reach its top speed before the brake check, it holds ${startSpeed.toFixed(2)} m/s`,
  );
  const startX = world.bike.frame.pos.x;
  const brake: Controls = { throttle: -1, lean: 0 };
  const stopSpeed = 0.02;
  const maxSteps = Math.round(10 / derived.stepS);
  let stopStep = -1;
  for (let i = 1; i <= maxSteps; i++) {
    world.step(brake);
    if (stopStep < 0 && Math.abs(world.bike.frame.vel.x) < stopSpeed) stopStep = i;
    if (stopStep > 0 && i > stopStep + 60) break;
  }
  check(stopStep > 0, 'the brake must stop the bike from its top speed');
  const distance = world.bike.frame.pos.x - startX;
  const gripMin = (startSpeed * startSpeed) / (2 * sourced.tyreFriction * sourced.gravityBaseMps2);
  check(
    distance >= 0.95 * gripMin,
    `the stop must respect the grip limit, the distance is ${distance.toFixed(2)} m and the limit ${gripMin.toFixed(2)} m`,
  );
  done(`brake: the bike stops from its top speed in ${distance.toFixed(1)} m, the grip limit is ${gripMin.toFixed(1)} m`);
}

// Line height at x, for the solid test.
function lineYAt(points: TrackPoint[], x: number): number {
  let i = 0;
  while (i + 1 < points.length) {
    const next = points[i + 1];
    if (!next || next.x >= x) break;
    i++;
  }
  const a = points[i];
  const b = points[Math.min(i + 1, points.length - 1)];
  if (!a || !b) return 0;
  const t = b.x === a.x ? 0 : Math.min(1, Math.max(0, (x - a.x) / (b.x - a.x)));
  return a.y + t * (b.y - a.y);
}

// Shortest distance from point to track line.
function minDistToLine(points: TrackPoint[], x: number, y: number): number {
  let best = Infinity;
  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[i];
    const b = points[i + 1];
    if (!a || !b) continue;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len2 = dx * dx + dy * dy;
    let t = 0;
    if (len2 > 0) t = Math.min(1, Math.max(0, ((x - a.x) * dx + (y - a.y) * dy) / len2));
    best = Math.min(best, Math.hypot(x - (a.x + t * dx), y - (a.y + t * dy)));
  }
  return best;
}

// Deepest body inside solid: wheel circles past line, frame points below it.
function worstBodyInside(world: World, points: TrackPoint[]): number {
  let worst = 0;
  for (const wheel of [world.bike.front, world.bike.rear]) {
    // Circle clears the line; centre stays above it.
    worst = Math.max(worst, wheel.radius - minDistToLine(points, wheel.pos.x, wheel.pos.y));
    worst = Math.max(worst, lineYAt(points, wheel.pos.x) - wheel.pos.y);
  }
  for (const p of framePointWorlds(world.bike)) {
    worst = Math.max(worst, lineYAt(points, p.x) - p.y);
  }
  return worst;
}

// Track with step up, step down, spike row, drop and rough ground.
function terrainLine(): TrackPoint[] {
  const pts: TrackPoint[] = [{ x: -10, y: 0 }, { x: 5, y: 0 }];
  pts.push({ x: 5.05, y: 0.15 }, { x: 14, y: 0.15 }); // step up
  pts.push({ x: 14.05, y: 0 }, { x: 18, y: 0 }); // step down
  for (let k = 0; k < 20; k++) {
    // spike row
    const x = 18 + 0.4 * k;
    pts.push({ x: x + 0.2, y: 0.09 }, { x: x + 0.4, y: 0 });
  }
  pts.push({ x: 28, y: 0 }, { x: 28.05, y: -0.5 }, { x: 40, y: -0.5 }); // drop
  let k = 0; // rough ground
  for (let x = 40; x < 65; x += 0.3) {
    pts.push({ x: x + 0.15, y: -0.5 + (k % 2 === 0 ? 0.07 : -0.07) }, { x: x + 0.3, y: -0.5 });
    k++;
  }
  pts.push({ x: 70, y: -0.5 }, { x: 95, y: -0.5 }); // run-out
  return pts;
}

function checkTerrain(): void {
  const pts = terrainLine();
  const world = new World(pts, leagueAt(3), 1);
  const gas: Controls = { throttle: 1, lean: 0 };
  const tol = 0.002;
  let worst = 0;
  let reached = false;
  const cap = Math.round(40 / derived.stepS);
  for (let i = 1; i <= cap; i++) {
    world.step(gas);
    worst = Math.max(worst, worstBodyInside(world, pts));
    if (world.bike.frame.pos.x > 90) {
      reached = true;
      break;
    }
  }
  check(worst <= tol, `no body may end a step inside the line, the worst is ${worst.toFixed(4)}`);
  check(reached, 'the bike must pass over steps, spikes, drops and rough ground');
  check(world.crashCause === null, 'the bike must not crash on the terrain');
  done(`terrain: passed with no body inside the line, worst ${worst.toFixed(4)}`);
}

// Ramp launches the bike; gas with lean back flips it in air to a head crash.
function rampLine(): TrackPoint[] {
  return [{ x: -10, y: 0 }, { x: 20, y: 0 }, { x: 26, y: 3.46 }, { x: 26.01, y: 0 }, { x: 300, y: 0 }];
}

function checkHeadCrash(): void {
  const world = new World(rampLine(), leagueAt(3), 1);
  const ctl: Controls = { throttle: 1, lean: -1 };
  let maxAngle = 0;
  let crashStep = -1;
  const cap = Math.round(12 / derived.stepS);
  for (let i = 1; i <= cap; i++) {
    world.step(ctl);
    maxAngle = Math.max(maxAngle, world.bike.frame.angle);
    if (world.crashCause && crashStep < 0) crashStep = i;
  }
  check(world.crashCause === 'head', `gas with lean back must end in a head crash, the cause is ${world.crashCause}`);
  check(maxAngle > Math.PI, `the bike must flip past vertical, it reached ${maxAngle.toFixed(2)} rad`);
  check(world.crashCause !== null && crashStep > 0, 'the crash must happen during the run');
  done(`head crash: gas with lean back flips the bike at step ${crashStep}, spin reached ${maxAngle.toFixed(2)} rad`);
}

function checkEngineContact(): void {
  const world = new World(flatLine(), leagueAt(1), 1);
  // Drop frame so engine points touch line while head stays high.
  world.bike.frame.pos.y = 0.1;
  let crashed = false;
  const cap = Math.round(1 / derived.stepS);
  for (let i = 0; i < cap; i++) {
    world.step(NEUTRAL);
    if (world.crashCause) crashed = true;
  }
  check(!crashed, 'a frame contact under the engine must not end the ride');
  check(world.crashCause === null, 'the engine contact must not set a crash cause');
  done('engine contact: the ride does not end on a frame contact under the engine');
}

checkInputs();
checkRest();
checkDrop();
checkRoll();
checkTopSpeed();
checkAirLean();
checkAirReaction();
checkWheelie();
checkBrake();
checkTerrain();
checkHeadCrash();
checkEngineContact();
console.log('physics: all checks pass');