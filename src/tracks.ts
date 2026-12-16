import { GRAVITY_LEVELS, LEAGUES, type League, PHYSICAL_INPUTS } from './physical-inputs.ts';

export type DifficultyId = 'easy' | 'medium' | 'hard';

export interface DifficultyCurve {
  start: number;
  top: number;
  distance: number;
}

export const DIFFICULTY_CURVES: Record<DifficultyId, DifficultyCurve> = {
  easy: { start: 0, top: 0.55, distance: 1200 },
  medium: { start: 0.15, top: 0.8, distance: 900 },
  hard: { start: 0.4, top: 1, distance: 500 },
};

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
    weight: 3,
    ranges: {
      size: { min: 0.02, top: RANGE_TOPS.roughAmplitude },
      length: { min: 1.4, top: RANGE_TOPS.featureLength * 0.75 },
    },
  },
  {
    kind: 'climb',
    minDifficulty: 0,
    weight: 2,
    ranges: {
      size: { min: 0.09, top: RANGE_TOPS.climbSlope },
      length: { min: 2, top: RANGE_TOPS.featureLength },
    },
  },
  {
    kind: 'descent',
    minDifficulty: 0,
    weight: 2,
    ranges: {
      size: { min: 0.08, top: RANGE_TOPS.descentSlope },
      length: { min: 2, top: RANGE_TOPS.featureLength },
    },
  },
  {
    kind: 'stepUp',
    minDifficulty: 0.1,
    weight: 2,
    ranges: {
      size: { min: 0.06, top: RANGE_TOPS.stepHeight },
      length: { min: 0.35, top: RANGE_TOPS.featureLength * 0.18 },
    },
  },
  {
    kind: 'stepDown',
    minDifficulty: 0.14,
    weight: 2,
    ranges: {
      size: { min: 0.07, top: RANGE_TOPS.dropHeight * 0.65 },
      length: { min: 0.35, top: RANGE_TOPS.featureLength * 0.18 },
    },
  },
  {
    kind: 'pit',
    minDifficulty: 0.22,
    weight: 2,
    ranges: {
      size: { min: 0.09, top: RANGE_TOPS.pitDepth },
      length: { min: 0.25, top: RANGE_TOPS.featureLength * 0.18 },
    },
  },
  {
    kind: 'ramp',
    minDifficulty: 0.28,
    weight: 2,
    ranges: {
      size: { min: 0.1, top: RANGE_TOPS.rampHeight },
      angle: { min: 0.1, top: RANGE_TOPS.climbSlope },
      length: { min: 0.2, top: RANGE_TOPS.featureLength * 0.11 },
    },
  },
  {
    kind: 'drop',
    minDifficulty: 0.34,
    weight: 2,
    ranges: {
      size: { min: 0.12, top: RANGE_TOPS.dropHeight },
      length: { min: 0.35, top: RANGE_TOPS.featureLength * 0.2 },
    },
  },
  {
    kind: 'spikeRow',
    minDifficulty: 0.45,
    weight: 2,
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
}

export class TrackGenerator {
  readonly seed: number;
  readonly difficulty: DifficultyId;
  #points: TrackPoint[] = [];
  #rng: Mulberry32;
  #lastX = 0;
  #lastY = 0;
  #lastKind: FeatureKind | null = null;
  #needsJoin = false;

  constructor(seed: number, difficulty: DifficultyId) {
    if (!Number.isFinite(seed)) throw new Error('seed is not finite');
    this.seed = Math.trunc(seed) >>> 0;
    this.difficulty = difficulty;
    this.#rng = new Mulberry32(this.seed);
    this.#pushPoint(-RUN_IN, 0);
    this.#pushPoint(TRACK_START_X, 0);
    this.#pushPoint(RUN_IN, 0);
  }

  get points(): readonly TrackPoint[] {
    return Object.freeze([...this.#points]);
  }

  get startX(): number {
    return TRACK_START_X;
  }

  difficultyAt(x: number): number {
    const curve = DIFFICULTY_CURVES[this.difficulty];
    const progress = Math.min(1, Math.max(0, x / curve.distance));
    return curve.start + (curve.top - curve.start) * progress;
  }

  extendTo(x: number): void {
    if (!Number.isFinite(x)) throw new Error('track extent is not finite');
    while (this.#lastX < x) {
      if (this.#needsJoin) {
        this.#appendShape(this.#joinShape());
        this.#needsJoin = false;
        if (this.#lastX >= x) break;
      }
      this.#appendFeature();
    }
  }

  extendAhead(x: number, ahead = 30): void {
    this.extendTo(x + ahead);
  }

  appendFeature(kind: FeatureKind, level = 1): void {
    const spec = FEATURE_TABLE.find((entry) => entry.kind === kind);
    if (!spec) throw new Error(`unknown feature ${kind}`);
    this.#appendShape(this.#featureShape(spec, Math.min(1, Math.max(0, level))));
  }

  appendFlat(length: number): void {
    if (!Number.isFinite(length) || length <= 0) throw new Error('flat length is invalid');
    this.#pushPoint(this.#lastX + length, this.#lastY);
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

  #pickFeature(difficulty: number): FeatureSpec {
    const allowed = FEATURE_TABLE.filter((spec) => spec.minDifficulty <= difficulty && spec.kind !== this.#lastKind);
    const pool = allowed.length > 0 ? allowed : FEATURE_TABLE.filter((spec) => spec.minDifficulty <= difficulty);
    let total = 0;
    for (const spec of pool) total += spec.weight;
    let roll = this.#rng.nextInt(total);
    for (const spec of pool) {
      if (roll < spec.weight) return spec;
      roll -= spec.weight;
    }
    return required(pool[0]);
  }

  #param(spec: FeatureSpec, name: string, difficulty: number): number {
    const range = spec.ranges[name];
    if (!range) throw new Error(`feature ${spec.kind} has no range ${name}`);
    const growth = 0.25 + 0.75 * Math.min(1, Math.max(0, difficulty));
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
    const difficulty = this.difficultyAt(this.#lastX);
    const spec = this.#pickFeature(difficulty);
    this.#appendShape(this.#featureShape(spec, difficulty));
    this.#lastKind = spec.kind;
    this.#needsJoin = true;
  }

  #joinShape(): TrackPoint[] {
    const length = 1.2 + this.#rng.nextInt(11) / 10;
    const amplitude = RANGE_TOPS.roughAmplitude * (0.25 + this.#rng.nextInt(31) / 100);
    const xs = this.#unevenLengths(length, 3);
    return [
      { x: 0, y: 0 },
      { x: required(xs[0]), y: amplitude * 0.85 },
      { x: required(xs[1]), y: -amplitude * 0.6 },
      { x: length, y: 0 },
    ];
  }

  #featureShape(spec: FeatureSpec, difficulty: number): TrackPoint[] {
    switch (spec.kind) {
      case 'rough':
        return this.#roughShape(spec, difficulty);
      case 'climb':
        return this.#climbShape(spec, difficulty);
      case 'descent':
        return this.#descentShape(spec, difficulty);
      case 'stepUp':
        return this.#stepUpShape(spec, difficulty);
      case 'stepDown':
        return this.#stepDownShape(spec, difficulty);
      case 'pit':
        return this.#pitShape(spec, difficulty);
      case 'ramp':
        return this.#rampShape(spec, difficulty);
      case 'drop':
        return this.#dropShape(spec, difficulty);
      case 'spikeRow':
        return this.#spikeRowShape(spec, difficulty);
    }
  }

  #roughShape(spec: FeatureSpec, difficulty: number): TrackPoint[] {
    const amplitude = this.#param(spec, 'size', difficulty);
    const length = this.#param(spec, 'length', difficulty);
    const xs = this.#unevenLengths(length, 6);
    const factors = [0.85, -0.55, 1, -0.8, 0.45, 0];
    const shape: TrackPoint[] = [{ x: 0, y: 0 }];
    for (let i = 0; i < xs.length; i += 1) {
      shape.push({ x: required(xs[i]), y: amplitude * required(factors[i]) });
    }
    return shape;
  }

  #climbShape(spec: FeatureSpec, difficulty: number): TrackPoint[] {
    const slope = this.#param(spec, 'size', difficulty);
    const length = this.#param(spec, 'length', difficulty);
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

  #descentShape(spec: FeatureSpec, difficulty: number): TrackPoint[] {
    const slope = this.#param(spec, 'size', difficulty);
    const length = this.#param(spec, 'length', difficulty);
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

  #stepUpShape(spec: FeatureSpec, difficulty: number): TrackPoint[] {
    const height = this.#param(spec, 'size', difficulty);
    const flat = this.#param(spec, 'length', difficulty);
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

  #stepDownShape(spec: FeatureSpec, difficulty: number): TrackPoint[] {
    const height = this.#param(spec, 'size', difficulty);
    const flat = this.#param(spec, 'length', difficulty);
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

  #pitShape(spec: FeatureSpec, difficulty: number): TrackPoint[] {
    const depth = this.#param(spec, 'size', difficulty);
    const bottom = this.#param(spec, 'length', difficulty);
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

  #rampShape(spec: FeatureSpec, difficulty: number): TrackPoint[] {
    const height = this.#param(spec, 'size', difficulty);
    const slope = this.#param(spec, 'angle', difficulty);
    const crest = this.#param(spec, 'length', difficulty);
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

  #dropShape(spec: FeatureSpec, difficulty: number): TrackPoint[] {
    const height = this.#param(spec, 'size', difficulty);
    const landing = this.#param(spec, 'length', difficulty);
    const lead = landing * (0.3 + this.#rng.nextInt(31) / 100);
    const face = height / DROP_SLOPE;
    return [
      { x: 0, y: 0 },
      { x: lead, y: 0 },
      { x: lead + face, y: -height },
      { x: lead + face + landing, y: -height },
    ];
  }

  #spikeRowShape(spec: FeatureSpec, difficulty: number): TrackPoint[] {
    const height = this.#param(spec, 'size', difficulty);
    const gapBase = this.#param(spec, 'length', difficulty);
    const count = difficulty >= 0.5 ? 3 : 2;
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

export function generateTrack(seed: number, difficulty: DifficultyId, toX = 200): readonly TrackPoint[] {
  const generator = new TrackGenerator(seed, difficulty);
  generator.extendTo(toX);
  return generator.points;
}

export function generateFeatureTrack(
  kind: FeatureKind,
  difficulty: DifficultyId,
  seed = 1,
  runOut = 12,
): readonly TrackPoint[] {
  const generator = new TrackGenerator(seed, difficulty);
  generator.extendTo(RUN_IN);
  generator.appendFeature(kind, 1);
  generator.appendFlat(runOut);
  return generator.points;
}
