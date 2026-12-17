// Tracks layer: one endless angular track from seed and difficulty setting.
// Points in metres, whole millimetres, x strictly increasing, seed-only RNG.

import { bikeInputs, gravityLevels, leagues } from './inputs.ts';
import type { TrackPoint } from './physics.ts';

// Mulberry32 from one 32-bit seed; integer steps, one stream per engine.
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t = (t + Math.imul(t ^ (t >>> 7), t | 61)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Integer draw, both ends inside.
function drawInt(rng: () => number, lo: number, hi: number): number {
  return lo + Math.floor(rng() * (hi - lo + 1));
}

// Whole millimetres: one point set per seed and engine.
function mm(value: number): number {
  return Math.round(value * 1000) / 1000;
}

export type Difficulty = 'easy' | 'medium' | 'hard';

// Each setting sets start level, top level and distance to top.
const curves: Record<Difficulty, { start: number; top: number; distance: number }> = {
  easy: { start: 0, top: 0.5, distance: 1000 },
  medium: { start: 0.15, top: 0.75, distance: 700 },
  hard: { start: 0.45, top: 1, distance: 350 },
};

// Difficulty at x: rise from start to top over distance, then keep top.
export function difficultyAt(setting: Difficulty, x: number): number {
  const { start, top, distance } = curves[setting];
  const rise = Math.min(1, Math.max(0, x) / distance);
  return start + (top - start) * rise;
}

// Range tops of feature table; each from pair that limits it most.
export interface RangeTops {
  climbAngle: number; // rad, steepest slope bike climbs
  stepUp: number; // m, wheel rolls over step below its radius
  drop: number; // m, landing under margin of top speed
  spike: number; // m, wheel rolls over spike below half radius
  rampAngle: number; // rad, ramp face under the climb limit
  rampHeight: number; // m, ramp under the drop limit
  pitDepth: number; // m, pit under the drop limit
  roughAmp: number; // m, rough ground stays small
}

// Margin under each physical limit, for real-ride margin.
const margin = 0.8;

// Derive each top over every league and gravity pair; keep most binding.
export function rangeTops(): RangeTops {
  const { wheelRadius, tyreFriction, gravityBase } = bikeInputs;
  const mass = bikeInputs.frameMass + 2 * bikeInputs.wheelMass;
  let climbAngle = Math.atan(tyreFriction * margin);
  let drop = Infinity;
  for (const league of leagues) {
    for (const level of gravityLevels) {
      const g = gravityBase * level;
      const sinClimb = (margin * league.wheelTorque) / (wheelRadius * mass * g);
      if (sinClimb < 1) climbAngle = Math.min(climbAngle, Math.asin(sinClimb));
      const height = (margin * league.topSpeedMs) ** 2 / (2 * g);
      drop = Math.min(drop, height);
    }
  }
  return {
    climbAngle,
    stepUp: 0.7 * wheelRadius,
    drop,
    spike: 0.45 * wheelRadius,
    rampAngle: 0.85 * climbAngle,
    rampHeight: 0.6 * drop,
    pitDepth: 0.55 * drop,
    roughAmp: 0.08,
  };
}

export type FeatureKind = 'rough' | 'climb' | 'descent' | 'stepUp' | 'stepDown' | 'pit' | 'ramp' | 'drop' | 'spikes';

// Feature table: minimum difficulty, weight and growing ranges per kind.
interface KindEntry {
  kind: FeatureKind;
  minDifficulty: number;
  weight: number;
}

const featureTable: readonly KindEntry[] = [
  { kind: 'rough', minDifficulty: 0, weight: 3 },
  { kind: 'climb', minDifficulty: 0, weight: 3 },
  { kind: 'descent', minDifficulty: 0, weight: 3 },
  { kind: 'stepUp', minDifficulty: 0.15, weight: 2 },
  { kind: 'stepDown', minDifficulty: 0.15, weight: 2 },
  { kind: 'pit', minDifficulty: 0.3, weight: 2 },
  { kind: 'ramp', minDifficulty: 0.45, weight: 2 },
  { kind: 'drop', minDifficulty: 0.6, weight: 1.5 },
  { kind: 'spikes', minDifficulty: 0.75, weight: 1 },
];

// One line under construction; each segment pushes one point, x grows.
class Line {
  readonly points: TrackPoint[] = [];
  x = 0;
  y = 0;

  constructor(x: number, y: number) {
    this.x = x;
    this.y = y;
  }

  seg(dx: number, dy: number): void {
    this.x += dx;
    this.y += dy;
    this.points.push({ x: mm(this.x), y: mm(this.y) });
  }
}

// Build one feature at cursor: straight uneven segments, sudden slope.
function buildFeature(line: Line, rng: () => number, d: number, tops: RangeTops, kind: FeatureKind): void {
  switch (kind) {
    case 'rough': {
      const count = drawInt(rng, 5, 5 + Math.round(6 * d));
      const amp = tops.roughAmp * (0.15 + 0.85 * d);
      let sign = rng() < 0.5 ? -1 : 1;
      for (let i = 0; i < count; i += 1) {
        line.seg(0.25 + 0.45 * rng(), sign * amp * (0.5 + 0.5 * rng()));
        sign = -sign;
      }
      break;
    }
    case 'climb':
    case 'descent': {
      const dir = kind === 'climb' ? 1 : -1;
      const slope = (0.1 + (tops.climbAngle - 0.1) * d) * (0.85 + 0.15 * rng());
      const length = (2.5 + 5.5 * d) * (0.7 + 0.6 * rng());
      const parts = drawInt(rng, 1, 3);
      let left = length;
      for (let i = 0; i < parts; i += 1) {
        const share = i === parts - 1 ? left : left * (0.3 + 0.4 * rng());
        left -= share;
        const partSlope = Math.min(tops.climbAngle, slope * (0.75 + 0.5 * rng()));
        line.seg(share * Math.cos(partSlope), dir * share * Math.sin(partSlope));
      }
      break;
    }
    case 'stepUp':
    case 'stepDown': {
      const dir = kind === 'stepUp' ? 1 : -1;
      const height = (0.06 + (tops.stepUp - 0.06) * d) * (0.75 + 0.25 * rng());
      line.seg(0.08 + 0.06 * rng(), dir * height);
      break;
    }
    case 'pit': {
      const depth = (0.12 + (tops.pitDepth - 0.12) * d) * (0.7 + 0.3 * rng());
      const face = Math.min(tops.climbAngle, (0.12 + (tops.climbAngle - 0.12) * d) * (0.85 + 0.15 * rng()));
      const bottom = (0.4 + 1.2 * d) * (0.6 + 0.8 * rng());
      const exitFace = Math.min(tops.climbAngle, face * (0.9 + 0.2 * rng()));
      line.seg(depth / Math.tan(face), -depth);
      line.seg(bottom, 0);
      line.seg(depth / Math.tan(exitFace), depth);
      break;
    }
    case 'ramp': {
      const angle = tops.rampAngle * (0.75 + 0.25 * rng());
      const height = (0.25 + (tops.rampHeight - 0.25) * d) * (0.7 + 0.3 * rng());
      const parts = drawInt(rng, 1, 2);
      let left = height / Math.tan(angle);
      for (let i = 0; i < parts; i += 1) {
        const share = i === parts - 1 ? left : left * (0.3 + 0.4 * rng());
        left -= share;
        line.seg(share * Math.cos(angle), share * Math.sin(angle));
      }
      line.seg(0.3 + 0.5 * rng(), 0); // launch lip
      break;
    }
    case 'drop': {
      const height = (0.25 + (tops.drop - 0.25) * d) * (0.75 + 0.25 * rng());
      line.seg(0.05 + 0.05 * rng(), -height);
      break;
    }
    case 'spikes': {
      const count = drawInt(rng, 3, 3 + Math.round(4 * d));
      const height = (0.04 + (tops.spike - 0.04) * d) * (0.7 + 0.3 * rng());
      for (let i = 0; i < count; i += 1) {
        line.seg(0.05 + 0.07 * rng(), height);
        line.seg(0.05 + 0.07 * rng(), -height);
        if (i < count - 1) line.seg(0.15 + 0.5 * rng(), 0);
      }
      break;
    }
  }
}

// Short rough piece joins two features.
function buildJoiner(line: Line, rng: () => number): void {
  const count = drawInt(rng, 2, 4);
  let sign = rng() < 0.5 ? -1 : 1;
  for (let i = 0; i < count; i += 1) {
    line.seg(0.3 + 0.5 * rng(), sign * (0.01 + 0.03 * rng()));
    sign = -sign;
  }
}

export interface TrackSetting {
  seed: number;
  difficulty: Difficulty;
}

// One endless track from one seed and difficulty setting.
// Points grow in place; the world holding the array sees new points.
export class TrackGenerator {
  readonly points: TrackPoint[];
  private readonly rng: () => number;
  private readonly setting: TrackSetting;
  private readonly tops: RangeTops;
  private readonly line: Line;
  private lastKind: FeatureKind | null = null;

  constructor(setting: TrackSetting) {
    this.setting = setting;
    this.rng = mulberry32(setting.seed);
    this.tops = rangeTops();
    this.line = new Line(0, 0);
    this.points = this.line.points;
    this.points.push({ x: 0, y: 0 });
    for (let x = 0; x < 30; x += 1) this.line.seg(1, 0);
  }

  // Add features ahead of upToX until line reaches it.
  ensure(upToX: number): void {
    while (this.line.x < upToX) {
      const difficulty = difficultyAt(this.setting.difficulty, this.line.x);
      buildJoiner(this.line, this.rng);
      const kind = this.pick(difficulty);
      buildFeature(this.line, this.rng, difficulty, this.tops, kind);
      this.lastKind = kind;
    }
  }

  // Weighted draw among kinds difficulty allows; never one kind twice in a row.
  private pick(difficulty: number): FeatureKind {
    let eligible = featureTable.filter((entry) => entry.minDifficulty <= difficulty && entry.kind !== this.lastKind);
    if (eligible.length === 0) {
      eligible = featureTable.filter((entry) => entry.minDifficulty <= difficulty);
    }
    let total = 0;
    for (const entry of eligible) total += entry.weight;
    let roll = this.rng() * total;
    let chosen: FeatureKind = eligible[0]?.kind ?? 'rough';
    for (const entry of eligible) {
      roll -= entry.weight;
      if (roll <= 0) {
        chosen = entry.kind;
        break;
      }
    }
    return chosen;
  }
}

// One feature alone from (0, 0); headless check builds kinds with it.
export function featureLine(kind: FeatureKind, difficulty: number, tops: RangeTops, rng: () => number): TrackPoint[] {
  const line = new Line(0, 0);
  buildFeature(line, rng, difficulty, tops, kind);
  return line.points;
}
