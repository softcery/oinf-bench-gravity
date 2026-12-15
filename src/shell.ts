// Shell layer: the loop, the keys and the game rules. Only this layer touches the DOM.

import { leagues } from './inputs.ts';
import { type Axis, type BikeState, type Controls, type WheelBody, World } from './physics.ts';
import { Renderer, type Ride, type ViewSize } from './render.ts';
import { type DifficultyName, TrackGenerator } from './tracks.ts';

const canvas = document.querySelector<HTMLCanvasElement>('#game');
if (!canvas) throw new Error('canvas #game is missing');
const context = canvas.getContext('2d');
if (!context) throw new Error('canvas 2d context is unavailable');
const gameCanvas: HTMLCanvasElement = canvas;
const ctx: CanvasRenderingContext2D = context;

// The settings stay fixed until the selector task: Medium, 175cc and 1G.
const SEED = 4;
const DIFFICULTY: DifficultyName = 'medium';
const GRAVITY_LEVEL = 1;
function leagueByName(name: string) {
  const league = leagues.find((candidate) => candidate.name === name);
  if (!league) throw new Error(`the league table must hold ${name}`);
  return league;
}

const league175 = leagueByName('175cc');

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

let sessionBestM = 0;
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
  const generator = new TrackGenerator(SEED, DIFFICULTY);
  generator.aheadOf(0);
  return {
    world: new World(generator.points, league175, GRAVITY_LEVEL),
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
  if (ride.distanceM > sessionBestM) sessionBestM = ride.distanceM;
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
    world: ride.world,
    distanceM: ride.distanceM,
    bestDistanceM: sessionBestM,
    message: ride.message,
    // After crash physics runs neutral controls, so pose follows no lean.
    lean: ride.world.crashCause !== null ? 0 : controlsNow.lean,
  };
  renderer.draw(view, prevBike, ride.world.bike, accumulatorS / stepS, dtS, viewSize());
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

window.addEventListener('resize', resize);
resize();
startRide();
startLoop();
