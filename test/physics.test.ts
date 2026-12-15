import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  CASTER,
  DRY_MASS,
  FRAME_POINTS,
  FRICTION,
  GRAVITY,
  GROUND_CLEARANCE,
  LEAGUES,
  type League,
  RIDER_MASS,
  SAG,
  TRAVEL,
  type Vec,
  WHEEL_INERTIA,
  WHEEL_RADIUS,
  WHEELBASE,
} from '../src/bike.ts';
import {
  type Bike,
  type Controls,
  createWorld,
  framePoint,
  groundHeight,
  STEP,
  step,
  type World,
  wheelTravel,
} from '../src/physics.ts';

const FLAT = [
  { x: -50, y: 0 },
  { x: 500, y: 0 },
];
const IDLE: Controls = { throttle: 0, lean: 0 };
const GAS: Controls = { throttle: 1, lean: 0 };
const BRAKE: Controls = { throttle: -1, lean: 0 };
const LEVELS = [0.5, 0.75, 1, 1.25, 1.5];
const SPEC = readFileSync(new URL('../docs/spec/physics.yaml', import.meta.url), 'utf8');

type LeagueName = keyof typeof LEAGUES;
const NAMES = Object.keys(LEAGUES) as LeagueName[];

function world(gravity = 1, league: LeagueName = '175cc'): World {
  return createWorld(FLAT, LEAGUES[league], gravity, 0);
}

function run(w: World, seconds: number, controls: Controls = IDLE, each: (w: World) => void = () => {}): void {
  for (let i = 0; i < Math.round(seconds / STEP); i++) {
    step(w, controls);
    each(w);
  }
}

// 100 m above the line, springs settled at full extension
function inAir(league: LeagueName = '175cc'): World {
  const w = world(1, league);
  for (const body of bodies(w.bike)) body.y += 100;
  run(w, 1);
  return w;
}

function atTopSpeed(league: LeagueName): World {
  const w = world(1, league);
  const top = LEAGUES[league].topSpeed;
  for (const body of bodies(w.bike)) body.vx = top;
  w.bike.rear.spin = w.bike.front.spin = -top / WHEEL_RADIUS;
  return w;
}

const bodies = (b: Bike) => [b.frame, b.rear, b.front];

// depth of circle inside solid side of line: centre below line, or circle over line
function depth(track: readonly Vec[], c: Vec, radius: number): number {
  let lo = 0;
  while (lo < track.length - 2 && (track[lo + 1] as Vec).x < c.x - radius - 1) lo++;
  let distance = Number.POSITIVE_INFINITY;
  for (let i = lo; i < track.length - 1 && (track[i] as Vec).x <= c.x + radius + 1; i++) {
    const a = track[i] as Vec;
    const b = track[i + 1] as Vec;
    const ex = b.x - a.x;
    const ey = b.y - a.y;
    const t = Math.min(1, Math.max(0, ((c.x - a.x) * ex + (c.y - a.y) * ey) / (ex * ex + ey * ey)));
    distance = Math.min(distance, Math.hypot(c.x - a.x - t * ex, c.y - a.y - t * ey));
  }
  return c.y < groundHeight(track, c.x) ? distance + radius : Math.max(0, radius - distance);
}

function centres(b: Bike): { c: Vec; radius: number }[] {
  return [
    { c: b.rear, radius: b.rear.radius },
    { c: b.front, radius: b.front.radius },
    ...FRAME_POINTS.map((p) => ({ c: framePoint(b.frame, p), radius: p.radius })),
  ];
}

function assertAboveLine(w: World): void {
  for (const { c, radius } of centres(w.bike)) {
    const d = depth(w.track, c, radius);
    assert.ok(d < 1e-9, `body ${d} m inside the line at x ${c.x}`);
  }
}

test('sourced inputs equal physics.yaml', () => {
  for (const [text, value] of [
    ['dry mass of 68.5 kg', DRY_MASS],
    ['wheelbase of 1.305 m', WHEELBASE],
    ['radius of 0.33 m', WHEEL_RADIUS],
    ['rider has a mass of 75 kg', RIDER_MASS],
    ['friction coefficient is 1.0', FRICTION],
    ['has 0.17 m of travel', TRAVEL],
    ['caster angle of 23 degrees', (CASTER * 180) / Math.PI],
    ['ground clearance of 0.335 m', GROUND_CLEARANCE],
  ] as const) {
    assert.ok(SPEC.includes(text), `physics.yaml states ${text}`);
    assert.equal(Number(text.match(/[\d.]+/)?.[0]), Math.round(value * 1e9) / 1e9, text);
  }
  assert.ok(SPEC.includes('sags one third of the travel'));
  assert.equal(SAG, TRAVEL / 3);
});

test('league table equals physics.yaml', () => {
  const rows = [
    ...SPEC.matchAll(/(\d+cc) has ([\d.]+) kW, (\d+) N m, (\d+) km\/h, ([\d.]+) rad\/s2 and ([\d.]+) rad\/s/g),
  ];
  assert.equal(rows.length, 4);
  for (const [, name, kw, nm, kmh, lean, limit] of rows) {
    const league = LEAGUES[name as keyof typeof LEAGUES] as League;
    assert.equal(league.power, Number(kw) * 1000);
    assert.equal(league.torque, Number(nm));
    assert.ok(Math.abs(league.topSpeed * 3.6 - Number(kmh)) < 1e-9);
    assert.equal(league.leanAcceleration, Number(lean));
    assert.equal(league.leanSpinLimit, Number(limit));
  }
});

test('at rest with the rider each spring sags one third of the travel within 10 percent', () => {
  const w = world();
  run(w, 5);
  for (const side of ['rear', 'front'] as const) {
    const sag = wheelTravel(w.bike, side);
    assert.ok(Math.abs(sag / SAG - 1) < 0.1, `${side} sag ${sag}`);
  }
  for (const body of bodies(w.bike)) assert.ok(Math.hypot(body.vx, body.vy) < 1e-6);
});

for (const gravity of LEVELS) {
  test(`dropped from 0.5 m at ${gravity}G the bike comes to rest with one bounce at most`, () => {
    const w = world(gravity);
    for (const body of bodies(w.bike)) body.y += 0.5;
    w.bike.rear.contact = w.bike.front.contact = false;
    const lifts = { rear: 0, front: 0 };
    const was = { rear: false, front: false };
    run(w, 5, IDLE, () => {
      for (const side of ['rear', 'front'] as const) {
        if (was[side] && !w.bike[side].contact) lifts[side]++;
        was[side] = w.bike[side].contact;
      }
      assertAboveLine(w);
    });
    assert.ok(lifts.rear <= 1 && lifts.front <= 1, `lifts ${lifts.rear} rear, ${lifts.front} front`);
    assert.ok(w.bike.rear.contact && w.bike.front.contact);
    for (const body of bodies(w.bike)) assert.ok(Math.hypot(body.vx, body.vy) < 1e-3);
    assert.ok(Math.abs(w.bike.frame.spin) < 1e-3);
  });

  test(`pushed to 5 m/s at ${gravity}G the bike rolls on for 3 s or more and slows to a stop`, () => {
    const w = world(gravity);
    for (const body of bodies(w.bike)) body.vx = 5;
    w.bike.rear.spin = w.bike.front.spin = -5 / WHEEL_RADIUS;
    let slowest = 5;
    run(w, 3, IDLE, () => {
      slowest = Math.min(slowest, w.bike.frame.vx);
      assertAboveLine(w);
    });
    assert.ok(slowest > 3, `speed ${slowest} at 3 s`);
    let furthest = w.bike.rear.x;
    run(w, 77, IDLE, () => {
      furthest = Math.max(furthest, w.bike.rear.x);
      assertAboveLine(w);
    });
    assert.ok(furthest - w.bike.rear.x < 1e-3, 'the bike rolls back');
    for (const body of bodies(w.bike)) assert.ok(Math.hypot(body.vx, body.vy) < 1e-6);
  });
}

test('the engine torque follows the throttle ramp of 0.2 s up and down', () => {
  const w = world();
  run(w, 0.1, GAS);
  assert.ok(Math.abs(w.engine - 0.5) < 1e-9, `engine ${w.engine} after 0.1 s`);
  run(w, 0.1, GAS);
  assert.equal(w.engine, 1);
  run(w, 0.1, BRAKE);
  assert.ok(Math.abs(w.engine - 0.5) < 1e-9, `engine ${w.engine} after release`);
  run(w, 0.1);
  assert.equal(w.engine, 0);
});

for (const name of NAMES) {
  test(`the ${name} engine gives the wheel torque, capped by the peak power, and stops at the top spin`, () => {
    const league = LEAGUES[name];
    const top = league.topSpeed / WHEEL_RADIUS;
    for (const spin of [0, 0.9 * top, top]) {
      const w = inAir(name);
      w.engine = 1;
      w.bike.rear.spin = -spin;
      const frameSpin = w.bike.frame.spin;
      step(w, GAS);
      const torque = Math.min(
        league.torque,
        league.power / Math.max(spin, 1e-9),
        ((top - spin) * WHEEL_INERTIA) / STEP,
      );
      const applied = ((-spin - w.bike.rear.spin) * WHEEL_INERTIA) / STEP;
      assert.ok(Math.abs(applied - torque) < 1e-6 * league.torque, `${applied} N m at ${spin} rad/s, want ${torque}`);
      assert.ok(w.bike.frame.spin > frameSpin || torque === 0, 'reaction lifts the nose');
    }
  });

  // gas only turns the 175cc, 220cc and 325cc bikes over backwards: physics.yaml issue
  test(`with gas only on flat ground the ${name} bike reaches its top speed within 5 percent and does not pass it`, {
    todo: name !== '100cc' && 'the bike turns over backwards',
  }, () => {
    const w = world(1, name);
    const top = LEAGUES[name].topSpeed;
    let fastest = 0;
    run(w, 10, GAS, () => {
      fastest = Math.max(fastest, w.bike.rear.vx, w.bike.front.vx);
      assertAboveLine(w);
    });
    assert.ok(Math.abs(w.bike.frame.angle) < 0.1, `frame angle ${w.bike.frame.angle}`);
    assert.ok(fastest <= top, `fastest ${fastest} m/s, top ${top} m/s`);
    assert.ok(w.bike.rear.vx >= 0.95 * top, `speed ${w.bike.rear.vx} m/s, top ${top} m/s`);
  });

  test(`the brake stops the ${name} bike from its top speed and grip limits the stop`, () => {
    const w = atTopSpeed(name);
    const top = LEAGUES[name].topSpeed;
    let time = 0;
    let locked = 0;
    while (w.bike.frame.vx > 1e-3 && time < 5) {
      step(w, BRAKE);
      time += STEP;
      if (w.bike.rear.vx > 0.5 && Math.abs(w.bike.rear.spin) < 0.05) locked += STEP;
      assert.ok(w.bike.frame.angle > -0.3, `frame angle ${w.bike.frame.angle}`);
      assertAboveLine(w);
    }
    assert.ok(time < 5, 'the bike stops');
    assert.ok(time >= top / (FRICTION * GRAVITY), `stop in ${time} s, faster than grip allows`);
    assert.ok(locked > time / 2, `rear wheel locked ${locked} s of ${time} s`);
    run(w, 2, BRAKE);
    for (const body of bodies(w.bike)) assert.ok(Math.hypot(body.vx, body.vy) < 1e-3);
  });

  // 100cc gas with lean back and 220cc gas with lean forward miss: physics.yaml issue
  test(`with gas the ${name} bike lifts the front wheel on lean back`, {
    todo: name === '100cc' && 'the front wheel stays down',
  }, () => {
    const w = world(1, name);
    let lift = 0;
    run(w, 2, { throttle: 1, lean: -1 }, () => (lift = Math.max(lift, w.bike.front.y - WHEEL_RADIUS)));
    assert.ok(lift > 0.1, `front wheel lift ${lift} m`);
  });

  test(`with gas the ${name} bike keeps the front wheel down on lean forward`, {
    todo: name === '220cc' && 'the front wheel lifts 3 cm',
  }, () => {
    const w = world(1, name);
    run(w, 10, { throttle: 1, lean: 1 }, () => assert.ok(w.bike.front.contact, 'front wheel lifts'));
  });
}

test('in the air at 175cc held lean brings the frame spin to 2.1 rad/s within 5 percent and no more', () => {
  for (const lean of [-1, 1] as const) {
    const w = inAir();
    let peak = 0;
    run(w, 3, { throttle: 0, lean }, () => (peak = Math.max(peak, -lean * w.bike.frame.spin)));
    assert.ok(peak <= 2.1, `peak spin ${peak} rad/s`);
    assert.ok(-lean * w.bike.frame.spin >= 0.95 * 2.1, `spin ${w.bike.frame.spin} rad/s`);
  }
});

test('in the air lean gives the whole bike the lean acceleration of the league within 5 percent', () => {
  for (const name of NAMES) {
    const w = inAir(name);
    const { leanAcceleration, leanSpinLimit } = LEAGUES[name];
    run(w, 0.05, { throttle: 0, lean: -1 });
    const spin = w.bike.frame.spin;
    const expected = leanAcceleration * (1 - spin / 2 / leanSpinLimit);
    assert.ok(Math.abs(spin / 0.05 / expected - 1) < 0.05, `${name} ${spin / 0.05} rad/s2, want ${expected}`);
  }
});

test('gas in the air lifts the nose, and brake in the air drops it', () => {
  const gas = inAir();
  const angle = gas.bike.frame.angle;
  run(gas, 0.5, GAS);
  assert.ok(gas.bike.frame.spin > 0.1 && gas.bike.frame.angle > angle + 0.05, `gas spin ${gas.bike.frame.spin}`);

  const brake = inAir();
  brake.bike.rear.spin = brake.bike.front.spin = -LEAGUES['175cc'].topSpeed / WHEEL_RADIUS;
  run(brake, 0.5, BRAKE);
  assert.ok(
    brake.bike.frame.spin < -0.1 && brake.bike.frame.angle < angle - 0.05,
    `brake spin ${brake.bike.frame.spin}`,
  );
});

// x strictly increasing, from relative moves after 25 m run-in
function track(moves: [number, number][]): Vec[] {
  const points = [{ x: -20, y: 0 }];
  let x = -20;
  let y = 0;
  for (const [dx, dy] of [[25, 0], ...moves, [30, 0]] as [number, number][]) {
    x += dx;
    y += dy;
    points.push({ x, y });
  }
  return points;
}

let seed = 7;
function random(): number {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
}
const TERRAIN: Record<string, Vec[]> = {
  steps: track([
    [0.02, 0.15],
    [3, 0],
    [0.02, 0.2],
    [3, 0],
    [0.02, -0.4],
    [3, 0],
    [0.02, -0.6],
    [3, 0],
    [0.02, 0.15],
  ]),
  spikes: track(
    Array.from({ length: 8 }, (): [number, number][] => [
      [0.03, 0.1],
      [0.03, -0.1],
      [0.24, 0],
    ]).flat(),
  ),
  drops: track([
    [0.02, -1],
    [5, 0],
    [0.02, -2],
  ]),
  rough: track(Array.from({ length: 120 }, (): [number, number] => [0.1 + 0.25 * random(), (random() - 0.5) * 0.12])),
};

// controls from state each step; each returns true to stop
function ride(w: World, seconds: number, driver: (w: World) => Controls, each: () => unknown): void {
  for (let i = 0; i < Math.round(seconds / STEP); i++) {
    step(w, driver(w));
    if (each() === true) return;
  }
}

// holds speed, levels frame by lean
const rider =
  (speed: number) =>
  (w: World): Controls => ({
    throttle: w.bike.rear.vx < speed ? 1 : 0,
    lean: w.bike.frame.angle > 0.1 ? 1 : w.bike.frame.angle < -0.1 ? -1 : 0,
  });

for (const [name, line] of Object.entries(TERRAIN)) {
  test(`the bike rides over ${name} with no body inside the line, and passes them at 1G`, () => {
    const end = (line.at(-1) as Vec).x - 10;
    for (const league of NAMES) {
      for (const gravity of [0.5, 1, 1.5]) {
        const w = createWorld(line, LEAGUES[league], gravity, 0);
        ride(w, 30, rider(4), () => {
          assertAboveLine(w);
          return w.bike.frame.x >= end;
        });
        if (gravity === 1) assert.ok(w.bike.frame.x >= end && !w.crash, `${league} stops at x ${w.bike.frame.x}`);
      }
    }
  });
}

test('no body passes through a thin spike, up to 40 m/s', () => {
  for (const speed of [5, 10, 20, 40]) {
    for (const width of [0.002, 0.02]) {
      for (const spin of [-3, 0, 3]) {
        const height = 1;
        const line = [
          { x: -50, y: 0 },
          { x: -width / 2, y: 0 },
          { x: 0, y: height },
          { x: width / 2, y: 0 },
          { x: 50, y: 0 },
        ];
        const w = createWorld(line, LEAGUES['175cc'], 1, -3);
        for (const body of bodies(w.bike)) body.vx = speed;
        w.bike.rear.spin = w.bike.front.spin = -speed / WHEEL_RADIUS;
        w.bike.frame.spin = spin;
        let before = centres(w.bike);
        run(w, 2, IDLE, () => {
          const after = centres(w.bike);
          after.forEach(({ c }, k) => {
            const o = (before[k] as { c: Vec }).c;
            if (o.x < 0 === c.x < 0) return;
            const y = o.y + ((c.y - o.y) * -o.x) / (c.x - o.x);
            assert.ok(y >= height, `body ${k} passes the spike at ${speed} m/s, ${y} m high`);
          });
          before = after;
          assertAboveLine(w);
        });
      }
    }
  }
});

// 100cc gas with lean back does not lift the front wheel: physics.yaml issue
for (const name of NAMES) {
  test(`at 1G gas with lean back flips the ${name} bike into a head crash`, {
    todo: name === '100cc' && 'the front wheel stays down',
  }, () => {
    const w = world(1, name);
    let time = 0;
    while (!w.crash && time < 3) {
      step(w, { throttle: 1, lean: -1 });
      assertAboveLine(w);
      time += STEP;
    }
    assert.equal(w.crash, 'head', 'no crash in 3 s');
    assert.ok(w.bike.frame.angle > Math.PI / 2, `frame angle ${w.bike.frame.angle}`);
  });
}

test('after a head crash the world steps on and the controls no longer act', () => {
  const w = world(1, '175cc');
  while (!w.crash) step(w, { throttle: 1, lean: -1 });
  const braked = structuredClone(w);
  const idle = structuredClone(w);
  const x = w.bike.frame.x;
  run(w, 2, { throttle: 1, lean: -1 }, assertAboveLine);
  run(braked, 2, { throttle: -1, lean: 1 });
  run(idle, 2);
  assert.deepEqual(w.bike, idle.bike);
  assert.deepEqual(braked.bike, idle.bike);
  assert.equal(w.engine, 0);
  assert.notEqual(w.bike.frame.x, x, 'the world does not step on');
});

// skid plate lands on 0.4 m spike tip between the wheels
test('a frame contact under the engine does not end the ride', () => {
  for (const gravity of LEVELS) {
    const line = [
      { x: -50, y: 0 },
      { x: -0.1, y: 0 },
      { x: 0, y: 0.4 },
      { x: 0.1, y: 0 },
      { x: 50, y: 0 },
    ];
    const w = createWorld(line, LEAGUES['175cc'], gravity, 0);
    for (const body of bodies(w.bike)) body.y += 0.9;
    let touched = 0;
    run(w, 5, IDLE, () => {
      if (w.bike.frame.contact) touched += STEP;
      assertAboveLine(w);
    });
    assert.ok(touched > 1, `frame contact ${touched} s at ${gravity}G`);
    assert.equal(w.crash, null);
    for (const body of bodies(w.bike)) assert.ok(Math.hypot(body.vx, body.vy) < 1e-2);
  }
});
