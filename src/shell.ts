// Shell layer. Runs loop, maps keys to controls, holds game.yaml rules.
import { BIKE, LEAGUES, type LeagueId } from './inputs.ts';
import { type Controls, type Crash, type Vec2, World } from './physics.ts';
import { type Hud, type Pose, poseOf, Renderer } from './render.ts';
import { type Difficulty, Track } from './tracks.ts';

// Test hook for headless checks: read ride, force crash.
interface RideDebug {
  readonly distance: number;
  readonly best: number;
  readonly message: string;
  readonly crash: Crash | null;
  readonly airborne: boolean;
  readonly riderPose: number;
  forceCrash(): void;
}

declare global {
  interface Window {
    __ride?: RideDebug;
  }
}

// Page opens on Medium, 175cc and 1G.
const SEED = 42;
const DIFFICULTY: Difficulty = 'medium';
const LEAGUE: LeagueId = '175cc';
const GRAVITY_LEVEL = 1;
const STEP = BIKE.step;
const MAX_STEPS = 5; // steps per frame, then drop the rest
const AHEAD = 100; // track extension past the front wheel, m
const CRASH_WAIT = 1; // s of physics after the crash

const canvas = document.querySelector<HTMLCanvasElement>('#game');
if (!canvas) throw new Error('canvas #game is missing');
const renderer = new Renderer(canvas);
renderer.resize();
window.addEventListener('resize', () => renderer.resize());

const track = new Track(SEED, DIFFICULTY);
let world = new World(LEAGUES[LEAGUE], GRAVITY_LEVEL);
let lineIdx = world.track.points.length;
let best = 0;
let distance = 0;
let message = '';
let crashTime: number | null = null;
let gameT = 0;
let before: Pose = poseOf(world.bike);
let after: Pose = before;

// Extend track ahead of bike, copy new points to world line.
function extend(): void {
  track.extendTo(world.bike.front.x + AHEAD);
  const pts = track.line.points;
  while (lineIdx < pts.length) {
    const p = pts[lineIdx] as Vec2;
    lineIdx++;
    world.track.addPoint(p.x, p.y);
  }
}

// New ride on same track. Keeps no ride state but settings and best distance.
function newRide(): void {
  world = new World(LEAGUES[LEAGUE], GRAVITY_LEVEL);
  lineIdx = world.track.points.length;
  before = poseOf(world.bike);
  after = before;
  crashTime = null;
  gameT = 0;
  message = '';
  distance = 0;
  extend();
}

// Held keys summed on each axis, kept to -1, 0 or 1.
const held = new Set<string>();
function controls(): Controls {
  let throttle = 0;
  let lean = 0;
  for (const c of held) {
    if (c === 'ArrowUp' || c === 'KeyW') throttle += 1;
    else if (c === 'ArrowDown' || c === 'KeyS') throttle -= 1;
    else if (c === 'ArrowLeft' || c === 'KeyA') lean -= 1;
    else if (c === 'ArrowRight' || c === 'KeyD') lean += 1;
  }
  return { throttle: Math.max(-1, Math.min(1, throttle)), lean: Math.max(-1, Math.min(1, lean)) };
}

const GAME_KEYS = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'KeyW', 'KeyA', 'KeyS', 'KeyD']);
window.addEventListener('keydown', (e) => {
  if (e.code === 'KeyR') {
    if (!e.repeat) newRide();
    return;
  }
  if (GAME_KEYS.has(e.code)) {
    e.preventDefault();
    held.add(e.code);
  }
});
window.addEventListener('keyup', (e) => {
  held.delete(e.code);
});
// Focus loss releases each key.
window.addEventListener('blur', () => held.clear());

// One frame loop with a time accumulator. Game time advances only by the steps.
let acc = 0;
let last = performance.now();
let raf = 0;
let running = false;

function frame(now: number): void {
  raf = requestAnimationFrame(frame);
  const dt = Math.max(0, (now - last) / 1000);
  last = now;
  acc += dt;
  const ctl = controls();
  let n = 0;
  while (acc >= STEP && n < MAX_STEPS) {
    before = after;
    world.step(ctl);
    after = poseOf(world.bike);
    acc -= STEP;
    gameT += STEP;
    n++;
  }
  if (n === MAX_STEPS) acc %= STEP; // drop the rest of the accumulator
  extend();
  distance = Math.max(0, Math.floor(after.fx));
  if (distance > best) best = distance;
  if (world.crash !== null) {
    if (crashTime === null) crashTime = gameT;
    message = 'Crashed';
    if (gameT - crashTime >= CRASH_WAIT) newRide();
  }
  const hud: Hud = { distance, best, message };
  renderer.draw(world.track, before, after, acc / STEP, ctl.lean, dt, hud);
}

function start(): void {
  if (running) return;
  running = true;
  last = performance.now();
  acc = 0;
  raf = requestAnimationFrame(frame);
}

// Page hidden stops the loop. Page shown starts it with an empty accumulator.
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    if (running) {
      running = false;
      cancelAnimationFrame(raf);
    }
  } else start();
});

extend();
start();

window.__ride = {
  get distance() {
    return distance;
  },
  get best() {
    return best;
  },
  get message() {
    return message;
  },
  get crash() {
    return world.crash;
  },
  get airborne() {
    return !world.bike.contactFront && !world.bike.contactRear;
  },
  get riderPose() {
    return renderer.riderPose;
  },
  forceCrash() {
    if (world.crash === null) world.crash = 'head';
  },
};
