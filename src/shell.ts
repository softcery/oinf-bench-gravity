// Shell layer. Runs loop, maps keys to controls, builds the selector, holds game.yaml rules.
import { BIKE, LEAGUES, type LeagueId } from './inputs.ts';
import { type Controls, type Crash, type Vec2, World } from './physics.ts';
import { type Hud, type Pose, poseOf, Renderer } from './render.ts';
import { Track } from './tracks.ts';

// One level per setting, per game.yaml.
interface Settings {
  difficulty: number; // zero to one, from the slider
  league: LeagueId;
  gravity: number; // times the gravity of physics
}

// Headless check hook: read ride and settings, force crash, extend track.
interface RideDebug {
  readonly distance: number;
  readonly best: number;
  readonly message: string;
  readonly settings: Settings;
  readonly crash: Crash | null;
  readonly airborne: boolean;
  readonly riderPose: number;
  trackPoints(): Array<[number, number]>;
  extendTo(x: number): void;
  forceCrash(): void;
}

declare global {
  interface Window {
    __ride?: RideDebug;
  }
}

const SEED = 42;
// Page opens on difficulty 0.5, 175cc and 1G.
const settings: Settings = { difficulty: 0.5, league: '175cc', gravity: 1 };
const STEP = BIKE.step;
const MAX_STEPS = 5; // steps per frame, then drop the rest
const AHEAD = 100; // track extension past the front wheel, m
const CRASH_WAIT = 1; // s of physics after the crash

const canvas = document.querySelector<HTMLCanvasElement>('#game');
if (!canvas) throw new Error('canvas #game is missing');
const renderer = new Renderer(canvas);
renderer.resize(window.innerWidth, window.innerHeight, window.devicePixelRatio);
window.addEventListener('resize', () =>
  renderer.resize(window.innerWidth, window.innerHeight, window.devicePixelRatio),
);

let track = new Track(SEED, settings.difficulty);
let world = new World(LEAGUES[settings.league], settings.gravity);
// Best distance per settings set, for the session.
const bests = new Map<string, number>();

// Key of a settings set. The difficulty quantizes to the slider step.
function settingsKey(s: Settings): string {
  return `${Math.round(s.difficulty * 100)}:${s.league}:${s.gravity}`;
}
let distance = 0;
let message = '';
let crashTime: number | null = null;
let gameT = 0;
let before: Pose = poseOf(world.bike);
let after: Pose = before;

// Extend track ahead of bike, copy new points to world line.
function extend(): void {
  track.extendTo(world.bike.front.x + AHEAD);
  const last = world.track.points[world.track.points.length - 1] as Vec2;
  for (const p of track.pointsAfter(last.x)) world.track.addPoint(p.x, p.y);
}

// New ride on same track. Keeps no ride state but settings and best distance.
function newRide(): void {
  world = new World(LEAGUES[settings.league], settings.gravity);
  renderer.resetRiderPose();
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

// Selector: the difficulty slider and one button row per setting, top right,
// over the canvas.
const menuEl = document.querySelector<HTMLDivElement>('#menu');
if (!menuEl) throw new Error('menu #menu is missing');
const menu = menuEl;

const diffElRaw = document.querySelector<HTMLInputElement>('#difficulty');
const diffValElRaw = document.querySelector<HTMLElement>('#difficulty-value');
if (!diffElRaw || !diffValElRaw) throw new Error('difficulty slider is missing');
const diffEl = diffElRaw;
const diffValEl = diffValElRaw;

// Mark the level selected in each row.
function mark(): void {
  const on = [settings.league, `${settings.gravity}G`];
  for (const b of menu.querySelectorAll('button')) {
    b.classList.toggle('on', on.includes(b.textContent ?? ''));
  }
  diffValEl.textContent = String(Math.round(settings.difficulty * 100));
}

function row(values: string[], pick: (value: string) => void): void {
  const r = document.createElement('div');
  for (const v of values) {
    const b = document.createElement('button');
    b.textContent = v;
    b.addEventListener('click', () => {
      pick(v);
      b.blur(); // keep no focus, ride keys keep working
    });
    r.appendChild(b);
  }
  menu.appendChild(r);
}

diffEl.addEventListener('input', () => {
  const d = Number.parseFloat(diffEl.value) / 100;
  if (d !== settings.difficulty) {
    settings.difficulty = d;
    track = new Track(SEED, d); // the track points change with the difficulty only
    newRide();
    mark();
  }
});
row(['100cc', '175cc', '220cc', '325cc'], (v) => {
  settings.league = v as LeagueId;
  newRide();
  mark();
});
row(['0.5G', '0.75G', '1G', '1.25G', '1.5G'], (v) => {
  settings.gravity = Number.parseFloat(v.slice(0, -1));
  newRide();
  mark();
});
mark();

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
  const k = settingsKey(settings);
  if (distance > (bests.get(k) ?? 0)) bests.set(k, distance);
  if (world.crash !== null) {
    if (crashTime === null) crashTime = gameT;
    message = 'Crashed';
    if (gameT - crashTime >= CRASH_WAIT) newRide();
  }
  const hud: Hud = { distance, best: bests.get(k) ?? 0, message };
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
    return bests.get(settingsKey(settings)) ?? 0;
  },
  get message() {
    return message;
  },
  get settings() {
    return { ...settings };
  },
  get crash() {
    return world.crash;
  },
  get airborne() {
    return !world.bike.contactFront && !world.bike.contactRear;
  },
  trackPoints() {
    return world.track.points.map((p) => [p.x, p.y] as [number, number]);
  },
  extendTo(x: number): void {
    track.extendTo(x);
    extend();
  },
  get riderPose() {
    return renderer.riderPose;
  },
  forceCrash() {
    if (world.crash === null) world.crash = 'head';
  },
};
