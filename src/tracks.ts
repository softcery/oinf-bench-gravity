import { GRAVITY, GRAVITY_LEVELS, type GravityLevel, LEAGUES, type League, WHEEL_RADIUS } from './inputs.ts';
import { clamp, lineIndexAt, type TrackLine } from './line.ts';

export const DIFFICULTY_MIN = 0;
export const DIFFICULTY_MAX = 1;
export const DEFAULT_DIFFICULTY = 0.5;

export const FEATURE_KINDS = ['bump', 'stepUp', 'stepDown', 'pit', 'ramp', 'drop', 'whoop', 'spike'] as const;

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
};

export const FEATURES: readonly FeatureInput[] = [
  { kind: 'bump', minDifficulty: 0, weight: 20 },
  { kind: 'stepUp', minDifficulty: 0.08, weight: 14 },
  { kind: 'stepDown', minDifficulty: 0.05, weight: 14 },
  { kind: 'pit', minDifficulty: 0.15, weight: 16 },
  { kind: 'ramp', minDifficulty: 0.22, weight: 12 },
  { kind: 'drop', minDifficulty: 0.28, weight: 13 },
  { kind: 'whoop', minDifficulty: 0.35, weight: 11 },
  { kind: 'spike', minDifficulty: 0.45, weight: 12 },
];

export type RangeTops = Record<FeatureKind, number>;

export const RANGE_DERIVATIONS: Record<FeatureKind, string> = {
  bump: 'half the energy height',
  stepUp: '0.9 of the wheel radius, and 0.12 of the energy height, the smaller',
  stepDown: '1.2 wheel radii, and one third of the energy height, the smaller',
  pit: 'four wheel radii, and a quarter of the energy height, the smaller',
  ramp: 'half the energy height',
  drop: 'one third of the energy height',
  whoop: 'one wheel radius, and a quarter of the energy height, the smaller',
  spike: '0.6 of the wheel radius, and 0.1 of the energy height, the smaller',
};

function pairTops(league: League, gravityLevel: GravityLevel): RangeTops {
  const energy = league.topSpeed ** 2 / (2 * GRAVITY * gravityLevel);
  return {
    bump: energy / 2,
    stepUp: Math.min(WHEEL_RADIUS * 0.9, energy * 0.12),
    stepDown: Math.min(WHEEL_RADIUS * 1.2, energy / 3),
    pit: Math.min(WHEEL_RADIUS * 4, energy / 4),
    ramp: energy / 2,
    drop: energy / 3,
    whoop: Math.min(WHEEL_RADIUS, energy / 4),
    spike: Math.min(WHEEL_RADIUS * 0.6, energy * 0.1),
  };
}

function lowest(candidate: RangeTops, current: RangeTops): RangeTops {
  return {
    bump: Math.min(candidate.bump, current.bump),
    stepUp: Math.min(candidate.stepUp, current.stepUp),
    stepDown: Math.min(candidate.stepDown, current.stepDown),
    pit: Math.min(candidate.pit, current.pit),
    ramp: Math.min(candidate.ramp, current.ramp),
    drop: Math.min(candidate.drop, current.drop),
    whoop: Math.min(candidate.whoop, current.whoop),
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

type DifficultyCurve = {
  readonly start: number;
  readonly top: number;
  readonly reach: number;
};

function difficultyCurve(base: number): DifficultyCurve {
  const level = clamp(base, DIFFICULTY_MIN, DIFFICULTY_MAX);
  return {
    start: 0.05 + 0.5 * level,
    top: 0.45 + 0.55 * level,
    reach: 1500 - 750 * level,
  };
}

function difficultyAt(curve: DifficultyCurve, distance: number): number {
  const reach = clamp(distance / curve.reach, 0, 1);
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

  unit(): number {
    return this.next() / 4294967296;
  }

  range(low: number, high: number): number {
    return low + (high - low) * this.unit();
  }
}

function folded(value: number): number {
  let x = value >>> 0;
  x = Math.imul(x ^ (x >>> 16), 0x21f0aaad);
  x ^= x >>> 15;
  x = Math.imul(x ^ (x >>> 7), 0x1b873593);
  x ^= x >>> 14;
  return (x >>> 0) / 4294967296;
}

function latticeValue(seed: number, index: number): number {
  return folded((seed ^ Math.imul(index | 0, 0x9e3779b1)) >>> 0) * 2 - 1;
}

type Octave = {
  readonly wavelength: number;
  readonly weight: number;
  readonly seed: number;
  readonly phase: number;
};

const OCTAVE_LENGTHS = [34, 19, 11, 6.2, 3.4, 1.9] as const;
const OCTAVE_WEIGHTS = [1.0, 0.85, 0.55, 0.32, 0.16, 0.07] as const;
const RUN_IN = 12;
const WARM_UP = 8;
const FIRST_EVENT = RUN_IN + 8;
const MAX_DOWN_SLOPE = 3;
const HEIGHT_SCALE = 6.0;

function octaveValue(x: number, octave: Octave): number {
  const point = (x + octave.phase) / octave.wavelength;
  const index = Math.floor(point);
  const fraction = point - index;
  const start = latticeValue(octave.seed, index);
  const end = latticeValue(octave.seed, index + 1);
  return start + (end - start) * fraction;
}

type ShapePoint = { readonly x: number; readonly y: number };

export type TerrainEvent = {
  readonly kind: FeatureKind;
  readonly start: number;
  readonly end: number;
  readonly size: number;
  readonly points: readonly ShapePoint[];
};

type EventTemplate = {
  readonly kind: FeatureKind;
  readonly span: readonly [number, number];
  readonly shape: readonly (readonly [number, number])[];
};

const TEMPLATES: Record<FeatureKind, EventTemplate> = {
  bump: {
    kind: 'bump',
    span: [3.5, 7.5],
    shape: [
      [0, 0],
      [0.28, 0.55],
      [0.55, 1],
      [0.8, 0.55],
      [1, 0],
    ],
  },
  stepUp: {
    kind: 'stepUp',
    span: [2.4, 4.4],
    shape: [
      [0, 0],
      [0.2, 0],
      [0.32, 1],
      [0.68, 1],
      [0.82, 0.18],
      [0.92, 0.12],
      [1, 0],
    ],
  },
  stepDown: {
    kind: 'stepDown',
    span: [2.4, 4.4],
    shape: [
      [0, 0],
      [0.18, 0],
      [0.3, -1],
      [0.7, -1],
      [0.9, -0.2],
      [1, 0],
    ],
  },
  pit: {
    kind: 'pit',
    span: [3.5, 7],
    shape: [
      [0, 0],
      [0.22, -0.55],
      [0.5, -1],
      [0.78, -0.55],
      [1, 0],
    ],
  },
  ramp: {
    kind: 'ramp',
    span: [3, 5.5],
    shape: [
      [0, 0],
      [0.3, 0.3],
      [0.65, 0.85],
      [0.8, 1],
      [0.88, -0.15],
      [0.95, -0.1],
      [1, 0],
    ],
  },
  drop: {
    kind: 'drop',
    span: [3.5, 7],
    shape: [
      [0, 0],
      [0.06, -0.7],
      [0.15, -1],
      [0.5, -0.9],
      [0.8, -0.35],
      [1, 0],
    ],
  },
  whoop: {
    kind: 'whoop',
    span: [3.5, 6.5],
    shape: [],
  },
  spike: {
    kind: 'spike',
    span: [2.5, 5],
    shape: [],
  },
};

const MAX_EVENT_SPAN = Math.max(...Object.values(TEMPLATES).map((template) => template.span[1]));

function pulled(template: EventTemplate, random: Random): readonly (readonly [number, number])[] {
  if (template.kind === 'spike') {
    const teeth = random.between(4, 7);
    const shape: [number, number][] = [[0, 0]];
    for (let index = 0; index < teeth; index += 1) {
      shape.push([(index + 0.5) / teeth, index % 2 === 0 ? 1 : 0.7]);
      if (index < teeth - 1) shape.push([(index + 1) / teeth, 0]);
    }
    shape.push([1, 0]);
    return shape;
  }
  if (template.kind === 'whoop') {
    const teeth = random.between(2, 4);
    const shape: [number, number][] = [[0, 0]];
    for (let index = 0; index < teeth; index += 1) {
      shape.push([(index + 0.5) / teeth, 1]);
      if (index < teeth - 1) shape.push([(index + 1) / teeth, 0.15]);
    }
    shape.push([1, 0]);
    return shape;
  }
  return template.shape.map(([x, y]) => [x, y] as const);
}

function eventPoints(template: EventTemplate, start: number, end: number, size: number, random: Random): ShapePoint[] {
  const shape = pulled(template, random);
  return shape.map(([fraction, height]) => ({
    x: start + (end - start) * fraction,
    y: size * height,
  }));
}

function chooseFeature(usable: readonly FeatureInput[], random: Random): FeatureInput {
  let total = 0;
  for (const feature of usable) total += feature.weight;
  let roll = random.below(total);
  for (const feature of usable) {
    if (roll < feature.weight) return feature;
    roll -= feature.weight;
  }
  const fallback = usable[0];
  if (!fallback) throw new Error('no feature is available');
  return fallback;
}

export class TrackGenerator {
  readonly track: TrackLine = [];
  private readonly random: Random;
  private readonly sampleRandom: Random;
  private readonly curve: DifficultyCurve;
  private readonly octaves: readonly Octave[];
  readonly events: TerrainEvent[] = [];
  private readonly breaks: number[] = [];
  private breakIndex = 0;
  private nextBreak = Number.POSITIVE_INFINITY;
  private nextEvent = FIRST_EVENT;
  private nextSampleX: number;
  private lastKind: FeatureKind | null = null;

  constructor(seed: number, difficulty: number) {
    this.random = new Random(seed ^ 0x5eed1);
    this.sampleRandom = new Random(seed ^ 0x5eed2);
    this.curve = difficultyCurve(difficulty);
    this.octaves = OCTAVE_LENGTHS.map((wavelength, index) => {
      const setup = new Random((seed ^ Math.imul(index + 1, 0x9e3779b1)) >>> 0);
      return {
        wavelength,
        weight: OCTAVE_WEIGHTS[index] ?? 0,
        seed: setup.next(),
        phase: setup.range(0, wavelength),
      };
    });
    this.track.push({ x: 0, y: 0 });
    this.track.push({ x: RUN_IN, y: 0 });
    this.nextSampleX = RUN_IN + this.nextGap(RUN_IN);
  }

  extend(x: number): void {
    const target = Math.max(this.lastX(), x);
    this.growEvents(target + MAX_EVENT_SPAN);
    while (true) {
      const randomX = this.nextSampleX;
      const breakX = this.nextBreak;
      const next = Math.min(randomX, breakX);
      if (next > target) break;
      const consumedRandom = randomX <= next;
      const consumedBreak = breakX <= next;
      if (consumedRandom) this.nextSampleX = next + this.nextGap(next);
      if (consumedBreak) {
        this.breakIndex += 1;
        this.nextBreak = this.breaks[this.breakIndex] ?? Number.POSITIVE_INFINITY;
      }
      this.append(next);
    }
  }

  get features(): FeatureSpan[] {
    const reached = this.lastX();
    return this.events
      .filter((event) => event.start < reached)
      .map((event) => {
        const first = clamp(lineIndexAt(this.track, event.start), 0, this.track.length - 1);
        const last = clamp(lineIndexAt(this.track, event.end + 1e-9) - 1, first, this.track.length - 1);
        return { kind: event.kind, first, last, size: event.size };
      });
  }

  private lastX(): number {
    const last = this.track[this.track.length - 1];
    return last ? last.x : 0;
  }

  private nextGap(x: number): number {
    const difficulty = difficultyAt(this.curve, x);
    return this.sampleRandom.range(0.35, 0.7) + (1 - difficulty) * 0.35;
  }

  private growEvents(limit: number): void {
    while (this.nextEvent < limit) {
      const difficulty = difficultyAt(this.curve, this.nextEvent);
      const allowed = FEATURES.filter((feature) => feature.minDifficulty <= difficulty);
      const varied = allowed.filter((feature) => feature.kind !== this.lastKind);
      const input = chooseFeature(varied.length > 0 ? varied : allowed, this.random);
      const template = TEMPLATES[input.kind];
      const span = this.random.range(template.span[0], template.span[1]);
      const growth = 0.35 + 0.65 * difficulty;
      const size = RANGE_TOPS[input.kind] * growth * this.random.range(0.65, 1);
      const start = this.nextEvent;
      const end = start + span;
      const points = eventPoints(template, start, end, size, this.random);
      this.events.push({ kind: input.kind, start, end, size, points });
      for (const point of points) this.breaks.push(point.x);
      this.lastKind = input.kind;
      const gap = this.random.range(2.5, 8) * (1.15 - 0.5 * difficulty);
      this.nextEvent = end + gap;
    }
    this.nextBreak = this.breaks[this.breakIndex] ?? Number.POSITIVE_INFINITY;
  }

  private append(x: number): void {
    const last = this.track[this.track.length - 1];
    if (!last) return;
    const mm = Math.round(x * 1000);
    if (mm <= Math.round(last.x * 1000)) return;
    const pointX = mm / 1000;
    let y = this.heightAt(pointX, last);
    y = Math.round(y * 1000) / 1000;
    this.track.push({ x: pointX, y });
  }

  private heightAt(x: number, last: { readonly y: number }): number {
    let y = this.baseHeight(x) + this.eventHeight(x);
    const slope = (y - last.y) / (x - this.lastX());
    const maxUp = 0.55 + 0.3 * difficultyAt(this.curve, x);
    if (slope > maxUp) y = last.y + maxUp * (x - this.lastX());
    else if (slope < -MAX_DOWN_SLOPE) y = last.y - MAX_DOWN_SLOPE * (x - this.lastX());
    return y;
  }

  private baseHeight(x: number): number {
    if (x <= RUN_IN) return 0;
    const engage = clamp((x - RUN_IN) / WARM_UP, 0, 1);
    const difficulty = difficultyAt(this.curve, x);
    const scale = HEIGHT_SCALE * (0.55 + 0.8 * difficulty);
    const anchor = this.noise(RUN_IN);
    return engage * scale * (this.noise(x) - anchor);
  }

  private noise(x: number): number {
    let sum = 0;
    for (const octave of this.octaves) sum += octave.weight * octaveValue(x, octave);
    return sum;
  }

  private eventHeight(x: number): number {
    let low = 0;
    let high = this.events.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      const event = this.events[middle];
      if (event && event.start <= x) low = middle + 1;
      else high = middle;
    }
    let index = low - 1;
    let sum = 0;
    while (index >= 0) {
      const event = this.events[index];
      if (!event) break;
      if (event.start < x - MAX_EVENT_SPAN) break;
      if (x <= event.end) {
        for (let part = 0; part < event.points.length - 1; part += 1) {
          const start = event.points[part];
          const end = event.points[part + 1];
          if (!start || !end) continue;
          if (x >= start.x && x <= end.x) {
            const width = end.x - start.x;
            const fraction = width > 0 ? (x - start.x) / width : 0;
            sum += start.y + (end.y - start.y) * fraction;
            break;
          }
        }
      }
      index -= 1;
    }
    return sum;
  }
}
