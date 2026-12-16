import {
  GRAVITY,
  GRAVITY_LEVELS,
  type GravityLevel,
  LEAGUES,
  type League,
  SUSPENSION_TRAVEL,
  WHEEL_RADIUS,
} from './inputs.ts';
import { assertTrackLine, type TrackLine } from './line.ts';

export const DIFFICULTY_NAMES = ['easy', 'medium', 'hard'] as const;

export type DifficultyName = (typeof DIFFICULTY_NAMES)[number];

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

type DifficultyCurve = {
  readonly start: number;
  readonly top: number;
  readonly reach: number;
};

const DIFFICULTY: Record<DifficultyName, DifficultyCurve> = {
  easy: { start: 0.05, top: 0.45, reach: 1500 },
  medium: { start: 0.2, top: 0.7, reach: 1000 },
  hard: { start: 0.4, top: 1, reach: 500 },
};

export const FEATURES: readonly FeatureInput[] = [
  { kind: 'rough', minDifficulty: 0, weight: 30, base: 0.35 },
  { kind: 'climb', minDifficulty: 0.05, weight: 20, base: 0.3 },
  { kind: 'descent', minDifficulty: 0.05, weight: 20, base: 0.3 },
  { kind: 'stepUp', minDifficulty: 0.15, weight: 20, base: 0.4 },
  { kind: 'stepDown', minDifficulty: 0.1, weight: 20, base: 0.4 },
  { kind: 'pit', minDifficulty: 0.45, weight: 15, base: 0.4 },
  { kind: 'ramp', minDifficulty: 0.3, weight: 15, base: 0.3 },
  { kind: 'drop', minDifficulty: 0.2, weight: 15, base: 0.35 },
  { kind: 'spike', minDifficulty: 0.55, weight: 15, base: 0.45 },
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

function difficultyAt(name: DifficultyName, distance: number): number {
  const curve = DIFFICULTY[name];
  const reach = Math.min(1, Math.max(0, distance / curve.reach));
  return curve.start + (curve.top - curve.start) * reach;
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

const RUN_IN = 12_000;
const UP_GRADIENT = 580;
const DOWN_GRADIENT = 580;
const PIT_GRADIENT = 340;
const RAMP_GRADIENT = 577;
const DROP_GRADIENT = 260;

function roughPiece(line: LineBuilder, amplitude: number, count: number, random: Random, drift = 0): void {
  let net = 0;
  for (let index = 0; index < count; index += 1) {
    const sign = index % 2 === 0 ? 1 : -1;
    const bump = Math.round((sign * amplitude * random.between(600, 1000)) / 1000);
    const share = Math.round((drift * (index + 1)) / count) - Math.round((drift * index) / count);
    line.point(random.between(250, 520), bump + share);
    net += bump;
  }
  line.point(random.between(250, 450), -net);
}

function slopePiece(line: LineBuilder, rise: number, direction: 1 | -1, slope: number, random: Random): void {
  const parts = random.between(2, 3);
  const weights: number[] = [];
  let total = 0;
  for (let index = 0; index < parts; index += 1) {
    const weight = random.between(500, 1200);
    weights.push(weight);
    total += weight;
  }
  let used = 0;
  for (let index = 0; index < parts; index += 1) {
    const weight = weights[index] ?? 1;
    const dy = index === parts - 1 ? rise - used : Math.max(1, Math.round((rise * weight) / total));
    used += dy;
    const tangent = slope + random.between(-30, 30);
    line.point((dy * 1000) / tangent, direction * dy);
  }
}

function climb(line: LineBuilder, rise: number, random: Random): void {
  slopePiece(line, rise, 1, UP_GRADIENT, random);
  line.flat(random.between(700, 1400));
}

function descent(line: LineBuilder, drop: number, random: Random): void {
  slopePiece(line, drop, -1, DOWN_GRADIENT, random);
  line.flat(random.between(700, 1400));
}

function stepUp(line: LineBuilder, height: number, random: Random): void {
  line.point(random.between(40, 90), height);
  line.flat(random.between(900, 1800));
}

function stepDown(line: LineBuilder, height: number, random: Random): void {
  line.point(random.between(40, 90), -height);
  line.flat(random.between(900, 1800));
}

function pit(line: LineBuilder, depth: number, random: Random): void {
  slopePiece(line, depth, -1, PIT_GRADIENT, random);
  line.flat(random.between(600, 1400));
  slopePiece(line, depth, 1, PIT_GRADIENT, random);
}

function ramp(line: LineBuilder, height: number, random: Random): void {
  slopePiece(line, height, 1, RAMP_GRADIENT, random);
  line.flat(random.between(100, 300));
  line.point(random.between(40, 90), -height);
  line.flat(random.between(1000, 1800));
}

function drop(line: LineBuilder, height: number, random: Random): void {
  line.point(random.between(40, 90), -height);
  const landing = random.between(900, 1500);
  line.point(landing, -Math.round((landing * DROP_GRADIENT) / 1000));
  line.flat(random.between(500, 1000));
}

function spikeRow(line: LineBuilder, height: number, random: Random): void {
  const count = random.between(3, 5);
  for (let index = 0; index < count; index += 1) {
    line.point(random.between(90, 150), height);
    line.point(random.between(90, 150), -height);
    if (index < count - 1) line.flat(random.between(350, 700));
  }
  line.flat(random.between(900, 1600));
}

type FeatureBuilder = (line: LineBuilder, size: number, random: Random) => void;

const BUILDERS: Record<FeatureKind, FeatureBuilder> = {
  rough: (line, size, random) => roughPiece(line, size, random.between(4, 6), random),
  climb,
  descent,
  stepUp,
  stepDown,
  pit,
  ramp,
  drop,
  spike: spikeRow,
};

function buildFeature(kind: FeatureKind, line: LineBuilder, size: number, random: Random): void {
  BUILDERS[kind](line, size, random);
}

export class TrackGenerator {
  readonly track: TrackLine = [];
  readonly features: FeatureSpan[] = [];
  private readonly random: Random;
  private readonly difficulty: DifficultyName;
  private readonly line: LineBuilder;
  private lastKind: FeatureKind | null = null;

  constructor(seed: number, difficulty: DifficultyName) {
    this.random = new Random(seed);
    this.difficulty = difficulty;
    this.line = new LineBuilder(this.track, 0, 0);
    this.line.flat(RUN_IN);
  }

  extend(x: number): void {
    const target = x * 1000;
    while (this.line.x < target) {
      this.join();
      this.feature();
    }
    assertTrackLine(this.track);
  }

  private join(): void {
    const correction = Math.max(-300, Math.min(300, Math.round(-this.line.y / 2)));
    roughPiece(this.line, this.random.between(30, 70), this.random.between(3, 4), this.random, correction);
  }

  private feature(): void {
    const difficulty = difficultyAt(this.difficulty, this.line.x / 1000);
    const input = this.choose(difficulty);
    const growth = input.base + (1 - input.base) * difficulty;
    const size = Math.floor(RANGE_TOPS[input.kind] * 1000 * growth);
    const first = this.track.length - 1;
    buildFeature(input.kind, this.line, size, this.random);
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
