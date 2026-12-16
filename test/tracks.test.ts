import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LEAGUES, type Vec } from '../src/bike.ts';
import { createWorld, STEP, step } from '../src/physics.ts';
import {
  createTrack,
  extendTrack,
  FEATURES,
  type Kind,
  localDifficulty,
  nextRandom,
  SEED,
  SHAPES,
  START_X,
  type Track,
  WARM_UP,
} from '../src/tracks.ts';
import { mean, REFERENCE, type Stats, stats } from './reference.ts';
import { assertAboveLine, type LeagueName, passes, rider, window } from './ride.ts';

const SETTINGS = [0, 0.3, 0.6, 1];

function track(difficulty: number, length: number, seed = SEED): Track {
  const t = createTrack(seed, difficulty);
  extendTrack(t, length);
  return t;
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

test('two tracks from one seed and one difficulty give the same points, also when the line grows in steps', () => {
  for (const difficulty of SETTINGS) {
    const whole = track(difficulty, 3000);
    const piecewise = createTrack(SEED, difficulty);
    for (let x = 0; x < 3000; x += 37) extendTrack(piecewise, x);
    extendTrack(piecewise, 3000);
    assert.deepEqual(piecewise.points, whole.points);
    assert.deepEqual(track(difficulty, 3000).points, whole.points);
    assert.notDeepEqual(track(difficulty, 3000, SEED + 1).points.slice(0, 200), whole.points.slice(0, 200));
  }
  assert.notDeepEqual(track(0.3, 500).points, track(0.31, 500).points);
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
  const [a, b] = track(1, 100).points as [Vec, Vec];
  assert.ok(a.x <= START_X - 10 && b.x >= START_X + 5 && a.y === 0 && b.y === 0);
});

test('the local difficulty rises from half the setting to the setting, and calm stretches take up to one quarter', () => {
  for (const difficulty of SETTINGS) {
    const t = createTrack(SEED, difficulty);
    for (let x = 0; x < 3000; x += 0.5) {
      const d = localDifficulty(t, x);
      const warm = 0.5 + (0.5 * Math.min(x, WARM_UP)) / WARM_UP;
      assert.ok(d <= difficulty * warm + 1e-12 && d >= 0.75 * difficulty * warm - 1e-12, `${d} at ${x} m`);
    }
  }
  const mean = (difficulty: number, from: number): number => {
    let sum = 0;
    for (let x = from; x < from + 200; x++) sum += localDifficulty({ difficulty, seed: SEED }, x);
    return sum / 200;
  };
  assert.ok(mean(1, 600) > mean(1, 0) * 1.5);
});

// 25 m stretches past the warm-up, eight seeds
function generated(difficulty: number): Stats[] {
  return Array.from({ length: 8 }, (_, i) => {
    const { points } = track(difficulty, 700, i + 1);
    return stats(points, 320 + 40 * i, 345 + 40 * i);
  });
}

const ALL = Object.values(REFERENCE).flatMap((levels) => levels.map((l) => l.stats));

test('the line has the point density and segment lengths of the reference levels at each difficulty', () => {
  const range = (key: keyof Stats): [number, number] => [
    Math.min(...ALL.map((s) => s[key])),
    Math.max(...ALL.map((s) => s[key])),
  ];
  for (const difficulty of SETTINGS) {
    const m = mean(generated(difficulty));
    for (const key of ['density', 'median'] as const) {
      const [lo, hi] = range(key);
      assert.ok(m[key] >= lo && m[key] <= hi, `${difficulty}: ${key} ${m[key]} outside ${lo}..${hi}`);
    }
  }
});

test('relief, faces, steep share and turn rise with the difficulty, and the top reaches the easy reference levels', () => {
  const easy = mean(REFERENCE.easy.map((l) => l.stats));
  const means = SETTINGS.map((d) => mean(generated(d)));
  for (const key of ['relief', 'faces', 'steep', 'turn'] as const) {
    for (let i = 1; i < means.length; i++) {
      assert.ok((means[i] as Stats)[key] > (means[i - 1] as Stats)[key], `${key} at ${SETTINGS[i]}`);
    }
  }
  const top = means.at(-1) as Stats;
  assert.ok(top.faces >= easy.faces && top.turn >= easy.turn, `faces ${top.faces}, turn ${top.turn}`);
  assert.ok(top.relief >= 0.6 * easy.relief && top.steep >= 0.6 * easy.steep, `relief ${top.relief}`);
});

test('each feature kind comes up, and only where the local difficulty allows it', () => {
  for (const difficulty of [0.5, 1]) {
    const seen = new Set<Kind>();
    const t = createTrack(SEED, difficulty);
    let last: Kind | null = null;
    while (t.x < 3000 * 1000) {
      const x = t.x / 1000;
      extendTrack(t, x + 0.001);
      if (t.last !== last && t.last) {
        const minimum = FEATURES.find((f) => f.kind === t.last)?.minimum ?? 1;
        assert.ok(minimum <= localDifficulty(t, x), `${t.last} at ${x} m`);
        seen.add(t.last);
        last = t.last;
      }
    }
    assert.equal(seen.size, FEATURES.length, `${difficulty} gives ${[...seen]}`);
  }
});

test('the shape table grows each value from the low end to the high end', () => {
  for (const key of Object.keys(SHAPES.low) as (keyof typeof SHAPES.low)[]) {
    const [low, high] = [SHAPES.low[key], SHAPES.high[key]];
    assert.ok(key === 'gap' ? high < low : high > low, `${key} ${low} to ${high}`);
  }
});

test('on generated tracks no body ends a step inside the line', () => {
  for (const difficulty of [0.3, 1]) {
    for (const [league, gravity] of [
      ['100cc', 1.5],
      ['325cc', 0.5],
    ] as const) {
      const t = track(difficulty, 200);
      const w = createWorld(t.points, LEAGUES[league], gravity, 0);
      const drive = rider(5);
      for (let i = 0; i < 30 / STEP && !w.crash; i++) {
        step(w, drive(w));
        extendTrack(t, w.bike.front.x + 50);
        assertAboveLine(w);
      }
    }
  }
});

// tracks.rationale: skilled rider passes opening difficulty with opening league, top with top league
const RIDES: readonly (readonly [number, LeagueName, number, number])[] = [
  [0.3, '100cc', 1, 1],
  [0.3, '100cc', 1, 2],
  [1, '325cc', 1, 1],
  [1, '325cc', 1, 2],
];

for (const [difficulty, league, gravity, seed] of RIDES) {
  test(`the skilled rider passes 25 m at difficulty ${difficulty} with ${league} at ${gravity}G, seed ${seed}`, () => {
    const x = 330 + 40 * seed;
    const points = window(track(difficulty, x + 60, seed).points, x);
    const p = passes(points, x - 2, x + 25, league, gravity);
    assert.ok(p.pass, `stops at ${p.far} m`);
  });
}
