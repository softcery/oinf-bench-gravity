import assert from 'node:assert';
import { createWorld, insideDepthM, stepWorld } from '../src/physics.ts';
import { FIXED_STEP_S, LEAGUES, TYRE_FRICTION, WHEEL_RADIUS_M } from '../src/physics-inputs.ts';
import { createTrack, deriveLimits, singleFeatureLine } from '../src/tracks.ts';

const KINDS = ['rough', 'climb', 'descent', 'stepUp', 'stepDown', 'pit', 'ramp', 'drop', 'spikeRow'];
const PASS_SEEDS = [11, 22, 33];
// Float noise only; a body one step inside the line fails the check.
const INSIDE_TOL_M = 0.001;
// Seconds without progress that count as stuck.
const STALL_S = 8;

let failed = 0;

function check(name, fn) {
  try {
    fn();
    console.log(`ok ${name}`);
    return true;
  } catch (err) {
    failed += 1;
    console.log(`FAIL ${name}: ${err.message}`);
    return false;
  }
}

function track(seed, setting, xM) {
  const t = createTrack(seed, setting);
  t.extendTo(xM);
  return t.points;
}

function slopes(points) {
  const out = [];
  for (let i = 0; i + 1 < points.length; i += 1) {
    const a = points[i];
    const b = points[i + 1];
    out.push((b.y - a.y) / (b.x - a.x));
  }
  return out;
}

// Mean slope change at the joints of a distance window.
function intensity(points, x0, half = 25) {
  const s = slopes(points);
  let sum = 0;
  let count = 0;
  for (let i = 0; i + 1 < points.length; i += 1) {
    const joint = points[i + 1];
    if (joint.x < x0 - half || joint.x > x0 + half) continue;
    sum += Math.abs(s[i + 1] - s[i]);
    count += 1;
  }
  assert.ok(count >= 10, `window at ${x0} holds ${count} joints`);
  return sum / count;
}

// Rides one feature alone with gas only, and returns the outcome.
// The rider leans back in the air while the nose sits below level, as a player does;
// gas alone cannot level an uncommanded nose drop, because the engine cuts above top spin.
function controlsFor(world) {
  const frame = world.bike.frame;
  const airborne = !world.bike.front.onGround && !world.bike.rear.onGround;
  return { throttle: 1, lean: airborne && frame.angle < -0.08 ? -1 : 0 };
}

function rideFeature(kind, seed, gravityLevel) {
  const { points, endX } = singleFeatureLine(kind, 1, seed);
  const world = createWorld(points, LEAGUES['100cc'], gravityLevel);
  let deepest = 0;
  let progressX = world.bike.frame.x;
  let progressStep = 0;
  const steps = Math.round(40 / FIXED_STEP_S);
  for (let i = 0; i < steps; i += 1) {
    stepWorld(world, controlsFor(world));
    deepest = Math.max(deepest, insideDepthM(world));
    const x = world.bike.frame.x;
    if (x > progressX + 0.05) {
      progressX = x;
      progressStep = i;
    }
    if (world.crashCause !== null) return { ok: false, why: `head crash at x=${x.toFixed(1)} m` };
    if (deepest > INSIDE_TOL_M) return { ok: false, why: `body inside by ${(deepest * 1000).toFixed(1)} mm` };
    if (x > endX + 5) return { ok: true };
    if ((i - progressStep) * FIXED_STEP_S > STALL_S) return { ok: false, why: `stuck at x=${x.toFixed(1)} m` };
  }
  return { ok: false, why: `time out at x=${world.bike.frame.x.toFixed(1)} m` };
}

check('range tops stay positive and within the physical limits', () => {
  const limits = deriveLimits();
  for (const [key, value] of Object.entries(limits)) {
    assert.ok(Number.isFinite(value) && value > 0, `${key} = ${value}`);
  }
  assert.ok(limits.climbRatio < TYRE_FRICTION, 'climb ratio reaches the friction slope');
  assert.ok(limits.descentRatio < TYRE_FRICTION, 'descent ratio reaches the friction slope');
  assert.ok(limits.stepUpM <= 0.7 * WHEEL_RADIUS_M, 'step up reaches the wheel radius');
  assert.ok(limits.spikeM <= 0.55 * WHEEL_RADIUS_M, 'spike reaches the wheel radius');
  assert.ok(limits.dropM > limits.stepDownM, 'drop does not run deeper than a step down');
  assert.ok(limits.pitWidthM > 0.5, `pit width top ${limits.pitWidthM}`);
  assert.ok(limits.rampM > 0.2, `ramp top ${limits.rampM}`);
});

check('one seed and one setting give the same points', () => {
  const one = track(42, 'medium', 1200);
  const two = track(42, 'medium', 1200);
  assert.deepStrictEqual(two, one);
  // The points do not depend on how often the line extends.
  const stepped = createTrack(42, 'medium');
  for (let x = 37; x <= 1200; x += 37) stepped.extendTo(x);
  stepped.extendTo(1200);
  assert.deepStrictEqual(stepped.points, one);
});

check('another seed or another setting gives another track', () => {
  const base = track(42, 'medium', 600);
  assert.notDeepStrictEqual(track(43, 'medium', 600), base);
  assert.notDeepStrictEqual(track(42, 'easy', 600), base);
  assert.notDeepStrictEqual(track(42, 'hard', 600), base);
});

check('the line keeps x strictly increasing on whole millimetres', () => {
  for (const seed of [7, 0, 3]) {
    for (const setting of ['easy', 'medium', 'hard']) {
      const points = track(seed, setting, 1200);
      assert.ok(points.length > 100, `${setting} holds ${points.length} points`);
      for (let i = 0; i < points.length; i += 1) {
        const p = points[i];
        if (i > 0) assert.ok(p.x > points[i - 1].x, `${setting}: x not increasing at ${i}`);
        for (const value of [p.x, p.y]) {
          assert.ok(
            Math.abs(value * 1000 - Math.round(value * 1000)) < 1e-6,
            `${setting}: point off the millimetre grid`,
          );
        }
      }
      // The track starts with a flat run-in.
      for (const p of points) {
        if (p.x <= 25) assert.equal(p.y, 0, `${setting}: run-in not flat at x=${p.x}`);
      }
    }
  }
});

check('the track is angular, with uneven segments and sudden slope changes', () => {
  const points = track(7, 'hard', 1500);
  const s = slopes(points);
  // Segment lengths compare as whole millimetres, since metre floats round unevenly.
  const mm = (value) => Math.round(value * 1000);
  const dxAt = (i) => mm(points[i + 1].x) - mm(points[i].x);
  let bigChanges = 0;
  for (let i = 0; i < s.length; i += 1) {
    // No two segments of one slope in a row.
    if (i + 1 < s.length) {
      const cross =
        (points[i + 1].x - points[i].x) * (points[i + 2].y - points[i + 1].y) -
        (points[i + 1].y - points[i].y) * (points[i + 2].x - points[i + 1].x);
      assert.ok(cross !== 0, `collinear segments at x=${points[i + 1].x}`);
      if (Math.abs(s[i + 1] - s[i]) >= 0.05) bigChanges += 1;
    }
    // No three segments of one length in a row.
    if (i + 2 < s.length) {
      const dx0 = dxAt(i);
      const dx1 = dxAt(i + 1);
      const dx2 = dxAt(i + 2);
      assert.ok(!(dx0 === dx1 && dx1 === dx2), `three equal segments at x=${points[i + 1].x}`);
    }
  }
  assert.ok(bigChanges / s.length >= 0.2, `only ${(bigChanges / s.length).toFixed(2)} sudden slope changes`);
});

check('the track grows harder with distance on every setting', () => {
  for (const setting of ['easy', 'medium', 'hard']) {
    const points = track(5, setting, 900);
    const near = intensity(points, 60);
    const far = intensity(points, 600);
    assert.ok(far > near, `${setting}: intensity ${far.toFixed(3)} not over ${near.toFixed(3)}`);
  }
});

check('hard gives larger features earlier than easy', () => {
  const easy = intensity(track(5, 'easy', 900), 80);
  const hard = intensity(track(5, 'hard', 900), 80);
  assert.ok(hard > easy, `hard ${hard.toFixed(3)} not over easy ${easy.toFixed(3)} at 80 m`);
});

for (const kind of KINDS) {
  for (const level of [0.5, 1.5]) {
    check(`${kind} passes alone on 100cc at ${level}G`, () => {
      for (const seed of PASS_SEEDS) {
        const outcome = rideFeature(kind, seed, level);
        assert.ok(outcome.ok, `seed ${seed}: ${outcome.why}`);
      }
    });
  }
}

if (failed > 0) {
  console.log(`${failed} checks failed`);
  process.exit(1);
}
console.log('all tracks checks pass');
