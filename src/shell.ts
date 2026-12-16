import {
  FIXED_STEP,
  GRAVITY_LEVELS,
  type GravityLevel,
  LEAGUE_NAMES,
  type LeagueName,
  physicsSettings,
} from './inputs.ts';
import { clamp } from './line.ts';
import { type Controls, World } from './physics.ts';
import { type BikePose, capturePose, Renderer } from './render.ts';
import { DIFFICULTY_MAX, DIFFICULTY_MIN, TrackGenerator } from './tracks.ts';

function required<T extends Element>(selector: string): T {
  const element = document.querySelector<T>(selector);
  if (!element) throw new Error(`the page has no ${selector}`);
  return element;
}

const canvas = required<HTMLCanvasElement>('#game');
const menu = required<HTMLDivElement>('#menu');
const context = canvas.getContext('2d');
if (!context) throw new Error('canvas 2d context is unavailable');

const renderer = new Renderer(canvas, context);
const TRACK_SEED = 2004;
const TRACK_AHEAD = 200;
const MAX_STEPS = 12;
const CRASH_HOLD = 1;

type Settings = {
  difficulty: number;
  league: LeagueName;
  gravity: GravityLevel;
};

const settings: Settings = { difficulty: 50, league: '175cc', gravity: 1 };

let generator = createTrack();
let world = new World(generator.track, physicsSettings(settings.league, settings.gravity));
let previous: BikePose = capturePose(world);
let startX = world.wheels[0].position.x;
let distance = 0;
let crashSeconds = 0;
let message: string | null = null;
let gameTime = 0;
let accumulator = 0;
let lastTime = performance.now();
let animation = 0;

const bestDistances = new Map<string, number>();

const held = new Set<string>();
const GAS_KEYS = new Set(['arrowup', 'w']);
const BRAKE_KEYS = new Set(['arrowdown', 's']);
const BACK_KEYS = new Set(['arrowleft', 'a']);
const FORWARD_KEYS = new Set(['arrowright', 'd']);
const RIDE_KEYS = new Set([...GAS_KEYS, ...BRAKE_KEYS, ...BACK_KEYS, ...FORWARD_KEYS]);

type Choice<T> = { readonly value: T; readonly label: string };

const LEAGUE_CHOICES: readonly Choice<LeagueName>[] = LEAGUE_NAMES.map((name) => ({ value: name, label: name }));
const GRAVITY_CHOICES: readonly Choice<GravityLevel>[] = GRAVITY_LEVELS.map((level) => ({
  value: level,
  label: `${level}G`,
}));

function createTrack(): TrackGenerator {
  const track = new TrackGenerator(TRACK_SEED, settings.difficulty / 100);
  track.extend(TRACK_AHEAD);
  return track;
}

function settingsKey(): string {
  return `${settings.difficulty}/${settings.league}/${settings.gravity}`;
}

function bestDistance(): number {
  return bestDistances.get(settingsKey()) ?? 0;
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

function addRow<K extends keyof Settings>(name: string, choices: readonly Choice<Settings[K]>[], key: K): void {
  const row = document.createElement('div');
  row.className = 'row';
  row.setAttribute('role', 'group');
  row.setAttribute('aria-label', name);
  for (const choice of choices) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = choice.label;
    button.setAttribute('aria-pressed', String(choice.value === settings[key]));
    button.addEventListener('click', () => {
      button.blur();
      applySetting(key, choice.value);
    });
    row.append(button);
  }
  menu.append(row);
}

function addDifficultyRow(): void {
  const row = document.createElement('div');
  row.className = 'row';
  const label = document.createElement('span');
  label.className = 'name';
  label.textContent = 'Difficulty';
  const slider = document.createElement('input');
  slider.type = 'range';
  slider.min = String(DIFFICULTY_MIN * 100);
  slider.max = String(DIFFICULTY_MAX * 100);
  slider.step = '1';
  slider.value = String(settings.difficulty);
  slider.setAttribute('aria-label', 'Difficulty');
  const output = document.createElement('output');
  output.textContent = String(settings.difficulty);
  slider.addEventListener('input', () => {
    output.textContent = slider.value;
  });
  slider.addEventListener('change', () => {
    slider.blur();
    applyDifficulty(Number(slider.value));
  });
  row.append(label, slider, output);
  menu.append(row);
}

function buildSelector(): void {
  menu.replaceChildren();
  addDifficultyRow();
  addRow('League', LEAGUE_CHOICES, 'league');
  addRow('Gravity', GRAVITY_CHOICES, 'gravity');
}

function applySetting<K extends keyof Settings>(key: K, value: Settings[K]): void {
  settings[key] = value;
  newRide();
  buildSelector();
}

function applyDifficulty(value: number): void {
  if (settings.difficulty === value) return;
  settings.difficulty = value;
  generator = createTrack();
  newRide();
}

function newRide(): void {
  world = new World(generator.track, physicsSettings(settings.league, settings.gravity));
  previous = capturePose(world);
  startX = world.wheels[0].position.x;
  distance = 0;
  crashSeconds = 0;
  message = null;
  gameTime = 0;
  accumulator = 0;
  renderer.reset();
}

function extendTrack(): void {
  generator.extend(world.frame.position.x + TRACK_AHEAD);
}

function updateDistance(): void {
  if (world.crash !== 'none') return;
  distance = Math.max(0, Math.floor(world.wheels[0].position.x - startX));
  if (distance > bestDistance()) bestDistances.set(settingsKey(), distance);
}

function stepRide(): void {
  previous = capturePose(world);
  world.step(readControls());
  gameTime += FIXED_STEP;
  extendTrack();
  if (world.crash === 'none') {
    updateDistance();
  } else {
    message = 'Crashed';
    crashSeconds += FIXED_STEP;
    if (crashSeconds >= CRASH_HOLD) newRide();
  }
}

function draw(alpha: number, elapsed: number): void {
  canvas.dataset.distance = String(distance);
  canvas.dataset.difficulty = String(settings.difficulty);
  canvas.dataset.best = String(bestDistance());
  canvas.dataset.message = message ?? '';
  canvas.dataset.crash = world.crash;
  canvas.dataset.air = world.wheels.every((wheel) => !wheel.contact) ? 'true' : 'false';
  canvas.dataset.lean = String(world.crash === 'none' ? readControls().lean : 0);
  renderer.draw({
    world,
    previous,
    alpha,
    track: generator.track,
    time: gameTime,
    elapsed,
    lean: world.crash === 'none' ? readControls().lean : 0,
    distance,
    bestDistance: bestDistance(),
    message,
  });
}

function loop(now: number): void {
  animation = requestAnimationFrame(loop);
  const elapsed = Math.max(0, (now - lastTime) / 1000);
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
  const slider = event.target instanceof HTMLInputElement && event.target.type === 'range';
  const sliderKey = slider && key.startsWith('arrow');
  if (RIDE_KEYS.has(key) && !sliderKey) {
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

menu.addEventListener('mousedown', (event) => {
  if (event.target instanceof Element && event.target.closest('input[type="range"]')) return;
  event.preventDefault();
});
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
buildSelector();
newRide();
startLoop();
