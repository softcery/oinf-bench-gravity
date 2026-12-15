import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  CASTER,
  DRY_MASS,
  FRICTION,
  LEAGUES,
  type League,
  RIDER_MASS,
  SAG,
  TRAVEL,
  WHEEL_RADIUS,
  WHEELBASE,
} from '../src/bike.ts';
import {
  type Bike,
  type Controls,
  createWorld,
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
const LEVELS = [0.5, 0.75, 1, 1.25, 1.5];
const SPEC = readFileSync(new URL('../docs/spec/physics.yaml', import.meta.url), 'utf8');

function world(gravity = 1): World {
  return createWorld(FLAT, LEAGUES['175cc'], gravity, 0);
}

function run(w: World, seconds: number, each: (w: World) => void = () => {}): void {
  for (let i = 0; i < Math.round(seconds / STEP); i++) {
    step(w, IDLE);
    each(w);
  }
}

const bodies = (b: Bike) => [b.frame, b.rear, b.front];

function assertAboveLine(w: World): void {
  for (const wheel of [w.bike.rear, w.bike.front]) {
    assert.ok(wheel.y - wheel.radius >= groundHeight(w.track, wheel.x) - 1e-9, 'wheel inside the line');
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
    run(w, 5, () => {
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
    run(w, 3, () => {
      slowest = Math.min(slowest, w.bike.frame.vx);
      assertAboveLine(w);
    });
    assert.ok(slowest > 3, `speed ${slowest} at 3 s`);
    let furthest = w.bike.rear.x;
    run(w, 77, () => {
      furthest = Math.max(furthest, w.bike.rear.x);
      assertAboveLine(w);
    });
    assert.ok(furthest - w.bike.rear.x < 1e-3, 'the bike rolls back');
    for (const body of bodies(w.bike)) assert.ok(Math.hypot(body.vx, body.vy) < 1e-6);
  });
}
