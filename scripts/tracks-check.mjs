// Headless acceptance checks for tracks-01: determinism, whole-millimetre angular points,
// growth with distance, kind variety, and every feature kind alone at its range top on
// every league and gravity. Usage: node scripts/tracks-check.mjs
import { GRAVITY_LEVELS, LEAGUES } from '../src/inputs.ts';
import { STEP_DT, World } from '../src/physics.ts';
import { DIFFICULTIES, FEATURE_KINDS, soloTrack, TrackGenerator } from '../src/tracks.ts';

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
  const a = generate('medium', 1200);
  const b = new TrackGenerator(SEED, 'medium');
  for (let x = 0; x < 1200; x += 40) b.ensureAhead(x);
  const prefix = JSON.stringify(b.points) === JSON.stringify(a.points.slice(0, b.points.length));
  check('determinism', prefix, `${b.points.length} points of ${a.points.length} equal`);
  const c = new TrackGenerator(SEED, 'hard');
  c.ensureAhead(300);
  const d = new TrackGenerator(SEED, 'hard');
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
  const increasing = sa.every((s) => s.run >= 0.03 - 1e-9);
  check('x increases', increasing, `${sa.length} segments, min run ${Math.min(...sa.map((s) => s.run)).toFixed(3)} m`);
}

// Angular shape: an abrupt slope change at nearly every vertex, and no three equal
// segment lengths in a row.
{
  const g = generate('hard', 1500);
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
    share > 0.95 && worst < 3,
    `slope change at ${(100 * share).toFixed(1)}% of ${s.length} segments, longest equal run ${worst}`,
  );
}

// Growth: Hard shows a big slope sooner than Medium, Medium sooner than Easy, and the
// mean slope of the sloped parts of every setting rises with distance. Hard tops its
// level at 315 m, so its later rise is the small one.
{
  const firstSlope = (difficulty, tanMin) => {
    for (const s of segments(generate(difficulty, 2000).points)) {
      if (s.run > 1 && Math.abs(Math.tan(s.slope)) >= tanMin) return s.x;
    }
    return Number.POSITIVE_INFINITY;
  };
  const fh = firstSlope('hard', 0.1763); // tan 10 degrees
  const fm = firstSlope('medium', 0.1763);
  const fe = firstSlope('easy', 0.1763);
  check(
    'hard bigger sooner',
    fh + 150 < fm && fm + 100 < fe,
    `first 10 degree slope: hard ${fh.toFixed(0)} m, medium ${fm.toFixed(0)} m, easy ${fe.toFixed(0)} m`,
  );
  const meanSlope = (difficulty, x0, x1) => {
    const win = segments(generate(difficulty, x1).points).filter(
      (s) => s.run > 0.4 && s.x > x0 && s.x < x1 && Math.abs(Math.tan(s.slope)) > 0.01,
    );
    return win.reduce((p, s) => p + Math.abs(Math.tan(s.slope)), 0) / Math.max(1, win.length);
  };
  const ratios = DIFFICULTIES.map((d) => meanSlope(d, 1000, 1600) / meanSlope(d, 20, 400));
  check(
    'harder with distance',
    ratios[0] > 1.4 && ratios[1] > 1.25 && ratios[2] > 1.02,
    `mean slope near and far: easy ${ratios[0].toFixed(2)}, medium ${ratios[1].toFixed(2)}, hard ${ratios[2].toFixed(2)}`,
  );
}

// Sequence: every kind of the table shows on a long Hard track, and no kind follows itself
// on any setting, where the low levels leave only rough to pick.
{
  const g = generate('hard', 2000);
  check('kinds appear', new Set(g.kindsUsed).size === FEATURE_KINDS.length, `${[...new Set(g.kindsUsed)].join(', ')}`);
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

// Solo passability: each kind alone at its range top, ridden with held gas on every
// league and gravity. The rider passes when the rear wheel reaches the feature end.
for (const kind of FEATURE_KINDS) {
  const { points, endX } = soloTrack(kind);
  const bad = [];
  for (const [name, league] of Object.entries(LEAGUES)) {
    for (const gl of GRAVITY_LEVELS) {
      const w = new World({ league, gravityLevel: gl, track: points, x: -25 });
      let t = 0;
      while (t < 30 && w.rear.pos.x < endX && w.crashCause === null) {
        w.step(GAS);
        t += STEP_DT;
      }
      if (w.crashCause !== null || w.rear.pos.x < endX)
        bad.push(`${name}@${gl}G x=${w.rear.pos.x.toFixed(1)}/${endX.toFixed(1)} crash=${w.crashCause}`);
    }
  }
  check(
    `solo ${kind}`,
    bad.length === 0,
    bad.length ? bad.join(', ') : `end ${endX.toFixed(1)} m, every league and gravity passes alone`,
  );
}

// A mixed Hard track under held gas at 175cc and 1G runs on past the early features
// with finite positions. A stop on a late hard pair stays inside the task limits.
{
  const g = generate('hard', 100);
  const w = new World({ league: LEAGUES['175cc'], track: [], x: -25 });
  for (const p of g.points) w.addTrackPoint(p);
  let t = 0;
  while (t < 40 && w.crashCause === null && w.rear.pos.x < 300) {
    g.ensureAhead(w.frame.pos.x);
    for (let i = w.track.length; i < g.points.length; i += 1) w.addTrackPoint(g.points[i]);
    w.step(GAS);
    t += STEP_DT;
  }
  const finite = Number.isFinite(w.frame.pos.x) && Number.isFinite(w.rear.pos.x) && Number.isFinite(w.front.pos.y);
  check(
    'mixed run',
    finite && w.rear.pos.x > 60,
    `rear wheel at ${w.rear.pos.x.toFixed(1)} m after ${t.toFixed(1)} s, crash=${w.crashCause}, line ${w.track.length} points`,
  );
}

console.log(`${failures} failures`);
process.exit(failures === 0 ? 0 : 1);
