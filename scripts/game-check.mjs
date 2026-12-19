// Headless acceptance checks for the game rules of the shell: the difficulty setting alone changes
// the track, every league and gravity pair reaches its ride through the settings, and one best
// distance stands per set of settings. The checks start real rides through the shell.
// Usage: node scripts/game-check.mjs
import { BIKE, GRAVITY_LEVELS, LEAGUES } from '../src/inputs.ts';
import { bests, newRide, ride, rideKey, settings, stepGame } from '../src/shell.ts';

const DIFFICULTIES = [0.2, 0.5, 0.9]; // slider values standing for easy, medium and hard

const GAS = { throttle: 1, lean: 0 };
let failures = 0;
let checks = 0;
function check(name, ok, detail) {
  checks += 1;
  console.log(`${ok ? 'pass' : 'FAIL'} ${name}: ${detail}`);
  if (!ok) failures += 1;
}

function lineOf() {
  return JSON.stringify(ride.world.track);
}

// Three slider values give three lines; one value gives one line.
{
  settings.difficulty = 0.5;
  settings.league = '175cc';
  settings.gravity = 1;
  const lines = new Map();
  for (const d of DIFFICULTIES) {
    settings.difficulty = d;
    newRide();
    lines.set(d, lineOf());
    newRide();
    check(`${d} repeats its line`, lineOf() === lines.get(d), 'one slider value gives one track');
  }
  const distinct = new Set(lines.values()).size;
  check(
    'difficulty changes the track',
    distinct === DIFFICULTIES.length,
    `${distinct} lines from slider ${DIFFICULTIES.join(' ')}`,
  );
}

// Every league and gravity pair reaches its world through newRide and leaves the line alone.
{
  settings.difficulty = 0.5;
  settings.league = '175cc';
  settings.gravity = 1;
  newRide();
  const medium = lineOf();
  let ok = true;
  for (const [name, one] of Object.entries(LEAGUES)) {
    for (const g of GRAVITY_LEVELS) {
      settings.league = name;
      settings.gravity = g;
      newRide();
      ok &&= ride.world.league === one && ride.world.gravity === BIKE.gravity * g;
      ok &&= lineOf() === medium;
    }
  }
  check(
    'league and gravity fill the ride, not the line',
    ok,
    `${Object.keys(LEAGUES).length * GRAVITY_LEVELS.length} pairs ride one line through newRide`,
  );
}

// The best distance is keyed by the whole set of settings: step one ride, start others.
{
  bests.clear();
  settings.difficulty = 0.5;
  settings.league = '175cc';
  settings.gravity = 1;
  newRide();
  for (let i = 0; i < 900 && ride.world.crashCause === null; i += 1) stepGame(GAS);
  const d = ride.distance;
  const saved = ride.best;
  settings.league = '100cc';
  newRide();
  const otherFresh = ride.best === 0;
  settings.league = '175cc';
  newRide();
  check(
    'one best per set of settings',
    d > 10 && saved === bests.get(rideKey(settings)) && otherFresh && ride.best === saved,
    `175cc keeps ${saved} m, 100cc starts at 0 m, distance after the run=${d} m, crash=${ride.world.crashCause}`,
  );
}

console.log(failures === 0 ? `game-check: all ${checks} checks pass` : `game-check: ${failures} of ${checks} fail`);
process.exit(failures === 0 ? 0 : 1);
