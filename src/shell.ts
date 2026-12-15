import { LEAGUES } from './physical-inputs.ts';
import { type Bike, type Controls, FIXED_STEP, PhysicsWorld, TrackLine } from './physics.ts';
import { Renderer, type Ride } from './render.ts';
import { type DifficultyId, TrackGenerator } from './tracks.ts';

const SEED = 1;
const DIFFICULTY: DifficultyId = 'medium';
const LEAGUE = LEAGUES['175cc'];
const GRAVITY_LEVEL = 1;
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
  const startX = track.points[0]?.x ?? 0;
  return Math.max(0, Math.floor(world.bike.frontWheel.x - startX));
}

function createRide(): Session {
  const generator = new TrackGenerator(SEED, DIFFICULTY);
  generator.extendTo(60);
  const points = generator.points;
  const track = new TrackLine(points);
  const world = new PhysicsWorld(track, LEAGUE, GRAVITY_LEVEL, { dropHeight: DROP_HEIGHT });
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

const canvas = document.querySelector<HTMLCanvasElement>('#game');
if (!canvas) throw new Error('canvas #game is missing');
const renderer = new Renderer(canvas);
const resize = (): void => renderer.resize(window.innerWidth, window.innerHeight, window.devicePixelRatio);
resize();
window.addEventListener('resize', resize);

const held = new Set<string>();
let session = createRide();
let bestDistance = 0;
let accumulator = 0;
let lastTimestamp: number | null = null;
let frameId: number | null = null;

function startNewRide(): void {
  session = createRide();
  accumulator = 0;
}

function axis(positive: readonly string[], negative: readonly string[]): number {
  let sum = 0;
  for (const key of positive) if (held.has(key)) sum += 1;
  for (const key of negative) if (held.has(key)) sum -= 1;
  return Math.sign(sum);
}

function readControls(): Controls {
  return {
    throttle: axis(GAS_KEYS, BRAKE_KEYS),
    lean: axis(LEAN_FORWARD_KEYS, LEAN_BACK_KEYS),
  };
}

function extendTrack(): void {
  session.generator.extendTo(session.world.bike.frontWheel.x + TRACK_AHEAD);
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
  held.add(key);
  event.preventDefault();
});

window.addEventListener('keyup', (event) => {
  held.delete(normalizeKey(event));
});

window.addEventListener('blur', () => {
  held.clear();
});

function frame(timestamp: number): void {
  frameId = null;
  const dt = lastTimestamp === null ? 0 : Math.max(0, (timestamp - lastTimestamp) / 1000);
  lastTimestamp = timestamp;
  accumulator += dt;
  const controls = readControls();
  let steps = 0;
  while (accumulator >= FIXED_STEP && steps < MAX_STEPS_PER_FRAME) {
    session.previousBike = cloneBike(session.world.bike);
    session.world.step(controls);
    accumulator -= FIXED_STEP;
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
  if (session.distance > bestDistance) bestDistance = session.distance;
  extendTrack();
  const ride: Ride = {
    world: session.world,
    distance: session.distance,
    bestDistance,
    message: session.world.crashCause === 'head' ? 'Crashed' : '',
    lean: session.world.crashCause === null ? controls.lean : 0,
  };
  renderer.draw(ride, session.previousBike, accumulator / FIXED_STEP);
  frameId = requestAnimationFrame(frame);
}

function startLoop(): void {
  if (frameId !== null || document.hidden) return;
  accumulator = 0;
  lastTimestamp = null;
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
    held.clear();
    return;
  }
  startLoop();
});

startLoop();
