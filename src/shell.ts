import { GRAVITY_LEVELS, type GravityLevel, LEAGUES, type LeagueId } from './physical-inputs.ts';
import { type Axis, type Bike, type Controls, FIXED_STEP, PhysicsWorld, TrackLine } from './physics.ts';
import { Renderer, type Ride } from './render.ts';
import { DIFFICULTY_DEFAULT, DIFFICULTY_MAX, DIFFICULTY_MIN, TrackGenerator } from './tracks.ts';

interface Settings {
  difficulty: number;
  league: LeagueId;
  gravity: GravityLevel;
}

interface SettingOption<T> {
  value: T;
  label: string;
}

const SEED = 1;
const DEFAULT_SETTINGS: Settings = { difficulty: DIFFICULTY_DEFAULT, league: '175cc', gravity: 1 };
const LEAGUE_OPTIONS: readonly SettingOption<LeagueId>[] = [
  { value: '100cc', label: '100cc' },
  { value: '175cc', label: '175cc' },
  { value: '220cc', label: '220cc' },
  { value: '325cc', label: '325cc' },
];
const GRAVITY_OPTIONS: readonly SettingOption<GravityLevel>[] = GRAVITY_LEVELS.map((value) => ({
  value,
  label: `${value}G`,
}));
const DROP_HEIGHT = 0.25;
const MAX_STEPS_PER_FRAME = 20;
const CRASH_RESTART_TIME = 1;
const TRACK_AHEAD = 40;
const GAS_KEYS = ['ArrowUp', 'w'] as const;
const BRAKE_KEYS = ['ArrowDown', 's'] as const;
const LEAN_FORWARD_KEYS = ['ArrowRight', 'd'] as const;
const LEAN_BACK_KEYS = ['ArrowLeft', 'a'] as const;
const RIDE_KEYS = new Set<string>([...GAS_KEYS, ...BRAKE_KEYS, ...LEAN_FORWARD_KEYS, ...LEAN_BACK_KEYS]);

interface Session {
  generator: TrackGenerator;
  track: TrackLine;
  world: PhysicsWorld;
  previousBike: Bike;
  trackPointCount: number;
  crashElapsed: number;
  distance: number;
}

function cloneBike(bike: Bike): Bike {
  return {
    frame: { ...bike.frame },
    frontWheel: { ...bike.frontWheel },
    rearWheel: { ...bike.rearWheel },
  };
}

function distanceOf(world: PhysicsWorld, track: TrackLine): number {
  const startX = track.startX;
  return Math.max(0, Math.floor(world.bike.frontWheel.x - startX));
}

function settingsKey(settings: Settings): string {
  return `${settings.difficulty}:${settings.league}:${settings.gravity}`;
}

function createRide(settings: Settings): Session {
  const generator = new TrackGenerator(SEED, settings.difficulty);
  generator.extendAhead(0, 60);
  const points = generator.points;
  const track = new TrackLine(points, generator.startX);
  const world = new PhysicsWorld(track, LEAGUES[settings.league], settings.gravity, { dropHeight: DROP_HEIGHT });
  return {
    generator,
    track,
    world,
    previousBike: cloneBike(world.bike),
    trackPointCount: points.length,
    crashElapsed: 0,
    distance: distanceOf(world, track),
  };
}

function queryElement<T extends Element>(selector: string): T {
  const element = document.querySelector<T>(selector);
  if (!element) throw new Error(`${selector} is missing`);
  return element;
}

const canvas = queryElement<HTMLCanvasElement>('#game');
const renderer = new Renderer(canvas);
const resize = (): void => renderer.resize(window.innerWidth, window.innerHeight, window.devicePixelRatio);
resize();
window.addEventListener('resize', resize);

const menu = queryElement<HTMLDivElement>('#menu');

interface InputEvent {
  time: number;
  key: string;
  down: boolean;
}

const pressed = new Set<string>();
const applied = new Set<string>();
let inputEvents: InputEvent[] = [];
let lastControls: Controls = { throttle: 0, lean: 0 };
const bestDistances = new Map<string, number>();
let settings: Settings = { ...DEFAULT_SETTINGS };
let session = createRide(settings);
let bestDistance = 0;
let accumulator = 0;
let lastTimestamp: number | null = null;
let frameId: number | null = null;

const selectorRefreshers: (() => void)[] = [];

function syncSelector(): void {
  for (const refresh of selectorRefreshers) refresh();
}

function addSettingRow<T>(
  title: string,
  options: readonly SettingOption<T>[],
  selected: () => T,
  onSelect: (value: T) => void,
): void {
  const row = document.createElement('div');
  row.className = 'setting-row';
  const label = document.createElement('span');
  label.className = 'setting-title';
  label.textContent = title;
  row.append(label);
  const entries: { button: HTMLButtonElement; option: SettingOption<T> }[] = [];
  for (const option of options) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'setting-button';
    button.textContent = option.label;
    button.addEventListener('mousedown', (event) => event.preventDefault());
    button.addEventListener('click', () => {
      button.blur();
      onSelect(option.value);
    });
    row.append(button);
    entries.push({ button, option });
  }
  selectorRefreshers.push(() => {
    for (const { button, option } of entries) {
      const isSelected = option.value === selected();
      button.classList.toggle('selected', isSelected);
      button.setAttribute('aria-pressed', String(isSelected));
    }
  });
  menu.append(row);
}

function addDifficultySlider(): void {
  const row = document.createElement('div');
  row.className = 'setting-row';
  const label = document.createElement('span');
  label.className = 'setting-title';
  label.textContent = 'Difficulty';
  const input = document.createElement('input');
  input.type = 'range';
  input.className = 'setting-slider';
  input.min = String(DIFFICULTY_MIN);
  input.max = String(DIFFICULTY_MAX);
  input.step = '1';
  input.setAttribute('aria-label', 'Difficulty');
  const value = document.createElement('span');
  value.className = 'setting-value';
  input.addEventListener('input', () => {
    applySettings({ ...settings, difficulty: Number(input.value) });
  });
  input.addEventListener('change', () => input.blur());
  input.addEventListener('pointerup', () => input.blur());
  row.append(label, input, value);
  selectorRefreshers.push(() => {
    const current = Math.round(settings.difficulty);
    input.value = String(current);
    value.textContent = String(current);
    input.setAttribute('aria-valuetext', String(current));
  });
  menu.append(row);
}

function applySettings(next: Settings): void {
  settings = next;
  startNewRide();
  syncSelector();
}

addDifficultySlider();
addSettingRow(
  'League',
  LEAGUE_OPTIONS,
  () => settings.league,
  (league) => applySettings({ ...settings, league }),
);
addSettingRow(
  'Gravity',
  GRAVITY_OPTIONS,
  () => settings.gravity,
  (gravity) => applySettings({ ...settings, gravity }),
);
syncSelector();

function clearInput(): void {
  pressed.clear();
  applied.clear();
  inputEvents = [];
  lastControls = { throttle: 0, lean: 0 };
}

function startNewRide(): void {
  session = createRide(settings);
  accumulator = 0;
  bestDistance = bestDistances.get(settingsKey(settings)) ?? 0;
  clearInput();
}

function axis(positive: readonly string[], negative: readonly string[]): Axis {
  let sum = 0;
  for (const key of positive) if (applied.has(key)) sum += 1;
  for (const key of negative) if (applied.has(key)) sum -= 1;
  if (sum > 0) return 1;
  if (sum < 0) return -1;
  return 0;
}

function readControls(): Controls {
  return {
    throttle: axis(GAS_KEYS, BRAKE_KEYS),
    lean: axis(LEAN_FORWARD_KEYS, LEAN_BACK_KEYS),
  };
}

function applyInputUntil(time: number): void {
  while (inputEvents.length > 0 && (inputEvents[0]?.time ?? Number.POSITIVE_INFINITY) <= time) {
    const event = inputEvents.shift();
    if (!event) break;
    if (event.down) applied.add(event.key);
    else applied.delete(event.key);
  }
}

function extendTrack(): void {
  session.generator.extendAhead(session.world.bike.frontWheel.x, TRACK_AHEAD);
  const points = session.generator.points;
  for (let i = session.trackPointCount; i < points.length; i += 1) {
    const point = points[i];
    if (point) session.track.appendPoint(point.x, point.y);
  }
  session.trackPointCount = points.length;
}

function normalizeKey(event: KeyboardEvent): string {
  return event.key.length === 1 ? event.key.toLowerCase() : event.key;
}

window.addEventListener('keydown', (event) => {
  const key = normalizeKey(event);
  if (key === 'r') {
    if (!event.repeat) startNewRide();
    return;
  }
  if (!RIDE_KEYS.has(key)) return;
  event.preventDefault();
  if (event.repeat || pressed.has(key)) return;
  pressed.add(key);
  inputEvents.push({ time: event.timeStamp, key, down: true });
});

window.addEventListener('keyup', (event) => {
  const key = normalizeKey(event);
  if (!RIDE_KEYS.has(key)) return;
  if (!pressed.has(key)) return;
  pressed.delete(key);
  inputEvents.push({ time: event.timeStamp, key, down: false });
});

window.addEventListener('blur', () => {
  const time = performance.now();
  for (const key of pressed) inputEvents.push({ time, key, down: false });
  pressed.clear();
});

function frame(timestamp: number): void {
  frameId = null;
  const dt = lastTimestamp === null ? 0 : Math.max(0, (timestamp - lastTimestamp) / 1000);
  lastTimestamp = timestamp;
  accumulator += dt;
  let steps = 0;
  while (accumulator >= FIXED_STEP && steps < MAX_STEPS_PER_FRAME) {
    accumulator -= FIXED_STEP;
    applyInputUntil(timestamp - accumulator * 1000);
    const controls = readControls();
    lastControls = controls;
    session.previousBike = cloneBike(session.world.bike);
    session.world.step(controls);
    steps += 1;
    if (session.world.crashCause !== null) {
      session.crashElapsed += FIXED_STEP;
      if (session.crashElapsed >= CRASH_RESTART_TIME) {
        startNewRide();
        break;
      }
    }
  }
  if (accumulator >= FIXED_STEP) accumulator = 0;
  session.distance = distanceOf(session.world, session.track);
  if (session.distance > bestDistance) {
    bestDistance = session.distance;
    bestDistances.set(settingsKey(settings), bestDistance);
  }
  extendTrack();
  const message = session.world.crashCause === 'head' ? 'Crashed' : '';
  canvas.dataset.difficulty = String(settings.difficulty);
  canvas.dataset.distance = String(session.distance);
  canvas.dataset.best = String(bestDistance);
  canvas.dataset.message = message;
  canvas.dataset.crash = session.world.crashCause ?? '';
  const ride: Ride = {
    world: session.world,
    distance: session.distance,
    bestDistance,
    message,
    lean: session.world.crashCause === null ? lastControls.lean : 0,
  };
  renderer.draw(ride, session.previousBike, accumulator / FIXED_STEP);
  frameId = requestAnimationFrame(frame);
}

function startLoop(): void {
  if (frameId !== null || document.hidden) return;
  accumulator = 0;
  lastTimestamp = performance.now();
  frameId = requestAnimationFrame(frame);
}

function stopLoop(): void {
  if (frameId === null) return;
  cancelAnimationFrame(frameId);
  frameId = null;
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    stopLoop();
    clearInput();
    return;
  }
  startLoop();
});

startLoop();
