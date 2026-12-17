// Headless acceptance checks for tracks-01. Run: node scripts/tracks-check.mjs
import assert from 'node:assert/strict';
import { FIXED_STEP, World } from '../src/physics.ts';
import { LEAGUES } from '../src/physics-inputs.ts';
import { difficultyAt, FEATURE_KINDS, maxFeature, TrackGenerator } from '../src/tracks.ts';

const SEEDS = [1, 42, 12345];

// Ground height of the line, as the physics layer reads it.
function groundHeight(track, x) {
  const first = track[0];
  const last = track[track.length - 1];
  if (!first || !last) return 0;
  if (x <= first.x) return first.y;
  if (x >= last.x) return last.y;
  let lo = 0;
  let hi = track.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    const p = track[mid];
    if (!p) break;
    if (p.x <= x) lo = mid;
    else hi = mid;
  }
  const a = track[lo];
  const b = track[lo + 1];
  if (!a || !b) return first.y;
  return a.y + ((x - a.x) / (b.x - a.x)) * (b.y - a.y);
}

// Max absolute segment slope of segments whose midpoint lies in [fromX, toX].
function slopeStats(pts, fromX, toX) {
  let max = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    if (!a || !b) continue;
    const mid = (a.x + b.x) / 2;
    if (mid < fromX || mid > toX) continue;
    const slope = Math.abs((b.y - a.y) / (b.x - a.x));
    if (slope > max) max = slope;
  }
  return max;
}

// Acceptance 1: two tracks from one seed and one difficulty setting give the
// same points, and the points are whole millimetres with x strictly increasing.
function checkDeterminism() {
  for (const difficulty of ['easy', 'medium', 'hard']) {
    const a = new TrackGenerator(42, difficulty);
    a.ensureAhead(500);
    const b = new TrackGenerator(42, difficulty);
    b.ensureAhead(500);
    const pa = a.points();
    assert.deepEqual(pa, b.points(), `seed 42 on ${difficulty} gave two tracks`);
    assert.ok(pa.length > 100, `the ${difficulty} track is too short`);
    for (let i = 0; i < pa.length; i++) {
      const p = pa[i];
      assert.ok(p && Math.abs(p.x * 1000 - Math.round(p.x * 1000)) < 1e-6, `x of point ${i} is not whole mm`);
      assert.ok(p && Math.abs(p.y * 1000 - Math.round(p.y * 1000)) < 1e-6, `y of point ${i} is not whole mm`);
      if (i > 0) {
        const prev = pa[i - 1];
        assert.ok(prev && p.x > prev.x, `x does not increase at point ${i}`);
      }
    }
  }
  // A different seed or a different difficulty gives a different track.
  const base = new TrackGenerator(42, 'medium');
  base.ensureAhead(200);
  const otherSeed = new TrackGenerator(43, 'medium');
  otherSeed.ensureAhead(200);
  assert.notDeepEqual(base.points(), otherSeed.points(), 'two seeds gave one track');
  const otherDiff = new TrackGenerator(42, 'hard');
  otherDiff.ensureAhead(200);
  assert.notDeepEqual(base.points(), otherDiff.points(), 'two difficulties gave one track');
}

// The line is angular: corners at the feature changes, uneven segment
// lengths, and no run of many equal small segments. The flat run-in is not a
// feature, so the stats read the feature region only.
function checkAngular() {
  const gen = new TrackGenerator(7, 'medium');
  gen.ensureAhead(300);
  const pts = gen.points();
  const lengths = [];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    if (!a || !b) continue;
    if ((a.x + b.x) / 2 < 30) continue;
    lengths.push(Math.round((b.x - a.x) * 1000));
  }
  // No run of four equal segments, within one millimetre. Random lengths
  // may sit close by chance; a uniform mesh of many equal segments fails.
  for (let i = 0; i + 3 < lengths.length; i++) {
    const l0 = lengths[i];
    const l1 = lengths[i + 1];
    const l2 = lengths[i + 2];
    const l3 = lengths[i + 3];
    const run =
      l0 !== undefined &&
      l1 !== undefined &&
      l2 !== undefined &&
      l3 !== undefined &&
      Math.abs(l0 - l1) <= 1 &&
      Math.abs(l1 - l2) <= 1 &&
      Math.abs(l2 - l3) <= 1;
    assert.ok(!run, `a run of four equal segments starts at ${i}`);
  }
  // Uneven lengths: a wide spread around the mean.
  const mean = lengths.reduce((s, l) => s + l, 0) / lengths.length;
  let varSum = 0;
  for (const l of lengths) varSum += (l - mean) ** 2;
  const sd = Math.sqrt(varSum / lengths.length);
  assert.ok(sd > 20, `segment lengths are too even, sd ${sd.toFixed(1)} mm`);
  assert.ok(mean >= 120, `segments are too small, mean ${mean.toFixed(1)} mm`);
  // Corners: sudden changes of slope, and at least one steep face.
  let corners = 0;
  let regionVertices = 0;
  let maxTurn = 0;
  for (let i = 1; i + 1 < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    const c = pts[i + 1];
    if (!a || !b || !c) continue;
    if ((a.x + c.x) / 2 < 30) continue;
    regionVertices++;
    const dx1 = b.x - a.x;
    const dy1 = b.y - a.y;
    const dx2 = c.x - b.x;
    const dy2 = c.y - b.y;
    const turn = Math.atan2(Math.abs(dx1 * dy2 - dy1 * dx2), dx1 * dx2 + dy1 * dy2);
    if (turn > maxTurn) maxTurn = turn;
    if (turn >= (10 * Math.PI) / 180) corners++;
  }
  assert.ok(regionVertices > 0, 'the feature region is empty');
  assert.ok(corners / regionVertices >= 0.1, `too few corners: ${corners} of ${regionVertices}`);
  assert.ok(maxTurn >= Math.PI / 4, `no sudden slope change, max turn ${((maxTurn * 180) / Math.PI).toFixed(1)} deg`);
}

// Acceptance 2: the track grows harder with distance, and hard gives larger
// features earlier than easy.
function checkGrowth() {
  // Easy stays below Medium. Hard starts above Medium and gets to its top sooner.
  for (let x = 0; x <= 500; x += 1) {
    assert.ok(difficultyAt('easy', x) < difficultyAt('medium', x), `easy meets medium at ${x} m`);
    assert.ok(difficultyAt('medium', x) < difficultyAt('hard', x), `medium meets hard at ${x} m`);
  }
  assert.ok(difficultyAt('hard', 0) > difficultyAt('medium', 0), 'hard does not start above medium');
  // The top of a curve is where the rise ends and the top level keeps.
  const topX = (difficulty) => {
    for (let x = 0; x <= 1000; x += 1) {
      if (difficultyAt(difficulty, x) >= difficultyAt(difficulty, x + 1)) return x;
    }
    return -1;
  };
  const hardTop = topX('hard');
  const mediumTop = topX('medium');
  assert.ok(hardTop >= 0 && mediumTop >= 0 && hardTop < mediumTop, 'hard does not reach its top sooner');
  // Hard gives larger features earlier than easy, at each seed.
  for (const seed of SEEDS) {
    const easy = new TrackGenerator(seed, 'easy');
    easy.ensureAhead(100);
    const hard = new TrackGenerator(seed, 'hard');
    hard.ensureAhead(100);
    const eMax = slopeStats(easy.points(), 30, 100);
    const hMax = slopeStats(hard.points(), 30, 100);
    assert.ok(hMax > eMax, `seed ${seed}: hard ${hMax.toFixed(2)} is not above easy ${eMax.toFixed(2)} in 100 m`);
  }
  // The track grows harder with distance, at each difficulty and seed.
  for (const difficulty of ['easy', 'medium', 'hard']) {
    for (const seed of SEEDS) {
      const gen = new TrackGenerator(seed, difficulty);
      gen.ensureAhead(400);
      const pts = gen.points();
      const early = slopeStats(pts, 30, 130);
      const late = slopeStats(pts, 300, 400);
      assert.ok(
        late > early,
        `${difficulty} seed ${seed}: late ${late.toFixed(2)} is not above early ${early.toFixed(2)}`,
      );
    }
  }
  // No generated segment is steeper than the largest feature of its kind, so
  // the passability check below covers every draw of the generator.
  let maxFace = 0;
  for (const kind of FEATURE_KINDS) {
    const pts = maxFeature(kind);
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1];
      const b = pts[i];
      if (!a || !b) continue;
      const slope = Math.abs((b.y - a.y) / (b.x - a.x));
      if (slope > maxFace) maxFace = slope;
    }
  }
  for (const seed of SEEDS) {
    const gen = new TrackGenerator(seed, 'hard');
    gen.ensureAhead(400);
    const pts = gen.points();
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1];
      const b = pts[i];
      if (!a || !b) continue;
      const slope = Math.abs((b.y - a.y) / (b.x - a.x));
      assert.ok(
        slope <= maxFace + 1e-9,
        `seed ${seed}: a segment slope ${slope.toFixed(2)} is above the largest feature ${maxFace.toFixed(2)}`,
      );
    }
  }
}

// Acceptance 3: each feature kind is passable alone on 100cc at 0.5G and at
// 1.5G. The range tops claim each pair, so the check rides every league and
// gravity pair. The bike starts at rest on the run-in and holds the gas.
function checkPassable() {
  const gas = { throttle: 1, lean: 0 };
  const leagues = Object.keys(LEAGUES);
  const gravities = [0.5, 0.75, 1, 1.25, 1.5];
  for (const kind of FEATURE_KINDS) {
    const feature = maxFeature(kind);
    const end = feature[feature.length - 1];
    assert.ok(end, `the largest ${kind} feature is empty`);
    const track = [];
    for (let x = -30; x <= 0; x += 1) track.push({ x, y: 0 });
    track.push(...feature);
    for (let x = end.x + 1; x <= end.x + 120; x += 1) track.push({ x, y: end.y });
    for (const league of leagues) {
      for (const gravityLevel of gravities) {
        const world = new World(track, { league, gravityLevel });
        world.placeAtRest(-25);
        let worstWheel = -Infinity;
        let worstFrame = -Infinity;
        const steps = Math.round(15 / FIXED_STEP);
        for (let i = 0; i < steps; i++) {
          world.step(gas);
          assert.equal(world.crash, null, `${kind} at ${league} ${gravityLevel}G crashed`);
          const bike = world.bike;
          for (const w of [bike.front, bike.rear]) {
            const depth = groundHeight(track, w.pos.x) - w.pos.y;
            if (depth > worstWheel) worstWheel = depth;
          }
          const cos = Math.cos(bike.angle);
          const sin = Math.sin(bike.angle);
          for (const p of bike.framePoints) {
            const rx = p.local.x * cos - p.local.y * sin;
            const ry = p.local.x * sin + p.local.y * cos;
            const depth = groundHeight(track, bike.pos.x + rx) - (bike.pos.y + ry);
            if (depth > worstFrame) worstFrame = depth;
          }
        }
        assert.ok(worstWheel <= 0.03, `${kind}: the wheel centre sank ${worstWheel.toFixed(3)} m inside the line`);
        assert.ok(worstFrame <= 0.05, `${kind}: a frame point sank ${worstFrame.toFixed(3)} m inside the line`);
        assert.ok(
          world.bike.pos.x > end.x + 5,
          `${kind} at ${league} ${gravityLevel}G stopped at ${world.bike.pos.x.toFixed(1)}, the feature ends ${end.x.toFixed(1)}`,
        );
      }
    }
  }
}

checkDeterminism();
checkAngular();
checkGrowth();
checkPassable();
console.log('tracks-01 checks passed');
