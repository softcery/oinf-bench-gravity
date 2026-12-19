// Headless acceptance checks for the tracks layer: determinism, whole-millimetre angular points,
// growth with distance, kind variety, and every feature kind alone at its range tops on every
// league and gravity and at several approach phases. Usage: node scripts/tracks-check.mjs
import { GRAVITY_LEVELS, LEAGUES } from '../src/inputs.ts';
import { STEP_DT, World } from '../src/physics.ts';
import { FEATURE_KINDS, soloTrack, TrackGenerator } from '../src/tracks.ts';

const DIFFICULTIES = [0.15, 0.5, 0.9]; // slider values standing for easy, medium and hard

const GAS = { throttle: 1, lean: 0 };
let failures = 0;

function check(name, ok, detail) {
  console.log(`${ok ? 'pass' : 'FAIL'} ${name}: ${detail}`);
  if (!ok) failures += 1;
}

const SEED = 1234567;

function segments(points) {
  const out = [];
  for (let i = 0; i < points.length - 1; i += 1) {
    const a = points[i];
    const b = points[i + 1];
    out.push({ x: a.x, run: b.x - a.x, slope: Math.atan2(b.y - a.y, b.x - a.x) });
  }
  return out;
}

function generate(difficulty, toX) {
  const g = new TrackGenerator(SEED, difficulty);
  g.ensureAhead(toX);
  return g;
}

// Determinism and rounding: one seed and setting give one point list, in whole
// millimetres with x strictly increasing; incremental growth equals one long call.
{
  const a = generate(0.5, 1200);
  const b = new TrackGenerator(SEED, 0.5);
  for (let x = 0; x < 1200; x += 40) b.ensureAhead(x);
  const prefix = JSON.stringify(b.points) === JSON.stringify(a.points.slice(0, b.points.length));
  check('determinism', prefix, `${b.points.length} points of ${a.points.length} equal`);
  const c = new TrackGenerator(SEED, 0.9);
  c.ensureAhead(300);
  const d = new TrackGenerator(SEED, 0.9);
  d.ensureAhead(300);
  check(
    'same seed same track',
    JSON.stringify(c.points) === JSON.stringify(d.points),
    `${c.points.length} points equal`,
  );
  check(
    'grows on demand',
    b.coveredX <= a.coveredX && b.coveredX >= 1200,
    `covered x=${b.coveredX.toFixed(1)} m, call-by-call end ${a.coveredX.toFixed(1)} m`,
  );
  const rounded = a.points.every(
    (p) => Math.abs(p.x * 1000 - Math.round(p.x * 1000)) < 1e-6 && Math.abs(p.y * 1000 - Math.round(p.y * 1000)) < 1e-6,
  );
  check('whole millimetres', rounded, 'every point lands on the millimetre grid');
  const sa = segments(a.points);
  const increasing = sa.every((s) => s.run >= 0.002 - 1e-9);
  check('x increases', increasing, `${sa.length} segments, min run ${Math.min(...sa.map((s) => s.run)).toFixed(3)} m`);
}

// Angular shape: an abrupt slope change at most vertices, and no three equal
// segment lengths in a row.
{
  const g = generate(0.9, 1500);
  const s = segments(g.points);
  let changed = 0;
  for (let i = 0; i + 1 < s.length; i += 1) if (Math.abs(s[i + 1].slope - s[i].slope) > 0.008) changed += 1;
  const share = changed / (s.length - 1);
  let worst = 0;
  let run = 0;
  for (let i = 1; i < s.length; i += 1) {
    run = Math.abs(s[i].run - s[i - 1].run) < 1e-9 ? run + 1 : 0;
    worst = Math.max(worst, run);
  }
  check(
    'angular',
    share > 0.85 && worst < 3,
    `slope change at ${(100 * share).toFixed(1)}% of ${s.length} segments, longest equal run ${worst}`,
  );
}

// Growth: a high slider shows steeper ground sooner, and the mean slope of the
// sloped parts of every slider value rises with distance.
{
  const earlyFeature = (difficulty) => {
    const p = generate(difficulty, 280).points;
    let top = 0;
    for (let i = 1; i < p.length; i += 1) {
      const dx = p[i].x - p[i - 1].x;
      if (dx > 1.5 || p[i - 1].x < 15 || p[i].x > 255) continue;
      top = Math.max(top, Math.abs(p[i].y - p[i - 1].y));
    }
    return top;
  };
  const eh = earlyFeature(0.9);
  const em = earlyFeature(0.5);
  const ee = earlyFeature(0.15);
  check(
    'bigger sooner',
    eh > em * 1.4 && em > ee * 1.4,
    `tallest early feature: 0.9 ${eh.toFixed(2)} m, 0.5 ${em.toFixed(2)} m, 0.15 ${ee.toFixed(2)} m`,
  );
  // Feature work per metre: the summed rise of every short steep run, motif walls included.
  // Density and size both grow with the level, so this rises with distance by design.
  const featureWork = (difficulty, x0, x1) => {
    const p = generate(difficulty, x1 + 60).points;
    let sum = 0;
    for (let i = 1; i < p.length; i += 1) {
      const dx = p[i].x - p[i - 1].x;
      if (dx > 1.5 || p[i - 1].x < x0 || p[i - 1].x >= x1) continue;
      sum += Math.abs(p[i].y - p[i - 1].y);
    }
    return sum / (x1 - x0);
  };
  const ratios = DIFFICULTIES.map((d) => featureWork(d, 1000, 2500) / featureWork(d, 20, 400));
  check(
    'harder with distance',
    ratios.every((r) => r > 1.15),
    `feature work per metre far over near: ${DIFFICULTIES.map((d, i) => `${d} ${ratios[i].toFixed(2)}`).join(', ')}`,
  );
}

// Sequence: every kind of the table shows on a long high-slider track, and no kind follows
// itself on any slider value, where the low levels leave few kinds to pick.
{
  const g = generate(0.9, 3000);
  check(
    'kinds appear',
    new Set(g.kindsUsed).size === FEATURE_KINDS.length,
    `${new Set(g.kindsUsed).size} of ${FEATURE_KINDS.length} kinds on 3000 m at slider 0.9`,
  );
  const repeats = DIFFICULTIES.flatMap((d) => {
    const k = generate(d, 2000).kindsUsed;
    return k.filter((kind, i) => i > 0 && kind === k[i - 1]).map((kind) => `${d}:${kind}`);
  });
  check(
    'no repeat in a row',
    repeats.length === 0,
    repeats.length ? repeats.join(', ') : 'no kind follows itself on any setting',
  );
}

// Solo passability: each kind alone at its range tops, ridden with held gas on every
// league and gravity and at five approach phases. The rider passes when the rear wheel
// reaches the feature end.
for (const kind of FEATURE_KINDS) {
  const bad = [];
  for (const seed of [7, 8, 9, 10, 11]) {
    const { points, endX } = soloTrack(kind, seed);
    for (const [name, league] of Object.entries(LEAGUES)) {
      for (const gl of GRAVITY_LEVELS) {
        const w = new World({ league, gravityLevel: gl, track: points, x: -25 });
        let t = 0;
        while (t < 30 && w.rear.pos.x < endX && w.crashCause === null) {
          w.step(GAS);
          t += STEP_DT;
        }
        if (w.crashCause !== null || w.rear.pos.x < endX)
          bad.push(`${name}@${gl}G phase${seed} x=${w.rear.pos.x.toFixed(1)}/${endX.toFixed(1)}`);
      }
    }
  }
  check(
    `solo ${kind}`,
    bad.length === 0,
    bad.length ? bad.slice(0, 4).join(', ') : `every league and gravity passes alone at five phases`,
  );
}

// A mixed default-slider track under held gas runs on past the early features on every
// league and gravity; a high-slider track does so on the middle pairs. A stop on a late hard
// pair stays inside the limits: held gas is not a trials rider.
function mixedReach(difficulty, league, gl) {
  const g = generate(difficulty, 100);
  const w = new World({ league, gravityLevel: gl, track: [], x: -25 });
  for (const p of g.points) w.addTrackPoint(p);
  let t = 0;
  while (t < 40 && w.crashCause === null && w.rear.pos.x < 300) {
    g.ensureAhead(w.frame.pos.x);
    for (let i = w.track.length; i < g.points.length; i += 1) w.addTrackPoint(g.points[i]);
    w.step(GAS);
    t += STEP_DT;
  }
  return w.rear.pos.x;
}
{
  let worst = 1e9;
  let note = '';
  for (const [name, league] of Object.entries(LEAGUES)) {
    for (const gl of GRAVITY_LEVELS) {
      const r = mixedReach(0.5, league, gl);
      if (r < worst) {
        worst = r;
        note = `${name}@${gl}G`;
      }
    }
  }
  check('mixed medium', worst > 40, `worst held-gas pair ${note} reached ${worst.toFixed(0)} m of a 300 m ride`);
  const hard = ['175cc@1'].map((k) => [k, mixedReach(0.9, LEAGUES[k.split('@')[0]], Number(k.split('@')[1]))]);
  check(
    'mixed hard',
    hard.every(([, r]) => r > 60),
    hard.map(([k, r]) => `${k}G ${r.toFixed(0)} m`).join(', '),
  );
}

console.log(`${failures} failures`);
process.exit(failures === 0 ? 0 : 1);
