// Headless checks for the tracks-01 acceptances. Node runs the TypeScript sources directly.
import assert from 'node:assert/strict';
import { Track } from '../src/physics.ts';
import { difficultyAt, EndlessTrack, FEATURE_KINDS, LOOKAHEAD_M, RANGE_TOPS_MM, RUN_IN_M } from '../src/tracks.ts';
import { soloRide } from './solo-ride.mjs';

let passed = 0;
function check(name, fn) {
  fn();
  passed++;
  console.log(`ok ${name}`);
}

const SEED = 20261217;

function grown(seed, setting, toM) {
  const track = new Track();
  const gen = new EndlessTrack(seed, setting, track);
  for (let x = 0; x <= toM; x += 25) gen.extend(x);
  return { track, gen };
}

// Acceptance 1: two tracks from one seed and setting give the same points.
check('same seed and setting give the same points', () => {
  const a = grown(SEED, 'medium', 400);
  const b = grown(SEED, 'medium', 400);
  assert.deepEqual(a.track.points, b.track.points);
  const c = grown(SEED + 1, 'medium', 400);
  assert.notDeepEqual(a.track.points, c.track.points, 'a different seed gives a different track');
});

// Acceptance 1 supports: the line keeps x strictly increasing and every point sits on
// whole millimetres, and the run-in stays flat.
check('line grows in whole millimetres with x strictly increasing', () => {
  const { track, gen } = grown(SEED, 'hard', 500);
  const pts = track.points;
  assert.ok(pts.length > 100, 'enough points generated');
  for (let i = 1; i < pts.length; i++) {
    assert.ok(pts[i].x > pts[i - 1].x, `x increases at point ${i}`);
    for (const v of [pts[i].x, pts[i].y]) {
      const mm = v * 1000;
      assert.ok(Math.abs(mm - Math.round(mm)) < 1e-6, `point ${i} sits on whole mm`);
    }
  }
  for (const p of pts) {
    if (p.x <= RUN_IN_M) assert.equal(p.y, 0, 'the run-in stays flat');
  }
  gen.extend(500);
  assert.ok(pts.at(-1).x >= 500 + LOOKAHEAD_M - 1e-9, 'generation reaches past x plus the lookahead');
});

// Acceptance 2 first clause: the line is angular, with a sudden slope change at most corners.
check('track is angular with abrupt corners', () => {
  const { track } = grown(SEED, 'medium', 250);
  const pts = track.points;
  const slopes = [];
  for (let i = 1; i < pts.length; i++) slopes.push((pts[i].y - pts[i - 1].y) / (pts[i].x - pts[i - 1].x));
  let corners = 0;
  for (let i = 1; i < slopes.length; i++) {
    if (Math.abs(slopes[i] - slopes[i - 1]) > 0.03) corners++;
  }
  const per100 = (corners / (pts.at(-1).x / 100)) | 0;
  assert.ok(per100 >= 20, `${per100} abrupt corners per 100 m`);
});

// Acceptance 2 second clause: difficulty rises with distance and the settings order.
check('difficulty rises with distance and settings stay ordered', () => {
  for (const setting of ['easy', 'medium', 'hard']) {
    let prev = -Infinity;
    for (let x = 0; x <= 1000; x += 10) {
      const d = difficultyAt(setting, x);
      assert.ok(d >= prev, `${setting} never falls at ${x}`);
      prev = d;
    }
  }
  for (let x = 0; x <= 1000; x += 25) {
    assert.ok(difficultyAt('easy', x) < difficultyAt('medium', x), `easy below medium at ${x}`);
    assert.ok(difficultyAt('medium', x) < difficultyAt('hard', x), `medium below hard at ${x}`);
  }
});

// Acceptance 2 third clause: Hard gives larger features earlier than Easy. The high kinds
// stay out of Easy for good; Hard places them near the start, at larger sizes.
check('hard gives larger features earlier than easy', () => {
  const highKinds = new Set(['pit', 'drop', 'ramp', 'spikes']);
  const easy = grown(SEED, 'easy', 800);
  for (const f of easy.gen.placedFeatures()) {
    assert.ok(!highKinds.has(f.kind), `easy never places ${f.kind}`);
  }
  const hard = grown(SEED, 'hard', 400);
  const early = hard.gen.placedFeatures().filter((f) => f.xM <= 150);
  assert.ok(
    early.some((f) => highKinds.has(f.kind)),
    'hard places a high kind inside 150 m',
  );
  const mean = (feats) => feats.reduce((s, f) => s + f.sizeMm, 0) / feats.length;
  const easyEarly = easy.gen.placedFeatures().filter((f) => f.xM <= 150);
  assert.ok(mean(early) > mean(easyEarly), 'hard features run larger than easy ones early');
  // No kind twice in a row, on any setting.
  for (const g of [easy, hard, grown(SEED, 'medium', 400)]) {
    const feats = g.gen.placedFeatures();
    for (let i = 1; i < feats.length; i++) {
      assert.notEqual(feats[i].kind, feats[i - 1].kind, 'no kind twice in a row');
    }
  }
});

// Acceptance 2 support: inside one setting, every kind grows with distance. Size follows
// difficulty, and difficulty never falls, so sizes of one kind never fall along x.
check('sizes of each kind grow with distance', () => {
  for (const setting of ['easy', 'medium', 'hard']) {
    const { gen } = grown(SEED, setting, 800);
    const byKind = new Map();
    for (const f of gen.placedFeatures()) {
      const list = byKind.get(f.kind) ?? [];
      list.push(f);
      byKind.set(f.kind, list);
    }
    for (const [kind, feats] of byKind) {
      if (feats.length < 3) continue;
      const sorted = [...feats].sort((a, b) => a.xM - b.xM);
      for (let i = 1; i < sorted.length; i++) {
        assert.ok(sorted[i].sizeMm >= sorted[i - 1].sizeMm, `${setting} ${kind} size falls at ${sorted[i].xM}`);
      }
    }
  }
});

// Acceptance 3: each feature kind is passable alone on 100cc at 0.5G and at 1.5G,
// at the full range top size.
check('every kind passes alone at its range top on 100cc, 0.5G and 1.5G', () => {
  for (const kind of FEATURE_KINDS) {
    const top = RANGE_TOPS_MM[kind];
    for (const g of [0.5, 1.5]) {
      const r = soloRide(kind, top, 'cc100', g);
      assert.ok(r.passed, `${kind} at ${top} mm fails on 100cc @ ${g}G: ${r.why}`);
    }
  }
});

console.log(`\n${passed} checks passed`);
