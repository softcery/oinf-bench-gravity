// Tracks layer, tracks.yaml: endless trials line from seeded noise. Integer mm inside.
import type { Vec } from './bike.ts';

// names the one track
export const SEED = 0x2004;

// m, start point: flag and distance zero, run-in around it
export const START_X = 0;

// m: flat run-in, then the noise fades in
const RUN_BACK = 20;
const RUN_IN = 6;
const FADE = 10;
// m: local difficulty rises from half of setting to setting
export const WARM_UP = 300;

// shape values; local difficulty blends low and high
export interface Shape {
  // m, octave amplitudes
  hill: number;
  roll: number;
  bump: number;
  ridge: number;
  // length share with ridge octave
  ridged: number;
  // top grade of one segment
  up: number;
  down: number;
  // m, top rise over CLIMB_RUN
  climb: number;
  // m, top riser height
  step: number;
  drop: number;
  // length share in terraces; m, terrace riser
  terrace: number;
  stair: number;
  // m, mean feature spacing
  gap: number;
  // m
  pit: number;
  pitWidth: number;
  slot: number;
  // m, top width
  chasm: number;
  spike: number;
  kicker: number;
  peak: number;
  // most per row or chain
  spikes: number;
  kickers: number;
}

// m, noise wavelengths
const HILL = 14;
const ROLL = 3.2;
const BUMP = 1.1;
const RIDGE = 6;
const RIDGED = 29;
const TERRACE = 23;
const CALM = 41;
const CLIMB_RUN = 5;

// local difficulty 0 and 1
export const SHAPES: Readonly<Record<'low' | 'high', Shape>> = {
  low: {
    hill: 1.5,
    roll: 0.8,
    bump: 0.2,
    ridge: 0.3,
    ridged: 0.1,
    up: 0.6,
    down: 0.8,
    climb: 1.5,
    step: 0.08,
    drop: 0.3,
    terrace: 0,
    stair: 0.12,
    gap: 12,
    pit: 0.15,
    pitWidth: 0.5,
    slot: 0.2,
    chasm: 0.3,
    spike: 0.06,
    kicker: 0.2,
    peak: 0.2,
    spikes: 2,
    kickers: 1,
  },
  high: {
    hill: 4,
    roll: 2,
    bump: 0.4,
    ridge: 1.2,
    ridged: 0.4,
    up: 1,
    down: 1.1,
    climb: 2.8,
    step: 0.55,
    drop: 2,
    terrace: 0.25,
    stair: 0.3,
    gap: 3.5,
    pit: 0.6,
    pitWidth: 1.8,
    slot: 1.2,
    chasm: 2.2,
    spike: 0.38,
    kicker: 1,
    peak: 1,
    spikes: 7,
    kickers: 4,
  },
};

export type Kind = 'pit' | 'slot' | 'chasm' | 'spikes' | 'block' | 'kicker' | 'peak';

export interface Track {
  points: Vec[];
  // setting, 0 to 1
  difficulty: number;
  seed: number;
  // mulberry32 state
  state: number;
  // mm, end of line
  x: number;
  y: number;
  // mm: calm ground until
  land: number;
  // mm: next feature from
  next: number;
  last: Kind | null;
}

export function createTrack(seed: number, difficulty: number): Track {
  const points = [
    { x: START_X - RUN_BACK, y: 0 },
    { x: START_X + RUN_IN, y: 0 },
  ];
  const x = (START_X + RUN_IN) * 1000;
  return { points, difficulty, seed, state: seed | 0, x, y: 0, land: 0, next: x + FADE * 1000, last: null };
}

// segments and features until line passes x, m
export function extendTrack(track: Track, x: number): void {
  while (track.x < x * 1000) {
    const d = localDifficulty(track, track.x / 1000);
    const s = shapeAt(d);
    if (track.x >= track.next && track.x >= track.land) {
      feature(track, s, d);
      track.next = track.x + 1000 * draw(track, 0.6 * s.gap, 1.4 * s.gap);
    } else segment(track, s);
  }
}

// setting times warm-up and calm stretches, which take up to one quarter
export function localDifficulty(track: Pick<Track, 'difficulty' | 'seed'>, x: number): number {
  const warm = 0.5 + 0.5 * Math.min(1, Math.max(0, (x - START_X) / WARM_UP));
  const calm = 0.875 + 0.125 * linear(track.seed, 4, x / CALM);
  return track.difficulty * warm * calm;
}

export function shapeAt(d: number): Shape {
  const { low, high } = SHAPES;
  const out = { ...low };
  for (const key of Object.keys(low) as (keyof Shape)[]) out[key] = low[key] + (high[key] - low[key]) * d;
  return out;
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

// m in lo..hi, whole mm
function draw(track: Track, lo: number, hi: number): number {
  return randomInt(track, Math.round(lo * 1000), Math.round(hi * 1000)) / 1000;
}

// -1..1 at lattice point i of channel
function lattice(seed: number, channel: number, i: number): number {
  const source = { state: seed ^ Math.imul(channel, 0x9e3779b9) ^ Math.imul(i, 0x85ebca6b) };
  nextRandom(source);
  return nextRandom(source) / 2 ** 31 - 1;
}

// + - * / only in noise, same on each engine

// value noise, -1..1: straight lines between lattice values, so corners
export function linear(seed: number, channel: number, x: number): number {
  const i = Math.floor(x);
  const a = lattice(seed, channel, i);
  return a + (lattice(seed, channel, i + 1) - a) * (x - i);
}

// gradient noise, about -1..1: lattice slopes blended by smoothstep, so round hills
export function gradient(seed: number, channel: number, x: number): number {
  const i = Math.floor(x);
  const t = x - i;
  const a = lattice(seed, channel, i) * t;
  const b = lattice(seed, channel, i + 1) * (t - 1);
  return 2 * (a + (b - a) * t * t * (3 - 2 * t));
}

// m, target height
function base(track: Track, s: Shape, x: number): number {
  const fade = Math.min(1, Math.max(0, (x - START_X - RUN_IN) / FADE));
  const n = (channel: number, wave: number): number => linear(track.seed, channel, x / wave);
  // saw teeth where ridged channel is high
  const ridged = Math.min(1, Math.max(0, (n(6, RIDGED) - 1 + 2 * s.ridged) * 4));
  const ridge = ridged * s.ridge * (1 - 2 * Math.abs(n(7, RIDGE)));
  return fade * (s.hill * gradient(track.seed, 1, x / HILL) + s.roll * n(2, ROLL) + s.bump * n(3, BUMP) + ridge);
}

// m, line height at x
function heightAt(points: readonly Vec[], x: number): number {
  let i = points.length - 1;
  while (i > 0 && (points[i - 1] as Vec).x > x) i--;
  const a = points[Math.max(0, i - 1)] as Vec;
  const b = points[i] as Vec;
  if (x <= a.x || b.x === a.x) return a.y;
  return a.y + ((b.y - a.y) * (x - a.x)) / (b.x - a.x);
}

// appends point, m, rounded to mm
function to(track: Track, dx: number, dy: number): void {
  track.x += Math.max(1, Math.round(dx * 1000));
  track.y = Math.round(track.y + dy * 1000);
  track.points.push({ x: track.x / 1000, y: track.y / 1000 });
}

// m: mostly 0.2 to 0.8
function length(track: Track): number {
  const r = randomInt(track, 0, 99);
  return r < 10 ? draw(track, 0.08, 0.2) : r < 82 ? draw(track, 0.2, 0.8) : draw(track, 0.8, 1.6);
}

const LANDING_GRADE = 0.12;

// one segment toward target, terrace step or cliff
function segment(track: Track, s: Shape): void {
  const x = track.x / 1000;
  const y = track.y / 1000;
  const landing = track.x < track.land;
  const terraced = linear(track.seed, 5, x / TERRACE) > 1 - 2 * s.terrace;
  let dx = length(track);
  let target = base(track, s, x + dx);
  if (terraced) {
    const q = s.stair;
    target = Math.round(target / q) * q;
    if (Math.abs(target - y) >= q / 2 && !landing) {
      riser(track, Math.max(-s.drop, Math.min(s.step, target - y)));
      return;
    }
    dx = Math.max(dx, draw(track, 0.3, 0.9));
    target = y + draw(track, -0.015, 0.015);
  }
  // falls faster than a rideable slope: cliff to jump
  if (!landing && y - target > s.down * dx + s.drop / 2) {
    riser(track, -Math.min(s.drop, y - target));
    return;
  }
  const up = landing ? LANDING_GRADE : s.up;
  const down = landing ? LANDING_GRADE : s.down;
  // climb top over last climb run
  const ceiling = heightAt(track.points, x + dx - CLIMB_RUN) + s.climb;
  const dy = Math.max(-down * dx, Math.min(up * dx, ceiling - y, target - y));
  to(track, dx, dy);
}

// near-vertical face, then landing
function riser(track: Track, dy: number): void {
  to(track, draw(track, 0.03, 0.12), dy);
  landing(track, dy);
}

// calm ground after face of height h, m; longer after rise
function landing(track: Track, h: number): void {
  track.land = track.x + Math.round(1000 * (h > 0 ? 0.9 + 2 * h : 0.6 - 0.6 * h));
}

interface Feature {
  kind: Kind;
  minimum: number;
  weight: number;
  build: (track: Track, s: Shape) => void;
}

// 0.5..1 of top
const share = (track: Track, top: number): number => top * draw(track, 0.5, 1);

export const FEATURES: readonly Feature[] = [
  {
    kind: 'pit',
    minimum: 0,
    weight: 3,
    build: (t, s) => {
      const h = share(t, s.pit);
      to(t, draw(t, 0.03, 0.1), -h);
      to(t, draw(t, 0.3, s.pitWidth), draw(t, -0.02, 0.02));
      to(t, draw(t, 0.03, 0.1), h);
      landing(t, h);
    },
  },
  {
    // narrow: wheel spans it
    kind: 'slot',
    minimum: 0.1,
    weight: 2,
    build: (t, s) => {
      const h = share(t, s.slot);
      to(t, draw(t, 0.02, 0.06), -h);
      to(t, draw(t, 0.04, 0.16), draw(t, -0.05, 0.05));
      to(t, draw(t, 0.02, 0.06), h);
      to(t, draw(t, 0.3, 0.6), 0);
    },
  },
  {
    // deep: bike jumps it to a lip no higher
    kind: 'chasm',
    minimum: 0.15,
    weight: 2,
    build: (t, s) => {
      const w = share(t, s.chasm);
      const h = draw(t, 1.5, 3);
      const lower = draw(t, 0, 0.25) * w;
      to(t, draw(t, 0.03, 0.08), -h);
      to(t, Math.max(0.05, w - 0.16), draw(t, -0.1, 0.1));
      to(t, draw(t, 0.03, 0.08), h - lower);
      landing(t, -lower);
    },
  },
  {
    kind: 'spikes',
    minimum: 0.25,
    weight: 2,
    build: (t, s) => {
      const count = randomInt(t, 2, Math.round(s.spikes));
      for (let i = 0; i < count; i++) {
        const h = share(t, s.spike);
        to(t, draw(t, 0.04, 0.09), h);
        to(t, draw(t, 0.04, 0.09), -h);
        to(t, draw(t, 0.06, 0.12), draw(t, -0.01, 0.01));
      }
      landing(t, 0);
    },
  },
  {
    kind: 'block',
    minimum: 0,
    weight: 3,
    build: (t, s) => {
      const h = share(t, s.step);
      riser(t, h);
      to(t, Math.max(0, (t.land - t.x) / 1000) + draw(t, 0, 1.5), draw(t, -0.02, 0.02));
      const fall = h + draw(t, -0.5, 0.5) * h;
      riser(t, -fall);
    },
  },
  {
    kind: 'kicker',
    minimum: 0.2,
    weight: 2,
    // ramp, then face down; chain of saw teeth
    build: (t, s) => {
      const count = randomInt(t, 1, Math.round(s.kickers));
      for (let i = 0; i < count; i++) {
        const h = share(t, s.kicker);
        const grade = draw(t, 0.35, 0.65);
        to(t, h / grade / 2, h / 2);
        to(t, h / grade / 2, h / 2 + draw(t, -0.03, 0.03));
        to(t, draw(t, 0.05, 0.15), -h - draw(t, 0, 0.3) * h);
        to(t, draw(t, 0.6, 1.2), draw(t, -0.05, 0.05));
      }
      landing(t, 0);
    },
  },
  {
    kind: 'peak',
    minimum: 0,
    weight: 3,
    build: (t, s) => {
      const h = share(t, s.peak);
      const grade = Math.min(s.up, draw(t, 0.6, 1.4));
      to(t, (h * 0.6) / grade, h * 0.6);
      to(t, (h * 0.4) / grade / 0.7, h * 0.4);
      to(t, draw(t, 0.05, 0.2), draw(t, -0.03, 0.03));
      to(t, (h * 0.5) / Math.min(s.down, grade * 1.3), -h * 0.5);
      to(t, (h * 0.5) / Math.min(s.down, grade), -h * 0.5);
    },
  },
];

// by weight among kinds that local difficulty allows, no kind twice in a row
function feature(track: Track, s: Shape, d: number): void {
  const open = FEATURES.filter((f) => f.minimum <= d && f.kind !== track.last);
  let r = randomInt(track, 0, open.reduce((sum, f) => sum + f.weight, 0) - 1);
  for (const f of open) {
    r -= f.weight;
    if (r < 0) {
      f.build(track, s);
      track.last = f.kind;
      return;
    }
  }
}
