import { FIXED_STEP, type LeagueName } from './inputs.ts';
import { type Controls, World } from './physics.ts';
import { type BikePose, capturePose, Renderer } from './render.ts';
import { TrackGenerator } from './tracks.ts';

const canvas = document.querySelector<HTMLCanvasElement>('#game');
if (!canvas) throw new Error('canvas #game is missing');
const context = canvas.getContext('2d');
if (!context) throw new Error('canvas 2d context is unavailable');

const renderer = new Renderer(canvas, context);
const TRACK_SEED = 2004;
const DIFFICULTY = 'medium';
const LEAGUE: LeagueName = '175cc';
const GRAVITY_LEVEL = 1;
const TRACK_AHEAD = 200;
const MAX_STEPS = 12;
const CRASH_HOLD = 1;

const generator = new TrackGenerator(TRACK_SEED, DIFFICULTY);
generator.extend(TRACK_AHEAD);

let world = new World(generator.track, LEAGUE, GRAVITY_LEVEL);
let previous: BikePose = capturePose(world);
let startX = world.wheels[0].position.x;
let distance = 0;
let bestDistance = 0;
let crashSeconds = 0;
let message: string | null = null;
let gameTime = 0;
let accumulator = 0;
let lastTime = performance.now();
let animation = 0;

const held = new Set<string>();
const GAS_KEYS = new Set(['arrowup', 'w']);
const BRAKE_KEYS = new Set(['arrowdown', 's']);
const BACK_KEYS = new Set(['arrowleft', 'a']);
const FORWARD_KEYS = new Set(['arrowright', 'd']);
const RIDE_KEYS = new Set([...GAS_KEYS, ...BRAKE_KEYS, ...BACK_KEYS, ...FORWARD_KEYS]);

function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
}

function axis(positive: ReadonlySet<string>, negative: ReadonlySet<string>): -1 | 0 | 1 {
  let total = 0;
  for (const key of positive) if (held.has(key)) total += 1;
  for (const key of negative) if (held.has(key)) total -= 1;
  if (total > 0) return 1;
  if (total < 0) return -1;
  return 0;
}

function readControls(): Controls {
  return { throttle: axis(GAS_KEYS, BRAKE_KEYS), lean: axis(FORWARD_KEYS, BACK_KEYS) };
}

function newRide(): void {
  world = new World(generator.track, LEAGUE, GRAVITY_LEVEL);
  previous = capturePose(world);
  startX = world.wheels[0].position.x;
  distance = 0;
  crashSeconds = 0;
  message = null;
  renderer.reset();
}

function extendTrack(): void {
  generator.extend(world.frame.position.x + TRACK_AHEAD);
}

function updateDistance(): void {
  distance = Math.max(0, Math.floor(world.wheels[0].position.x - startX));
  if (distance > bestDistance) bestDistance = distance;
}

function stepRide(): void {
  previous = capturePose(world);
  world.step(readControls());
  gameTime += FIXED_STEP;
  extendTrack();
  updateDistance();
  if (world.crash === 'head') {
    message = 'Crashed';
    crashSeconds += FIXED_STEP;
    if (crashSeconds >= CRASH_HOLD) newRide();
  }
}

function draw(alpha: number, elapsed: number): void {
  renderer.draw({
    world,
    previous,
    alpha,
    track: generator.track,
    time: gameTime,
    elapsed,
    lean: world.crash === 'none' ? readControls().lean : 0,
    distance,
    bestDistance,
    message,
  });
}

function loop(now: number): void {
  animation = requestAnimationFrame(loop);
  const elapsed = clamp((now - lastTime) / 1000, 0, 0.1);
  lastTime = now;
  accumulator += elapsed;
  let steps = 0;
  while (accumulator >= FIXED_STEP && steps < MAX_STEPS) {
    accumulator -= FIXED_STEP;
    stepRide();
    steps += 1;
  }
  if (steps === MAX_STEPS && accumulator >= FIXED_STEP) accumulator = 0;
  draw(clamp(accumulator / FIXED_STEP, 0, 1), elapsed);
}

function startLoop(): void {
  if (animation !== 0) return;
  lastTime = performance.now();
  accumulator = 0;
  previous = capturePose(world);
  animation = requestAnimationFrame(loop);
}

function stopLoop(): void {
  if (animation === 0) return;
  cancelAnimationFrame(animation);
  animation = 0;
}

function resize(): void {
  const ratio = window.devicePixelRatio || 1;
  renderer.resize(window.innerWidth * ratio, window.innerHeight * ratio);
}

function onKeyDown(event: KeyboardEvent): void {
  const key = event.key.toLowerCase();
  if (RIDE_KEYS.has(key)) {
    event.preventDefault();
    held.add(key);
  }
  if (key === 'r' && !event.repeat) {
    event.preventDefault();
    newRide();
  }
}

function onKeyUp(event: KeyboardEvent): void {
  held.delete(event.key.toLowerCase());
}

function releaseKeys(): void {
  held.clear();
}

window.addEventListener('keydown', onKeyDown);
window.addEventListener('keyup', onKeyUp);
window.addEventListener('blur', releaseKeys);
window.addEventListener('resize', resize);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') {
    releaseKeys();
    stopLoop();
  } else {
    startLoop();
  }
});

resize();
newRide();
startLoop();
