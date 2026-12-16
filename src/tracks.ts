import { GRAVITY_LEVELS, LEAGUES, type League, PHYSICAL_INPUTS } from './physical-inputs.ts';

export type Difficulty = number;

export interface DifficultyCurve {
  start: number;
  top: number;
  distance: number;
}

export const DIFFICULTY_MIN = 0;
export const DIFFICULTY_MAX = 100;
export const DIFFICULTY_DEFAULT = 50;

function normalizeDifficulty(difficulty: number | string): number {
  if (difficulty === 'easy') return DIFFICULTY_MIN;
  if (difficulty === 'medium') return DIFFICULTY_DEFAULT;
  if (difficulty === 'hard') return DIFFICULTY_MAX;
  return clamp(Number.isFinite(difficulty) ? Number(difficulty) : DIFFICULTY_DEFAULT, DIFFICULTY_MIN, DIFFICULTY_MAX);
}

export function difficultyCurve(difficulty: number | string): DifficultyCurve {
  const value = normalizeDifficulty(difficulty) / 100;
  return {
    start: 0.3 + 0.2 * value,
    top: 0.55 + 0.45 * value,
    distance: 240 - 80 * value,
  };
}

export const DIFFICULTY_CURVES = {
  easy: difficultyCurve(DIFFICULTY_MIN),
  medium: difficultyCurve(DIFFICULTY_DEFAULT),
  hard: difficultyCurve(DIFFICULTY_MAX),
} as const;

export type FeatureKind = 'rough' | 'climb' | 'descent' | 'stepUp' | 'stepDown' | 'pit' | 'ramp' | 'drop' | 'spikeRow';

export interface TrackPoint {
  x: number;
  y: number;
}

export interface ValueRange {
  min: number;
  top: number;
}

export interface FeatureSpec {
  kind: FeatureKind;
  minDifficulty: number;
  weight: number;
  ranges: Record<string, ValueRange>;
}

export interface RangeTops {
  climbSlope: number;
  descentSlope: number;
  stepHeight: number;
  dropHeight: number;
  pitDepth: number;
  rampHeight: number;
  spikeHeight: number;
  roughAmplitude: number;
  featureLength: number;
}

const RUN_IN = 16;
const TRACK_START_X = 0;
const CLIMB_MARGIN = 0.78;
const DESCENT_MARGIN = 0.75;
const STEP_FACE_SLOPE = 0.8;
const STEP_DOWN_SLOPE = 1;
const DROP_SLOPE = 1.6;
const RAMP_DROP_SLOPE = 1.4;
const SPIKE_SIDE_SLOPE = 0.9;

function pairLimits(league: League, gravityLevel: number): RangeTops {
  const gravity = PHYSICAL_INPUTS.gravity * gravityLevel;
  const weight = PHYSICAL_INPUTS.totalMass * gravity;
  const driveForce = league.wheelTorqueNm / PHYSICAL_INPUTS.wheelRadius;
  const rollForce = (PHYSICAL_INPUTS.rollingResistanceTorque / PHYSICAL_INPUTS.wheelRadius) * gravityLevel;
  const netDrive = Math.max(0, driveForce - rollForce);
  const torqueClimb = netDrive >= weight ? Math.PI / 2 : Math.asin(netDrive / weight);
  const ratio = rollForce / weight;
  const frictionHypot = Math.hypot(PHYSICAL_INPUTS.friction, 1);
  const frictionAngle = Math.atan2(1, PHYSICAL_INPUTS.friction);
  const tractionClimb = ratio >= frictionHypot ? 0 : Math.acos(ratio / frictionHypot) - frictionAngle;
  const climbAngle = Math.min(torqueClimb, tractionClimb);
  const brakeForce = (2 * PHYSICAL_INPUTS.brakeTorque) / PHYSICAL_INPUTS.wheelRadius;
  const descentAngle = Math.asin(Math.min(1, (brakeForce + rollForce) / weight));
  const speed = league.topSpeedKmh / 3.6;
  return {
    climbSlope: Math.tan(climbAngle * CLIMB_MARGIN),
    descentSlope: Math.tan(descentAngle * DESCENT_MARGIN),
    stepHeight: PHYSICAL_INPUTS.wheelRadius * 0.65 * Math.min(1, netDrive / (weight * 0.35)),
    dropHeight: Math.min(PHYSICAL_INPUTS.wheelRadius * 2, (PHYSICAL_INPUTS.travel * 3.2) / gravityLevel),
    pitDepth: (PHYSICAL_INPUTS.wheelRadius * 1.1) / gravityLevel,
    rampHeight: (PHYSICAL_INPUTS.wheelRadius * 1.2) / gravityLevel,
    spikeHeight: (PHYSICAL_INPUTS.wheelRadius * 0.55) / Math.sqrt(gravityLevel),
    roughAmplitude: Math.min(0.12, PHYSICAL_INPUTS.travel / 2 / gravityLevel),
    featureLength: speed * 0.8,
  };
}

const RANGE_TOP_KEYS: readonly (keyof RangeTops)[] = [
  'climbSlope',
  'descentSlope',
  'stepHeight',
  'dropHeight',
  'pitDepth',
  'rampHeight',
  'spikeHeight',
  'roughAmplitude',
  'featureLength',
];

function quantize(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function deriveRangeTops(): RangeTops {
  const tops: RangeTops = {
    climbSlope: Number.POSITIVE_INFINITY,
    descentSlope: Number.POSITIVE_INFINITY,
    stepHeight: Number.POSITIVE_INFINITY,
    dropHeight: Number.POSITIVE_INFINITY,
    pitDepth: Number.POSITIVE_INFINITY,
    rampHeight: Number.POSITIVE_INFINITY,
    spikeHeight: Number.POSITIVE_INFINITY,
    roughAmplitude: Number.POSITIVE_INFINITY,
    featureLength: Number.POSITIVE_INFINITY,
  };
  for (const league of Object.values(LEAGUES)) {
    for (const gravityLevel of GRAVITY_LEVELS) {
      const limits = pairLimits(league, gravityLevel);
      for (const key of RANGE_TOP_KEYS) {
        tops[key] = Math.min(tops[key], limits[key]);
      }
    }
  }
  for (const key of RANGE_TOP_KEYS) {
    tops[key] = quantize(tops[key]);
  }
  return tops;
}

export const RANGE_TOPS: RangeTops = deriveRangeTops();

export const FEATURE_TABLE: readonly FeatureSpec[] = [
  {
    kind: 'rough',
    minDifficulty: 0,
    weight: 1.4,
    ranges: {
      size: { min: 0.02, top: RANGE_TOPS.roughAmplitude },
      length: { min: 1.2, top: RANGE_TOPS.featureLength * 0.75 },
    },
  },
  {
    kind: 'climb',
    minDifficulty: 0,
    weight: 0.9,
    ranges: {
      size: { min: 0.08, top: RANGE_TOPS.climbSlope },
      length: { min: 1.8, top: RANGE_TOPS.featureLength },
    },
  },
  {
    kind: 'descent',
    minDifficulty: 0,
    weight: 0.9,
    ranges: {
      size: { min: 0.08, top: RANGE_TOPS.descentSlope },
      length: { min: 1.8, top: RANGE_TOPS.featureLength },
    },
  },
  {
    kind: 'stepUp',
    minDifficulty: 0.04,
    weight: 2.2,
    ranges: {
      size: { min: 0.06, top: RANGE_TOPS.stepHeight },
      length: { min: 0.45, top: RANGE_TOPS.featureLength * 0.48 },
    },
  },
  {
    kind: 'stepDown',
    minDifficulty: 0.08,
    weight: 2.2,
    ranges: {
      size: { min: 0.07, top: RANGE_TOPS.dropHeight * 0.65 },
      length: { min: 0.45, top: RANGE_TOPS.featureLength * 0.48 },
    },
  },
  {
    kind: 'pit',
    minDifficulty: 0.14,
    weight: 1.8,
    ranges: {
      size: { min: 0.09, top: RANGE_TOPS.pitDepth },
      length: { min: 0.35, top: RANGE_TOPS.featureLength * 0.38 },
    },
  },
  {
    kind: 'ramp',
    minDifficulty: 0.2,
    weight: 1.7,
    ranges: {
      size: { min: 0.1, top: RANGE_TOPS.rampHeight },
      angle: { min: 0.1, top: RANGE_TOPS.climbSlope },
      length: { min: 0.3, top: RANGE_TOPS.featureLength * 0.32 },
    },
  },
  {
    kind: 'drop',
    minDifficulty: 0.28,
    weight: 1.8,
    ranges: {
      size: { min: 0.12, top: RANGE_TOPS.dropHeight },
      length: { min: 0.4, top: RANGE_TOPS.featureLength * 0.42 },
    },
  },
  {
    kind: 'spikeRow',
    minDifficulty: 0.36,
    weight: 2.2,
    ranges: {
      size: { min: 0.05, top: RANGE_TOPS.spikeHeight },
      length: { min: 0.12, top: RANGE_TOPS.featureLength * 0.08 },
    },
  },
];

function required<T>(value: T | undefined): T {
  if (value === undefined) throw new Error('missing value');
  return value;
}

function clamp(value: number, low: number, high: number): number {
  return Math.max(low, Math.min(high, value));
}

function wholeMillimetres(value: number): number {
  return Math.round(value * 1000) / 1000;
}

export class Mulberry32 {
  #state: number;

  constructor(seed: number) {
    if (!Number.isFinite(seed)) throw new Error('seed is not finite');
    this.#state = Math.trunc(seed) >>> 0;
  }

  nextUint32(): number {
    this.#state = (this.#state + 0x6d2b79f5) >>> 0;
    let value = this.#state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return (value ^ (value >>> 14)) >>> 0;
  }

  nextInt(limit: number): number {
    if (!Number.isInteger(limit) || limit <= 0) throw new Error('random limit must be a positive integer');
    return Math.floor((this.nextUint32() / 0x100000000) * limit);
  }

  nextUnit(): number {
    return this.nextUint32() / 0x100000000;
  }
}

function hashLattice(seed: number, index: number, salt: number): number {
  let value = (seed ^ Math.imul(index | 0, 0x27d4eb2d) ^ Math.imul(salt | 0, 0x165667b1)) >>> 0;
  value = Math.imul(value ^ (value >>> 15), 0x85ebca6b);
  value = Math.imul(value ^ (value >>> 13), 0xc2b2ae35);
  value = (value ^ (value >>> 16)) >>> 0;
  return value / 0x100000000;
}

export function valueNoise(x: number, seed: number, salt: number): number {
  const cell = Math.floor(x);
  const fraction = x - cell;
  const eased = fraction * fraction * (3 - 2 * fraction);
  const a = hashLattice(seed, cell, salt);
  const b = hashLattice(seed, cell + 1, salt);
  return (a + (b - a) * eased) * 2 - 1;
}

export function fbmNoise(x: number, seed: number, salt: number, octaves = 3, gain = 0.5): number {
  let sum = 0;
  let amplitude = 1;
  let frequency = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i += 1) {
    sum += valueNoise(x * frequency, seed, salt + i * 19) * amplitude;
    norm += amplitude;
    amplitude *= gain;
    frequency *= 2;
  }
  return sum / norm;
}

export class TrackGenerator {
  readonly seed: number;
  readonly difficulty: number;
  #points: TrackPoint[] = [];
  #rng: Mulberry32;
  #lastX = 0;
  #lastY = 0;
  #lastKind: FeatureKind | null = null;
  #cooldown = 0;
  #offsetY = 0;

  constructor(seed: number, difficulty: Difficulty | string = DIFFICULTY_DEFAULT) {
    if (!Number.isFinite(seed)) throw new Error('seed is not finite');
    this.seed = Math.trunc(seed) >>> 0;
    this.difficulty = normalizeDifficulty(difficulty);
    this.#rng = new Mulberry32(this.seed);
    this.#pushPoint(-RUN_IN, 0);
    this.#pushPoint(TRACK_START_X, 0);
    this.#pushPoint(RUN_IN, 0);
    this.#cooldown = 2;
  }

  get points(): readonly TrackPoint[] {
    return Object.freeze([...this.#points]);
  }

  get startX(): number {
    return TRACK_START_X;
  }

  difficultyAt(x: number): number {
    const curve = difficultyCurve(this.difficulty);
    const progress = Math.min(1, Math.max(0, x / curve.distance));
    return curve.start + (curve.top - curve.start) * progress;
  }

  extendTo(x: number): void {
    if (!Number.isFinite(x)) throw new Error('track extent is not finite');
    while (this.#lastX < x) {
      if (this.#cooldown <= 0 && this.#atFeatureGate()) {
        this.#appendFeature();
        this.#cooldown = 2.4 + this.#rng.nextUnit() * (8 - 4 * this.difficultyAt(this.#lastX));
        continue;
      }
      this.#appendNoiseSegment();
    }
  }

  extendAhead(x: number, ahead = 30): void {
    this.extendTo(x + ahead);
  }

  appendFeature(kind: FeatureKind, level = 1): void {
    const spec = FEATURE_TABLE.find((entry) => entry.kind === kind);
    if (!spec) throw new Error(`unknown feature ${kind}`);
    this.#appendShape(this.#featureShape(spec, clamp(level, 0, 1)));
    this.#syncOffset();
  }

  appendFlat(length: number): void {
    if (!Number.isFinite(length) || length <= 0) throw new Error('flat length is invalid');
    this.#pushPoint(this.#lastX + length, this.#lastY);
    this.#syncOffset();
  }

  #syncOffset(): void {
    this.#offsetY = this.#lastY - this.#terrainHeight(this.#lastX, this.difficultyAt(this.#lastX));
  }

  #pushPoint(x: number, y: number): void {
    let nextX = wholeMillimetres(x);
    if (this.#points.length > 0 && nextX <= this.#lastX) nextX = wholeMillimetres(this.#lastX + 0.001);
    const nextY = wholeMillimetres(y);
    this.#points.push(Object.freeze({ x: nextX, y: nextY }));
    this.#lastX = nextX;
    this.#lastY = nextY;
  }

  #appendShape(shape: readonly TrackPoint[]): void {
    const baseX = this.#lastX;
    const baseY = this.#lastY;
    for (let i = 1; i < shape.length; i += 1) {
      const point = required(shape[i]);
      this.#pushPoint(baseX + point.x, baseY + point.y);
    }
  }

  #terrainHeight(x: number, level: number): number {
    if (x <= RUN_IN) return 0;
    const distance = x - RUN_IN;
    const ramp = clamp(distance / 8, 0, 1);
    const envelope = ramp * ramp * (3 - 2 * ramp);
    const broad = fbmNoise(x / 15, this.seed, 101, 3, 0.5);
    const middle = fbmNoise(x / 4.2, this.seed, 137, 2, 0.55);
    const fine = fbmNoise(x / 1.55, this.seed, 151, 2, 0.5);
    const ridge = 1 - Math.abs(valueNoise(x / 2.6, this.seed, 173));
    const teeth = 1 - Math.abs(valueNoise(x / 1.1, this.seed, 191));
    const broadAmp = 0.8 + 2.8 * level;
    const middleAmp = 0.25 + 1.55 * level;
    const fineAmp = 0.05 + 0.42 * level;
    const ridgeAmp = 0.1 + 0.68 * level;
    const teethAmp = 0.03 + 0.28 * level;
    return (
      (broad * broadAmp +
        middle * middleAmp +
        fine * fineAmp +
        (ridge - 0.5) * ridgeAmp * 2 +
        (teeth - 0.5) * teethAmp * 2) *
      envelope
    );
  }

  #appendNoiseSegment(): void {
    const roll = this.#rng.nextUnit();
    const dx = 0.22 + roll * roll * 1.35;
    const nextX = this.#lastX + dx;
    const level = this.difficultyAt(nextX);
    const nextY = this.#terrainHeight(nextX, level) + this.#offsetY;
    this.#pushPoint(nextX, nextY);
    this.#cooldown = Math.max(0, this.#cooldown - dx);
  }

  #atFeatureGate(): boolean {
    if (this.#lastX < RUN_IN + 8) return false;
    const level = this.difficultyAt(this.#lastX);
    const gate = valueNoise(this.#lastX / 5.5, this.seed, 211);
    const threshold = 0.5 - 0.35 * level;
    if (gate <= threshold) return false;
    return this.#rng.nextUnit() < 0.55 + 0.35 * level;
  }

  #elevationBias(kind: FeatureKind): number {
    const high = clamp(this.#lastY / 2.5, -1, 1);
    if (high < -0.15) {
      if (kind === 'climb' || kind === 'stepUp' || kind === 'ramp') return 1 + -high * 1.5;
      if (kind === 'descent' || kind === 'stepDown' || kind === 'drop') return Math.max(0.25, 1 + high);
    }
    if (high > 0.15) {
      if (kind === 'descent' || kind === 'stepDown' || kind === 'drop') return 1 + high * 1.5;
      if (kind === 'climb' || kind === 'stepUp' || kind === 'ramp') return Math.max(0.25, 1 - high);
    }
    return 1;
  }

  #pickFeature(level: number): FeatureSpec {
    const allowed = FEATURE_TABLE.filter((spec) => spec.minDifficulty <= level && spec.kind !== this.#lastKind);
    const pool = allowed.length > 0 ? allowed : FEATURE_TABLE.filter((spec) => spec.minDifficulty <= level);
    const adjusted = pool.map((spec) => ({ spec, weight: spec.weight * this.#elevationBias(spec.kind) }));
    let total = 0;
    for (const entry of adjusted) total += entry.weight;
    let roll = this.#rng.nextUnit() * total;
    for (const entry of adjusted) {
      if (roll < entry.weight) return entry.spec;
      roll -= entry.weight;
    }
    return required(pool[0]);
  }

  #param(spec: FeatureSpec, name: string, level: number): number {
    const range = spec.ranges[name];
    if (!range) throw new Error(`feature ${spec.kind} has no range ${name}`);
    const growth = 0.2 + 0.8 * clamp(level, 0, 1);
    const limit = range.min + (range.top - range.min) * growth;
    const roll = this.#rng.nextInt(1001) / 1000;
    return range.min + (limit - range.min) * roll;
  }

  #unevenLengths(total: number, count: number): number[] {
    const weights: number[] = [];
    let weightSum = 0;
    for (let i = 0; i < count; i += 1) {
      const weight = 30 + this.#rng.nextInt(41);
      weights.push(weight);
      weightSum += weight;
    }
    const out: number[] = [];
    let accumulated = 0;
    for (let i = 0; i < count; i += 1) {
      accumulated += required(weights[i]);
      out.push(i === count - 1 ? total : (total * accumulated) / weightSum);
    }
    return out;
  }

  #appendFeature(): void {
    const level = this.difficultyAt(this.#lastX);
    const spec = this.#pickFeature(level);
    this.#appendShape(this.#featureShape(spec, level));
    this.#syncOffset();
    this.#lastKind = spec.kind;
  }

  #featureShape(spec: FeatureSpec, level: number): TrackPoint[] {
    switch (spec.kind) {
      case 'rough':
        return this.#roughShape(spec, level);
      case 'climb':
        return this.#climbShape(spec, level);
      case 'descent':
        return this.#descentShape(spec, level);
      case 'stepUp':
        return this.#stepUpShape(spec, level);
      case 'stepDown':
        return this.#stepDownShape(spec, level);
      case 'pit':
        return this.#pitShape(spec, level);
      case 'ramp':
        return this.#rampShape(spec, level);
      case 'drop':
        return this.#dropShape(spec, level);
      case 'spikeRow':
        return this.#spikeRowShape(spec, level);
    }
  }

  #roughShape(spec: FeatureSpec, level: number): TrackPoint[] {
    const amplitude = this.#param(spec, 'size', level);
    const length = this.#param(spec, 'length', level);
    const xs = this.#unevenLengths(length, 6);
    const factors = [0.85, -0.55, 1, -0.8, 0.45, 0];
    const shape: TrackPoint[] = [{ x: 0, y: 0 }];
    for (let i = 0; i < xs.length; i += 1) {
      shape.push({ x: required(xs[i]), y: amplitude * required(factors[i]) });
    }
    return shape;
  }

  #climbShape(spec: FeatureSpec, level: number): TrackPoint[] {
    const slope = this.#param(spec, 'size', level);
    const length = this.#param(spec, 'length', level);
    const split = 0.35 + this.#rng.nextInt(31) / 100;
    const secondFactor = 0.6 + this.#rng.nextInt(31) / 100;
    const firstLength = length * split;
    const secondLength = length - firstLength;
    const firstRise = firstLength * slope;
    return [
      { x: 0, y: 0 },
      { x: firstLength, y: firstRise },
      { x: length, y: firstRise + secondLength * slope * secondFactor },
    ];
  }

  #descentShape(spec: FeatureSpec, level: number): TrackPoint[] {
    const slope = this.#param(spec, 'size', level);
    const length = this.#param(spec, 'length', level);
    const split = 0.35 + this.#rng.nextInt(31) / 100;
    const secondFactor = 0.65 + this.#rng.nextInt(31) / 100;
    const firstLength = length * split;
    const secondLength = length - firstLength;
    const firstDrop = firstLength * slope;
    return [
      { x: 0, y: 0 },
      { x: firstLength, y: -firstDrop },
      { x: length, y: -firstDrop - secondLength * slope * secondFactor },
    ];
  }

  #stepUpShape(spec: FeatureSpec, level: number): TrackPoint[] {
    const height = this.#param(spec, 'size', level);
    const flat = this.#param(spec, 'length', level);
    const lead = flat * (0.3 + this.#rng.nextInt(31) / 100);
    const top = flat - lead;
    const face = height / STEP_FACE_SLOPE;
    return [
      { x: 0, y: 0 },
      { x: lead, y: 0 },
      { x: lead + face, y: height },
      { x: lead + face + top, y: height },
    ];
  }

  #stepDownShape(spec: FeatureSpec, level: number): TrackPoint[] {
    const height = this.#param(spec, 'size', level);
    const flat = this.#param(spec, 'length', level);
    const lead = flat * (0.3 + this.#rng.nextInt(31) / 100);
    const landing = flat - lead;
    const face = height / STEP_DOWN_SLOPE;
    return [
      { x: 0, y: 0 },
      { x: lead, y: 0 },
      { x: lead + face, y: -height },
      { x: lead + face + landing, y: -height },
    ];
  }

  #pitShape(spec: FeatureSpec, level: number): TrackPoint[] {
    const depth = this.#param(spec, 'size', level);
    const bottom = this.#param(spec, 'length', level);
    const downSlope = RANGE_TOPS.descentSlope * (0.65 + this.#rng.nextInt(31) / 100);
    const upSlope = RANGE_TOPS.climbSlope * (0.65 + this.#rng.nextInt(31) / 100);
    const downRun = depth / downSlope;
    const upRun = depth / upSlope;
    return [
      { x: 0, y: 0 },
      { x: downRun, y: -depth },
      { x: downRun + bottom, y: -depth },
      { x: downRun + bottom + upRun, y: 0 },
    ];
  }

  #rampShape(spec: FeatureSpec, level: number): TrackPoint[] {
    const height = this.#param(spec, 'size', level);
    const slope = this.#param(spec, 'angle', level);
    const crest = this.#param(spec, 'length', level);
    const lead = crest * (0.5 + this.#rng.nextInt(51) / 100);
    const upRun = height / slope;
    const dropRun = height / RAMP_DROP_SLOPE;
    return [
      { x: 0, y: 0 },
      { x: lead, y: 0 },
      { x: lead + upRun, y: height },
      { x: lead + upRun + crest, y: height },
      { x: lead + upRun + crest + dropRun, y: 0 },
    ];
  }

  #dropShape(spec: FeatureSpec, level: number): TrackPoint[] {
    const height = this.#param(spec, 'size', level);
    const landing = this.#param(spec, 'length', level);
    const lead = landing * (0.3 + this.#rng.nextInt(31) / 100);
    const face = height / DROP_SLOPE;
    return [
      { x: 0, y: 0 },
      { x: lead, y: 0 },
      { x: lead + face, y: -height },
      { x: lead + face + landing, y: -height },
    ];
  }

  #spikeRowShape(spec: FeatureSpec, level: number): TrackPoint[] {
    const height = this.#param(spec, 'size', level);
    const gapBase = this.#param(spec, 'length', level);
    const count = 2 + Math.min(3, Math.floor(level * 4 + this.#rng.nextUnit() * 1.5));
    const shape: TrackPoint[] = [{ x: 0, y: 0 }];
    let x = 0;
    for (let i = 0; i < count; i += 1) {
      x += gapBase * (0.5 + this.#rng.nextInt(61) / 100);
      shape.push({ x, y: 0 });
      const spikeHeight = height * (0.8 + this.#rng.nextInt(21) / 100);
      const leftSlope = SPIKE_SIDE_SLOPE * (0.85 + this.#rng.nextInt(31) / 100);
      const rightSlope = SPIKE_SIDE_SLOPE * (0.85 + this.#rng.nextInt(31) / 100);
      const leftRun = spikeHeight / leftSlope;
      const rightRun = spikeHeight / rightSlope;
      shape.push({ x: x + leftRun, y: spikeHeight });
      x += leftRun + rightRun;
      shape.push({ x, y: 0 });
    }
    return shape;
  }
}

export function generateTrack(seed: number, difficulty: Difficulty | string, toX = 200): readonly TrackPoint[] {
  const generator = new TrackGenerator(seed, difficulty);
  generator.extendTo(toX);
  return generator.points;
}

export function generateFeatureTrack(
  kind: FeatureKind,
  difficulty: Difficulty | string,
  seed = 1,
  runOut = 12,
): readonly TrackPoint[] {
  const generator = new TrackGenerator(seed, difficulty);
  generator.extendTo(RUN_IN);
  generator.appendFeature(kind, 1);
  generator.appendFlat(runOut);
  return generator.points;
}
