// Shell layer: loop, keys and rules of game.yaml. See docs/spec/architecture.yaml.

import { type Axis, type Bike, type Controls, FIXED_STEP, World } from './physics.ts';
import { type LeagueName, SPRING_LENGTH, WHEELBASE } from './physics-inputs.ts';
import { type BikeState, Render, type Ride } from './render.ts';
import { type Difficulty, TrackGenerator } from './tracks.ts';

// Page settings: Medium, 175cc and 1G.
const DIFFICULTY: Difficulty = 'medium';
const LEAGUE: LeagueName = '175cc';
const GRAVITY_LEVEL = 1;
// One fixed 32-bit seed names the track.
const SEED = 2004;
// Frame starts on run-in, both wheels on line.
// Flag stands at start point; distance zeroes at front wheel.
const START_X = 1;
const FLAG_X = START_X + WHEELBASE / 2;
const DROP_HEIGHT = 0.3; // m

const MAX_STEPS_PER_FRAME = 8;
const CRASH_RESTART_STEPS = Math.round(1 / FIXED_STEP);

const CONTROL_KEYS = new Set(['arrowup', 'arrowdown', 'arrowleft', 'arrowright', 'w', 'a', 's', 'd']);

function queryCanvas(): HTMLCanvasElement {
  const canvas = document.querySelector<HTMLCanvasElement>('#game');
  if (!canvas) throw new Error('canvas #game is missing');
  return canvas;
}

function contextOf(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas 2d context is unavailable');
  return ctx;
}

const canvas = queryCanvas();
const ctx = contextOf(canvas);
const render = new Render(ctx);

let generator: TrackGenerator;
let world: World;
let appended = 0;
let distance = 0;
let best = 0;
let message = '';
let crashSteps = 0;
let prevBike: BikeState | null = null;

// New ride: bike drops onto run-in; keeps settings and best distance only.
function startRide(): void {
  generator = new TrackGenerator(SEED, DIFFICULTY);
  generator.ensureAhead(START_X + 80);
  world = new World(generator.points(), { league: LEAGUE, gravityLevel: GRAVITY_LEVEL });
  appended = world.track.length;
  const bike = world.bike;
  world.placeAtRest(START_X);
  // Drop: bike sits above rest height, springs at natural length.
  bike.pos.y += DROP_HEIGHT;
  bike.front.len = SPRING_LENGTH;
  bike.rear.len = SPRING_LENGTH;
  distance = 0;
  message = '';
  crashSteps = 0;
  prevBike = null;
  render.newRide();
}
startRide();

const held = new Set<string>();

function signOf(v: number): Axis {
  return v > 0 ? 1 : v < 0 ? -1 : 0;
}

// Sums held keys per axis, keeps sign. Opposite keys cancel.
function controlsNow(): Controls {
  let throttle = 0;
  let lean = 0;
  for (const k of held) {
    if (k === 'arrowup' || k === 'w') throttle += 1;
    else if (k === 'arrowdown' || k === 's') throttle -= 1;
    else if (k === 'arrowleft' || k === 'a') lean -= 1;
    else if (k === 'arrowright' || k === 'd') lean += 1;
  }
  return { throttle: signOf(throttle), lean: signOf(lean) };
}

window.addEventListener('keydown', (e: KeyboardEvent) => {
  if (e.key.startsWith('Arrow')) e.preventDefault();
  if (e.repeat) return;
  const k = e.key.toLowerCase();
  if (k === 'r') {
    startRide();
    return;
  }
  if (CONTROL_KEYS.has(k)) held.add(k);
});

window.addEventListener('keyup', (e: KeyboardEvent) => {
  held.delete(e.key.toLowerCase());
});

// The window losing focus releases each key.
window.addEventListener('blur', () => {
  held.clear();
});

let accumulator = 0;
let last = 0; // ms timestamp of last frame; 0 before first frame
let running = false;
let rafId = 0;

function snapshot(bike: Bike): BikeState {
  return {
    x: bike.pos.x,
    y: bike.pos.y,
    angle: bike.angle,
    frontLen: bike.front.len,
    rearLen: bike.rear.len,
    frontX: bike.front.pos.x,
    frontY: bike.front.pos.y,
    rearX: bike.rear.pos.x,
    rearY: bike.rear.pos.y,
  };
}

function afterStep(): void {
  // Distance: x of front wheel past start point, whole metres.
  const d = Math.max(0, Math.floor(world.bike.front.pos.x - FLAG_X));
  distance = d;
  if (d > best) best = d;
  // Head crash shows Crashed; physics runs on one second, then new ride.
  if (world.crash !== null) {
    if (message === '') {
      message = 'Crashed';
      crashSteps = 0;
    } else {
      crashSteps += 1;
      if (crashSteps >= CRASH_RESTART_STEPS) startRide();
    }
  }
}

function frame(now: number): void {
  const dt = last === 0 ? 0 : (now - last) / 1000;
  last = now;
  accumulator += dt;
  generator.ensureAhead(world.bike.pos.x);
  const pts = generator.points();
  if (pts.length > appended) {
    world.appendTrack(pts.slice(appended));
    appended = pts.length;
  }
  let steps = 0;
  const controls = controlsNow();
  while (accumulator >= FIXED_STEP && steps < MAX_STEPS_PER_FRAME) {
    accumulator -= FIXED_STEP;
    prevBike = snapshot(world.bike);
    world.step(controls);
    steps += 1;
    afterStep();
  }
  // Long pause makes game slower, not faster: drop rest of accumulator.
  if (steps === MAX_STEPS_PER_FRAME && accumulator >= FIXED_STEP) accumulator = 0;
  const after = snapshot(world.bike);
  const ride: Ride = { distance, best, message, startX: FLAG_X };
  render.draw({
    before: prevBike ?? after,
    after,
    fraction: accumulator / FIXED_STEP,
    lean: controls.lean,
    ride,
    track: world.track,
    width: canvas.width,
    height: canvas.height,
    dpr: window.devicePixelRatio,
    dt,
  });
  if (running) rafId = requestAnimationFrame(frame);
}

function resize(): void {
  const ratio = window.devicePixelRatio;
  canvas.width = Math.round(window.innerWidth * ratio);
  canvas.height = Math.round(window.innerHeight * ratio);
}
resize();
window.addEventListener('resize', resize);

// Page hidden stops loop; page showing restarts loop with empty accumulator.
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    running = false;
    cancelAnimationFrame(rafId);
  } else {
    running = true;
    accumulator = 0;
    last = 0;
    rafId = requestAnimationFrame(frame);
  }
});

running = true;
rafId = requestAnimationFrame(frame);
