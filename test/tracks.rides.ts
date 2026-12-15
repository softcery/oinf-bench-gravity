// Ride harness of tracks.rationale tests: prints each value it states.
// Usage: node test/tracks.rides.ts [tops|over|slopes|rides|relief ...]   Default: all parts. Takes minutes.
import { GRAVITY_LEVELS, LEAGUES, type Vec } from '../src/bike.ts';
import { createWorld, STEP, step } from '../src/physics.ts';
import {
  builder,
  createTrack,
  type Difficulty,
  extendTrack,
  FEATURES,
  type Kind,
  SEED,
  START_X,
  TOPS,
  type Tops,
} from '../src/tracks.ts';
import { course, LEAGUE_NAMES, type LeagueName, passes, rider, seededDraw, TOP_DRAW } from './ride.ts';

const SPEEDS = [3, 5, 7] as const;
const SETTINGS: Difficulty[] = ['Easy', 'Medium', 'Hard'];
const print = (line: string): void => void process.stdout.write(`${line}\n`);

// each kind alone at difficulty 1: top draw and 15 seeded draws, each league and gravity
function tops(): void {
  const draws = [TOP_DRAW, ...Array.from({ length: 15 }, (_, i) => seededDraw(i + 1))];
  let all = 0;
  let both = 0;
  for (const { kind } of FEATURES) {
    let cases = 0;
    let fast = 0;
    let slow = 0;
    const stops: string[] = [];
    for (const [k, draw] of draws.entries()) {
      const { points, end } = course(kind, draw);
      for (const league of LEAGUE_NAMES) {
        for (const gravity of GRAVITY_LEVELS) {
          cases++;
          const failed = SPEEDS.filter((speed) => !passes(points, end, league, gravity, speed));
          if (!failed.includes(5) && !failed.includes(7)) fast++;
          if (!failed.includes(3)) slow++;
          if (failed.some((speed) => speed !== 3))
            stops.push(`draw ${k} ${league} ${gravity}G at ${failed.join(', ')} m/s`);
        }
      }
    }
    all += cases;
    both += fast;
    print(`tops ${kind}: ${fast} of ${cases} pass at 5 and 7 m/s, ${slow} at 3 m/s. ${stops.join('; ')}`);
  }
  print(`tops: ${both} of ${all} cases pass at 5 and at 7 m/s`);
}

const FIELDS: Readonly<Record<Kind, readonly (keyof Tops)[]>> = {
  rough: ['rough'],
  climb: ['climb'],
  descent: ['descent'],
  stepUp: ['step'],
  stepDown: ['stepDown'],
  pit: ['step'],
  ramp: ['climb', 'drop'],
  drop: ['drop'],
  spikes: ['spike'],
};

// one feature at 1.25 and 1.5 times its top, at 0.5G and 1.5G
function over(): void {
  for (const factor of [1.25, 1.5]) {
    for (const { kind } of FEATURES) {
      const scaled: Tops = { ...TOPS };
      for (const field of FIELDS[kind]) scaled[field] = Math.round(factor * TOPS[field]);
      const { points, end } = course(kind, TOP_DRAW, scaled);
      const stops: string[] = [];
      for (const gravity of [0.5, 1.5]) {
        for (const league of LEAGUE_NAMES) {
          const speeds = SPEEDS.filter((speed) => !passes(points, end, league, gravity, speed));
          if (speeds.length) stops.push(`${league} ${gravity}G at ${speeds.join(', ')} m/s`);
        }
      }
      print(`over ${factor} ${kind}: ${stops.length ? `stops ${stops.join('; ')}` : 'each league passes'}`);
    }
  }
}

// one run of 30 m at a full grade in per mille, flat before and after
function slope(grade: number): { points: Vec[]; end: number } {
  const t = createTrack(SEED, 'Hard');
  const b = builder(t, TOP_DRAW);
  b.to(5000, 0);
  b.slope(30000, grade);
  const end = t.x / 1000;
  b.to(40000, 0);
  return { points: t.points, end };
}

// steepest climb of 100cc at 1.5G, and the grade at which a descent turns the bike over
function slopes(): void {
  for (let grade = 200; grade <= 450; grade += 50) {
    const { points, end } = slope(grade);
    const ok = SPEEDS.filter((speed) => passes(points, end, '100cc', 1.5, speed));
    print(`climb ${grade / 1000} at 100cc 1.5G: passes at ${ok.join(', ') || 'no'} m/s`);
  }
  for (let grade = 600; grade <= 1000; grade += 100) {
    const { points, end } = slope(-grade);
    const stops = LEAGUE_NAMES.flatMap((league) =>
      GRAVITY_LEVELS.filter((gravity) => !passes(points, end, league, gravity, 5)).map((g) => `${league} ${g}G`),
    );
    print(
      `descent ${grade / 1000} at 5 m/s: ${stops.length ? `stops ${stops.length} of 20: ${stops.join(', ')}` : 'each passes'}`,
    );
  }
}

const PAIRS: readonly (readonly [LeagueName, number])[] = [
  ['100cc', 1.5],
  ['175cc', 1],
  ['220cc', 0.75],
  ['325cc', 0.5],
  ['325cc', 1.25],
];

// kinds of the two features before x, m
function kindsBefore(difficulty: Difficulty, seed: number, x: number): string {
  const t = createTrack(seed, difficulty);
  const kinds: (Kind | null)[] = [];
  while (t.x < x * 1000) {
    extendTrack(t, t.x / 1000 + 0.001);
    kinds.push(t.last);
  }
  return kinds.slice(-2).join(' then ');
}

// distance and end of one ride of 250 s, or to the crash or a stop of 20 s
function ride(
  difficulty: Difficulty,
  seed: number,
  league: LeagueName,
  gravity: number,
  speed: number,
): { distance: number; end: string } {
  const t = createTrack(seed, difficulty);
  extendTrack(t, START_X + 100);
  const w = createWorld(t.points, LEAGUES[league], gravity, START_X - 2);
  const drive = rider(speed);
  let far = 0;
  let still = 0;
  for (let i = 0; i < 250 / STEP && !w.crash && still < 20 / STEP; i++) {
    step(w, drive(w));
    extendTrack(t, w.bike.front.x + 100);
    if (w.bike.front.x > far + 0.01) {
      far = w.bike.front.x;
      still = 0;
    } else still++;
  }
  const end = `${w.crash ?? 'stop'} after ${kindsBefore(difficulty, seed, far)}`;
  return { distance: Math.floor(far - START_X), end };
}

// four seeds on each setting, five league and gravity pairs, 5 and 7 m/s, 250 s each
function rides(): void {
  for (const difficulty of SETTINGS) {
    const distances: number[] = [];
    const short: string[] = [];
    for (let seed = SEED; seed < SEED + 4; seed++) {
      for (const [league, gravity] of PAIRS) {
        for (const speed of [5, 7]) {
          const { distance, end } = ride(difficulty, seed, league, gravity, speed);
          distances.push(distance);
          if (distance < 1000) short.push(`${distance} m ${league} ${gravity}G ${speed} m/s: ${end}`);
        }
      }
    }
    const past = distances.filter((d) => d >= 1000).length;
    const median = distances.sort((a, b) => a - b)[distances.length >> 1];
    print(
      `rides ${difficulty}: shortest ${distances[0]} m, ${past} of ${distances.length} past 1000 m, median ${median} m`,
    );
    for (const line of short) print(`  ${line}`);
  }
}

// sum of height changes per metre, mean of 8 seeds
function relief(): void {
  for (const difficulty of SETTINGS) {
    const value = (from: number, to: number): number => {
      let sum = 0;
      for (let seed = 1; seed <= 8; seed++) {
        const t = createTrack(seed, difficulty);
        extendTrack(t, to);
        for (let i = 1; i < t.points.length; i++) {
          const [a, b] = [t.points[i - 1], t.points[i]] as [Vec, Vec];
          if (a.x >= from && b.x <= to) sum += Math.abs(b.y - a.y);
        }
      }
      return sum / 8 / (to - from);
    };
    print(
      `relief ${difficulty}: ${value(0, 300).toFixed(3)} from 0 to 300 m, ${value(1500, 2000).toFixed(3)} from 1500 to 2000 m`,
    );
  }
}

const PARTS: Readonly<Record<string, () => void>> = { tops, over, slopes, rides, relief };
const chosen = process.argv.slice(2);
for (const name of chosen.length ? chosen : Object.keys(PARTS)) {
  const part = PARTS[name];
  if (!part) throw new Error(`no part ${name}`);
  part();
}
