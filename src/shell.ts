// Shell layer: keys, selector, frame loop, track growth and game rules of game.yaml.
// Page boots game; ride rules run without DOM, so headless checks drive them.

import { GRAVITY_LEVELS, type GravityLevel, LEAGUES, type LeagueName } from './inputs.ts';
import { type Controls, STEP_DT, World } from './physics.ts';
import { capturePose, type Pose, Renderer, type Ride } from './render.ts';
import { DIFFICULTY_DEFAULT, DIFFICULTY_MAX, DIFFICULTY_MIN, type Difficulty, TrackGenerator } from './tracks.ts';

const SEED = 1234567;
const SPAWN_X = 4; // m past start flag, so pole stands clear of bike
const TRACK_AHEAD = 70; // m of track grown ahead of bike
const MAX_STEPS = 16; // steps in one frame; shell drops rest of accumulator
const CRASH_LINGER = 240; // physics steps after head crash: one game second

export interface Settings {
  difficulty: Difficulty;
  league: LeagueName;
  gravity: GravityLevel;
}

// The page opens on difficulty 0.5, 175cc and 1G, of game.yaml.
export const settings: Settings = { difficulty: DIFFICULTY_DEFAULT, league: '175cc', gravity: 1 };
export const bests = new Map<string, number>(); // best distance per rideKey of the settings

export function rideKey(s: Settings): string {
  return `${s.difficulty.toFixed(2)} ${s.league} ${s.gravity}G`;
}

const renderer = new Renderer();
let generator: TrackGenerator;
let currentKey = '';
export let ride: Ride;
let from: Pose;
let to: Pose;
let crashSteps = -1;
let steps = 0; // total physics steps; game time is steps times fixed dt

export function newRide(): void {
  generator = new TrackGenerator(SEED, settings.difficulty);
  generator.ensureAhead(SPAWN_X, TRACK_AHEAD);
  const world = new World({
    league: LEAGUES[settings.league],
    gravityLevel: settings.gravity,
    x: SPAWN_X,
    track: generator.points,
  });
  currentKey = rideKey(settings);
  ride = { world, distance: 0, best: bests.get(currentKey) ?? 0, message: '' };
  from = capturePose(world);
  to = from;
  crashSteps = -1;
  renderer.recenter();
}

// Grow track ahead of the bike; feed new points to physics.
function extendTrack(): void {
  const t = ride.world.track;
  generator.ensureAhead(ride.world.frame.pos.x, TRACK_AHEAD);
  while (t.length < generator.points.length) {
    const p = generator.points[t.length];
    if (p === undefined) break;
    ride.world.addTrackPoint(p);
  }
}

export function stepGame(ctl: Controls): void {
  const world = ride.world;
  world.step(ctl);
  steps += 1;
  extendTrack();
  to = capturePose(world);
  if (crashSteps < 0 && world.crashCause !== null) {
    ride.message = 'Crashed';
    crashSteps = 0;
  } else if (crashSteps >= 0) {
    crashSteps += 1;
    if (crashSteps === CRASH_LINGER) newRide();
  }
  ride.distance = Math.max(0, Math.floor(world.front.pos.x - SPAWN_X));
  if (ride.distance > ride.best) {
    ride.best = ride.distance;
    bests.set(currentKey, ride.best);
  }
}

// Difficulty is one slider 0 to 1; league and gravity rows stay button groups.
// choose guards indexes for the type checker.
const LEAGUE_NAMES = Object.keys(LEAGUES) as LeagueName[];
const levels = [
  {
    labels: LEAGUE_NAMES,
    index: () => LEAGUE_NAMES.indexOf(settings.league),
    choose: (i: number) => {
      settings.league = LEAGUE_NAMES[i] ?? '175cc';
    },
  },
  {
    labels: GRAVITY_LEVELS.map((g) => `${g}G`),
    index: () => GRAVITY_LEVELS.indexOf(settings.gravity),
    choose: (i: number) => {
      settings.gravity = GRAVITY_LEVELS[i] ?? 1;
    },
  },
];

function runGame(canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D, selector: HTMLElement): void {
  const held = { gas: false, brake: false, back: false, forward: false };
  const keys: Record<string, keyof typeof held> = {
    ArrowUp: 'gas',
    KeyW: 'gas',
    ArrowDown: 'brake',
    KeyS: 'brake',
    ArrowLeft: 'back',
    KeyA: 'back',
    ArrowRight: 'forward',
    KeyD: 'forward',
  };
  function plainKey(e: KeyboardEvent): boolean {
    return !e.ctrlKey && !e.metaKey && !e.altKey;
  }
  window.addEventListener('keydown', (e) => {
    if (e.repeat) return;
    const action = keys[e.code];
    if (action !== undefined) {
      const plain = plainKey(e);
      if (plain) e.preventDefault();
      held[action] = plain; // modifier owns chord: release, do not drive
      return;
    }
    if (e.code === 'KeyR' && plainKey(e)) newRide();
  });
  window.addEventListener('keyup', (e) => {
    const action = keys[e.code];
    if (action !== undefined) held[action] = false;
  });
  function releaseKeys(): void {
    held.gas = false;
    held.brake = false;
    held.back = false;
    held.forward = false;
  }
  // Sum the held keys per axis and keep the sign; opposite keys cancel.
  function controls(): Controls {
    const throttle = (held.gas ? 1 : 0) - (held.brake ? 1 : 0);
    const lean = (held.forward ? 1 : 0) - (held.back ? 1 : 0);
    return { throttle: Math.sign(throttle) as -1 | 0 | 1, lean: Math.sign(lean) as -1 | 0 | 1 };
  }

  // Difficulty row: label, slider 0 to 1, readout. Each step starts a new ride; release
  // returns focus to ride keys.
  const diffLine = document.createElement('div');
  const diffLabel = document.createElement('span');
  diffLabel.textContent = 'Difficulty';
  const diffSlider = document.createElement('input');
  diffSlider.type = 'range';
  diffSlider.min = String(DIFFICULTY_MIN);
  diffSlider.max = String(DIFFICULTY_MAX);
  diffSlider.step = '0.01';
  diffSlider.value = String(settings.difficulty);
  const diffReadout = document.createElement('span');
  diffLine.append(diffLabel, diffSlider, diffReadout);
  selector.append(diffLine);
  const rows: HTMLButtonElement[][] = levels.map((row, r) => {
    const line = document.createElement('div');
    const buttons = row.labels.map((label, b) => {
      const el = document.createElement('button');
      el.type = 'button';
      el.textContent = label;
      el.dataset.row = String(r);
      el.dataset.level = String(b);
      line.append(el);
      return el;
    });
    selector.append(line);
    return buttons;
  });
  function paint(): void {
    diffSlider.value = String(settings.difficulty);
    diffReadout.textContent = settings.difficulty.toFixed(2);
    rows.forEach((buttons, r) => {
      const selected = levels[r]?.index();
      buttons.forEach((el, b) => {
        el.setAttribute('aria-pressed', String(b === selected));
      });
    });
  }
  diffSlider.addEventListener('input', () => {
    settings.difficulty = Number(diffSlider.value);
    paint();
    newRide();
  });
  diffSlider.addEventListener('change', () => diffSlider.blur());
  // A click keeps no focus, so ride keys reach physics; the slider keeps its own mousedown.
  selector.addEventListener('mousedown', (e) => {
    if (!(e.target instanceof HTMLInputElement)) e.preventDefault();
  });
  selector.addEventListener('click', (e) => {
    const el = e.target;
    const button = el instanceof Element ? el.closest('button') : null;
    if (!(button instanceof HTMLButtonElement)) return;
    const r = Number(button.dataset.row);
    const b = Number(button.dataset.level);
    levels[r]?.choose(b);
    paint();
    newRide();
  });
  paint();

  let acc = 0;
  let last = 0;
  let raf = 0;

  function frame(now: number): void {
    raf = requestAnimationFrame(frame);
    if (last === 0) last = now;
    acc += (now - last) / 1000;
    last = now;
    const ctl = controls();
    let ran = 0;
    while (acc >= STEP_DT && ran < MAX_STEPS) {
      from = to;
      stepGame(ctl);
      acc -= STEP_DT;
      ran += 1;
    }
    if (acc >= STEP_DT) acc = 0; // long pause slows game and never skips it ahead
    const f = acc / STEP_DT;
    // Controls act on physics only until a crash, and the rider pose follows that same lean.
    const lean = ride.world.crashCause === null ? ctl.lean : 0;
    renderer.draw(ctx, ride, from, f, (steps + f) * STEP_DT, lean);
  }

  function startLoop(): void {
    if (raf === 0) {
      acc = 0;
      last = 0;
      raf = requestAnimationFrame(frame);
    }
  }
  function stopLoop(): void {
    if (raf !== 0) {
      cancelAnimationFrame(raf);
      raf = 0;
    }
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      releaseKeys();
      stopLoop();
    } else {
      startLoop();
    }
  });
  window.addEventListener('blur', releaseKeys);

  function resize(): void {
    const ratio = window.devicePixelRatio;
    canvas.width = Math.round(window.innerWidth * ratio);
    canvas.height = Math.round(window.innerHeight * ratio);
  }
  resize();
  window.addEventListener('resize', resize);

  newRide();
  startLoop();
}

export function boot(): void {
  const canvas = document.querySelector<HTMLCanvasElement>('#game');
  if (!canvas) throw new Error('canvas #game is missing');
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas 2d context is unavailable');
  const selector = document.getElementById('selector');
  if (!selector) throw new Error('selector #selector is missing');
  runGame(canvas, ctx, selector);
}
