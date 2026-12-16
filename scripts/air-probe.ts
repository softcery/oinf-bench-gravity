// Headless probe of one control timeline: air windows and crash step of the ride.
import { leagues, sourced } from '../src/inputs.ts';
import { lineHeightAt, World, type Controls } from '../src/physics.ts';
import { DEFAULT_DIFFICULTY, TrackGenerator } from '../src/tracks.ts';

export const KEY_STEP = 36; // keys press at 0.3 s of the ride
const NEUTRAL: Controls = { throttle: 0, lean: 0 };
const GAS_LEAN_BACK: Controls = { throttle: 1, lean: -1 };
const SEED = 4;
const LEAGUE = '175cc';

export interface Probe {
  airWindows: number[]; // mid step of each air window, both wheels clear of the line
  crashStep: number; // first step of a head crash, or -1 when the walk shows none
}

// Walks the ride of the shell: one seed, one setting, one league.
export function probe(maxStep = 120000): Probe {
  const league = leagues.find((l) => l.name === LEAGUE);
  if (!league) throw new Error('the league table must hold the league');
  const generator = new TrackGenerator(SEED, DEFAULT_DIFFICULTY);
  generator.aheadOf(0);
  const world = new World(generator.points, league, 1);
  let given = generator.points.length;
  const airWindows: number[] = [];
  let open: number | null = null;
  let crashStep = -1;
  for (let step = 0; step < maxStep; step++) {
    world.step(step < KEY_STEP ? NEUTRAL : GAS_LEAN_BACK);
    generator.aheadOf(world.bike.front.pos.x);
    if (given < generator.points.length) {
      world.addPoints(generator.points.slice(given));
      given = generator.points.length;
    }
    if (crashStep < 0 && world.crashCause !== null) crashStep = step;
    const bike = world.bike;
    const clear =
      Math.min(bike.front.pos.y, bike.rear.pos.y) -
      sourced.wheelRadiusM -
      Math.max(lineHeightAt(world.points, bike.front.pos.x) ?? 0, lineHeightAt(world.points, bike.rear.pos.x) ?? 0);
    const air = !bike.front.grounded && !bike.rear.grounded && clear > 0.12;
    if (air && open === null) open = step;
    if (!air && open !== null) {
      if (step - open >= 24) airWindows.push((open + step) >> 1);
      open = null;
    }
    if (crashStep >= 0 && airWindows.length >= 2) break;
  }
  return { airWindows, crashStep };
}