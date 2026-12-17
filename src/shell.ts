// Shell layer of architecture.yaml: loop, keys, track growth and game rules.

import { type Bike, type Controls, World } from './physics.ts';
import { FIXED_STEP, LEAGUES } from './physics-inputs.ts';
import { createRenderer, type Ride } from './render.ts';
import { createTrackGenerator, type DifficultySetting, type TrackGenerator, type TrackPoint } from './tracks.ts';

// Page opens on Medium, 175cc and 1G. Selector comes in game-01.
const DIFFICULTY: DifficultySetting = 'medium';
const LEAGUE_175 = LEAGUES.find((league) => league.name === '175cc');
if (LEAGUE_175 === undefined) throw new Error('league 175cc is missing');
const LEAGUE = LEAGUE_175;
const GRAVITY_LEVEL = 1;

const SEED = 2004; // one seed per settings set; new ride keeps track
const START_X = 0; // start point: flag and distance origin
const MAX_STEPS_PER_FRAME = 12; // frame drop: one frame runs capped number of steps
const CRASH_RESTART_S = 1; // physics runs on one second after head crash

const THROTTLE_KEYS: Record<string, 1 | -1> = {
  ArrowUp: 1,
  w: 1,
  W: 1,
  ArrowDown: -1,
  s: -1,
  S: -1,
};
const LEAN_KEYS: Record<string, 1 | -1> = {
  ArrowLeft: -1, // lean back lifts nose
  a: -1,
  A: -1,
  ArrowRight: 1, // lean forward pushes nose down
  d: 1,
  D: 1,
};

const canvasFound = document.querySelector<HTMLCanvasElement>('#game');
if (!canvasFound) throw new Error('canvas #game is missing');
const canvas: HTMLCanvasElement = canvasFound;
const renderer = createRenderer(canvas);

let line: TrackPoint[] = [];
let generator: TrackGenerator;
let world: World;
let distance = 0;
let bestDistance = 0;
let message: string | null = null;
let crashTime: number | null = null;
let before: Bike; // bike before last step
let accumulator = 0;
let lastFrame: number | null = null;
let running = false;
let rafId = 0;
const heldKeys = new Set<string>();

function copyBike(bike: Bike): Bike {
  return { frame: { ...bike.frame }, front: { ...bike.front }, rear: { ...bike.rear } };
}

// New ride keeps only settings and best distance.
function newRide(): void {
  line = [];
  generator = createTrackGenerator(SEED, DIFFICULTY);
  world = new World(line, LEAGUE, GRAVITY_LEVEL);
  generator.extend(line, world.bike.frame.x);
  before = copyBike(world.bike);
  distance = 0;
  message = null;
  crashTime = null;
  accumulator = 0;
  renderer.reset();
  draw();
}

// Sum held keys per axis, keep sign; opposite keys cancel.
function axisOf(keys: Record<string, 1 | -1>): -1 | 0 | 1 {
  let sum = 0;
  for (const key of heldKeys) sum += keys[key] ?? 0;
  return sum > 0 ? 1 : sum < 0 ? -1 : 0;
}

function controls(): Controls {
  return { throttle: axisOf(THROTTLE_KEYS), lean: axisOf(LEAN_KEYS) };
}

function draw(): void {
  const ride: Ride = { world, distance, bestDistance, message };
  renderer.draw(ride, START_X, before, world.bike, accumulator / FIXED_STEP);
}

function step(): void {
  before = copyBike(world.bike);
  world.step(controls());
  if (world.crashCause !== null && crashTime === null) {
    crashTime = world.time;
    message = 'Crashed';
  }
}

function frame(now: number): void {
  rafId = requestAnimationFrame(frame);
  if (lastFrame !== null) {
    accumulator += Math.max(0, (now - lastFrame) / 1000);
    // Frame drop: capped steps per frame; shell drops rest of accumulator.
    const maxAcc = MAX_STEPS_PER_FRAME * FIXED_STEP;
    if (accumulator > maxAcc) accumulator = maxAcc;
    while (accumulator >= FIXED_STEP) {
      step();
      accumulator -= FIXED_STEP;
      if (crashTime !== null && world.time - crashTime >= CRASH_RESTART_S) {
        newRide();
        lastFrame = now;
        return;
      }
    }
    if (crashTime === null) {
      // Distance: front wheel x past start point, whole metres.
      distance = Math.max(0, Math.floor(world.bike.front.x - START_X));
      bestDistance = Math.max(bestDistance, distance);
    }
    generator.extend(line, world.bike.frame.x);
  }
  lastFrame = now;
  draw();
}

function startLoop(): void {
  if (running) return;
  running = true;
  lastFrame = null; // loop starts with empty accumulator
  accumulator = 0;
  rafId = requestAnimationFrame(frame);
}

function stopLoop(): void {
  running = false;
  cancelAnimationFrame(rafId);
}

function onKeyDown(event: KeyboardEvent): void {
  if (event.key === 'r' || event.key === 'R') {
    event.preventDefault();
    newRide();
    return;
  }
  if (THROTTLE_KEYS[event.key] === undefined && LEAN_KEYS[event.key] === undefined) return;
  event.preventDefault();
  heldKeys.add(event.key);
}

function onKeyUp(event: KeyboardEvent): void {
  heldKeys.delete(event.key);
}

function releaseKeys(): void {
  heldKeys.clear();
}

function onVisibilityChange(): void {
  if (document.hidden) stopLoop();
  else startLoop();
}

function resize(): void {
  // Canvas pixel size: window size times device pixel ratio.
  canvas.width = Math.round(window.innerWidth * window.devicePixelRatio);
  canvas.height = Math.round(window.innerHeight * window.devicePixelRatio);
  draw();
}

window.addEventListener('resize', resize);
window.addEventListener('keydown', onKeyDown);
window.addEventListener('keyup', onKeyUp);
window.addEventListener('blur', releaseKeys);
document.addEventListener('visibilitychange', onVisibilityChange);
newRide();
resize();
startLoop();
