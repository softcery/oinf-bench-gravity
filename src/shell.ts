// Shell layer, game.yaml: keys, fixed step loop, track growth and ride rules. Only layer on the DOM.
import { LEAGUES, WHEELBASE } from './bike.ts';
import { type Axis, type Bike, type Controls, createWorld, STEP, step } from './physics.ts';
import { createView, draw, type Ride, START_X } from './render.ts';
import { createTrack, type Difficulty, extendTrack, SEED, type Track } from './tracks.ts';

// fixed until the selector
const DIFFICULTY: Difficulty = 'Medium';
const LEAGUE = LEAGUES['175cc'];
const GRAVITY_LEVEL = 1;

// m of line kept past front wheel, more than wide screen shows
const AHEAD = 100;
// m, bike drops onto the run-in
const DROP = 0.5;
// m, front wheel behind start point
const START_GAP = 1;
// physics steps after crash before new ride: 1 s
const CRASH_STEPS = Math.round(1 / STEP);
// steps in one frame at most: 0.1 s, rest dropped
const MAX_STEPS = Math.round(0.1 / STEP);

export interface Game {
  track: Track;
  ride: Ride;
  // bike before last step, render blends from it
  before: Bike;
  // steps since crash
  afterCrash: number;
}

// new ride on same track; keeps best distance only
export function createGame(best: number): Game {
  const track = createTrack(SEED, DIFFICULTY);
  extendTrack(track, START_X + AHEAD);
  const world = createWorld(track.points, LEAGUE, GRAVITY_LEVEL, START_X - START_GAP - WHEELBASE / 2);
  const { frame, rear, front } = world.bike;
  for (const body of [frame, rear, front]) body.y += DROP;
  rear.contact = front.contact = false;
  return {
    track,
    ride: { world, lean: 0, distance: 0, best, message: null },
    before: structuredClone(world.bike),
    afterCrash: 0,
  };
}

// one fixed step and the ride rules; returns new game after crash wait
export function advance(game: Game, controls: Controls): Game {
  const { ride } = game;
  const { world } = ride;
  game.before = structuredClone(world.bike);
  step(world, controls);
  // physics leans with idle controls after crash
  ride.lean = world.crash ? 0 : controls.lean;
  extendTrack(game.track, world.bike.front.x + AHEAD);
  if (world.crash) {
    ride.message = 'Crashed';
    game.afterCrash++;
    return game.afterCrash >= CRASH_STEPS ? createGame(ride.best) : game;
  }
  ride.distance = Math.max(0, Math.floor(world.bike.front.x - START_X));
  ride.best = Math.max(ride.best, ride.distance);
  return game;
}

// game.yaml keys, by physical key
const KEYS: Readonly<Record<string, readonly [keyof Controls, 1 | -1]>> = {
  ArrowUp: ['throttle', 1],
  KeyW: ['throttle', 1],
  ArrowDown: ['throttle', -1],
  KeyS: ['throttle', -1],
  ArrowLeft: ['lean', -1],
  KeyA: ['lean', -1],
  ArrowRight: ['lean', 1],
  KeyD: ['lean', 1],
};

// held keys summed per axis, sign kept; opposite keys cancel
export function controlsOf(held: Iterable<string>): Controls {
  const sum = { throttle: 0, lean: 0 };
  for (const code of held) {
    const key = KEYS[code];
    if (key) sum[key[0]] += key[1];
  }
  return { throttle: Math.sign(sum.throttle) as Axis, lean: Math.sign(sum.lean) as Axis };
}

export function start(): void {
  const canvas = document.querySelector<HTMLCanvasElement>('#game');
  if (!canvas) throw new Error('canvas #game is missing');
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas 2d context is unavailable');

  const resize = (): void => {
    const ratio = window.devicePixelRatio;
    canvas.width = Math.round(window.innerWidth * ratio);
    canvas.height = Math.round(window.innerHeight * ratio);
  };
  resize();
  window.addEventListener('resize', resize);

  let game = createGame(0);
  const view = createView();
  const held = new Set<string>();

  window.addEventListener('keydown', (event) => {
    if (Object.hasOwn(KEYS, event.code)) {
      held.add(event.code);
      event.preventDefault();
    } else if (event.code === 'KeyR' && !event.repeat) {
      game = createGame(game.ride.best);
    }
  });
  window.addEventListener('keyup', (event) => held.delete(event.code));
  window.addEventListener('blur', () => held.clear());

  let accumulator = 0;
  let last: number | null = null;
  let request = 0;
  const frame = (now: number): void => {
    const dt = last === null ? 0 : (now - last) / 1000;
    last = now;
    accumulator += dt;
    let steps = 0;
    while (accumulator >= STEP && steps < MAX_STEPS) {
      game = advance(game, controlsOf(held));
      accumulator -= STEP;
      steps++;
    }
    if (accumulator >= STEP) accumulator = 0;
    draw(ctx, view, game.ride, game.before, accumulator / STEP, dt);
    request = requestAnimationFrame(frame);
  };

  document.addEventListener('visibilitychange', () => {
    cancelAnimationFrame(request);
    if (document.hidden) return;
    accumulator = 0;
    last = null;
    request = requestAnimationFrame(frame);
  });
  request = requestAnimationFrame(frame);
}
