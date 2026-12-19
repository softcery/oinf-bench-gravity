// Headless acceptance checks for the render layer: pose capture and blend, camera settling,
// draw calls at rest, in the air and after a crash, the rider lean poses and the shadow fade,
// on a stub 2d context.
// Usage: node scripts/render-check.mjs
import { LEAGUES } from '../src/inputs.ts';
import { STEP_DT, World } from '../src/physics.ts';
import { blendPose, capturePose, Renderer, riderPose } from '../src/render.ts';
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

// A stub context records call counts, the styles behind stroke and fill, the world
// transform shift and the frame transform calls, so checks can read where the camera drew
// without a browser.
function stubCtx() {
  const n = {};
  const bumps = [];
  const strokes = [];
  const fills = [];
  const events = [];
  let strokeStyle = '';
  let fillStyle = '#000';
  const bump = (k) => {
    n[k] = (n[k] ?? 0) + 1;
  };
  return {
    canvas: { width: 1920, height: 1080 },
    n,
    bumps,
    strokes,
    fills,
    events,
    set strokeStyle(v) {
      strokeStyle = v;
    },
    get strokeStyle() {
      return strokeStyle;
    },
    set fillStyle(v) {
      fillStyle = v;
    },
    get fillStyle() {
      return fillStyle;
    },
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
    stroke: () => {
      strokes.push(strokeStyle);
      bump('stroke');
    },
    fill: () => {
      fills.push(fillStyle);
      events.push(`fill:${fillStyle}`);
      bump('fill');
    },
    save: () => {
      events.push('save');
      bump('save');
    },
    restore: () => {
      events.push('restore');
      bump('restore');
    },
    translate: (x, y) => {
      events.push({ translate: [x, y] });
      bump('translate');
    },
    rotate: (a) => {
      events.push({ rotate: a });
      bump('rotate');
    },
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

// Drawing at rest on the flat run-in paints band, flag, shadow, bike, rider and both hud lines.
{
  const gen = new TrackGenerator(1234567, 'medium');
  gen.ensureAhead(0, 70);
  const world = new World({ league, track: gen.points });
  const renderer = new Renderer();
  const pose = capturePose(world);
  const ctx = stubCtx();
  const ride = { world, distance: 0, best: 0, message: '' };
  renderer.draw(ctx, ride, pose, 0.5, 0, 0);
  const n = ctx.n;
  check(
    'rest draws the scene',
    n.fillRect === 1 && n.stroke >= 8 && n.arc >= 5 && n['text:Distance 0 m'] === 1 && n['text:Best 0 m'] === 1,
    `strokes=${n.stroke} arcs=${n.arc}`,
  );
  const bike = ctx.fills.filter((st) => st === '#cc2a1e').length;
  const gear = ctx.fills.includes('#8a8a8a') && ctx.fills.includes('#f2c400') && ctx.fills.includes('#20242a');
  check('bike body and rider drawn', bike >= 3 && gear, `red fills=${bike}`);
  // render.yaml: frame, body and rider share one frame transform; the wheels stand outside it.
  const ev = ctx.events;
  const s0 = ev.indexOf('save');
  const r0 = ev.indexOf('restore');
  const inner = ev.slice(s0 + 1, r0);
  const tr = inner.find((e) => typeof e === 'object' && e !== null && 'translate' in e);
  const rot = inner.find((e) => typeof e === 'object' && e !== null && 'rotate' in e);
  const oneTransform =
    s0 >= 0 &&
    r0 > s0 &&
    ev.filter((e) => e === 'save').length === 1 &&
    inner.filter((e) => typeof e === 'object' && e !== null && 'translate' in e).length === 1 &&
    inner.filter((e) => typeof e === 'object' && e !== null && 'rotate' in e).length === 1;
  const holdsArt = inner.includes('fill:#cc2a1e') && inner.includes('fill:#f2c400');
  const framePose =
    tr !== undefined &&
    rot !== undefined &&
    tr.translate[0] === pose.x &&
    tr.translate[1] === pose.y &&
    rot.rotate === pose.angle;
  const wheelsOutside = ev.slice(0, s0).includes('fill:#fff');
  check(
    'one frame transform wraps body and rider',
    oneTransform && holdsArt && framePose && wheelsOutside,
    `saves=${ev.filter((e) => e === 'save').length}, at x=${tr?.translate?.[0].toFixed(2)} m, angle=${rot?.rotate.toFixed(3)} rad`,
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
      renderer.draw(ctx, ride, prev, 0, t, 0);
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
    renderer.draw(ctx, { world, distance: 0, best: 0, message: '' }, prev, 0.5, (i + 1) * STEP_DT, 0);
    prev = now;
  }
  check('fall airborne and drawn', airborne && ctx.n.stroke > 40, `strokes=${ctx.n.stroke}`);
}

// Rider poses follow the lean axis: forward moves body and head forward and low,
// back moves them back, and its arm lies straight along shoulder to hand.
{
  const neutral = riderPose(0);
  const fwd = riderPose(1);
  const back = riderPose(-1);
  check(
    'rider lean poses',
    fwd.head.x > neutral.head.x + 0.1 &&
      back.head.x < neutral.head.x - 0.1 &&
      fwd.head.y < neutral.head.y &&
      fwd.hip.x > neutral.hip.x &&
      back.hip.x < neutral.hip.x,
    `heads x ${back.head.x} ${neutral.head.x} ${fwd.head.x}`,
  );
  const cross =
    (fwd.hand.x - fwd.shoulder.x) * (fwd.elbow.y - fwd.shoulder.y) -
    (fwd.hand.y - fwd.shoulder.y) * (fwd.elbow.x - fwd.shoulder.x);
  const straight =
    (back.hand.x - back.shoulder.x) * (back.elbow.y - back.shoulder.y) -
    (back.hand.y - back.shoulder.y) * (back.elbow.x - back.shoulder.x);
  check('lean poses bend arms', Math.abs(cross) > 0.005 && Math.abs(straight) < 1e-9, `back cross=${straight}`);
  const mid = riderPose(0.5);
  check('lean eases', mid.head.x > neutral.head.x && mid.head.x < fwd.head.x, `mid=${mid.head.x.toFixed(3)}`);
}

// Shadow: a grey line whose alpha falls as the wheels rise above the line.
{
  const alphaOf = (ctx) => {
    const grey = ctx.strokes.filter((st) => typeof st === 'string' && st.startsWith('rgba('));
    return grey.map((st) => Number(st.split(',')[3].slice(0, -1)));
  };
  const flat = new World({ league });
  const ctx = stubCtx();
  new Renderer().draw(ctx, { world: flat, distance: 0, best: 0, message: '' }, capturePose(flat), 0, 0, 0);
  const high = new World({ league, lift: 1.5 });
  const ctx2 = stubCtx();
  new Renderer().draw(ctx2, { world: high, distance: 0, best: 0, message: '' }, capturePose(high), 0, 0, 0);
  const rest = alphaOf(ctx)[0];
  const aloft = alphaOf(ctx2)[0];
  check('shadow fades with height', rest > 0.3 && aloft < rest * 0.6, `rest=${rest} aloft=${aloft}`);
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
      renderer.draw(ctx, { world, distance: 5, best: 5, message: 'Crashed' }, prev, 0.5, (i + 1) * STEP_DT, 0);
    }
    prev = now;
  }
  check('crash drawn', crashed && ctx.n['text:Crashed'] === 1, `crash=${world.crashCause}`);
}

console.log(failures === 0 ? `render-check: all ${checks} checks pass` : `render-check: ${failures} of ${checks} fail`);
process.exit(failures === 0 ? 0 : 1);
