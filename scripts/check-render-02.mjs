// Headless acceptance checks for task render-02. Runs pose, ease, shadow tone and view lean in Node, no DOM.
// Usage: node scripts/check-render-02.mjs
import { easeLean, riderJoints, shadowAlpha } from '../src/render.ts';
import { advanceSession, controlsOf, createSession, DEFAULT_SETTINGS, TRACK_SEED, viewOf } from '../src/shell.ts';

const results = [];

function record(name, ok, detail) {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name} — ${detail}`);
}

const SETTINGS = { seed: TRACK_SEED, ...DEFAULT_SETTINGS };
const FRAME = 1 / 60;

// ---- Rider moves forward with lean forward and back with lean back ----
{
  const back = riderJoints(-1);
  const neutral = riderJoints(0);
  const forward = riderJoints(1);
  const fails = [];
  // Body joints shift one way with the axis: back < neutral < forward on x.
  for (const joint of ['head', 'shoulder', 'hip']) {
    if (!(back[joint].x < neutral[joint].x && neutral[joint].x < forward[joint].x)) {
      fails.push(`${joint} x not ordered: ${back[joint].x}, ${neutral[joint].x}, ${forward[joint].x}`);
    }
  }
  // Lean forward moves the body low; lean back keeps it high.
  if (!(forward.head.y < neutral.head.y && forward.hip.y < neutral.hip.y)) fails.push('forward pose not low');
  if (!(back.head.y > forward.head.y)) fails.push('back pose not high');
  // Lean back straightens the arms: elbow sits nearer the arm chord than in the other poses.
  const dev = (j) => {
    const mx = (j.shoulder.x + j.hand.x) / 2;
    const my = (j.shoulder.y + j.hand.y) / 2;
    return Math.hypot(j.elbow.x - mx, j.elbow.y - my);
  };
  if (!(dev(back) < dev(neutral) && dev(neutral) < dev(forward)))
    fails.push(`arm bends not ordered: ${dev(back)}, ${dev(neutral)}, ${dev(forward)}`);
  // Hands stay on the grip in every pose.
  if (back.hand.x !== forward.hand.x || back.hand.y !== forward.hand.y) fails.push('hand left the grip');
  record(
    'the rider moves forward with lean forward and back with lean back',
    fails.length === 0,
    fails.join('; ') ||
      `head x ${back.head.x.toFixed(2)}..${forward.head.x.toFixed(2)}, arm dev ${dev(back).toFixed(3)}..${dev(forward).toFixed(3)}`,
  );
}

// ---- Pose values stay finite across the axis ----
{
  let bad = null;
  for (let i = -20; i <= 20; i++) {
    const j = riderJoints(i / 10);
    for (const key of Object.keys(j)) {
      const v = j[key];
      if (!Number.isFinite(v.x) || !Number.isFinite(v.y)) bad = `${key} at ${i / 10}`;
    }
  }
  record('the pose stays finite across the whole axis', bad === null, bad ?? '41 lean samples finite');
}

// ---- Ease approaches the target without overshoot ----
{
  const fails = [];
  let v = 0;
  const dt = 1 / 60;
  let prev = v;
  for (let i = 0; i < 240; i++) {
    v = easeLean(v, 1, dt);
    if (v < prev - 1e-12) fails.push(`fell back at step ${i}`);
    if (v > 1 + 1e-12) fails.push(`overshot at step ${i}: ${v}`);
    prev = v;
  }
  if (Math.abs(v - 1) > 1e-3) fails.push(`did not arrive: ${v}`);
  if (easeLean(0.5, 0.5, dt) !== 0.5) fails.push('moved at rest target');
  if (easeLean(0.3, 1, 0) !== 0.3) fails.push('moved at zero dt');
  if (easeLean(0.3, 1, -1) !== 0.3) fails.push('moved at negative dt');
  record(
    'the pose eases toward the lean command without overshoot',
    fails.length === 0,
    fails.join('; ') || `reached ${v.toFixed(4)} in 4 s`,
  );
}

// ---- Shadow darkens at touch and lightens with height ----
{
  const fails = [];
  if (!(shadowAlpha(0) > 0.4)) fails.push(`no shade at touch: ${shadowAlpha(0)}`);
  let prev = Infinity;
  for (let gap = 0; gap <= 5; gap += 0.05) {
    const a = shadowAlpha(gap);
    if (a > prev + 1e-12) fails.push(`tone rose at gap ${gap.toFixed(2)}`);
    prev = a;
  }
  if (shadowAlpha(2.2) !== 0 || shadowAlpha(4) !== 0) fails.push('shade never ends');
  record(
    'the shadow is dark at touch and lighter with height',
    fails.length === 0,
    fails.join('; ') || `alpha ${shadowAlpha(0).toFixed(2)} down to 0 at 2.2 m`,
  );
}

// ---- The view carries the lean command of the keys ----
{
  const fails = [];
  const s = createSession(SETTINGS);
  const pairs = [
    [['ArrowRight'], 1],
    [['KeyD'], 1],
    [['ArrowLeft'], -1],
    [['KeyA'], -1],
    [['ArrowRight', 'ArrowLeft'], 0],
    [[], 0],
  ];
  for (const [keys, want] of pairs) {
    for (let i = 0; i < 4; i++) advanceSession(s, FRAME, controlsOf(new Set(keys)));
    const got = viewOf(s).lean;
    if (got !== want) fails.push(`${keys.join('+') || 'none'}: view lean ${got}, want ${want}`);
  }
  record(
    'the view carries the lean command of the held keys',
    fails.length === 0,
    fails.join('; ') || `${pairs.length} key cases`,
  );
}

// ---- The wreck shows no lean: physics ignores controls while crashed ----
{
  const s = createSession(SETTINGS);
  let crashFrames = 0;
  while (!s.world.crashed && crashFrames < 45 * 60) {
    advanceSession(s, FRAME, { throttle: 1, lean: 0 });
    crashFrames++;
  }
  let ok = s.world.crashed;
  let detail = ok ? 'crashed as expected' : 'no crash within 45 s';
  if (ok) {
    for (let i = 0; i < 30; i++) advanceSession(s, FRAME, { throttle: 0, lean: 1 });
    const got = viewOf(s).lean;
    ok = got === 0;
    detail = `view lean during the wreck: ${got}`;
  }
  record('the wreck drops the lean command to zero', ok, detail);
}

const failed = results.filter((r) => !r.ok);
console.log(`${results.length - failed.length}/${results.length} checks pass`);
process.exit(failed.length ? 1 : 0);
