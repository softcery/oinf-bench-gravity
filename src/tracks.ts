// Tracks layer, tracks.yaml: endless angular track line from seed, harder with distance. Integer mm inside.
import {
  DRY_MASS,
  FRAME_HEIGHT,
  FRICTION,
  GRAVITY,
  LEAGUES,
  RIDER_MASS,
  ROLLING_RESISTANCE,
  type Vec,
  WHEEL_RADIUS,
  WHEELBASE,
} from './bike.ts';

export type Difficulty = 'Easy' | 'Medium' | 'Hard';

// names the one track
export const SEED = 0x2004;

// game.yaml; range tops hold at each
export const GRAVITY_LEVELS = [0.5, 0.75, 1, 1.25, 1.5] as const;

export interface Curve {
  start: number;
  top: number;
  // m from start point to top level
  reach: number;
}

export const CURVES: Readonly<Record<Difficulty, Curve>> = {
  Easy: { start: 0, top: 0.6, reach: 1500 },
  Medium: { start: 0.1, top: 0.85, reach: 1200 },
  Hard: { start: 0.3, top: 1, reach: 600 },
};

export type Kind = 'rough' | 'climb' | 'descent' | 'stepUp' | 'stepDown' | 'pit' | 'ramp' | 'drop' | 'spikes';

// mm, or grade in per mille
export interface Tops {
  climb: number;
  descent: number;
  step: number;
  stepDown: number;
  drop: number;
  spike: number;
  // tip to tip
  spacing: number;
  rough: number;
}

const BIKE_MASS = DRY_MASS + RIDER_MASS;
const LEAGUE_LIST = Object.values(LEAGUES);
const GRAVITY_TOP = Math.max(...GRAVITY_LEVELS);

// share of each physical limit the generator uses
const MARGIN = 0.8;

const mm = (m: number): number => Math.floor(m * 1000);
const grade = (tan: number): number => Math.floor(tan * 1000);

// each top from league and gravity pair that limits it most; + - * / and sqrt only, so equal on each engine
function rangeTops(): Tops {
  const g = GRAVITY * GRAVITY_TOP;
  // wheel torque holds bike on slope; rear grip carries half weight
  const hold = Math.min(...LEAGUE_LIST.map((l) => l.torque / (WHEEL_RADIUS * BIKE_MASS * g) - ROLLING_RESISTANCE));
  const climb = Math.min(hold < 1 ? hold / Math.sqrt(1 - hold * hold) : FRICTION, FRICTION / 2);
  // top speed less speed into step corner lifts bike: (v cos a)^2 / 2 = g h, cos a = 1 - h / r
  const speed = Math.min(...LEAGUE_LIST.map((l) => l.topSpeed));
  let rise = 0;
  let over = WHEEL_RADIUS;
  for (let i = 0; i < 40; i++) {
    const h = (rise + over) / 2;
    const kept = speed * (1 - h / WHEEL_RADIUS);
    if ((kept * kept) / 2 >= g * h) rise = h;
    else over = h;
  }
  // rear wheel against corner from rest: drive and grip lift its half of weight
  const lift = Math.min(...LEAGUE_LIST.map((l) => l.torque / (WHEEL_RADIUS * BIKE_MASS * g * 0.5)));
  const corner = Math.min(lift, FRICTION / Math.sqrt(1 + FRICTION * FRICTION));
  // front tips over when slope passes centre of mass, mid wheelbase
  const descent = (MARGIN * WHEELBASE) / 2 / FRAME_HEIGHT;
  return {
    climb: grade(MARGIN * climb),
    descent: grade(descent),
    step: mm(MARGIN * rise),
    // front wheel rolls off and bike tilts no more than descent top
    stepDown: mm((WHEELBASE * descent) / Math.sqrt(1 + descent * descent)),
    // lands no faster than it rides
    drop: mm((MARGIN * speed * speed) / 2 / g),
    // one wheel meets each spike as a step
    spike: mm(MARGIN * rise),
    // wheel between two tips sits no deeper than step it climbs from rest
    spacing: mm(MARGIN * 2 * WHEEL_RADIUS * corner),
    // peak to peak within one step
    rough: mm((MARGIN * rise) / 2),
  };
}

export const TOPS: Readonly<Tops> = rangeTops();

// share of top: low and high end of range at difficulty 0 and 1
export type Range = readonly [low0: number, high0: number, low1: number, high1: number];

export interface Feature {
  kind: Kind;
  minimum: number;
  weight: number;
  build: (b: Builder, d: number) => void;
}

export interface Track {
  points: Vec[];
  difficulty: Difficulty;
  // mulberry32 state
  state: number;
  last: Kind | null;
  // mm, end of line
  x: number;
  y: number;
}

// m
const RUN_BACK = 20;
const RUN_IN = 15;

export function createTrack(seed: number, difficulty: Difficulty): Track {
  const points = [
    { x: -RUN_BACK, y: 0 },
    { x: RUN_IN, y: 0 },
  ];
  return { points, difficulty, state: seed | 0, last: null, x: RUN_IN * 1000, y: 0 };
}

// features until line passes x, m
export function extendTrack(track: Track, x: number): void {
  while (track.x < x * 1000) {
    const d = difficultyAt(track.difficulty, track.x / 1000);
    const b = builder(track, (lo, hi) => randomInt(track, lo, hi));
    rough(b, d, JOIN);
    const feature = pick(track, d);
    feature.build(b, d);
    track.last = feature.kind;
  }
}

export function difficultyAt(difficulty: Difficulty, x: number): number {
  const c = CURVES[difficulty];
  return c.start + (c.top - c.start) * Math.min(1, Math.max(0, x / c.reach));
}

// mulberry32, uint32 output
export function nextRandom(source: { state: number }): number {
  source.state = (source.state + 0x6d2b79f5) | 0;
  let t = source.state;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return (t ^ (t >>> 14)) >>> 0;
}

// integer in lo..hi
function randomInt(track: Track, lo: number, hi: number): number {
  return lo + Math.floor((nextRandom(track) * (hi - lo + 1)) / 2 ** 32);
}

function pick(track: Track, d: number): Feature {
  const open = FEATURES.filter((f) => f.minimum <= d && f.kind !== track.last);
  let r = randomInt(track, 0, open.reduce((sum, f) => sum + f.weight, 0) - 1);
  for (const f of open) {
    r -= f.weight;
    if (r < 0) return f;
  }
  throw new Error('feature table is empty');
}

export type Draw = (lo: number, hi: number) => number;

// appends points in mm to track end
export interface Builder {
  track: Track;
  draw: Draw;
  tops: Readonly<Tops>;
  // value in range at difficulty d, mm or per mille
  value(range: Range, top: number, d: number): number;
  to(dx: number, dy: number): void;
  // run at grade in per mille
  slope(dx: number, g: number): void;
}

export function builder(track: Track, draw: Draw, tops: Readonly<Tops> = TOPS): Builder {
  const to = (dx: number, dy: number): void => {
    track.x += Math.max(1, dx);
    track.y += dy;
    track.points.push({ x: track.x / 1000, y: track.y / 1000 });
  };
  return {
    track,
    draw,
    tops,
    value: (range, top, d) => {
      const lo = range[0] + (range[2] - range[0]) * d;
      const hi = range[1] + (range[3] - range[1]) * d;
      return draw(Math.round(lo * top), Math.round(hi * top));
    },
    to,
    slope: (dx, g) => to(dx, Math.round((dx * g) / 1000)),
  };
}

interface Rough {
  // mm
  length: readonly [number, number];
  amplitude: Range;
}

const ROUGH: Rough = { length: [3000, 12000], amplitude: [0.2, 0.5, 0.6, 1] };
// joining piece between two features
const JOIN: Rough = { length: [2000, 4000], amplitude: [0.1, 0.25, 0.2, 0.5] };

// runs of uneven length, points above and below base in turn, back to base at end
function rough(b: Builder, d: number, spec: Rough): void {
  const end = b.track.x + b.draw(spec.length[0], spec.length[1]);
  const base = b.track.y;
  let side = b.draw(0, 1) * 2 - 1;
  // last run 250 to 1150 mm
  while (end - b.track.x > 1150) {
    const a = b.value(spec.amplitude, b.tops.rough, d);
    b.to(b.draw(250, 900), base + side * b.draw(Math.ceil(a / 3), a) - b.track.y);
    side = -side;
  }
  b.to(end - b.track.x, base - b.track.y);
}

// 2 to 4 runs of uneven length, grade low and high in turn up to g
function incline(b: Builder, d: number, sign: 1 | -1, top: number): void {
  const g = b.value([0.25, 0.45, 0.6, 1], top, d);
  const runs = b.draw(2, 4);
  let high = b.draw(0, 1);
  for (let i = 0; i < runs; i++) {
    const grade = high ? b.draw(Math.round(g * 0.8), g) : b.draw(Math.round(g * 0.4), Math.round(g * 0.6));
    b.slope(b.draw(1500, 5000), sign * grade);
    high = 1 - high;
  }
}

// face width share of height, so no wall is vertical
const face = (b: Builder, h: number): number =>
  b.draw(Math.max(10, Math.round(h * 0.05)), Math.max(20, Math.round(h * 0.3)));

const landing = (b: Builder): void => b.to(b.draw(3000, 6000), 0);

function stairs(b: Builder, d: number, sign: 1 | -1, top: number): void {
  const count = b.draw(1, 1 + Math.round(2 * d));
  for (let i = 0; i < count; i++) {
    const h = b.value([0.2, 0.4, 0.6, 1], top, d);
    b.to(face(b, h), sign * h);
    b.to(b.draw(2000, 4500), 0);
  }
}

export const FEATURES: readonly Feature[] = [
  { kind: 'rough', minimum: 0, weight: 3, build: (b, d) => rough(b, d, ROUGH) },
  { kind: 'climb', minimum: 0, weight: 3, build: (b, d) => incline(b, d, 1, b.tops.climb) },
  { kind: 'descent', minimum: 0, weight: 3, build: (b, d) => incline(b, d, -1, b.tops.descent) },
  { kind: 'stepUp', minimum: 0.1, weight: 2, build: (b, d) => stairs(b, d, 1, b.tops.step) },
  { kind: 'stepDown', minimum: 0.1, weight: 2, build: (b, d) => stairs(b, d, -1, b.tops.stepDown) },
  {
    kind: 'pit',
    minimum: 0.25,
    weight: 2,
    build: (b, d) => {
      const h = b.value([0.3, 0.5, 0.6, 1], b.tops.step, d);
      b.to(face(b, h), -h);
      b.to(b.draw(300, 4000), 0);
      b.to(face(b, h), h);
    },
  },
  {
    kind: 'ramp',
    minimum: 0.35,
    weight: 2,
    build: (b, d) => {
      const g = b.value([0.4, 0.6, 0.7, 1], b.tops.climb, d);
      const h = b.value([0.2, 0.4, 0.6, 1], b.tops.drop, d);
      b.slope(Math.round((h * 1000) / g), g);
      b.to(face(b, h), -h);
      landing(b);
    },
  },
  {
    kind: 'drop',
    minimum: 0.45,
    weight: 2,
    build: (b, d) => {
      const h = b.value([0.3, 0.5, 0.6, 1], b.tops.drop, d);
      b.to(face(b, h), -h);
      landing(b);
    },
  },
  {
    kind: 'spikes',
    minimum: 0.55,
    weight: 2,
    build: (b, d) => {
      const count = b.draw(3, 4 + Math.round(6 * d));
      for (let i = 0; i < count; i++) {
        const h = b.value([0.3, 0.5, 0.6, 1], b.tops.spike, d);
        const rise = b.draw(20, 60);
        const fall = b.draw(20, 60);
        b.to(rise, h);
        b.to(fall, -h);
        b.to(b.draw(50, b.tops.spacing - rise - fall), 0);
      }
    },
  },
];

// one feature of kind at end of track, with draw in place of seed
export function buildFeature(track: Track, kind: Kind, d: number, draw: Draw, tops: Readonly<Tops> = TOPS): void {
  const f = FEATURES.find((e) => e.kind === kind);
  if (!f) throw new Error(`no feature ${kind}`);
  f.build(builder(track, draw, tops), d);
  track.last = kind;
}
