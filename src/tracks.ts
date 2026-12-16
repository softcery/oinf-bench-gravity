import {
  GRAVITY,
  GRAVITY_LEVELS,
  type GravityLevel,
  LEAGUES,
  type League,
  SUSPENSION_TRAVEL,
  WHEEL_RADIUS,
} from './inputs.ts';
import { assertTrackLine, clamp, type TrackLine } from './line.ts';

export const DIFFICULTY_MIN = 0;
export const DIFFICULTY_MAX = 1;

export const FEATURE_KINDS = [
  'rough',
  'climb',
  'descent',
  'stepUp',
  'stepDown',
  'pit',
  'ramp',
  'drop',
  'spike',
] as const;

export type FeatureKind = (typeof FEATURE_KINDS)[number];

export type FeatureSpan = {
  readonly kind: FeatureKind;
  readonly first: number;
  readonly last: number;
  readonly size: number;
};

export type FeatureInput = {
  readonly kind: FeatureKind;
  readonly minDifficulty: number;
  readonly weight: number;
  readonly base: number;
};

const DIFFICULTY_START = 0.05;
const DIFFICULTY_START_SPAN = 0.55;
const DIFFICULTY_TOP = 0.35;
const DIFFICULTY_TOP_SPAN = 0.65;
const DIFFICULTY_REACH = 900;
const DIFFICULTY_REACH_SPAN = 500;

export const FEATURES: readonly FeatureInput[] = [
  { kind: 'rough', minDifficulty: 0, weight: 26, base: 0.25 },
  { kind: 'climb', minDifficulty: 0.02, weight: 16, base: 0.25 },
  { kind: 'descent', minDifficulty: 0.02, weight: 16, base: 0.25 },
  { kind: 'stepDown', minDifficulty: 0.08, weight: 16, base: 0.3 },
  { kind: 'stepUp', minDifficulty: 0.12, weight: 16, base: 0.3 },
  { kind: 'drop', minDifficulty: 0.18, weight: 14, base: 0.3 },
  { kind: 'ramp', minDifficulty: 0.25, weight: 12, base: 0.3 },
  { kind: 'pit', minDifficulty: 0.32, weight: 14, base: 0.3 },
  { kind: 'spike', minDifficulty: 0.42, weight: 12, base: 0.3 },
];

export type RangeTops = Record<FeatureKind, number>;

export const RANGE_DERIVATIONS: Record<FeatureKind, string> = {
  rough: 'half the suspension travel, and one twentieth of the energy height, the smaller',
  climb: 'half the energy height',
  descent: 'half the energy height',
  stepUp: '0.45 of the wheel radius, and 0.075 of the energy height, the smaller',
  stepDown: '1.2 wheel radii, and half the energy height, the smaller',
  pit: 'four wheel radii, and a quarter of the energy height, the smaller',
  ramp: 'one third of the energy height',
  drop: 'one third of the energy height',
  spike: '0.4 of the wheel radius, and 0.07 of the energy height, the smaller',
};

function pairTops(league: League, gravityLevel: GravityLevel): RangeTops {
  const energy = league.topSpeed ** 2 / (2 * GRAVITY * gravityLevel);
  return {
    rough: Math.min(SUSPENSION_TRAVEL / 2, energy / 20),
    climb: energy / 2,
    descent: energy / 2,
    stepUp: Math.min(WHEEL_RADIUS * 0.45, energy * 0.075),
    stepDown: Math.min(WHEEL_RADIUS * 1.2, energy / 2),
    pit: Math.min(WHEEL_RADIUS * 4, energy / 4),
    ramp: energy / 3,
    drop: energy / 3,
    spike: Math.min(WHEEL_RADIUS * 0.4, energy * 0.07),
  };
}

function lowest(candidate: RangeTops, current: RangeTops): RangeTops {
  return {
    rough: Math.min(candidate.rough, current.rough),
    climb: Math.min(candidate.climb, current.climb),
    descent: Math.min(candidate.descent, current.descent),
    stepUp: Math.min(candidate.stepUp, current.stepUp),
    stepDown: Math.min(candidate.stepDown, current.stepDown),
    pit: Math.min(candidate.pit, current.pit),
    ramp: Math.min(candidate.ramp, current.ramp),
    drop: Math.min(candidate.drop, current.drop),
    spike: Math.min(candidate.spike, current.spike),
  };
}

function rangeTops(): RangeTops {
  let tops: RangeTops | null = null;
  for (const league of Object.values(LEAGUES)) {
    for (const gravity of GRAVITY_LEVELS) {
      const candidate = pairTops(league, gravity);
      tops = tops ? lowest(candidate, tops) : candidate;
    }
  }
  if (!tops) throw new Error('no league and gravity pair');
  return tops;
}

export const RANGE_TOPS: Readonly<RangeTops> = Object.freeze(rangeTops());

type NoiseBand = {
  readonly wavelength: number;
  readonly share: number;
  readonly salt: number;
};

const NOISE_BANDS: readonly NoiseBand[] = [
  { wavelength: 80_000, share: 0.24, salt: 11 },
  { wavelength: 34_000, share: 0.18, salt: 23 },
  { wavelength: 14_000, share: 0.14, salt: 37 },
  { wavelength: 6_000, share: 0.18, salt: 41 },
  { wavelength: 2_400, share: 0.16, salt: 53 },
  { wavelength: 1_500, share: 0.1, salt: 67 },
];

const GRADE_FLOOR = 1.4;
const GRADE_SPAN = 1.4;
const WARMUP_START = 0.7;
const WARMUP_DISTANCE = 25_000;
const RUN_IN = 6_000;
const TERRAIN_LENGTH = { low: 10_000, high: 26_000, fall: 4_000 } as const;
const TERRAIN_STEP = { low: 300, high: 1_100, fall: 300, rise: 100 } as const;

function difficultyAt(setting: number, distance: number): number {
  const level = clamp(setting, DIFFICULTY_MIN, DIFFICULTY_MAX);
  const start = DIFFICULTY_START + DIFFICULTY_START_SPAN * level;
  const top = DIFFICULTY_TOP + DIFFICULTY_TOP_SPAN * level;
  const reach = DIFFICULTY_REACH - DIFFICULTY_REACH_SPAN * level;
  const rise = Math.min(1, Math.max(0, distance / reach));
  return start + (top - start) * rise;
}

function gradeLimit(difficulty: number): number {
  return GRADE_FLOOR + GRADE_SPAN * clamp(difficulty, 0, 1);
}

class Random {
  private state: number;

  constructor(seed: number) {
    this.state = seed >>> 0;
  }

  next(): number {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let value = this.state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return (value ^ (value >>> 14)) >>> 0;
  }

  below(limit: number): number {
    return this.next() % limit;
  }

  between(low: number, high: number): number {
    return low + this.below(high - low + 1);
  }
}

function lattice(seed: number, index: number, salt: number): number {
  let value = (seed ^ Math.imul(index, 0x9e3779b1) ^ Math.imul(salt, 0x85ebca6b)) >>> 0;
  value = Math.imul(value ^ (value >>> 16), 0x7feb352d) >>> 0;
  value = Math.imul(value ^ (value >>> 15), 0x846ca68b) >>> 0;
  return (value ^ (value >>> 16)) >>> 0;
}

function valueNoise(seed: number, position: number, wavelength: number, salt: number): number {
  const cell = Math.floor(position / wavelength);
  const fraction = position / wavelength - cell;
  const first = (lattice(seed, cell, salt) / 0xffffffff) * 2 - 1;
  const second = (lattice(seed, cell + 1, salt) / 0xffffffff) * 2 - 1;
  return first + (second - first) * fraction;
}

function warmup(position: number): number {
  const distance = Math.min(1, Math.max(0, (position - RUN_IN) / WARMUP_DISTANCE));
  return WARMUP_START + (1 - WARMUP_START) * distance;
}

function baseHeight(seed: number, position: number, difficulty: number): number {
  const limit = gradeLimit(difficulty) * warmup(position);
  let height = 0;
  for (const band of NOISE_BANDS) {
    const amplitude = (band.share * limit * band.wavelength) / 2;
    height += amplitude * valueNoise(seed, position, band.wavelength, band.salt);
  }
  return height;
}

class LineBuilder {
  readonly points: TrackLine;
  x: number;
  y: number;

  constructor(points: TrackLine, x: number, y: number) {
    this.points = points;
    this.x = x;
    this.y = y;
    this.points.push({ x: x / 1000, y: y / 1000 });
  }

  point(dx: number, dy: number): void {
    this.x += Math.max(1, Math.round(dx));
    this.y += Math.round(dy);
    this.points.push({ x: this.x / 1000, y: this.y / 1000 });
  }

  flat(dx: number): void {
    this.point(dx, 0);
  }
}

function slopePiece(line: LineBuilder, rise: number, slope: number, random: Random): void {
  const direction = rise >= 0 ? 1 : -1;
  const height = Math.abs(rise);
  const parts = height < 400 ? 1 : random.between(2, 3);
  const weights: number[] = [];
  let total = 0;
  for (let index = 0; index < parts; index += 1) {
    const weight = random.between(400, 700);
    weights.push(weight);
    total += weight;
  }
  let used = 0;
  for (let index = 0; index < parts; index += 1) {
    const weight = weights[index] ?? 1;
    const share = index === parts - 1 ? height - used : Math.max(1, Math.round((height * weight) / total));
    used += share;
    const tangent = slope + random.between(-60, 60) / 1000;
    line.point(Math.max(20, share / tangent), direction * share);
  }
}

function roughPiece(line: LineBuilder, amplitude: number, random: Random): void {
  const count = random.between(5, 9);
  let net = 0;
  for (let index = 0; index < count; index += 1) {
    const bump = Math.round(((index % 2 === 0 ? 1 : -1) * amplitude * random.between(500, 1000)) / 1000);
    line.point(random.between(140, 420), bump);
    net += bump;
  }
  line.point(random.between(140, 320), -net);
}

function climb(line: LineBuilder, height: number, random: Random): void {
  const first = Math.round(height * 0.25);
  const second = height - first;
  slopePiece(line, first, 0.28, random);
  slopePiece(line, second, 0.52, random);
  line.flat(random.between(900, 2400));
  const last = Math.round(height * 0.35);
  slopePiece(line, -last, 0.2, random);
  slopePiece(line, -(height - last), 0.34, random);
}

function descent(line: LineBuilder, height: number, random: Random): void {
  slopePiece(line, -height, 0.38, random);
  line.flat(random.between(900, 2000));
  const first = Math.round(height * 0.5);
  slopePiece(line, first, 0.18, random);
  slopePiece(line, height - first, 0.27, random);
}

function stepUp(line: LineBuilder, height: number, random: Random): void {
  line.point(random.between(60, 130), height);
  line.flat(random.between(1200, 3200));
  slopePiece(line, -height, 0.22, random);
}

function stepDown(line: LineBuilder, height: number, random: Random): void {
  line.point(random.between(60, 130), -height);
  line.flat(random.between(1200, 3200));
  slopePiece(line, height, 0.22, random);
}

function pit(line: LineBuilder, depth: number, random: Random): void {
  slopePiece(line, -depth, 0.34, random);
  line.flat(random.between(900, 2800));
  slopePiece(line, depth, 0.34, random);
}

function ramp(line: LineBuilder, height: number, random: Random): void {
  slopePiece(line, height, 0.58, random);
  line.flat(random.between(200, 600));
  line.point(random.between(70, 160), -height);
  line.flat(random.between(1200, 2800));
  roughPiece(line, Math.min(60, height / 4), random);
}

function drop(line: LineBuilder, height: number, random: Random): void {
  line.point(random.between(70, 160), -height);
  line.flat(random.between(800, 2000));
  const first = Math.round(height * 0.25);
  slopePiece(line, first, 0.12, random);
  slopePiece(line, height - first, 0.24, random);
}

function spikeRow(line: LineBuilder, height: number, random: Random): void {
  const count = random.between(3, 6);
  for (let index = 0; index < count; index += 1) {
    line.point(random.between(100, 220), height);
    line.point(random.between(100, 220), -height);
    if (index < count - 1) line.flat(random.between(200, 500));
  }
  line.flat(random.between(500, 1200));
}

type FeatureBuilder = (line: LineBuilder, size: number, random: Random) => void;

const BUILDERS: Record<FeatureKind, FeatureBuilder> = {
  rough: roughPiece,
  climb,
  descent,
  stepUp,
  stepDown,
  pit,
  ramp,
  drop,
  spike: spikeRow,
};

export class TrackGenerator {
  readonly track: TrackLine = [];
  readonly features: FeatureSpan[] = [];
  private readonly random: Random;
  private readonly seed: number;
  private readonly setting: number;
  private readonly line: LineBuilder;
  private lastKind: FeatureKind | null = null;

  constructor(seed: number, difficulty: number) {
    if (!Number.isFinite(difficulty)) throw new Error('the difficulty is invalid');
    this.random = new Random(seed);
    this.seed = seed >>> 0;
    this.setting = clamp(difficulty, DIFFICULTY_MIN, DIFFICULTY_MAX);
    this.line = new LineBuilder(this.track, 0, 0);
    this.line.flat(RUN_IN);
  }

  extend(x: number): void {
    const target = x * 1000;
    if (this.line.x >= target) return;
    while (this.line.x < target) {
      this.cycle();
    }
    assertTrackLine(this.track);
  }

  private cycle(): void {
    const local = difficultyAt(this.setting, this.line.x / 1000);
    this.terrain(local);
    if (this.features.length === 0 || this.random.below(100) < 55 + 40 * local) {
      this.feature(local);
    }
  }

  private terrain(local: number): void {
    const length = Math.round(
      this.random.between(TERRAIN_LENGTH.low, TERRAIN_LENGTH.high) - TERRAIN_LENGTH.fall * local,
    );
    const startX = this.line.x;
    const startY = this.line.y;
    const base = baseHeight(this.seed, startX, local);
    const low = Math.round(TERRAIN_STEP.low - TERRAIN_STEP.rise * local);
    const high = Math.round(TERRAIN_STEP.high - TERRAIN_STEP.fall * local);
    let position = 0;
    while (position < length) {
      const step = Math.min(this.random.between(low, high), length - position);
      position += step;
      const x = startX + position;
      const targetY = startY + Math.round(baseHeight(this.seed, x, local) - base);
      this.line.point(step, targetY - this.line.y);
    }
  }

  private feature(local: number): void {
    const input = this.choose(local);
    const growth = input.base + (1 - input.base) * local;
    const size = Math.floor(RANGE_TOPS[input.kind] * 1000 * growth);
    if (size < 2) return;
    const first = this.track.length - 1;
    BUILDERS[input.kind](this.line, size, this.random);
    this.features.push({ kind: input.kind, first, last: this.track.length - 1, size: size / 1000 });
    this.lastKind = input.kind;
  }

  private choose(difficulty: number): FeatureInput {
    const usable = FEATURES.filter((feature) => feature.minDifficulty <= difficulty);
    const choices = usable.length > 1 ? usable.filter((feature) => feature.kind !== this.lastKind) : usable;
    const selected = choices[0];
    if (!selected) throw new Error('no feature is available');
    let total = 0;
    for (const feature of choices) total += feature.weight;
    let roll = this.random.below(total);
    for (const feature of choices) {
      if (roll < feature.weight) return feature;
      roll -= feature.weight;
    }
    return selected;
  }
}
