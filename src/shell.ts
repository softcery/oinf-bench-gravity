// Shell layer: the loop, the keys and the game rules. Only this layer touches the DOM.

import { type LeagueName, leagues } from './inputs.ts';
import { type Axis, type BikeState, type Controls, type WheelBody, World } from './physics.ts';
import { Renderer, type Ride, type ViewSize } from './render.ts';
import { DEFAULT_DIFFICULTY, DIFFICULTY_MAX, DIFFICULTY_MIN, DIFFICULTY_STEP, TrackGenerator } from './tracks.ts';

const canvas = document.querySelector<HTMLCanvasElement>('#game');
if (!canvas) throw new Error('canvas #game is missing');
const context = canvas.getContext('2d');
if (!context) throw new Error('canvas 2d context is unavailable');
const gameCanvas: HTMLCanvasElement = canvas;
const ctx: CanvasRenderingContext2D = context;

const SEED = 4;

// Selector settings. The page opens on 0.4, 175cc and 1G.
let difficulty = DEFAULT_DIFFICULTY;
let leagueName: LeagueName = '175cc';
let gravityLevel = 1;

// One best distance per set of settings, held for the session.
const bestDistances = new Map<string, number>();

function settingsKey(): string {
  return `${difficulty.toFixed(2)}/${leagueName}/${gravityLevel}`;
}

function leagueByName(name: LeagueName) {
  const league = leagues.find((candidate) => candidate.name === name);
  if (!league) throw new Error(`the league table must hold ${name}`);
  return league;
}

const MAX_STEPS_PER_FRAME = 8; // a capped frame drops the rest of the accumulator
const CRASH_RESTART_S = 1; // the physics runs on one second after a head crash

interface RideState {
  world: World;
  generator: TrackGenerator;
  givenPoints: number; // track points the world already holds
  timeS: number;
  distanceM: number;
  message: string | null;
  crashTimeS: number | null;
}

let ride: RideState;
let prevBike: BikeState;
let accumulatorS = 0;
let lastFrameS: number | null = null;
let frameId = 0;
let running = false;

const held = new Set<string>();

function cloneWheel(wheel: WheelBody): WheelBody {
  return {
    pos: { x: wheel.pos.x, y: wheel.pos.y },
    vel: { x: wheel.vel.x, y: wheel.vel.y },
    radius: wheel.radius,
    spin: wheel.spin,
    spinRate: wheel.spinRate,
    grounded: wheel.grounded,
  };
}

function cloneBike(bike: BikeState): BikeState {
  return {
    frame: {
      pos: { x: bike.frame.pos.x, y: bike.frame.pos.y },
      vel: { x: bike.frame.vel.x, y: bike.frame.vel.y },
      angle: bike.frame.angle,
      angVel: bike.frame.angVel,
    },
    front: cloneWheel(bike.front),
    rear: cloneWheel(bike.rear),
  };
}

// A new ride keeps no state of the ride before, except the settings and the best distances.
function makeRide(): RideState {
  const generator = new TrackGenerator(SEED, difficulty);
  generator.aheadOf(0);
  return {
    world: new World(generator.points, leagueByName(leagueName), gravityLevel),
    generator,
    givenPoints: generator.points.length,
    timeS: 0,
    distanceM: 0,
    message: null,
    crashTimeS: null,
  };
}

function startRide(): void {
  ride = makeRide();
  prevBike = cloneBike(ride.world.bike);
  accumulatorS = 0;
}

// The held keys sum on each axis and keep the sign, so opposite keys cancel.
function controls(): Controls {
  let throttle = 0;
  let lean = 0;
  if (held.has('ArrowUp') || held.has('KeyW')) throttle += 1;
  if (held.has('ArrowDown') || held.has('KeyS')) throttle -= 1;
  if (held.has('ArrowLeft') || held.has('KeyA')) lean -= 1;
  if (held.has('ArrowRight') || held.has('KeyD')) lean += 1;
  return { throttle: signOf(throttle), lean: signOf(lean) };
}

function signOf(value: number): Axis {
  return value > 0 ? 1 : value < 0 ? -1 : 0;
}

// The track grows ahead of the bike, from the generator seed only.
function extendTrack(): void {
  ride.generator.aheadOf(ride.world.bike.front.pos.x);
  if (ride.givenPoints < ride.generator.points.length) {
    ride.world.addPoints(ride.generator.points.slice(ride.givenPoints));
    ride.givenPoints = ride.generator.points.length;
  }
}

// The game rules: distance, best distance, crash and restart.
function updateRide(): void {
  const world = ride.world;
  ride.distanceM = Math.max(0, Math.floor(world.bike.front.pos.x));
  const key = settingsKey();
  if (ride.distanceM > (bestDistances.get(key) ?? 0)) bestDistances.set(key, ride.distanceM);
  if (world.crashCause === null) return;
  if (ride.crashTimeS === null) {
    ride.crashTimeS = ride.timeS;
    ride.message = 'Crashed';
    return;
  }
  if (ride.timeS - ride.crashTimeS >= CRASH_RESTART_S) startRide();
}

const renderer = new Renderer(ctx);

function viewSize(): ViewSize {
  return { widthPx: gameCanvas.width, heightPx: gameCanvas.height, dpr: window.devicePixelRatio || 1 };
}

function frame(nowMs: number): void {
  frameId = requestAnimationFrame(frame);
  const nowS = nowMs / 1000;
  const dtS = lastFrameS === null ? 0 : nowS - lastFrameS;
  lastFrameS = nowS;
  const stepS = ride.world.stepS;
  accumulatorS += dtS;
  const controlsNow = controls();
  let steps = 0;
  while (accumulatorS >= stepS && steps < MAX_STEPS_PER_FRAME) {
    prevBike = cloneBike(ride.world.bike);
    ride.world.step(controlsNow);
    ride.timeS += stepS;
    accumulatorS -= stepS;
    steps += 1;
  }
  if (accumulatorS >= stepS) {
    accumulatorS = 0; // a capped frame drops the rest of the accumulator
    prevBike = cloneBike(ride.world.bike);
  }
  extendTrack();
  updateRide();
  const view: Ride = {
    points: ride.world.points,
    prevBike,
    bike: ride.world.bike,
    distanceM: ride.distanceM,
    bestDistanceM: bestDistances.get(settingsKey()) ?? 0,
    message: ride.message,
    // After crash physics runs neutral controls, so pose follows no lean.
    lean: ride.world.crashCause !== null ? 0 : controlsNow.lean,
  };
  renderer.draw(view, accumulatorS / stepS, dtS, viewSize());
}

const GAME_KEYS = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'KeyW', 'KeyS', 'KeyA', 'KeyD', 'KeyR']);

window.addEventListener('keydown', (event) => {
  if (!GAME_KEYS.has(event.code)) return;
  event.preventDefault();
  held.add(event.code);
  // R starts a new ride at each moment.
  if (event.code === 'KeyR' && !event.repeat) startRide();
});

window.addEventListener('keyup', (event) => {
  held.delete(event.code);
});

// When the window loses focus, the shell releases each key.
window.addEventListener('blur', () => {
  held.clear();
});

// When the page is hidden, the shell stops the loop; when it shows, the loop starts with an empty accumulator.
function startLoop(): void {
  if (running) return;
  running = true;
  lastFrameS = null;
  accumulatorS = 0;
  frameId = requestAnimationFrame(frame);
}

function stopLoop(): void {
  if (!running) return;
  running = false;
  cancelAnimationFrame(frameId);
  held.clear();
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) stopLoop();
  else startLoop();
});

function resize(): void {
  const ratio = window.devicePixelRatio || 1;
  gameCanvas.width = Math.round(window.innerWidth * ratio);
  gameCanvas.height = Math.round(window.innerHeight * ratio);
}

// Selector: one row per setting at the top right, over the canvas.
const selectorElement = document.querySelector<HTMLDivElement>('#selector');
if (!selectorElement) throw new Error('the #selector element is missing');
const selector: HTMLDivElement = selectorElement;

const gravityLevels: readonly number[] = [0.5, 0.75, 1, 1.25, 1.5];
interface SelectorButton {
  button: HTMLButtonElement;
  isSelected: () => boolean;
}
const selectorButtons: SelectorButton[] = [];

function addRow(title: string): HTMLElement {
  const row = document.createElement('div');
  row.className = 'row';
  const label = document.createElement('span');
  label.className = 'row-title';
  label.textContent = title;
  row.appendChild(label);
  selector.appendChild(row);
  return row;
}

function addLevel(row: HTMLElement, label: string, isSelected: () => boolean, choose: () => void): void {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = label;
  button.addEventListener('click', () => {
    choose();
    startRide(); // the click starts a new ride at once
    refreshSelector();
    button.blur(); // the click does not keep the focus
  });
  row.appendChild(button);
  selectorButtons.push({ button, isSelected });
}

function refreshSelector(): void {
  for (const { button, isSelected } of selectorButtons) {
    button.classList.toggle('selected', isSelected());
  }
}

// The difficulty row holds one slider and a percent readout; each change starts a new ride.
function addDifficultySlider(row: HTMLElement): void {
  const input = document.createElement('input');
  input.type = 'range';
  input.min = String(DIFFICULTY_MIN);
  input.max = String(DIFFICULTY_MAX);
  input.step = String(DIFFICULTY_STEP);
  input.value = String(difficulty);
  const readout = document.createElement('span');
  readout.className = 'row-value';
  const show = (): void => {
    readout.textContent = `${Math.round(difficulty * 100)}%`;
  };
  input.addEventListener('input', () => {
    difficulty = Number(input.value);
    show();
    startRide();
  });
  row.appendChild(input);
  row.appendChild(readout);
  show();
}

function buildSelector(): void {
  const difficultyRow = addRow('Difficulty');
  addDifficultySlider(difficultyRow);
  const leagueRow = addRow('League');
  for (const league of leagues) {
    addLevel(
      leagueRow,
      league.name,
      () => leagueName === league.name,
      () => {
        leagueName = league.name;
      },
    );
  }
  const gravityRow = addRow('Gravity');
  for (const level of gravityLevels) {
    addLevel(
      gravityRow,
      `${level}G`,
      () => gravityLevel === level,
      () => {
        gravityLevel = level;
      },
    );
  }
  refreshSelector();
}

window.addEventListener('resize', resize);
resize();
buildSelector();
startRide();
startLoop();
