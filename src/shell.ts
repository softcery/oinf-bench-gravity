// Shell layer: keys, loop, track growth and game rules of game.yaml.
import type { LeagueName } from './bike-inputs.ts';
import { type AxisValue, type BikeView, type Controls, createWorld, STEP_SECONDS, type World } from './physics.ts';
import { createRenderer } from './render.ts';
import { createTrack, type DifficultyName } from './tracks.ts';

// Session settings of game.yaml: Medium, 175cc and 1G at page open.
// The fixed seed names one track for the whole session.
const SEED = 2004;
const DIFFICULTY: DifficultyName = 'medium';
const LEAGUE: LeagueName = '175cc';
const GRAVITY_LEVEL = 1;
// Start point. Distance counts the front wheel past it, in whole metres.
const START_X_M = 0;
// Bike drops onto the flat run-in at each ride start.
const DROP_HEIGHT_M = 0.4;
// Head-room past spawn each ride; physics freezes its line at creation.
const LINE_HEADROOM_M = 4000;
// Frame drop cap; shell drops accumulator past this count.
const MAX_STEPS_PER_FRAME = 16;
// One frame never carries more real time than this into the accumulator.
const MAX_FRAME_DT_S = 0.25;
// Physics runs on for one second after a head crash, then a new ride starts.
const CRASH_MESSAGE_SECONDS = 1;
// Key codes per control axis. Opposite keys cancel through the sum.
const AXIS_BY_CODE: Readonly<Record<string, { throttle: number; lean: number }>> = {
  ArrowUp: { throttle: 1, lean: 0 },
  KeyW: { throttle: 1, lean: 0 },
  ArrowDown: { throttle: -1, lean: 0 },
  KeyS: { throttle: -1, lean: 0 },
  ArrowLeft: { throttle: 0, lean: -1 },
  KeyA: { throttle: 0, lean: -1 },
  ArrowRight: { throttle: 0, lean: 1 },
  KeyD: { throttle: 0, lean: 1 },
};

const canvas = document.querySelector<HTMLCanvasElement>('#game');
if (!canvas) throw new Error('canvas #game is missing');
const renderer = createRenderer(canvas);

const heldCodes = new Set<string>();
const track = createTrack(SEED, DIFFICULTY);

let world: World;
let prevBike: BikeView;
let nextBike: BikeView;
let crashed = false;
let crashTimeS = 0;
let simTimeS = 0;
let distanceM = 0;
let bestDistanceM = 0;
let message: string | null = null;

function signAxis(sum: number): AxisValue {
  if (sum > 0) return 1;
  if (sum < 0) return -1;
  return 0;
}

function currentControls(): Controls {
  let throttle = 0;
  let lean = 0;
  for (const code of heldCodes) {
    const axis = AXIS_BY_CODE[code];
    if (!axis) continue;
    throttle += axis.throttle;
    lean += axis.lean;
  }
  return { throttle: signAxis(throttle), lean: signAxis(lean) };
}

function startRide(): void {
  track.ensure(START_X_M + LINE_HEADROOM_M);
  world = createWorld({
    line: track.points(),
    league: LEAGUE,
    gravityLevel: GRAVITY_LEVEL,
    dropHeightM: DROP_HEIGHT_M,
  });
  prevBike = world.getBike();
  nextBike = world.getBike();
  crashed = false;
  message = null;
  distanceM = 0;
  renderer.resetCamera(nextBike.frame.x, nextBike.frame.y);
}

// One fixed step, then crash rules and distance rules.
function stepOnce(): void {
  prevBike = nextBike;
  world.step(currentControls());
  nextBike = world.getBike();
  simTimeS += STEP_SECONDS;
  if (!crashed && world.getCrashCause() !== null) {
    crashed = true;
    crashTimeS = simTimeS;
    message = 'Crashed';
    return;
  }
  if (crashed) {
    if (simTimeS - crashTimeS >= CRASH_MESSAGE_SECONDS) startRide();
    return;
  }
  distanceM = Math.max(0, Math.floor(nextBike.front.x - START_X_M));
  if (distanceM > bestDistanceM) bestDistanceM = distanceM;
}

let lastFrameMs: number | null = null;
let accumulatorS = 0;
let frameRequest = 0;
let running = true;

function tick(nowMs: number): void {
  if (!running) return;
  frameRequest = requestAnimationFrame(tick);
  if (lastFrameMs === null) {
    lastFrameMs = nowMs;
    return;
  }
  let dtS = (nowMs - lastFrameMs) / 1000;
  lastFrameMs = nowMs;
  if (!(dtS > 0)) dtS = 0;
  dtS = Math.min(dtS, MAX_FRAME_DT_S);
  accumulatorS += dtS;
  let steps = 0;
  while (accumulatorS >= STEP_SECONDS && steps < MAX_STEPS_PER_FRAME) {
    stepOnce();
    steps++;
  }
  // Shell drops accumulator past cap; long pauses slow the game.
  if (accumulatorS >= STEP_SECONDS) accumulatorS = 0;
  track.ensure(nextBike.frame.x);
  renderer.draw({
    prev: prevBike,
    next: nextBike,
    fraction: accumulatorS / STEP_SECONDS,
    dtSeconds: dtS,
    line: track.points(),
    startXm: START_X_M,
    distanceM,
    bestDistanceM,
    message,
  });
}

function syncSize(): void {
  renderer.resize(window.innerWidth, window.innerHeight, window.devicePixelRatio);
}

window.addEventListener('keydown', (event) => {
  if (AXIS_BY_CODE[event.code]) {
    heldCodes.add(event.code);
    event.preventDefault();
    return;
  }
  if (event.code === 'KeyR') startRide();
});
window.addEventListener('keyup', (event) => {
  heldCodes.delete(event.code);
});
// Lost focus releases each key.
window.addEventListener('blur', () => {
  heldCodes.clear();
});
// Hidden page stops loop; shown page restarts with empty accumulator.
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    running = false;
    cancelAnimationFrame(frameRequest);
    return;
  }
  if (running) return;
  running = true;
  lastFrameMs = null;
  accumulatorS = 0;
  frameRequest = requestAnimationFrame(tick);
});
window.addEventListener('resize', syncSize);

syncSize();
startRide();
frameRequest = requestAnimationFrame(tick);
