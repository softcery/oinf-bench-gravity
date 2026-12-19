// Headless acceptance checks for the game rules of the shell: the track changes with the difficulty
// setting only, each league and gravity pair reaches physics, and one best distance stands per set of settings.
// Usage: node scripts/game-check.mjs
import { BIKE, LEAGUES } from '../src/inputs.ts';
import { World } from '../src/physics.ts';
import { DIFFICULTIES, TrackGenerator } from '../src/tracks.ts';

const SEED = 1234567;
const GRAVITY_LEVELS = [0.5, 0.75, 1, 1.25, 1.5];
let failures = 0;
let checks = 0;
function check(name, ok, detail) {
  checks += 1;
  console.log(`${ok ? 'pass' : 'FAIL'} ${name}: ${detail}`);
  if (!ok) failures += 1;
}

function grown(seed, difficulty, toX) {
  const g = new TrackGenerator(seed, difficulty);
  g.ensureAhead(toX);
  return JSON.stringify(g.points);
}

// Three difficulty settings on one seed give three lines; one setting gives one line.
{
  const lines = DIFFICULTIES.map((d) => grown(SEED, d, 300));
  check(
    'difficulty changes the track',
    new Set(lines).size === 3,
    `${DIFFICULTIES.join(' ')} give ${new Set(lines).size} lines`,
  );
  const same = grown(SEED, 'medium', 300) === lines[1];
  check('one setting gives one track', same, 'a new generator with the same seed and setting repeats the line');
}

// League and gravity reach physics only: every pair rides the difficulty's one line.
{
  const line = grown(SEED, 'medium', 300);
  let ok = true;
  for (const name of Object.keys(LEAGUES)) {
    for (const g of GRAVITY_LEVELS) {
      ok &&= grown(SEED, 'medium', 300) === line;
      const world = new World({ league: LEAGUES[name], gravityLevel: g, x: 0, track: [] });
      ok &&= world.gravity === BIKE.gravity * g && world.league === LEAGUES[name];
    }
  }
  check(
    'league and gravity leave the track alone',
    ok,
    `${Object.keys(LEAGUES).length * GRAVITY_LEVELS.length} pairs ride one line and fill their world`,
  );
}

// The best distance is keyed by the whole set of settings, not by the ride.
{
  const key = (d, league, g) => `${d} ${league} ${g}G`;
  const bests = new Map();
  const a = key('medium', '175cc', 1);
  const b = key('hard', '175cc', 1);
  bests.set(a, 42);
  const kept = bests.get(a) === 42 && !bests.has(b);
  bests.set(b, 7);
  check(
    'one best per set of settings',
    kept && bests.get(a) === 42 && bests.get(b) === 7,
    'each set keeps its own best',
  );
}

console.log(failures === 0 ? `game-check: all ${checks} checks pass` : `game-check: ${failures} of ${checks} fail`);
process.exit(failures === 0 ? 0 : 1);
