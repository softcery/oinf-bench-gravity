// Headless acceptance checks for render-01: pose capture and blend, camera settling,
// and draw calls at rest, in the air and after a crash, on a stub 2d context.
// Usage: node scripts/render-check.mjs
import { LEAGUES } from '../src/inputs.ts';
import { STEP_DT, World } from '../src/physics.ts';
import { blendPose, capturePose, Renderer } from '../src/render.ts';
import { TrackGenerator } from '../src/tracks.ts';

let failures = 0;
let checks = 0;
function check(name, ok, detail) {
  checks += 1;
  console.log(`${ok ? 'pass' : 'FAIL'} ${name}: ${detail}`);
  if (!ok) failures += 1;
}

const NO = { throttle: 0, lean: 0 };
const GAS = { throttle: 1, lean: 0 };

// A stub context records call counts and the world transform shift, so checks can
// read where the camera drew without a browser.
function stubCtx() {
  const n = {};
  const bumps = [];
  const bump = (k) => {
    n[k] = (n[k] ?? 0) + 1;
  };
  return {
    canvas: { width: 1920, height: 1080 },
    n,
    bumps,
    setTransform: (a, b, c, d, e, f) => {
      if (a === 1 && b === 0 && c === 0 && d === 1) return;
      bumps.push({ scale: a, flip: d, shiftX: e, shiftY: f });
    },
    fillRect: () => bump('fillRect'),
    beginPath: () => bump('beginPath'),
    moveTo: () => bump('moveTo'),
    lineTo: () => bump('lineTo'),
    arc: () => bump('arc'),
    closePath: () => bump('closePath'),
    stroke: () => bump('stroke'),
    fill: () => bump('fill'),
    save: () => {},
    restore: () => {},
    translate: () => {},
    rotate: () => {},
    fillText: (text) => bump(`text:${text}`),
  };
}

// Grow the track ahead of the bike and feed new points to physics, as the shell does.
function grow(world, gen) {
  gen.ensureAhead(world.frame.pos.x, 70);
  while (world.track.length < gen.points.length) {
    const p = gen.points[world.track.length];
    if (p === undefined) break;
    world.addTrackPoint(p);
  }
}

function drive(world, gen, seconds, controls) {
  for (let i = 0; i < Math.round(seconds / STEP_DT); i += 1) {
    world.step(controls);
    grow(world, gen);
  }
}

const league = LEAGUES['175cc'];

// Capture and blend: fraction zero is the first pose, one the second, mid between.
{
  const gen = new TrackGenerator(1234567, 'medium');
  gen.ensureAhead(0, 70);
  const world = new World({ league, track: gen.points });
  const a = capturePose(world);
  drive(world, gen, 0.5, GAS);
  const b = capturePose(world);
  const z = blendPose(a, b, 0);
  const one = blendPose(a, b, 1);
  const mid = blendPose(a, b, 0.5);
  check(
    'blend ends',
    z.x === a.x && z.front.x === a.front.x && one.x === b.x && one.angle === b.angle,
    `x0=${z.x} x1=${one.x.toFixed(3)}`,
  );
  check(
    'blend mid',
    Math.abs(mid.x - (a.x + b.x) / 2) < 1e-12 && Math.abs(mid.angle - (a.angle + b.angle) / 2) < 1e-12,
    `xm=${mid.x.toFixed(4)}`,
  );
  check('poses differ', b.x > a.x + 0.05, `moved ${(b.x - a.x).toFixed(3)} m in 0.5 s`);
}

// Short-way angle blend across the wrap: minus three to plus three crosses pi, not zero.
{
  const base = capturePose(new World({ league }));
  const mid = blendPose({ ...base, angle: -3 }, { ...base, angle: 3 }, 0.5);
  check('short-way blend', Math.abs(Math.abs(mid.angle) - Math.PI) < 0.05, `mid=${mid.angle.toFixed(4)}`);
}

// Drawing at rest on the flat run-in paints band, flag, bike and both hud lines.
{
  const gen = new TrackGenerator(1234567, 'medium');
  gen.ensureAhead(0, 70);
  const world = new World({ league, track: gen.points });
  const renderer = new Renderer();
  const pose = capturePose(world);
  const ctx = stubCtx();
  const ride = { world, distance: 0, best: 0, message: '' };
  renderer.draw(ctx, ride, pose, 0.5, 0);
  const n = ctx.n;
  check(
    'rest draws the scene',
    n.fillRect === 1 && n.stroke >= 8 && n.arc >= 5 && n['text:Distance 0 m'] === 1 && n['text:Best 0 m'] === 1,
    `strokes=${n.stroke} arcs=${n.arc}`,
  );
}

// The camera springs toward the moving bike: the world-shift of the transform follows.
{
  const gen = new TrackGenerator(1234567, 'medium');
  const world = new World({ league, track: gen.points });
  const renderer = new Renderer();
  let prev = capturePose(world);
  let t = 0;
  const ctx = stubCtx();
  const ride = { world, distance: 0, best: 0, message: '' };
  for (let i = 0; i < Math.round(3 / STEP_DT); i += 1) {
    world.step(GAS);
    grow(world, gen);
    const now = capturePose(world);
    if (i % 4 === 0) {
      t += 4 * STEP_DT;
      renderer.draw(ctx, ride, prev, 0, t);
    }
    prev = now;
  }
  const shifts = ctx.bumps.map((b) => b.shiftX);
  const late = shifts.slice(-3).reduce((a, b) => a + b, 0) / 3;
  check(
    'camera follows',
    late < shifts[0] - 5 && Math.abs(late) < 4000,
    `first=${shifts[0].toFixed(0)} last=${late.toFixed(0)}`,
  );
  const scales = ctx.bumps.map((b) => b.scale);
  check(
    'fixed scale',
    scales.every((s) => s === scales[0]),
    `s=${scales[0]}`,
  );
}

// In the air: dropped from two metres, both wheels leave the line and the frame draws.
{
  const gen = new TrackGenerator(1234567, 'medium');
  gen.ensureAhead(0, 70);
  const world = new World({ league, lift: 2, x: 0, track: gen.points });
  const renderer = new Renderer();
  let prev = capturePose(world);
  let airborne = false;
  const ctx = stubCtx();
  for (let i = 0; i < Math.round(0.8 / STEP_DT); i += 1) {
    world.step(NO);
    const now = capturePose(world);
    if (!world.front.onGround && !world.rear.onGround) airborne = true;
    renderer.draw(ctx, { world, distance: 0, best: 0, message: '' }, prev, 0.5, (i + 1) * STEP_DT);
    prev = now;
  }
  check('fall airborne and drawn', airborne && ctx.n.stroke > 40, `strokes=${ctx.n.stroke}`);
}

// Crashed: a thrown bike finds the line with its head; the crash message draws.
{
  const gen = new TrackGenerator(1234567, 'medium');
  gen.ensureAhead(0, 70);
  const world = new World({ league, lift: 2.6, x: 0, track: gen.points });
  world.frame.angle = 2.4;
  const renderer = new Renderer();
  let prev = capturePose(world);
  const ctx = stubCtx();
  let crashed = false;
  for (let i = 0; i < Math.round(2.5 / STEP_DT) && !crashed; i += 1) {
    world.step(NO);
    const now = capturePose(world);
    if (world.crashCause !== null) {
      crashed = true;
      renderer.draw(ctx, { world, distance: 5, best: 5, message: 'Crashed' }, prev, 0.5, (i + 1) * STEP_DT);
    }
    prev = now;
  }
  check('crash drawn', crashed && ctx.n['text:Crashed'] === 1, `crash=${world.crashCause}`);
}

console.log(failures === 0 ? `render-check: all ${checks} checks pass` : `render-check: ${failures} of ${checks} fail`);
process.exit(failures === 0 ? 0 : 1);
