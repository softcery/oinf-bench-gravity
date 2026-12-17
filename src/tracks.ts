// The tracks layer of architecture.yaml: one endless angular track from a seed, harder with distance.

import { FRAME_MASS, GRAVITY_BASE, LEAGUES, TYRE_FRICTION, WHEEL_MASS, WHEEL_RADIUS } from './physics-inputs.ts';

export type DifficultySetting = 'easy' | 'medium' | 'hard';

export type FeatureKind = 'rough' | 'climb' | 'descent' | 'stepUp' | 'stepDown' | 'pit' | 'ramp' | 'drop' | 'spikeRow';

export interface TrackPoint {
  x: number;
  y: number;
}

// Feature size: h1 main, h2 secondary, h3 tertiary, n count.
export interface FeatureSize {
  h1: number;
  h2: number;
  h3: number;
  n: number;
}

export interface RangeTops {
  climbSlope: number; // sustained slope cap; also descent, pit wall and ramp slope
  stepTop: number;
  roughTop: number;
  spikeTop: number;
  dropTop: number;
  rampHeightTop: number;
  rampGapTop: number;
}

const RUN_IN_END = 16; // run-in end, features start ahead
const TRACK_START = -10; // line start, behind bike
const LOOKAHEAD = 40; // build ahead of target x
const GROWTH_REF = 8; // difficulty of full growth
const VARY = [1, 0.6, 1.3, 0.8, 1.15, 0.7, 0.95, 1.25]; // uneven segment lengths
const CLIMB_MARGIN = 0.85; // statics margin for losses
const ENTRY_MARGIN = 0.9; // run-up speed fraction
const GAP_MARGIN = 0.8; // jump range margin
const GRAVITY_LEVELS = [0.5, 0.75, 1, 1.25, 1.5]; // game gravity levels

// Difficulty curve per setting: start, top, distance to top.
// Easy stays below Medium; Hard starts above it and tops sooner.
const CURVES: Record<DifficultySetting, { start: number; top: number; ramp: number }> = {
  easy: { start: 0, top: 3.5, ramp: 300 },
  medium: { start: 1, top: 6, ramp: 180 },
  hard: { start: 2.5, top: 9, ramp: 90 },
};

export const FEATURE_KINDS: readonly FeatureKind[] = [
  'rough',
  'stepUp',
  'stepDown',
  'climb',
  'descent',
  'spikeRow',
  'pit',
  'drop',
  'ramp',
];

// Feature table: minimum difficulty, weight and parameter ranges per kind.
interface KindRow {
  minDiff: number;
  weight: number;
  ranges: Partial<Record<'h1' | 'h2' | 'h3' | 'n', { lo: number; hi?: number; top?: keyof RangeTops }>>;
}

const TABLE: Record<FeatureKind, KindRow> = {
  rough: {
    minDiff: 0,
    weight: 4,
    ranges: { h1: { lo: 0.02, top: 'roughTop' }, h2: { lo: 0.15, hi: 0.4 }, n: { lo: 4, hi: 10 } },
  },
  stepUp: { minDiff: 0.4, weight: 3, ranges: { h1: { lo: 0.06, top: 'stepTop' } } },
  stepDown: { minDiff: 0.4, weight: 3, ranges: { h1: { lo: 0.06, hi: 0.4 } } },
  climb: { minDiff: 1, weight: 2, ranges: { h1: { lo: 0.06, top: 'climbSlope' }, h2: { lo: 5, hi: 20 } } },
  descent: { minDiff: 1, weight: 2, ranges: { h1: { lo: 0.06, top: 'climbSlope' }, h2: { lo: 5, hi: 20 } } },
  spikeRow: {
    minDiff: 2,
    weight: 2,
    ranges: { h1: { lo: 0.05, top: 'spikeTop' }, h2: { lo: 0.2, hi: 0.4 }, n: { lo: 3, hi: 6 } },
  },
  pit: {
    minDiff: 3,
    weight: 2,
    ranges: { h1: { lo: 0.25, top: 'dropTop' }, h2: { lo: 0.6, hi: 3 }, h3: { lo: 0.12, top: 'climbSlope' } },
  },
  drop: { minDiff: 4, weight: 1, ranges: { h1: { lo: 0.4, top: 'dropTop' } } },
  ramp: {
    minDiff: 5,
    weight: 1,
    ranges: {
      h1: { lo: 0.1, top: 'climbSlope' },
      h2: { lo: 0.3, top: 'rampHeightTop' },
      h3: { lo: 0.8, top: 'rampGapTop' },
    },
  },
};

// Append one point, rounded to millimetres, x strictly increasing.
function pushPoint(line: TrackPoint[], x: number, y: number): void {
  const rx = Math.round(x * 1000) / 1000;
  const ry = Math.round(y * 1000) / 1000;
  const last = line.at(-1);
  const cx = last !== undefined && rx <= last.x ? last.x + 0.001 : rx;
  line.push({ x: cx, y: ry });
}

// Build one feature at a fixed size, append its points.
// Straight segments of uneven length with sudden slope changes.
export function buildFeature(line: TrackPoint[], kind: FeatureKind, size: FeatureSize, x: number, y: number): number {
  const vary = (i: number): number => VARY[i % VARY.length] ?? 1;
  switch (kind) {
    case 'rough': {
      // Zigzag bumps around the base height.
      const base = y;
      for (let i = 0; i < size.n; i += 1) {
        const v = vary(i);
        x += size.h2 * v;
        const mag = size.h1 * (0.45 + 0.55 * ((v - 0.6) / 0.7));
        pushPoint(line, x, base + (i % 2 === 0 ? mag : -mag));
      }
      break;
    }
    case 'climb': {
      pushPoint(line, x + size.h2, y + size.h1 * size.h2);
      break;
    }
    case 'descent': {
      pushPoint(line, x + size.h2, y - size.h1 * size.h2);
      break;
    }
    case 'stepUp': {
      pushPoint(line, x + 0.02, y + size.h1);
      break;
    }
    case 'stepDown':
    case 'drop': {
      pushPoint(line, x + 0.02, y - size.h1);
      break;
    }
    case 'pit': {
      // Down wall, flat bottom, up wall; wall slope is h3.
      const run = size.h1 / size.h3;
      pushPoint(line, x + run, y - size.h1);
      pushPoint(line, x + run + size.h2, y - size.h1);
      pushPoint(line, x + 2 * run + size.h2, y);
      break;
    }
    case 'ramp': {
      // Up slope to the lip, near-vertical back face, flat gap landing.
      const lipX = x + size.h2 / size.h1;
      pushPoint(line, lipX, y + size.h2);
      pushPoint(line, lipX + 0.05, y);
      pushPoint(line, lipX + 0.05 + size.h3, y);
      break;
    }
    case 'spikeRow': {
      // Sharp triangles of uneven half-width.
      for (let i = 0; i < size.n; i += 1) {
        x += size.h2 * vary(i);
        pushPoint(line, x, y + size.h1);
        x += size.h2 * vary(i + 3);
        pushPoint(line, x, y);
      }
      break;
    }
  }
  return line.at(-1)?.x ?? x;
}

// Range tops from physical inputs; each top takes the league and gravity
// pair that limits it most. Geometric tops are wheel-radius fractions.
export function rangeTops(): RangeTops {
  const mass = FRAME_MASS + 2 * WHEEL_MASS;
  const stepTop = 0.5 * WHEEL_RADIUS;
  const roughTop = 0.65 * WHEEL_RADIUS;
  const spikeTop = 0.5 * WHEEL_RADIUS;
  const dropTop = 4.5 * WHEEL_RADIUS;
  const rampHeightTop = 0.8 * dropTop;
  // Climb slope: statics, drive force against weight and rear-wheel grip.
  const tractionTan = TYRE_FRICTION / 2;
  let climbSlope = Infinity;
  for (const league of LEAGUES) {
    for (const level of GRAVITY_LEVELS) {
      const sinMax = (CLIMB_MARGIN * league.wheelTorqueNm) / WHEEL_RADIUS / (mass * GRAVITY_BASE * level);
      const forceTan = sinMax < 1 ? sinMax / Math.sqrt(1 - sinMax * sinMax) : Infinity;
      climbSlope = Math.min(climbSlope, forceTan, tractionTan);
    }
  }
  // Ramp gap: ballistic range from the lip, landing below.
  const hyp = Math.sqrt(1 + climbSlope * climbSlope);
  const sinT = climbSlope / hyp;
  const cosT = 1 / hyp;
  let rampGap = Infinity;
  for (const league of LEAGUES) {
    for (const level of GRAVITY_LEVELS) {
      const g = GRAVITY_BASE * level;
      const rampLen = rampHeightTop / sinT;
      const accel = g * sinT - league.wheelTorqueNm / WHEEL_RADIUS / mass;
      const topSpin = league.topSpeedKmh / 3.6;
      let lipV2 = (ENTRY_MARGIN * topSpin) ** 2 - 2 * accel * rampLen;
      lipV2 = Math.min(lipV2, topSpin * topSpin);
      const lipV = Math.sqrt(Math.max(0, lipV2));
      const vx = lipV * cosT;
      const vy = lipV * sinT;
      const fall = (vy + Math.sqrt(vy * vy + 2 * g * rampHeightTop)) / g;
      rampGap = Math.min(rampGap, GAP_MARGIN * vx * fall);
    }
  }
  return { climbSlope, stepTop, roughTop, spikeTop, dropTop, rampHeightTop, rampGapTop: rampGap };
}

// Largest size each range allows at full growth.
export function largestFeature(kind: FeatureKind): FeatureSize {
  const tops = rangeTops();
  const size: FeatureSize = { h1: 0, h2: 0, h3: 0, n: 0 };
  for (const [key, row] of Object.entries(TABLE[kind].ranges)) {
    if (row === undefined) continue;
    const hi = row.top !== undefined ? tops[row.top] : (row.hi ?? row.lo);
    size[key as keyof FeatureSize] = key === 'n' ? Math.round(hi) : hi;
  }
  return size;
}

function difficultyAt(setting: DifficultySetting, x: number): number {
  const curve = CURVES[setting];
  const t = Math.min(1, Math.max(0, x / curve.ramp));
  return curve.start + (curve.top - curve.start) * t;
}

// Mulberry32, integer output: one call, one unsigned 32-bit integer.
function mulberry32(state: number): () => number {
  let a = state >>> 0;
  return (): number => {
    a = (a + 0x6d2b79f5) | 0;
    let t = a + Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return (t ^ (t >>> 14)) >>> 0;
  };
}

// Weighted pick among allowed kinds.
function pickWeighted(kinds: readonly FeatureKind[], next: () => number): FeatureKind {
  let total = 0;
  for (const kind of kinds) total += TABLE[kind].weight;
  let r = next() % total;
  for (const kind of kinds) {
    r -= TABLE[kind].weight;
    if (r < 0) return kind;
  }
  return kinds[kinds.length - 1] ?? 'rough';
}

// Random size per parameter: low plus grown range times fraction.
function randomSize(kind: FeatureKind, d: number, tops: RangeTops, next: () => number): FeatureSize {
  const growth = Math.min(1, d / GROWTH_REF);
  const size: FeatureSize = { h1: 0, h2: 0, h3: 0, n: 0 };
  for (const [key, row] of Object.entries(TABLE[kind].ranges)) {
    if (row === undefined) continue;
    const hi = row.top !== undefined ? tops[row.top] : (row.hi ?? row.lo);
    const u = (next() % 1000) / 1000;
    const grown = row.lo + (hi - row.lo) * growth * u;
    size[key as keyof FeatureSize] = key === 'n' ? Math.round(grown) : grown;
  }
  return size;
}

interface GeneratorState {
  next: () => number;
  cursorX: number;
  cursorY: number;
  lastKind: FeatureKind | null;
  built: boolean;
}

// Append feature points until the line reaches targetX + LOOKAHEAD ahead.
// One generator grows one ride on one empty line.
class Generator implements TrackGenerator {
  private readonly setting: DifficultySetting;
  private readonly tops: RangeTops;
  private readonly state: GeneratorState;

  constructor(seed: number, setting: DifficultySetting) {
    this.setting = setting;
    this.tops = rangeTops();
    this.state = {
      next: mulberry32(seed),
      cursorX: TRACK_START,
      cursorY: 0,
      lastKind: null,
      built: false,
    };
  }

  extend(line: TrackPoint[], targetX: number): void {
    const s = this.state;
    if (!s.built) {
      line.push({ x: TRACK_START, y: 0 });
      line.push({ x: RUN_IN_END, y: 0 });
      s.cursorX = RUN_IN_END;
      s.cursorY = 0;
      s.built = true;
    }
    while (s.cursorX < targetX + LOOKAHEAD) {
      this.addFeature(line);
    }
  }

  private addFeature(line: TrackPoint[]): void {
    const s = this.state;
    const d = difficultyAt(this.setting, s.cursorX);
    const allowed = FEATURE_KINDS.filter((kind) => TABLE[kind].minDiff <= d);
    // No kind twice in a row; repeat when one kind only.
    const apart = allowed.filter((kind) => kind !== s.lastKind);
    const kind = pickWeighted(apart.length > 0 ? apart : allowed, s.next);
    const size = randomSize(kind, d, this.tops, s.next);
    buildFeature(line, kind, size, s.cursorX, s.cursorY);
    this.addJoiner(line);
    const last = line.at(-1);
    if (last !== undefined) {
      s.cursorX = last.x;
      s.cursorY = last.y;
    }
    s.lastKind = kind;
  }

  // A short rough piece joins two features.
  private addJoiner(line: TrackPoint[]): void {
    const base = this.state.cursorY;
    let x = this.state.cursorX;
    for (let i = 0; i < 3; i += 1) {
      x += 0.22 * (VARY[i % VARY.length] ?? 1);
      const mag = 0.03 * (0.5 + (VARY[(i + 1) % VARY.length] ?? 1) / 2.6);
      pushPoint(line, x, base + (i % 2 === 0 ? mag : -mag));
    }
  }
}

export interface TrackGenerator {
  extend(line: TrackPoint[], targetX: number): void;
}

export function createTrackGenerator(seed: number, setting: DifficultySetting): TrackGenerator {
  return new Generator(seed, setting);
}
