import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LEAGUES, type Vec } from '../src/bike.ts';
import { type Controls, createWorld, STEP, step, type World } from '../src/physics.ts';
import {
  builder,
  buildFeature,
  CURVES,
  createTrack,
  type Difficulty,
  type Draw,
  difficultyAt,
  extendTrack,
  FEATURES,
  GRAVITY_LEVELS,
  type Kind,
  nextRandom,
  SEED,
  TOPS,
  type Tops,
  type Track,
} from '../src/tracks.ts';

interface Segment {
  // mm
  length: number;
  angle: number;
}

const SETTINGS: Difficulty[] = ['Easy', 'Medium', 'Hard'];
const LEAGUE_NAMES = Object.keys(LEAGUES) as (keyof typeof LEAGUES)[];

function track(difficulty: Difficulty, length: number, seed = SEED): Track {
  const t = createTrack(seed, difficulty);
  extendTrack(t, length);
  return t;
}

// one join and one feature per call
function features(difficulty: Difficulty, length: number, seed = SEED): { kind: Kind; x: number }[] {
  const t = createTrack(seed, difficulty);
  const list: { kind: Kind; x: number }[] = [];
  while (t.x < length * 1000) {
    const x = t.x / 1000;
    extendTrack(t, x + 0.001);
    list.push({ kind: t.last as Kind, x });
  }
  return list;
}

// reference mulberry32, Tommy Ettinger
function mulberry32(a: number): () => number {
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test('the random numbers equal mulberry32 as integers', () => {
  for (const seed of [0, 1, SEED, -5, 0x7fffffff]) {
    const reference = mulberry32(seed);
    const state = { state: seed };
    for (let i = 0; i < 1000; i++) assert.equal(nextRandom(state), reference() * 4294967296);
  }
});

test('two tracks from one seed and one difficulty setting give the same points', () => {
  for (const difficulty of SETTINGS) {
    const whole = track(difficulty, 3000);
    const piecewise = createTrack(SEED, difficulty);
    for (let x = 0; x < 3000; x += 37) extendTrack(piecewise, x);
    extendTrack(piecewise, 3000);
    assert.deepEqual(piecewise.points, whole.points);
    assert.deepEqual(track(difficulty, 3000).points, whole.points);
    assert.notDeepEqual(track(difficulty, 3000, SEED + 1).points.slice(0, 200), whole.points.slice(0, 200));
  }
  assert.notDeepEqual(track('Easy', 500).points, track('Hard', 500).points);
});

test('each point is in whole millimetres and x strictly increases', () => {
  for (const difficulty of SETTINGS) {
    const { points } = track(difficulty, 3000);
    for (const [i, p] of points.entries()) {
      assert.equal(Math.round(p.x * 1000) / 1000, p.x);
      assert.equal(Math.round(p.y * 1000) / 1000, p.y);
      if (i > 0) assert.ok(p.x > (points[i - 1] as Vec).x, `x ${p.x} at point ${i}`);
    }
  }
});

test('the track starts with a flat run-in past the start point', () => {
  const [a, b] = track('Hard', 100).points as [Vec, Vec];
  assert.ok(a.x <= -10 && b.x >= 10 && a.y === 0 && b.y === 0);
});

test('the track is angular: segments of uneven length with sudden changes of slope', () => {
  for (const difficulty of SETTINGS) {
    const { points } = track(difficulty, 3000);
    const segments = points.slice(1).map((b, i) => {
      const a = points[i] as Vec;
      return { length: Math.round(Math.hypot(b.x - a.x, b.y - a.y) * 1000), angle: Math.atan2(b.y - a.y, b.x - a.x) };
    });
    let corners = 0;
    for (let i = 1; i < segments.length; i++) {
      const [a, b] = [segments[i - 1], segments[i]] as [Segment, Segment];
      if (Math.abs(b.angle - a.angle) > 0.01) corners++;
      const c = segments[i + 1];
      assert.ok(!c || a.length !== b.length || b.length !== c.length, `equal segments at point ${i}`);
    }
    assert.ok(corners / (segments.length - 1) > 0.99, `${difficulty}: ${corners} corners of ${segments.length - 1}`);
  }
});

test('the difficulty rises from the start level to the top level and keeps it', () => {
  for (const difficulty of SETTINGS) {
    const { start, top, reach } = CURVES[difficulty];
    assert.equal(difficultyAt(difficulty, 0), start);
    assert.equal(difficultyAt(difficulty, reach), top);
    assert.equal(difficultyAt(difficulty, 10 * reach), top);
    for (let x = 0; x < reach; x += 10) assert.ok(difficultyAt(difficulty, x + 10) > difficultyAt(difficulty, x));
  }
  for (let x = 0; x <= 5000; x += 10) {
    assert.ok(difficultyAt('Easy', x) < difficultyAt('Medium', x), `Easy below Medium at ${x} m`);
    assert.ok(difficultyAt('Hard', x) > difficultyAt('Medium', x), `Hard above Medium at ${x} m`);
  }
  assert.ok(CURVES.Hard.reach < CURVES.Medium.reach && CURVES.Medium.reach <= CURVES.Easy.reach);
  assert.equal(CURVES.Hard.top, 1);
});

// sum of height changes per metre, mean of 8 seeds
function relief(difficulty: Difficulty, from: number, to: number): number {
  let sum = 0;
  for (let seed = 1; seed <= 8; seed++) {
    const { points } = track(difficulty, to, seed);
    for (let i = 1; i < points.length; i++) {
      const [a, b] = [points[i - 1], points[i]] as [Vec, Vec];
      if (a.x >= from && b.x <= to) sum += Math.abs(b.y - a.y);
    }
  }
  return sum / 8 / (to - from);
}

test('the track grows harder with distance, and Hard gives larger features earlier than Easy', () => {
  const early = Object.fromEntries(SETTINGS.map((d) => [d, relief(d, 0, 300)]));
  for (const difficulty of SETTINGS) {
    const late = relief(difficulty, 1500, 2000);
    assert.ok(late > 1.5 * (early[difficulty] as number), `${difficulty}: ${early[difficulty]} early, ${late} late`);
  }
  assert.ok((early.Hard as number) > 1.3 * (early.Easy as number), `Hard ${early.Hard}, Easy ${early.Easy}`);
  assert.ok((early.Medium as number) > (early.Easy as number));
});

test('the generator picks only the kinds that the difficulty allows, never one kind twice in a row', () => {
  for (const difficulty of SETTINGS) {
    const list = features(difficulty, 5000);
    const seen = new Set<Kind>();
    for (const [i, { kind, x }] of list.entries()) {
      const minimum = FEATURES.find((f) => f.kind === kind)?.minimum ?? 1;
      assert.ok(minimum <= difficultyAt(difficulty, x), `${kind} at ${x} m`);
      if (i > 0) assert.notEqual(kind, list[i - 1]?.kind);
      seen.add(kind);
    }
    assert.equal(seen.size, FEATURES.length, `${difficulty} gives ${[...seen]}`);
  }
});

// skilled rider: holds speed, levels frame to ground under wheels in contact, brakes out of a wheelie
function segmentAngle(points: readonly Vec[], x: number): number {
  let i = 0;
  while (i < points.length - 2 && (points[i + 1] as Vec).x <= x) i++;
  const [a, b] = [points[i], points[i + 1]] as [Vec, Vec];
  return Math.max(-0.7, Math.min(0.7, Math.atan2(b.y - a.y, b.x - a.x)));
}

const rider =
  (speed: number) =>
  (w: World): Controls => {
    const { rear, front, frame } = w.bike;
    const ground = rear.contact ? rear : front.contact ? front : frame;
    const tilt = rear.contact && front.contact ? 0 : frame.angle - segmentAngle(w.track, ground.x);
    return {
      throttle: tilt > 0.5 ? -1 : rear.vx < speed && tilt < 0.2 ? 1 : 0,
      lean: tilt > 0.1 ? 1 : tilt < -0.1 ? -1 : 0,
    };
  };

// run-in, one feature at difficulty 1, flat run-out
function course(kind: Kind, draw: Draw, tops: Readonly<Tops> = TOPS): { points: Vec[]; end: number } {
  const t = createTrack(SEED, 'Hard');
  const b = builder(t, draw);
  b.to(5000, 0);
  buildFeature(t, kind, 1, draw, tops);
  const end = t.x / 1000;
  b.to(40000, 0);
  return { points: t.points, end };
}

function passes(points: Vec[], end: number, league: keyof typeof LEAGUES, gravity: number, speed: number): boolean {
  const w = createWorld(points, LEAGUES[league], gravity, 0);
  const drive = rider(speed);
  for (let i = 0; i < 40 / STEP && !w.crash; i++) {
    step(w, drive(w));
    if (w.bike.frame.x > end + 8) return true;
  }
  return false;
}

// top of each range, then seeded draws
const DRAWS: Draw[] = [
  (_lo, hi) => hi,
  ...[1, 2].map((seed): Draw => {
    const state = { state: seed };
    return (lo, hi) => lo + Math.floor((nextRandom(state) * (hi - lo + 1)) / 2 ** 32);
  }),
];

for (const { kind } of FEATURES) {
  test(`${kind} at its range tops is passable alone with each league and gravity`, () => {
    for (const [k, draw] of DRAWS.entries()) {
      const { points, end } = course(kind, draw);
      for (const league of LEAGUE_NAMES) {
        for (const gravity of GRAVITY_LEVELS) {
          const ok = [5, 7, 3].some((speed) => passes(points, end, league, gravity, speed));
          assert.ok(ok, `${kind} draw ${k} stops ${league} at ${gravity}G`);
        }
      }
    }
  });
}

test('the range tops are whole millimetres and whole per mille grades', () => {
  for (const [name, value] of Object.entries(TOPS)) assert.ok(Number.isInteger(value) && value > 0, `${name} ${value}`);
});

// 100cc and 175cc share the lowest top speed
test('the step top comes from the slowest league at 1.5G: one and a half times the top stops it there only', () => {
  const top = (_lo: number, hi: number): number => hi;
  const high = course('stepUp', top, { ...TOPS, step: Math.round(1.5 * TOPS.step) });
  const ridden = (league: keyof typeof LEAGUES, gravity: number): boolean =>
    [5, 7, 3].some((speed) => passes(high.points, high.end, league, gravity, speed));
  assert.ok(!ridden('100cc', 1.5), '100cc passes at 1.5G');
  assert.ok(!ridden('175cc', 1.5), '175cc passes at 1.5G');
  for (const league of LEAGUE_NAMES) assert.ok(ridden(league, 0.5), `${league} stops at 0.5G`);
});
