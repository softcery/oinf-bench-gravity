// Ride harness of tracks.rationale tests: prints each value it states. Runs the skilled rider on worker threads.
// Usage: node test/tracks.rides.ts [probes|windows|reference|shape|rides ...]   Default: all parts. Takes minutes.
import { availableParallelism } from 'node:os';
import { isMainThread, parentPort, Worker } from 'node:worker_threads';
import type { Vec } from '../src/bike.ts';
import { createTrack, extendTrack, START_X } from '../src/tracks.ts';
import { mean, REFERENCE, type Stats, stats } from './reference.ts';
import { type LeagueName, passes, plan, STYLES, window } from './ride.ts';

const print = (line: string): void => void process.stdout.write(`${line}\n`);

// league and gravity pairs: weakest, opening, top league
const PAIRS: readonly (readonly [LeagueName, number])[] = [
  ['100cc', 1.5],
  ['100cc', 1],
  ['325cc', 1],
];
const pairName = ([league, gravity]: readonly [LeagueName, number]): string => `${league} ${gravity}G`;

// one ride of the skilled rider
interface Job {
  points: Vec[];
  x: number;
  goal: number;
  league: LeagueName;
  gravity: number;
  // s: one long ride, best of each style; returns the distance
  limit?: number;
}

async function ride<T = boolean>(jobs: Job[]): Promise<T[]> {
  const out: T[] = new Array(jobs.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(availableParallelism(), jobs.length) }, async () => {
    const worker = new Worker(new URL(import.meta.url));
    while (next < jobs.length) {
      const i = next++;
      worker.postMessage(jobs[i]);
      out[i] = await new Promise<T>((resolve) => worker.once('message', resolve));
    }
    await worker.terminate();
  });
  await Promise.all(workers);
  return out;
}

// m, flat before and after
function line(build: (to: (dx: number, dy: number) => void) => void): { points: Vec[]; goal: number } {
  const points: Vec[] = [
    { x: -10, y: 0 },
    { x: 6, y: 0 },
  ];
  const to = (dx: number, dy: number): void => {
    const last = points.at(-1) as Vec;
    points.push({ x: last.x + dx, y: last.y + dy });
  };
  build(to);
  const goal = (points.at(-1) as Vec).x + 3;
  to(0.6, 0.001);
  to(20, 0);
  return { points, goal };
}

// shapes alone after a run-up of 6 m, at sizes in m or grades
const PROBES: Readonly<Record<string, [number[], (v: number) => (to: (dx: number, dy: number) => void) => void]>> = {
  'step up': [[0.2, 0.3, 0.4, 0.6, 0.8], (h) => (to) => to(0.04, h)],
  'three steps, 1.3 m apart': [
    [0.2, 0.3, 0.4, 0.5, 0.6],
    (h) => (to) => {
      for (let i = 0; i < 3; i++) {
        to(0.04, h);
        to(1.3, 0.01);
      }
    },
  ],
  'climb of 5 m, grade': [[0.4, 0.6, 0.8, 1], (g) => (to) => to(5, 5 * g)],
  'climb of 2 m, grade': [[0.8, 1, 1.3], (g) => (to) => to(2, 2 * g)],
  'pit 0.6 m deep, width': [[0.4, 0.8, 1.2, 2], (w) => (to) => [to(0.03, -0.6), to(w, 0.001), to(0.03, 0.6)]],
  'six spikes 0.3 m apart, height': [
    [0.1, 0.2, 0.3, 0.4],
    (h) => (to) => {
      for (let i = 0; i < 6; i++) {
        to(0.05, h);
        to(0.05, -h);
        to(0.2, i % 2 ? 0.002 : -0.002);
      }
    },
  ],
  'chasm 2 m deep, width': [[0.6, 1.2, 1.8, 2.4], (w) => (to) => [to(0.04, -2), to(w - 0.08, 0.001), to(0.04, 2)]],
  'drop down': [[0.5, 1.5, 2.5], (h) => (to) => to(0.04, -h)],
};

async function probes(): Promise<void> {
  const jobs: Job[] = [];
  const names: string[] = [];
  for (const [name, [sizes, shape]] of Object.entries(PROBES)) {
    for (const size of sizes) {
      const { points, goal } = line(shape(size));
      for (const [league, gravity] of PAIRS) jobs.push({ points, x: 0, goal, league, gravity });
      names.push(`${name} ${size}`);
    }
  }
  const results = await ride(jobs);
  names.forEach((name, i) => {
    const row = PAIRS.map((pair, k) => `${pairName(pair)} ${results[i * PAIRS.length + k] ? 'passes' : 'stops'}`);
    print(`probe ${name}: ${row.join(', ')}`);
  });
}

const DIFFICULTIES = [0, 0.15, 0.3, 0.5, 0.7, 0.85, 1];
const WINDOWS = 12;

// 25 m windows past the warm-up, each from a flat run-in
async function windows(): Promise<void> {
  const jobs: Job[] = [];
  for (const difficulty of DIFFICULTIES) {
    for (let k = 0; k < WINDOWS; k++) {
      const x = 300 + 40 * (k % 3);
      const t = createTrack(100 + k, difficulty);
      extendTrack(t, x + 80);
      const points = window(t.points, x);
      for (const [league, gravity] of PAIRS) jobs.push({ points, x: x - 2, goal: x + 25, league, gravity });
    }
  }
  const results = await ride(jobs);
  DIFFICULTIES.forEach((difficulty, i) => {
    const row = PAIRS.map((pair, p) => {
      let count = 0;
      for (let k = 0; k < WINDOWS; k++) if (results[(i * WINDOWS + k) * PAIRS.length + p]) count++;
      return `${pairName(pair)} ${count} of ${WINDOWS}`;
    });
    print(`windows at difficulty ${difficulty}: ${row.join(', ')}`);
  });
}

// each reference level from start to finish
async function reference(): Promise<void> {
  const levels = Object.entries(REFERENCE).flatMap(([tier, list]) => list.map((level) => ({ tier, level })));
  const jobs = levels.flatMap(({ level }) =>
    PAIRS.map(([league, gravity]) => ({ points: level.points, x: level.start, goal: level.finish, league, gravity })),
  );
  const results = await ride(jobs);
  for (const tier of Object.keys(REFERENCE)) {
    const row = PAIRS.map((pair, p) => {
      const passed = levels.flatMap(({ tier: t, level }, i) =>
        t === tier && results[i * PAIRS.length + p] ? [level.name] : [],
      );
      return `${pairName(pair)} ${passed.length} (${passed.join(', ')})`;
    });
    print(`reference ${tier}: ${row.join('; ')}`);
  }
}

const format = (s: Stats): string =>
  `${s.density.toFixed(2)} points per m, median segment ${s.median.toFixed(2)} m, relief ${s.relief.toFixed(2)}, ` +
  `${s.faces.toFixed(1)} faces per 10 m, steep share ${s.steep.toFixed(2)}, turn ${((s.turn * 180) / Math.PI).toFixed(0)} deg`;

function shape(): void {
  for (const [tier, list] of Object.entries(REFERENCE))
    print(`shape ${tier}: ${format(mean(list.map((l) => l.stats)))}`);
  for (const difficulty of DIFFICULTIES) {
    const list = Array.from({ length: 8 }, (_, i) => {
      const t = createTrack(i + 1, difficulty);
      extendTrack(t, 700);
      return stats(t.points, 320 + 40 * i, 345 + 40 * i);
    });
    print(`shape at difficulty ${difficulty}: ${format(mean(list))}`);
  }
}

// from the start point for 150 s, opening and top setting with their leagues, three seeds
async function rides(): Promise<void> {
  const cases = [
    [0.3, '100cc'],
    [1, '325cc'],
  ] as const;
  const jobs = cases.flatMap(([difficulty, league]) =>
    [1, 2, 3].map((seed) => {
      const t = createTrack(seed, difficulty);
      extendTrack(t, 900);
      return { points: t.points, x: START_X - 1.65, goal: 800, league, gravity: 1, limit: 150 };
    }),
  );
  const far = await ride<number>(jobs);
  cases.forEach(([difficulty, league], i) => {
    const list = far.slice(3 * i, 3 * i + 3).map((m) => `${Math.floor(m)} m`);
    print(`rides at ${difficulty} with ${league} at 1G: ${list.join(', ')}`);
  });
}

async function main(): Promise<void> {
  const parts: Readonly<Record<string, () => void | Promise<void>>> = { probes, windows, reference, shape, rides };
  const chosen = process.argv.slice(2);
  for (const name of chosen.length ? chosen : Object.keys(parts)) {
    const part = parts[name];
    if (!part) throw new Error(`no part ${name}`);
    await part();
  }
}

if (!isMainThread) {
  parentPort?.on('message', (job: Job) => {
    const { points, x, goal, league, gravity, limit } = job;
    if (limit === undefined) parentPort?.postMessage(passes(points, x, goal, league, gravity).pass);
    else {
      const far = STYLES.map((style) => plan(points, x, goal, league, gravity, style, limit).far);
      parentPort?.postMessage(Math.max(...far) - START_X);
    }
  });
} else {
  await main();
}
