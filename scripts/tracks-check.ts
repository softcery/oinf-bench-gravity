// Headless acceptance checks for the tracks task. Node runs this file:
// node scripts/tracks-check.ts

import { leagues, type League } from '../src/inputs.ts';
import { World, type Controls, type TrackPoint } from '../src/physics.ts';
import {
  TrackGenerator,
  difficultyAt,
  featureLine,
  mulberry32,
  rangeTops,
  type Difficulty,
  type FeatureKind,
} from '../src/tracks.ts';

let failures = 0;

function check(name: string, ok: boolean, detail: string): void {
  if (!ok) failures += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}: ${detail}`);
}

function leagueByName(name: string): League {
  const league = leagues.find((l) => l.name === name);
  if (!league) throw new Error(`league ${name} missing`);
  return league;
}

const KINDS: readonly FeatureKind[] = ['rough', 'climb', 'descent', 'stepUp', 'stepDown', 'pit', 'ramp', 'drop', 'spikes'];

// 1. One seed and one difficulty setting give one point set. Two generators,
// one built in one ensure and one in two ensures, agree. Another seed differs.
{
  const seed = 20260617;
  const one = new TrackGenerator({ seed, difficulty: 'medium' });
  const two = new TrackGenerator({ seed, difficulty: 'medium' });
  one.ensure(600);
  two.ensure(200);
  two.ensure(600);
  const same =
    one.points.length === two.points.length &&
    one.points.every((p, i) => {
      const q = two.points[i];
      return q !== undefined && p.x === q.x && p.y === q.y;
    });
  check('one seed gives one track', same, `${one.points.length} points, one-shot and staged ensures agree`);
  const other = new TrackGenerator({ seed: seed + 1, difficulty: 'medium' });
  other.ensure(600);
  const differs =
    other.points.length !== one.points.length ||
    other.points.some((p, i) => {
      const q = one.points[i];
      return q === undefined || p.x !== q.x || p.y !== q.y;
    });
  check('a different seed gives a different track', differs, `seed ${seed + 1} differs from seed ${seed}`);
}

// 2. Line is angular and exact: x strictly increases, every point sits on
// whole-millimetre grid, run-in stays flat.
{
  const gen = new TrackGenerator({ seed: 7, difficulty: 'hard' });
  gen.ensure(1500);
  const points = gen.points;
  let increasing = true;
  let onGrid = true;
  for (let i = 1; i < points.length; i += 1) {
    const p = points[i - 1];
    const q = points[i];
    if (!p || !q) continue;
    if (q.x <= p.x) increasing = false;
    if (Math.abs(q.x * 1000 - Math.round(q.x * 1000)) > 1e-6) onGrid = false;
    if (Math.abs(q.y * 1000 - Math.round(q.y * 1000)) > 1e-6) onGrid = false;
  }
  check('x strictly increases', increasing, `${points.length} points`);
  check('points sit on whole millimetres', onGrid, 'every x and y is a whole mm');
  const runIn = points.filter((p) => p.x <= 30);
  check('run-in is flat', runIn.every((p) => p.y === 0), `${runIn.length} flat points over the first 30 m`);
}

// 3. Difficulty rises with distance. Settings order: Easy stays below
// Medium, Hard starts above Medium and reaches top sooner.
{
  let ordered = true;
  let monotone = true;
  for (let x = 0; x <= 3000; x += 25) {
    const easy = difficultyAt('easy', x);
    const medium = difficultyAt('medium', x);
    const hard = difficultyAt('hard', x);
    if (!(easy < medium && medium < hard)) ordered = false;
    if (difficultyAt('easy', x + 25) < easy) monotone = false;
    if (difficultyAt('medium', x + 25) < medium) monotone = false;
    if (difficultyAt('hard', x + 25) < hard) monotone = false;
  }
  check('Easy stays below Medium below Hard', ordered, 'strict order at every 25 m sample');
  check('difficulty never falls with x', monotone, 'rise then keep, on each setting');
  check(
    'each setting keeps its top',
    difficultyAt('easy', 1000) === 0.5 && difficultyAt('medium', 700) === 0.75 && difficultyAt('hard', 350) === 1,
    `easy ${difficultyAt('easy', 5000)}, medium ${difficultyAt('medium', 5000)}, hard ${difficultyAt('hard', 5000)} at 5000 m`,
  );
}

// Mean absolute vertical change per segment over window, size measure of
// features inside. Bounded faces keep one rare feature from carrying mean.
function meanAbsRise(points: readonly TrackPoint[], from: number, to: number): number {
  let sum = 0;
  let count = 0;
  for (let i = 1; i < points.length; i += 1) {
    const p = points[i - 1];
    const q = points[i];
    if (!p || !q || q.x < from || p.x > to) continue;
    sum += Math.abs(q.y - p.y);
    count += 1;
  }
  return count > 0 ? sum / count : 0;
}

// Fraction of segment transitions changing slope by 0.01 rad or more, and
// spread of segment lengths. Angular lines change slope suddenly.
function shapeStats(points: readonly TrackPoint[], from: number, to: number): { sharp: number; spread: number } {
  let changes = 0;
  let transitions = 0;
  const lengths: number[] = [];
  for (let i = 1; i < points.length; i += 1) {
    const p = points[i - 1];
    const q = points[i];
    if (!p || !q || q.x < from || p.x > to) continue;
    lengths.push(q.x - p.x);
    const r = points[i + 1];
    if (!r || r.x > to) continue;
    const s1 = (q.y - p.y) / (q.x - p.x);
    const s2 = (r.y - q.y) / (r.x - q.x);
    if (Math.abs(s2 - s1) >= 0.01) changes += 1;
    transitions += 1;
  }
  const mean = lengths.length > 0 ? lengths.reduce((a, b) => a + b, 0) / lengths.length : 0;
  const variance = mean > 0 ? lengths.reduce((a, b) => a + (b - mean) ** 2, 0) / lengths.length : 0;
  return { sharp: transitions > 0 ? changes / transitions : 0, spread: mean > 0 ? Math.sqrt(variance) / mean : 0 };
}

// 4. The track grows harder with distance. Hard gives larger features earlier
// than Easy, on the same seed.
{
  const seed = 424242;
  const trackOf = (setting: Difficulty): TrackPoint[] => {
    const gen = new TrackGenerator({ seed, difficulty: setting });
    gen.ensure(1000);
    return gen.points;
  };
  const tracks: Record<Difficulty, TrackPoint[]> = {
    easy: trackOf('easy'),
    medium: trackOf('medium'),
    hard: trackOf('hard'),
  };
  const early = meanAbsRise(tracks.hard, 30, 200);
  const easyEarly = meanAbsRise(tracks.easy, 30, 200);
  check(
    'Hard gives larger features earlier than Easy',
    early > 1.5 * easyEarly,
    `mean rise over 30-200 m: hard ${early.toFixed(4)}, easy ${easyEarly.toFixed(4)}`,
  );
  for (const setting of ['easy', 'medium', 'hard'] as const) {
    const first = meanAbsRise(tracks[setting], 30, 180);
    const late = meanAbsRise(tracks[setting], 820, 970);
    check(
      `${setting} grows harder with distance`,
      late > 1.3 * first,
      `mean rise early ${first.toFixed(4)}, late ${late.toFixed(4)}`,
    );
  }
  const stats = shapeStats(tracks.hard, 30, 1000);
  check(
    'slopes change suddenly',
    stats.sharp >= 0.85,
    `${(stats.sharp * 100).toFixed(1)}% of transitions change slope by 0.01 rad or more`,
  );
  check('segments are uneven', stats.spread >= 0.3, `length spread ${stats.spread.toFixed(2)} of the mean`);
}

// 5. Each kind passable alone on 100cc at 0.5G and 1.5G, hardest parameters.
// Rider cuts gas in wheelie, leans back in air when nose drops.
{
  const tops = rangeTops();
  const league = leagueByName('100cc');

  interface Ride {
    passed: boolean;
    crash: boolean;
    note: string;
  }

  function rideFeature(kind: FeatureKind, worst: boolean, seed: number, pair: League, gravityLevel: number): Ride {
    const rng = worst ? () => 0.999 : mulberry32(seed);
    const feature = featureLine(kind, 1, tops, rng);
    const last = feature[feature.length - 1];
    if (!last) return { passed: false, crash: false, note: 'empty feature' };
    const points: TrackPoint[] = [];
    for (let x = -60; x <= 0; x += 1) points.push({ x, y: 0 });
    points.push(...feature);
    for (let x = Math.ceil(last.x) + 1; x <= Math.ceil(last.x) + 25; x += 1) points.push({ x, y: last.y });
    const world = new World(points, pair, gravityLevel);
    const passX = last.x + 3;
    for (let i = 0; i < 4000; i += 1) {
      const air = !world.front.contact && !world.rear.contact;
      const wheelie = !world.front.contact && world.frame.angle > 0.1 && world.frame.omega > 0.5;
      const dive = air && world.frame.angle < -0.25 && world.frame.omega < -0.3;
      let throttle = 1;
      let lean = 0;
      if (wheelie) {
        throttle = 0;
        lean = 1;
      } else if (dive) {
        lean = -1;
      }
      const controls: Controls = { throttle, lean };
      world.step(controls);
      if (world.crashCause !== null) return { passed: false, crash: true, note: `crash at x ${world.frame.x.toFixed(1)}` };
      if (world.front.x > passX) return { passed: true, crash: false, note: `${i + 1} steps` };
    }
    return { passed: false, crash: false, note: `timeout at x ${world.front.x.toFixed(1)}` };
  }

  const acceptanceDraws: [boolean, number][] = [
    [true, 0],
    [false, 101],
    [false, 202],
    [false, 303],
  ];
  const pairDraws: [boolean, number][] = [
    [true, 0],
    [false, 101],
    [false, 202],
    [false, 303],
    [false, 404],
  ];

  let acceptanceOk = true;
  const worstFailures: string[] = [];
  for (const kind of KINDS) {
    for (const gravityLevel of [0.5, 1.5]) {
      for (const [worst, seed] of acceptanceDraws) {
        const ride = rideFeature(kind, worst, seed, league, gravityLevel);
        if (!ride.passed) {
          acceptanceOk = false;
          worstFailures.push(`${kind} worst=${worst} ${gravityLevel}G: ${ride.note}`);
        }
      }
    }
  }
  check(
    'each kind passable alone on 100cc at 0.5G and 1.5G',
    acceptanceOk,
    worstFailures.length === 0 ? '9 kinds, worst and 3 draws, at both gravity levels' : worstFailures.join('; '),
  );

  // Range tops come from the pair that limits each top most, so each kind
  // passes alone with every league and gravity, hardest draw plus four more.
  let allPairsOk = true;
  const pairFailures: string[] = [];
  for (const kind of KINDS) {
    for (const pair of leagues) {
      for (const gravityLevel of [0.5, 0.75, 1, 1.25, 1.5]) {
        for (const [worst, seed] of pairDraws) {
          const ride = rideFeature(kind, worst, seed, pair, gravityLevel);
          if (!ride.passed) {
            allPairsOk = false;
            pairFailures.push(`${kind} ${pair.name} ${gravityLevel}G draw ${worst ? 'worst' : seed}: ${ride.note}`);
          }
        }
      }
    }
  }
  check(
    'each kind passable alone with every league and gravity',
    allPairsOk,
    pairFailures.length === 0 ? '9 kinds, worst and 4 draws, 20 pairs' : pairFailures.join('; '),
  );
}

if (failures === 0) console.log('all checks pass');
else throw new Error(`${failures} check(s) failed`);