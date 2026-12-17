// Shell layer: loop, keys and rules of game.yaml. See docs/spec/architecture.yaml.

import { type Axis, type Bike, type Controls, FIXED_STEP, World } from './physics.ts';
import { type LeagueName, SPRING_LENGTH, WHEELBASE } from './physics-inputs.ts';
import { type BikeState, Render, type Ride } from './render.ts';
import { type Difficulty, type Point, TrackGenerator } from './tracks.ts';

// The page opens on Medium, 175cc and 1G.
const DEFAULT_DIFFICULTY: Difficulty = 'medium';
const DEFAULT_LEAGUE: LeagueName = '175cc';
const DEFAULT_GRAVITY_LEVEL = 1;
// The levels of each setting, in selector row order.
const DIFFICULTY_LEVELS: readonly Difficulty[] = ['easy', 'medium', 'hard'];
const LEAGUE_LEVELS: readonly LeagueName[] = ['100cc', '175cc', '220cc', '325cc'];
const GRAVITY_LEVELS: readonly number[] = [0.5, 0.75, 1, 1.25, 1.5];
const DIFFICULTY_LABELS: Record<Difficulty, string> = { easy: 'Easy', medium: 'Medium', hard: 'Hard' };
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
let message = '';
let crashSteps = 0;
let prevBike: BikeState | null = null;
// The current settings and the best distance of each set of settings.
let difficulty: Difficulty = DEFAULT_DIFFICULTY;
let league: LeagueName = DEFAULT_LEAGUE;
let gravityLevel = DEFAULT_GRAVITY_LEVEL;
const bests = new Map<string, number>();

function settingsKey(): string {
  return `${difficulty}|${league}|${gravityLevel}`;
}

function bestNow(): number {
  return bests.get(settingsKey()) ?? 0;
}

// New ride: bike drops onto run-in; keeps settings and best distances only.
function startRide(): void {
  generator = new TrackGenerator(SEED, difficulty);
  generator.ensureAhead(START_X + 80);
  world = new World(generator.points(), { league, gravityLevel });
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

// Selector: one row of buttons per setting, at the top right over the canvas.
function queryMenu(): HTMLDivElement {
  const menu = document.querySelector<HTMLDivElement>('#menu');
  if (!menu) throw new Error('#menu is missing');
  return menu;
}

const menu = queryMenu();
const levelButtons: { el: HTMLButtonElement; current: () => boolean }[] = [];

function addRow<T>(
  label: string,
  levels: readonly T[],
  text: (level: T) => string,
  current: (level: T) => boolean,
  pick: (level: T) => void,
): void {
  const row = document.createElement('div');
  row.className = 'setting-row';
  const name = document.createElement('span');
  name.className = 'setting-name';
  name.textContent = label;
  row.appendChild(name);
  for (const level of levels) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = text(level);
    // Click keeps no focus, so ride keys go on to the ride.
    button.addEventListener('mousedown', (e) => e.preventDefault());
    button.addEventListener('click', () => pick(level));
    row.appendChild(button);
    levelButtons.push({ el: button, current: () => current(level) });
  }
  menu.appendChild(row);
}

function syncSelector(): void {
  for (const { el, current } of levelButtons) el.classList.toggle('selected', current());
}

// Level click starts a new ride at once with the new settings.
function changeSetting(apply: () => void): void {
  apply();
  syncSelector();
  startRide();
}

addRow(
  'Difficulty',
  DIFFICULTY_LEVELS,
  (level) => DIFFICULTY_LABELS[level],
  (level) => level === difficulty,
  (level) =>
    changeSetting(() => {
      difficulty = level;
    }),
);
addRow(
  'League',
  LEAGUE_LEVELS,
  (level) => level,
  (level) => level === league,
  (level) =>
    changeSetting(() => {
      league = level;
    }),
);
addRow(
  'Gravity',
  GRAVITY_LEVELS,
  (level) => `${level}G`,
  (level) => level === gravityLevel,
  (level) =>
    changeSetting(() => {
      gravityLevel = level;
    }),
);
syncSelector();

// Read-only hook for browser check: settings, ride and track.
interface GameHook {
  settings: () => { difficulty: Difficulty; league: LeagueName; gravityLevel: number };
  ride: () => { distance: number; best: number };
  track: () => Point[];
}
declare global {
  interface Window {
    __game?: GameHook;
  }
}
window.__game = {
  settings: () => ({ difficulty, league, gravityLevel }),
  ride: () => ({ distance, best: bestNow() }),
  track: () => generator.points(),
};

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
  if (d > bestNow()) bests.set(settingsKey(), d);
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
  const ride: Ride = { distance, best: bestNow(), message, startX: FLAG_X };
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
