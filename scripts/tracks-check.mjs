// Headless check of the tracks-01 acceptances. Node runs the TypeScript sources directly.
import assert from 'node:assert/strict';
import { createWorld } from '../src/physics.ts';
import { createTrack, DIFFICULTY_CURVES, deriveFeatureTops, difficultyAt, FEATURE_KINDS } from '../src/tracks.ts';

const RAD = Math.PI / 180;
const TOPS = deriveFeatureTops();
const KINDS = Object.keys(FEATURE_KINDS);

// ---------------------------------------------------------------------------
// Course helpers. The bike spawns at x=0; the feature entry sits at fx ahead.

function flatCourse(fx, featurePoints, tailM = 30) {
  const pts = [
    { x: -20, y: 0 },
    { x: fx, y: 0 },
  ];
  let endY = 0;
  for (const p of featurePoints) {
    pts.push({ x: fx + p.x, y: endY + p.y });
    endY += p.y;
  }
  const last = pts[pts.length - 1];
  pts.push({ x: last.x + tailM, y: last.y });
  return pts;
}

// Builds feature points from segment specs [angleDeg, lenM]: x offsets from
// the entry and y changes per point, as flatCourse reads them.
function polyline(segs) {
  const out = [];
  let x = 0;
  let y = 0;
  let prevY = 0;
  for (const [a, l] of segs) {
    x += l * Math.cos(a * RAD);
    y += l * Math.sin(a * RAD);
    out.push({ x, y: y - prevY });
    prevY = y;
  }
  return out;
}

// The rider: gas always; in the air, lean holds the frame within its spin band.
function rider(bike) {
  const airborne = !bike.rear.onGround && !bike.front.onGround;
  if (!airborne) return { throttle: 1, lean: 0 };
  const omega = bike.frame.omega;
  if (omega < -0.5) return { throttle: 1, lean: -1 };
  if (omega > 2.2) return { throttle: 1, lean: 1 };
  return { throttle: 1, lean: 0 };
}

// Rides one course. Pass means: no crash, no stall, and the frame clears the tail.
function ride(line, gravityLevel, maxSeconds = 22) {
  const world = createWorld({ line, league: '100cc', gravityLevel });
  const goal = line[line.length - 1].x - 4;
  const steps = Math.round(maxSeconds / world.stepSeconds);
  let bestX = -Infinity;
  let bestStep = 0;
  for (let i = 0; i < steps; i++) {
    world.step(rider(world.getBike()));
    const x = world.getBike().frame.x;
    if (world.getCrashCause()) return { pass: false, why: `crash:${world.getCrashCause()} at x=${x.toFixed(1)}` };
    if (x > bestX + 0.25) {
      bestX = x;
      bestStep = i;
    }
    if (i - bestStep > Math.round(4 / world.stepSeconds)) return { pass: false, why: `stalled at x=${x.toFixed(1)}` };
    if (x > goal) return { pass: true, why: `cleared in ${((i + 1) * world.stepSeconds).toFixed(1)} s` };
  }
  return { pass: false, why: `timeout at x=${bestX.toFixed(1)}, goal ${goal.toFixed(1)}` };
}

// ---------------------------------------------------------------------------
// Acceptance 1: two tracks from one seed and one difficulty give the same points.

{
  for (const difficulty of ['easy', 'medium', 'hard']) {
    for (const seed of [1, 7, 42, 1234]) {
      const a = createTrack(seed, difficulty);
      a.ensure(400);
      const b = createTrack(seed, difficulty);
      b.ensure(400);
      assert.deepEqual(a.points(), b.points(), `seed ${seed} ${difficulty} diverged`);
      // Incremental growth matches one bulk growth.
      const c = createTrack(seed, difficulty);
      c.ensure(50);
      c.ensure(120);
      c.ensure(400);
      assert.deepEqual(c.points(), a.points(), `seed ${seed} ${difficulty} grew differently`);
      const d = createTrack(seed + 100000, difficulty);
      d.ensure(400);
      assert.notDeepEqual(d.points(), a.points(), `seeds ${seed} and ${seed + 100000} collided`);
    }
  }
  // Points lie on the millimetre grid, as the rounding design states.
  const g = createTrack(9, 'hard');
  g.ensure(500);
  for (const p of g.points()) {
    assert.ok(Math.abs(p.x * 1000 - Math.round(p.x * 1000)) < 1e-6, `x ${p.x} off the grid`);
    assert.ok(Math.abs(p.y * 1000 - Math.round(p.y * 1000)) < 1e-6, `y ${p.y} off the grid`);
  }
  console.log('PASS 1: one seed and one difficulty give the same points, on the millimetre grid');
}

// ---------------------------------------------------------------------------
// Acceptance 2: angular line, harder with distance, Hard larger earlier than Easy.

{
  // Curve order: Easy stays below Medium at every distance; Hard starts above
  // Medium and reaches its top sooner than both.
  const easy = DIFFICULTY_CURVES.easy;
  const medium = DIFFICULTY_CURVES.medium;
  const hard = DIFFICULTY_CURVES.hard;
  assert.ok(hard.start > medium.start, 'Hard does not start above Medium');
  assert.ok(hard.reachM < medium.reachM && hard.reachM < easy.reachM, 'Hard does not reach its top sooner');
  for (let x = 0; x <= 2000; x += 25) {
    const de = difficultyAt(easy, x);
    const dm = difficultyAt(medium, x);
    const dh = difficultyAt(hard, x);
    assert.ok(de < dm && dm < dh, `Easy does not stay below Medium at x=${x}`);
    assert.ok(dh <= 1 && dm <= 1 && de <= 1, `difficulty passes its top at x=${x}`);
  }

  // Structural scans over many seeds and difficulties.
  const steepest = 76 * RAD;
  for (const difficulty of ['easy', 'medium', 'hard']) {
    for (let seed = 1; seed <= 8; seed++) {
      const g = createTrack(seed, difficulty);
      g.ensure(0);
      const cover = g.points();
      assert.ok(cover[cover.length - 1].x >= 60, 'the line does not grow past the spawn lookahead');
      g.ensure(500);
      const pts = g.points();
      assert.ok(pts[0].x < 0 && pts[0].y === 0, 'the line does not start flat behind the spawn');
      for (let i = 1; i < pts.length; i++) {
        const dx = pts[i].x - pts[i - 1].x;
        const dy = pts[i].y - pts[i - 1].y;
        assert.ok(dx > 0, `x does not increase at index ${i}`);
        assert.ok(dx >= 0.004, `segment shorter than the grid at index ${i}`);
        assert.ok(Math.abs(Math.atan2(dy, dx)) <= steepest, `slope over the limit at index ${i}`);
      }
      // Flat run-in: the line stays at y=0 from the start to the first feature.
      let firstChange = -1;
      for (let i = 1; i < pts.length; i++) {
        if (pts[i].y !== 0) {
          firstChange = i;
          break;
        }
      }
      assert.ok(firstChange > 0 && pts[firstChange].x > 10, 'the run-in is not flat ahead of the spawn');
    }
  }

  // Feature severity sums the squared vertical move per hundred metres. The
  // square weighs big features over chatter, and the millimetre grid keeps the
  // sum exact.
  function featureSeverity(pts, fromX, toX) {
    let sum = 0;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1];
      const b = pts[i];
      if (b.x < fromX) continue;
      if (a.x > toX) break;
      const move = b.y - a.y;
      sum += move * move;
    }
    const span = Math.min(toX, pts[pts.length - 1].x) - fromX;
    return sum / (span / 100);
  }
  for (const difficulty of ['easy', 'medium', 'hard']) {
    let early = 0;
    let late = 0;
    for (let seed = 1; seed <= 8; seed++) {
      const g = createTrack(seed, difficulty);
      g.ensure(600);
      const pts = g.points();
      early += featureSeverity(pts, 14, 54);
      late += featureSeverity(pts, 240, 340);
    }
    assert.ok(
      late >= 1.15 * early,
      `${difficulty} does not grow harder with distance: ${early.toFixed(2)} vs ${late.toFixed(2)}`,
    );
  }

  // Hard gives larger features earlier than Easy at the same seed.
  for (let seed = 1; seed <= 8; seed++) {
    const ge = createTrack(seed, 'easy');
    ge.ensure(300);
    const gh = createTrack(seed, 'hard');
    gh.ensure(300);
    const re = featureSeverity(ge.points(), 16, 120);
    const rh = featureSeverity(gh.points(), 16, 120);
    assert.ok(rh > re, `seed ${seed}: Hard is not larger than Easy early (${rh.toFixed(2)} vs ${re.toFixed(2)})`);
  }
  console.log('PASS 2: the line is angular, grows harder with distance, and Hard leads Easy early');
}

// ---------------------------------------------------------------------------
// Acceptance 3: each feature kind passes alone on 100cc at 0.5G and at 1.5G.
// Courses carry one maximal instance of each kind, at the range tops.

const deg = (rad) => rad / RAD;

// Rough ground: steepest teeth at the shortest and longest waves.
function roughCorner(waveM, teeth = 9) {
  const slope = TOPS.roughAngleRad / RAD;
  const rise = Math.min(0.16, (waveM / 2) * Math.tan(slope * RAD));
  const up = Math.atan2(rise, waveM / 2) / RAD;
  const segs = [];
  for (let i = 0; i < teeth; i++) {
    segs.push([up, Math.hypot(waveM / 2, rise)]);
    segs.push([-up, Math.hypot(waveM / 2, rise)]);
  }
  return polyline(segs);
}

function climbCorner() {
  const a = Math.floor(deg(TOPS.climbAngleRad) * 10) / 10;
  return polyline([
    [a, 2.8],
    [a, 2.8],
    [a, 2.8],
  ]);
}

function descentCorner() {
  const a = -Math.floor(deg(TOPS.descentAngleRad) * 10) / 10;
  return polyline([
    [a, 2.8],
    [a, 2.8],
    [a, 2.8],
  ]);
}

function stepUpCorner(double) {
  const h = TOPS.stepUpM;
  const face = 55;
  const segs = [
    [face, h / Math.sin(face * RAD)],
    [0, 0.8],
  ];
  if (double) segs.push([face, (h * 0.6) / Math.sin(face * RAD)], [0, 0.6]);
  return polyline(segs);
}

function stepDownCorner() {
  const h = TOPS.stepDownM;
  return polyline([
    [0, 0.6],
    [-62, h / Math.sin(62 * RAD)],
  ]);
}

// Pit: the deepest instance, with the steepest near wall beside either bound
// of the far-wall range, on the shortest floor.
function pitCorners() {
  const d = TOPS.pitM;
  return [26, 28].map((upDeg) =>
    polyline([
      [-40, d / Math.sin(40 * RAD)],
      [0, 0.8],
      [upDeg, d / Math.sin(upDeg * RAD)],
    ]),
  );
}

// Ramp: the steepest up face of the tops, with the down face at either bound
// of the range the builder allows beside it.
function rampCorners() {
  const a = Math.floor(deg(TOPS.rampAngleRad) * 10) / 10;
  const len = TOPS.rampLengthM;
  const rise = len * Math.sin(a * RAD);
  const downTop = Math.min(Math.floor(deg(TOPS.descentAngleRad) * 10) / 10, a + 6);
  const downLo = Math.max(10, a - 6);
  return [downTop, downLo].map((downDeg) =>
    polyline([
      [a, len],
      [-downDeg, rise / Math.sin(downDeg * RAD)],
      [0, 0.9],
    ]),
  );
}

// Drop: the tallest instance, with the steepest face beside either bound of
// the landing range, on the shortest landing.
function dropCorners() {
  const h = TOPS.dropM;
  return [
    [74, -6, 4.0],
    [62, 0, 5.5],
  ].map(([faceDeg, landDeg, landLen]) =>
    polyline([
      [0, 1.0],
      [-faceDeg, h / Math.sin(faceDeg * RAD)],
      [landDeg, landLen],
    ]),
  );
}

function spikeCorner(count = 4) {
  const h = TOPS.spikeM;
  const w = 0.32;
  const share = 0.4;
  const segs = [[0, 0.2]];
  for (let i = 0; i < count; i++) {
    segs.push([Math.atan2(h, w * share) / RAD, Math.hypot(w * share, h)]);
    segs.push([Math.atan2(-h, w * (1 - share)) / RAD, Math.hypot(w * (1 - share), h)]);
    if (i < count - 1) segs.push([0, 0.3]);
  }
  return polyline(segs);
}

const INSTANCE_BUILDERS = {
  rough: () => [roughCorner(0.45), roughCorner(0.95)],
  climb: () => [climbCorner()],
  descent: () => [descentCorner()],
  'step-up': () => [stepUpCorner(false), stepUpCorner(true)],
  'step-down': () => [stepDownCorner()],
  pit: () => pitCorners(),
  ramp: () => rampCorners(),
  drop: () => dropCorners(),
  'spike-row': () => [spikeCorner(4), spikeCorner(2)],
};

for (const kind of KINDS) {
  const instances = INSTANCE_BUILDERS[kind]();
  for (const gravityLevel of [0.5, 1.5]) {
    for (const fx of [2, 32]) {
      instances.forEach((feature, n) => {
        const line = flatCourse(fx, feature);
        const result = ride(line, gravityLevel);
        assert.ok(result.pass, `${kind} #${n} at ${gravityLevel}G, entry ${fx}: ${result.why}`);
      });
    }
  }
  console.log(`PASS 3: ${kind} passes alone on 100cc at 0.5G and 1.5G`);
}

// Integration smoke: physics accepts a generated line and stays finite over a ride.
{
  const g = createTrack(2024, 'hard');
  g.ensure(300);
  const world = createWorld({ line: g.points(), league: '175cc' });
  const steps = Math.round(6 / world.stepSeconds);
  for (let i = 0; i < steps; i++) {
    world.step({ throttle: 1, lean: 0 });
    const bike = world.getBike();
    for (const v of [bike.frame.x, bike.frame.y, bike.frame.vx, bike.rear.x, bike.front.y]) {
      assert.ok(Number.isFinite(v), 'the ride went non-finite on a generated line');
    }
  }
  console.log('PASS: physics rides a generated hard line with finite state');
}

console.log('All tracks-01 acceptances pass.');
