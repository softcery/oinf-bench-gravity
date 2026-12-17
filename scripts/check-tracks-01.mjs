// Headless acceptance checks for task tracks-01. Runs the tracks layer in Node, no DOM.
// Usage: node scripts/check-tracks-01.mjs
import { LEAGUES } from '../src/bike-inputs.ts';
import { createWorld, STEP_DT } from '../src/physics.ts';
import {
  buildFeature,
  createTrackGenerator,
  DIFFICULTY_CURVES,
  FEATURE_KINDS,
  mulberry32,
  RUN_IN_M,
  rangeTopOf,
} from '../src/tracks.ts';

const results = [];

function record(name, ok, detail) {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name} — ${detail}`);
}

const SEEDS = [1, 42, 777, 20260214, 9, 123];

// ---- Acceptance 1: one seed and one difficulty give the same points ----
{
  let same = true;
  let differs = true;
  const firsts = [];
  for (const seed of SEEDS) {
    for (const difficulty of ['easy', 'medium', 'hard']) {
      const a = createTrackGenerator({ seed, difficulty });
      const b = createTrackGenerator({ seed, difficulty });
      a.ensureAhead(300);
      b.ensureAhead(300);
      if (a.points.length !== b.points.length) same = false;
      else {
        for (let i = 0; i < a.points.length; i++) {
          const pa = a.points[i];
          const pb = b.points[i];
          if (!pa || !pb || pa.x !== pb.x || pa.y !== pb.y) same = false;
        }
      }
      firsts.push(a.points.map((p) => `${p.x},${p.y}`).join(';'));
    }
  }
  for (let i = 0; i < firsts.length; i++) {
    for (let j = i + 1; j < firsts.length; j++) {
      if (firsts[i] === firsts[j]) differs = false;
    }
  }
  record(
    'one seed and one difficulty give the same points',
    same && differs,
    `${SEEDS.length * 3} generator pairs match, distinct tracks differ`,
  );
}

// ---- Track shape: x strictly increases, points whole millimetres ----
{
  let mono = true;
  let mmOk = true;
  const g = createTrackGenerator({ seed: 42, difficulty: 'medium' });
  g.ensureAhead(600);
  const pts = g.points;
  for (let i = 1; i < pts.length; i++) {
    const p = pts[i - 1];
    const q = pts[i];
    if (!p || !q) continue;
    if (!(q.x > p.x)) mono = false;
    for (const v of [q.x, q.y]) {
      if (Math.abs(v * 1000 - Math.round(v * 1000)) > 1e-6) mmOk = false;
    }
  }
  record('the line keeps x increasing and whole millimetres', mono && mmOk, `${pts.length} points over 600 m`);
}

// ---- Integration with physics: world grows with the generator ----
{
  const g = createTrackGenerator({ seed: 7, difficulty: 'easy' });
  g.ensureAhead(60);
  const world = createWorld({ league: LEAGUES['100cc'], gravityLevel: 1, track: [...g.points] });
  let fed = g.points.length;
  const startFed = fed;
  let ok = true;
  try {
    for (let i = 0; i < Math.round(8 / STEP_DT); i++) {
      world.step({ throttle: 1, lean: 0 });
      if (i % 48 === 0) {
        g.ensureAhead(world.bike.frame.pos.x + 80);
        world.addTrackPoints(g.points.slice(fed));
        fed = g.points.length;
      }
    }
  } catch (err) {
    ok = false;
    console.log(String(err));
  }
  const grew = fed > startFed;
  record(
    'the world takes track ahead of the bike',
    ok && grew,
    `fed ${fed - startFed} new points without error, bike at x ${world.bike.frame.pos.x.toFixed(1)} m`,
  );
}

// ---- Acceptance 2a: the track is angular ----
{
  const g = createTrackGenerator({ seed: 42, difficulty: 'medium' });
  g.ensureAhead(600);
  const pts = g.points;
  const slope = (i) => {
    const p = pts[i - 1];
    const q = pts[i];
    if (!p || !q) return 0;
    return Math.atan2(q.y - p.y, q.x - p.x);
  };
  let turns = 0;
  let nodes = 0;
  for (let i = 2; i < pts.length; i++) {
    if ((pts[i]?.x ?? 0) < RUN_IN_M + 5) continue;
    nodes++;
    if (Math.abs(slope(i) - slope(i - 1)) >= 0.05) turns++;
  }
  const frac = nodes ? turns / nodes : 0;
  record(
    'the track is angular with sudden slope changes',
    frac >= 0.6,
    `${(frac * 100).toFixed(0)}% of nodes past the run-in turn by 3 degrees or more`,
  );
}

// Window helpers for the growth checks.
function maxRise(pts, a, b) {
  let m = 0;
  for (let i = 1; i < pts.length; i++) {
    const p = pts[i - 1];
    const q = pts[i];
    if (!p || !q) continue;
    const mid = (p.x + q.x) / 2;
    if (mid >= a && mid < b) m = Math.max(m, Math.abs(q.y - p.y));
  }
  return m;
}

function sumAbsDy(pts, a, b) {
  let sy = 0;
  let sx = 0;
  for (let i = 1; i < pts.length; i++) {
    const p = pts[i - 1];
    const q = pts[i];
    if (!p || !q) continue;
    const mid = (p.x + q.x) / 2;
    if (mid >= a && mid < b) {
      sy += Math.abs(q.y - p.y);
      sx += q.x - p.x;
    }
  }
  return sx ? sy / sx : 0;
}

// ---- Acceptance 2b: it grows harder with distance, on every curve ----
{
  const fails = [];
  for (const seed of SEEDS) {
    for (const difficulty of ['easy', 'medium', 'hard']) {
      const curve = DIFFICULTY_CURVES[difficulty];
      const g = createTrackGenerator({ seed, difficulty });
      g.ensureAhead(RUN_IN_M + curve.distanceToTopM + 200);
      const early = maxRise(g.points, RUN_IN_M, RUN_IN_M + 0.35 * curve.distanceToTopM);
      const late = maxRise(g.points, RUN_IN_M + curve.distanceToTopM, RUN_IN_M + curve.distanceToTopM + 150);
      if (!(late > early)) fails.push(`${difficulty}@${seed}: ${early.toFixed(2)} -> ${late.toFixed(2)}`);
    }
  }
  record(
    'the track grows harder with distance',
    fails.length === 0,
    fails.length ? fails.join(', ') : `${SEEDS.length * 3} curves show larger features after the rise`,
  );
}

// ---- Acceptance 2c: Hard gives larger features earlier than Easy ----
{
  const fails = [];
  for (const seed of SEEDS) {
    const ge = createTrackGenerator({ seed, difficulty: 'easy' });
    ge.ensureAhead(160);
    const gh = createTrackGenerator({ seed, difficulty: 'hard' });
    gh.ensureAhead(160);
    const easyMetric = sumAbsDy(ge.points, RUN_IN_M, 160);
    const hardMetric = sumAbsDy(gh.points, RUN_IN_M, 160);
    if (!(hardMetric > easyMetric)) fails.push(`${seed}: ${easyMetric.toFixed(3)} vs ${hardMetric.toFixed(3)}`);
  }
  record(
    'Hard gives larger features earlier than Easy',
    fails.length === 0,
    fails.length ? fails.join(', ') : `Hard leads Easy on all ${SEEDS.length} seeds over the first metres`,
  );
}

// ---- Acceptance 3: each feature kind passes alone on 100cc at 0.5G and 1.5G ----
// The rider arrives at cruise speed and holds the nose down, as the range-top
// probes do. Size is the largest size the generator can draw at top difficulty.
function rideAlone(kind, s, gravityLevel) {
  const track = [];
  for (let x = -30; x < 12; x += 1) track.push({ x, y: 0 });
  track.push({ x: 12, y: 0 });
  const feature = buildFeature(kind, s, 12, 0, mulberry32(975311));
  track.push(...feature);
  const tail = feature[feature.length - 1];
  const endX = tail?.x ?? 12;
  const endY = tail?.y ?? 0;
  for (let x = Math.ceil(endX) + 1; x < endX + 35; x += 1) track.push({ x, y: endY });
  const world = createWorld({ league: LEAGUES['100cc'], gravityLevel, track });
  const v0 = 0.6 * LEAGUES['100cc'].topSpeedMs;
  const bike = world.bike;
  bike.frame.vel.x = v0;
  bike.front.vel.x = v0;
  bike.rear.vel.x = v0;
  bike.front.spinRate = -v0 / bike.front.radius;
  bike.rear.spinRate = -v0 / bike.rear.radius;
  for (let i = 0; i < Math.round(14 / STEP_DT); i++) {
    const angle = bike.frame.angle;
    const controls =
      angle > 0.9 ? { throttle: -1, lean: 0 } : angle > 0.45 ? { throttle: 0, lean: 0 } : { throttle: 1, lean: 0 };
    world.step(controls);
    if (world.crashed) return { ok: false, why: `crash at t ${world.time.toFixed(2)} s` };
    if (bike.front.pos.x > endX + 6) return { ok: true, why: `clear at t ${world.time.toFixed(2)} s` };
  }
  return { ok: false, why: 'timeout' };
}

{
  const fails = [];
  const sizes = [];
  for (const kind of FEATURE_KINDS) {
    const top = rangeTopOf(kind.name);
    // Largest drawn size: level 1 and the top draw, factor (0.3+0.6) x (0.7+0.3).
    const s = top * 0.9;
    sizes.push(`${kind.name}=${s.toFixed(2)}`);
    for (const g of [0.5, 1.5]) {
      const ride = rideAlone(kind.name, s, g);
      if (!ride.ok) fails.push(`${kind.name}@${g}G: ${ride.why}`);
    }
  }
  record(
    'each feature kind passes alone on 100cc at 0.5G and 1.5G',
    fails.length === 0,
    fails.length ? fails.join(', ') : `sizes ${sizes.join(' ')}`,
  );
}

const failed = results.filter((r) => !r.ok);
console.log(`${results.length - failed.length}/${results.length} checks pass`);
process.exit(failed.length ? 1 : 0);
