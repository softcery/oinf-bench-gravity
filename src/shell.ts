// Shell layer. Loop, keys, track growth, ride rules. Only DOM user apart from render.

import type { LeagueKey } from './bike-inputs.ts';
import { LEAGUES } from './bike-inputs.ts';
import type { Axis, BikeState, Controls, Vec, WheelState, World } from './physics.ts';
import { createWorld, STEP_DT } from './physics.ts';
import { createRenderer, type RideView } from './render.ts';
import type { DifficultyKey } from './tracks.ts';
import { createTrackGenerator, type TrackGenerator } from './tracks.ts';

// Page opens Medium, 175cc, 1G; selector arrives in game-01.
export const DEFAULT_SETTINGS = {
  difficulty: 'medium' as DifficultyKey,
  league: '175cc' as LeagueKey,
  gravityLevel: 1,
};
// Fixed 32-bit seed names one track for every ride.
export const TRACK_SEED = 20040604;

export const CRASH_MESSAGE = 'Crashed';
// Crash: physics runs one second on, then new ride on same track.
export const CRASH_RESTART_S = 1;
// R restarts at each moment.
export const RESTART_KEY = 'KeyR';
// Capped steps per frame; leftover accumulator drops.
export const MAX_STEPS_PER_FRAME = 8;
// Track grows this far ahead of bike.
export const TRACK_AHEAD_M = 60;

const GAS_KEYS = ['ArrowUp', 'KeyW'];
const BRAKE_KEYS = ['ArrowDown', 'KeyS'];
const LEAN_BACK_KEYS = ['ArrowLeft', 'KeyA'];
const LEAN_FORWARD_KEYS = ['ArrowRight', 'KeyD'];
const GAME_KEYS = new Set([...GAS_KEYS, ...BRAKE_KEYS, ...LEAN_BACK_KEYS, ...LEAN_FORWARD_KEYS, RESTART_KEY]);

function axisOf(n: number): Axis {
  return n > 0 ? 1 : n < 0 ? -1 : 0;
}

function heldCount(held: ReadonlySet<string>, keys: readonly string[]): number {
  let n = 0;
  for (const k of keys) if (held.has(k)) n++;
  return n;
}

// Axes: held keys summed per axis, opposite cancel.
export function controlsOf(held: ReadonlySet<string>): Controls {
  return {
    throttle: axisOf(heldCount(held, GAS_KEYS) - heldCount(held, BRAKE_KEYS)),
    lean: axisOf(heldCount(held, LEAN_FORWARD_KEYS) - heldCount(held, LEAN_BACK_KEYS)),
  };
}

// Distance: front wheel x past start, whole metres.
export function distanceOf(bike: BikeState): number {
  return Math.max(0, Math.floor(bike.front.pos.x));
}

function cloneVec(v: Vec): Vec {
  return { x: v.x, y: v.y };
}

function cloneWheel(w: WheelState): WheelState {
  return {
    pos: cloneVec(w.pos),
    vel: cloneVec(w.vel),
    radius: w.radius,
    spin: w.spin,
    spinRate: w.spinRate,
    contact: w.contact,
    slide: w.slide,
  };
}

function cloneBike(b: BikeState): BikeState {
  return {
    frame: { pos: cloneVec(b.frame.pos), vel: cloneVec(b.frame.vel), angle: b.frame.angle, angVel: b.frame.angVel },
    front: cloneWheel(b.front),
    rear: cloneWheel(b.rear),
  };
}

export interface SessionSettings {
  seed: number;
  difficulty: DifficultyKey;
  league: LeagueKey;
  gravityLevel: number;
}

// Ride session: world, generator, interpolation pair, numbers.
export interface RideSession {
  settings: SessionSettings;
  world: World;
  generator: TrackGenerator;
  // Points already handed to world.
  fedCount: number;
  prevBike: BikeState;
  acc: number;
  distance: number;
  bestDistance: number;
  message: string;
  // Last controls; view carries lean axis to render.
  controls: Controls;
  // Physics time of crash, while message shows.
  crashedAt: number | null;
}

function buildSession(settings: SessionSettings, bestDistance: number): RideSession {
  const generator = createTrackGenerator({ seed: settings.seed, difficulty: settings.difficulty });
  const world = createWorld({
    league: LEAGUES[settings.league],
    gravityLevel: settings.gravityLevel,
    track: generator.points,
  });
  return {
    settings,
    world,
    generator,
    fedCount: generator.points.length,
    prevBike: cloneBike(world.bike),
    acc: 0,
    distance: 0,
    bestDistance,
    message: '',
    controls: { throttle: 0, lean: 0 },
    crashedAt: null,
  };
}

export function createSession(settings: SessionSettings): RideSession {
  return buildSession(settings, 0);
}

// New ride keeps settings and best only; same seed, same track.
export function restartSession(session: RideSession): void {
  const fresh = buildSession(session.settings, session.bestDistance);
  // Replace fields in place; the boot loop holds this session.
  Object.assign(session, fresh);
}

// Extend generator, hand new points to world.
function extendTrack(session: RideSession): void {
  session.generator.ensureAhead(session.world.bike.frame.pos.x + TRACK_AHEAD_M);
  if (session.generator.points.length > session.fedCount) {
    session.world.addTrackPoints(session.generator.points.slice(session.fedCount));
    session.fedCount = session.generator.points.length;
  }
}

// Capped fixed steps, then ride rules. Pure: no DOM, no clock.
export function advanceSession(session: RideSession, realDt: number, controls: Controls): void {
  session.controls = controls;
  session.acc += Math.max(0, realDt);
  let steps = 0;
  while (session.acc >= STEP_DT && steps < MAX_STEPS_PER_FRAME) {
    // Snapshot before every step; render blends the pair.
    session.prevBike = cloneBike(session.world.bike);
    session.world.step(controls);
    session.acc -= STEP_DT;
    steps++;
  }
  if (session.acc >= STEP_DT) session.acc = 0;

  if (session.world.crashed && session.crashedAt === null) {
    session.crashedAt = session.world.time;
    session.message = CRASH_MESSAGE;
  } else if (session.crashedAt !== null && session.world.time - session.crashedAt >= CRASH_RESTART_S) {
    restartSession(session);
  }

  // Wreck rolls on; distance freezes.
  if (!session.world.crashed) {
    session.distance = distanceOf(session.world.bike);
    if (session.distance > session.bestDistance) session.bestDistance = session.distance;
  }
  extendTrack(session);
}

// Ride plus fraction for render. Wreck zeroes lean, as physics does.
export function viewOf(session: RideSession): RideView {
  return {
    world: session.world,
    prevBike: session.prevBike,
    fraction: clamp01(session.acc / STEP_DT),
    distance: session.distance,
    bestDistance: session.bestDistance,
    message: session.message,
    lean: session.world.crashed ? 0 : session.controls.lean,
  };
}

function clamp01(t: number): number {
  return Math.max(0, Math.min(1, t));
}

function boot(): void {
  const found = document.querySelector<HTMLCanvasElement>('#game');
  if (!found) throw new Error('canvas #game is missing');
  const canvas: HTMLCanvasElement = found;
  const session = createSession({ seed: TRACK_SEED, ...DEFAULT_SETTINGS });
  const renderer = createRenderer(canvas, window.devicePixelRatio);
  const held = new Set<string>();

  function resize(): void {
    const ratio = window.devicePixelRatio;
    canvas.width = Math.round(window.innerWidth * ratio);
    canvas.height = Math.round(window.innerHeight * ratio);
  }
  resize();
  window.addEventListener('resize', resize);

  window.addEventListener('keydown', (e: KeyboardEvent) => {
    if (!GAME_KEYS.has(e.code)) return;
    e.preventDefault();
    if (e.repeat) return;
    if (e.code === RESTART_KEY) {
      restartSession(session);
      return;
    }
    held.add(e.code);
  });
  window.addEventListener('keyup', (e: KeyboardEvent) => {
    held.delete(e.code);
  });
  // Focus lost: release each key.
  window.addEventListener('blur', () => {
    held.clear();
  });

  let rafId = 0;
  let lastTs = -1;
  let running = false;
  const tick = (ts: number): void => {
    if (!running) return;
    rafId = requestAnimationFrame(tick);
    if (lastTs < 0) {
      lastTs = ts;
      return;
    }
    const dt = Math.max(0, (ts - lastTs) / 1000);
    lastTs = ts;
    advanceSession(session, dt, controlsOf(held));
    renderer.draw(viewOf(session));
  };
  // Hidden stops loop; shown restarts with empty accumulator.
  function startLoop(): void {
    running = true;
    lastTs = -1;
    session.acc = 0;
    rafId = requestAnimationFrame(tick);
  }
  function stopLoop(): void {
    running = false;
    cancelAnimationFrame(rafId);
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      held.clear();
      stopLoop();
    } else {
      startLoop();
    }
  });
  startLoop();
}

// Node imports for headless checks; browser boots loop.
if (typeof document !== 'undefined') boot();
