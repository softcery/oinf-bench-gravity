// Shell layer, game.yaml: keys, selector, fixed step loop, track growth and ride rules. Only layer on the DOM.
import { GRAVITY_LEVELS, LEAGUES, WHEELBASE } from './bike.ts';
import { type Axis, type Bike, type Controls, createWorld, STEP, step } from './physics.ts';
import { createView, draw, type Ride } from './render.ts';
import { createTrack, extendTrack, SEED, START_X, type Track } from './tracks.ts';

export interface Settings {
  // slider value, whole number 0 to DIFFICULTY_TOP
  difficulty: number;
  league: keyof typeof LEAGUES;
  gravity: (typeof GRAVITY_LEVELS)[number];
}

// settings with button rows
export type Setting = 'league' | 'gravity';

export const DIFFICULTY_TOP = 100;

// button rows top to bottom under slider, levels left to right
export const LEVELS: { readonly [S in Setting]: readonly Settings[S][] } = {
  league: ['100cc', '175cc', '220cc', '325cc'],
  gravity: GRAVITY_LEVELS,
};

// first league of gd2004, at difficulty it rides
export const OPENING: Readonly<Settings> = { difficulty: 30, league: '100cc', gravity: 1 };

export const levelName = (setting: Setting, level: Settings[Setting]): string =>
  setting === 'gravity' ? `${level}G` : `${level}`;

// best distance of each set of settings, by key
export type Bests = Map<string, number>;
export const settingsKey = (s: Settings): string => `${s.difficulty} ${s.league} ${s.gravity}`;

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
  settings: Readonly<Settings>;
  // owner of best distances; ride shows the one of its settings
  bests: Bests;
  track: Track;
  ride: Ride;
  // pose before last step, render blends from it
  before: Bike;
  // steps since crash
  afterCrash: number;
}

// new ride on track of difficulty; keeps settings and best distances only
export function createGame(settings: Readonly<Settings>, bests: Bests = new Map()): Game {
  const track = createTrack(SEED, settings.difficulty / DIFFICULTY_TOP);
  extendTrack(track, START_X + AHEAD);
  const x = START_X - START_GAP - WHEELBASE / 2;
  const world = createWorld(track.points, LEAGUES[settings.league], settings.gravity, x);
  const { frame, rear, front } = world.bike;
  for (const body of [frame, rear, front]) body.y += DROP;
  return {
    settings,
    bests,
    track,
    ride: { world, lean: 0, distance: 0, best: bests.get(settingsKey(settings)) ?? 0, message: null },
    before: { frame: { ...frame }, rear: { ...rear }, front: { ...front } },
    afterCrash: 0,
  };
}

// one fixed step and the ride rules; returns new game after crash wait
export function advance(game: Game, controls: Controls): Game {
  const { ride, before } = game;
  const { world } = ride;
  Object.assign(before.frame, world.bike.frame);
  Object.assign(before.rear, world.bike.rear);
  Object.assign(before.front, world.bike.front);
  step(world, controls);
  // physics leans with idle controls after crash
  ride.lean = world.crash ? 0 : controls.lean;
  extendTrack(game.track, world.bike.front.x + AHEAD);
  if (world.crash) {
    ride.message = 'Crashed';
    game.afterCrash++;
    return game.afterCrash >= CRASH_STEPS ? createGame(game.settings, game.bests) : game;
  }
  ride.distance = Math.max(0, Math.floor(world.bike.front.x - START_X));
  if (ride.distance > ride.best) {
    ride.best = ride.distance;
    game.bests.set(settingsKey(game.settings), ride.best);
  }
  return game;
}

export function changeSettings(game: Game, settings: Readonly<Settings>): Game {
  return createGame(settings, game.bests);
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
    const key = Object.hasOwn(KEYS, code) ? KEYS[code] : undefined;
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
  // pixel ratio can change with no resize, as on a move to another monitor
  const watchRatio = (): void => {
    matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`).addEventListener(
      'change',
      () => {
        resize();
        watchRatio();
      },
      { once: true },
    );
  };
  resize();
  watchRatio();
  window.addEventListener('resize', resize);

  let game = createGame(OPENING);
  const view = createView();
  const held = new Set<string>();
  const select = createSelector((change) => {
    game = changeSettings(game, { ...game.settings, ...change });
    select(game.settings);
  });
  select(game.settings);

  window.addEventListener('keydown', (event) => {
    if (Object.hasOwn(KEYS, event.code)) {
      held.add(event.code);
      event.preventDefault();
    } else if (event.code === 'KeyR' && !event.repeat) {
      game = createGame(game.settings, game.bests);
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

// difficulty slider, then button row per setting; returns setter of shown settings
function createSelector(pick: (change: Partial<Settings>) => void): (settings: Settings) => void {
  const root = document.querySelector<HTMLElement>('#selector');
  if (!root) throw new Error('selector #selector is missing');
  const slider = createSlider(root, (difficulty) => pick({ difficulty }));
  const buttons: { button: HTMLButtonElement; setting: Setting; level: Settings[Setting] }[] = [];
  for (const setting of Object.keys(LEVELS) as Setting[]) {
    const row = document.createElement('div');
    for (const level of LEVELS[setting]) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = levelName(setting, level);
      // focus stays off button, by click or Tab, else Space or Enter clicks it again and starts another ride
      button.tabIndex = -1;
      button.addEventListener('mousedown', (event) => event.preventDefault());
      button.addEventListener('click', () => {
        button.blur();
        pick({ [setting]: level });
      });
      row.append(button);
      buttons.push({ button, setting, level });
    }
    root.append(row);
  }
  return (settings) => {
    slider(settings.difficulty);
    for (const { button, setting, level } of buttons) button.ariaPressed = `${settings[setting] === level}`;
  };
}

// label, range, value; new ride on release. Returns setter of value.
function createSlider(root: HTMLElement, pick: (difficulty: number) => void): (difficulty: number) => void {
  const row = document.createElement('label');
  const input = document.createElement('input');
  const value = document.createElement('output');
  Object.assign(input, { type: 'range', min: '0', max: `${DIFFICULTY_TOP}`, step: '1', tabIndex: -1 });
  row.append('Difficulty', input, value);
  root.append(row);
  input.addEventListener('input', () => {
    value.textContent = input.value;
  });
  // keys move bike, not slider; focus leaves on release
  input.addEventListener('keydown', (event) => event.preventDefault());
  input.addEventListener('pointerup', () => input.blur());
  input.addEventListener('change', () => pick(Number(input.value)));
  return (difficulty) => {
    input.value = `${difficulty}`;
    value.textContent = `${difficulty}`;
  };
}
