// Tracks layer. Builds endless angular track line from seed and difficulty.
import { BIKE, GRAVITY, LEAGUES } from './inputs.ts';
import { TrackLine, type Vec2 } from './physics.ts';

export type Difficulty = 'easy' | 'medium' | 'hard';

export type FeatureKind = 'rough' | 'climb' | 'descent' | 'stepUp' | 'stepDown' | 'pit' | 'ramp' | 'drop' | 'spike';

export interface FeatureRecord {
  kind: FeatureKind;
  x0: number;
  x1: number;
  size: number;
}

// Relative feature point, metres.
type P = [number, number];

// mulberry32, 32-bit unsigned integer output.
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return (t ^ (t >>> 14)) >>> 0;
  };
}

// Integer and float draws from one 32-bit stream.
export interface Rng {
  int: (hi: number) => number;
  float: () => number;
}

export function rngFor(seed: number): Rng {
  const next = mulberry32(seed);
  return {
    int: (hi: number) => next() % hi,
    float: () => next() / 4294967296,
  };
}

// Difficulty curve per setting: start level, top level, distance to top.
const CURVES: Record<Difficulty, { start: number; top: number; dist: number }> = {
  easy: { start: 1, top: 4, dist: 2000 },
  medium: { start: 3, top: 7, dist: 2000 },
  hard: { start: 5, top: 10, dist: 900 },
};

// Top difficulty level.
const D_TOP = 10;

// Range tops: each from the limiting league and gravity pair; weakest league 100cc, gravity 0.5 to 1.5.
const M = BIKE.dryMass + BIKE.riderMass;
const R = BIKE.wheelRadius;
const G_HI = GRAVITY * 1.5;
const G_LO = GRAVITY * 0.5;
const T_WEAK = LEAGUES['100cc'].torque;
const V_WEAK = LEAGUES['100cc'].topSpeed;

function bisect(f: (v: number) => number, lo: number, hi: number): number {
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (f(mid) < 0) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

const ROUGH_TOP = 0.8 * (BIKE.travel - BIKE.sag); // free travel, 0.8 margin

const CLIMB_TOP = Math.asin((0.75 * T_WEAK) / (R * M * G_HI)); // weakest wheel force, 0.75 margin

const V_LAND = 0.6 * Math.sqrt(2 * G_HI * 2); // 0.6 of settled 2 m drop impact
const DROP_TOP = (V_LAND * V_LAND) / (2 * G_HI); // fall giving that impact

const STEP_DOWN_TOP = 0.8 * DROP_TOP; // 0.8 of drop, short face

const DESCENT_LEN = 8;
const DESCENT_TOP = bisect(
  (a) => Math.sqrt(V_WEAK * V_WEAK + 2 * G_HI * Math.sin(a) * DESCENT_LEN) * Math.sin(a) - V_LAND,
  0.05,
  1.0,
); // bottom corner redirect impact = landing cap

const STEP_UP_ANGLE = Math.PI / 3;
const STEP_UP_TOP = 0.25; // 60 deg face; above it the bike tumbles off the lip at mid league and low g

const PIT_EXIT = 2.5;
const PIT_TOP = Math.tan(CLIMB_TOP) * PIT_EXIT; // max exit climb at climb top

const RAMP_AIR = 1.2;
const RAMP_TOP = Math.asin(Math.min(V_LAND / V_WEAK, (G_LO * RAMP_AIR) / (2 * V_WEAK))); // launch cap, 1.2 s air time

const SPIKE_W = 0.3;
const SPIKE_TOP = bisect(
  (s) => Math.atan(s / (SPIKE_W / 2 + Math.sqrt(R * R - (R - s) * (R - s)))) - CLIMB_TOP,
  0.01,
  R,
); // face slope = climb top

export const TOPS: Record<FeatureKind, number> = {
  rough: ROUGH_TOP,
  climb: CLIMB_TOP,
  descent: DESCENT_TOP,
  stepUp: STEP_UP_TOP,
  stepDown: STEP_DOWN_TOP,
  pit: PIT_TOP,
  ramp: RAMP_TOP,
  drop: DROP_TOP,
  spike: SPIKE_TOP,
};

// Landing flat plus return segment: feature returns to start level; flat covers flight at strongest top speed plus 5 percent.
const V_MAX = LEAGUES['325cc'].topSpeed * 1.05;

function landingFlat(h: number): number {
  return V_MAX * Math.sqrt((2 * h) / G_LO) + 1.5;
}

function launchFlat(theta: number): number {
  return (V_MAX * Math.cos(theta) * (2 * V_MAX * Math.sin(theta))) / G_LO + 1.5;
}

// Feature table: kind, min difficulty, weight, min size; size grows to range top over difficulty.
interface Entry {
  kind: FeatureKind;
  min: number;
  weight: number;
  minSize: number;
}

const TABLE: Entry[] = [
  { kind: 'rough', min: 0, weight: 5, minSize: 0.03 },
  { kind: 'climb', min: 1, weight: 4, minSize: 0.1 },
  { kind: 'descent', min: 1, weight: 4, minSize: 0.14 },
  { kind: 'stepDown', min: 2, weight: 3, minSize: 0.08 },
  { kind: 'pit', min: 2, weight: 3, minSize: 0.12 },
  { kind: 'stepUp', min: 3, weight: 3, minSize: 0.08 },
  { kind: 'drop', min: 4, weight: 2, minSize: 0.15 },
  { kind: 'ramp', min: 5, weight: 2, minSize: 0.17 },
  { kind: 'spike', min: 6, weight: 2, minSize: 0.04 },
];

// Feature points relative to start; uneven straight segments, sudden slope changes.
export function buildFeature(kind: FeatureKind, size: number, rng: Rng): P[] {
  switch (kind) {
    case 'rough': {
      const n = 4 + rng.int(5);
      const pts: P[] = [];
      let x = 0;
      for (let i = 0; i < n; i++) {
        x += 0.4 + 0.3 * rng.float();
        pts.push([x, i % 2 === 0 ? size : 0]);
      }
      x += 0.4 + 0.3 * rng.float();
      pts.push([x, 0]);
      return pts;
    }
    case 'climb': {
      const len = 3 + 3 * rng.float();
      const rise = len * Math.sin(size);
      return [
        [len * Math.cos(size), rise],
        [len * Math.cos(size) + rise / Math.tan(DESCENT_TOP), 0],
      ];
    }
    case 'descent': {
      const len = 4 + 4 * rng.float();
      const drop = len * Math.sin(size);
      return [
        [len * Math.cos(size), -drop],
        [len * Math.cos(size) + drop / Math.tan(CLIMB_TOP), 0],
      ];
    }
    case 'stepUp': {
      const run = size / Math.tan(STEP_UP_ANGLE);
      return [
        [run, size],
        [run + size / Math.tan(DESCENT_TOP), 0],
      ];
    }
    case 'stepDown':
      return [
        [0.2, 0],
        [0.28, -size],
        [0.28 + landingFlat(size), -size],
        [0.28 + landingFlat(size) + size / Math.tan(CLIMB_TOP), 0],
      ];
    case 'pit': {
      const wb = 1.5 + 1.5 * rng.float();
      const wIn = size / Math.tan(DESCENT_TOP);
      const wOut = size / Math.tan(CLIMB_TOP);
      return [
        [wIn, -size],
        [wIn + wb, -size],
        [wIn + wb + wOut, 0],
      ];
    }
    case 'ramp': {
      const len = 3 + 3 * rng.float();
      const rise = len * Math.sin(size);
      const flat = launchFlat(size);
      return [
        [len * Math.cos(size), rise],
        [len * Math.cos(size) + flat, rise],
        [len * Math.cos(size) + flat + rise / Math.tan(DESCENT_TOP), 0],
      ];
    }
    case 'drop':
      return [
        [0.3, 0],
        [0.38, -size],
        [0.38 + landingFlat(size), -size],
        [0.38 + landingFlat(size) + size / Math.tan(CLIMB_TOP), 0],
      ];
    case 'spike': {
      const n = 3 + rng.int(4);
      const gap = 0.5 + 0.4 * rng.float();
      const pts: P[] = [];
      let x = 0;
      for (let i = 0; i < n; i++) {
        x += SPIKE_W / 2;
        pts.push([x, size]);
        x += SPIKE_W / 2;
        pts.push([x, 0]);
        if (i < n - 1) x += gap;
      }
      return pts;
    }
  }
}

// Short rough piece joining two features; amplitude grows with difficulty.
function connector(rng: Rng, t: number): P[] {
  const a = 0.02 + 0.03 * t;
  const pairs = 1 + rng.int(2);
  const pts: P[] = [];
  let x = 0;
  for (let i = 0; i < pairs; i++) {
    x += 0.3 + 0.3 * rng.float();
    pts.push([x, a]);
    x += 0.3 + 0.3 * rng.float();
    pts.push([x, 0]);
  }
  return pts;
}

// Flat run-in end, matching physics world run-in.
const RUN_IN_END = 190;
// First feature after 20 m flat gap past run-in.
const FIRST_FEATURE = 210;

export class Track {
  readonly line: TrackLine;
  readonly features: FeatureRecord[] = [];
  private readonly rng: Rng;
  private readonly curve: { start: number; top: number; dist: number };
  private xEnd: number;
  private yEnd: number;
  private last: FeatureKind | null = null;

  constructor(seed: number, difficulty: Difficulty) {
    this.rng = rngFor(seed);
    this.curve = CURVES[difficulty];
    const pts: Vec2[] = [];
    for (let x = -10; x <= RUN_IN_END; x++) pts.push({ x, y: 0 });
    this.line = new TrackLine(pts);
    this.xEnd = RUN_IN_END;
    this.yEnd = 0;
  }

  // Difficulty at x: start to top over curve distance, then top.
  difficultyAt(x: number): number {
    const c = this.curve;
    const t = Math.min(1, Math.max(0, x) / c.dist);
    return c.start + (c.top - c.start) * t;
  }

  // Line points past x, for world to append.
  pointsAfter(x: number): Vec2[] {
    const pts = this.line.points;
    let lo = 0;
    let hi = pts.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      const p = pts[mid];
      if (p !== undefined && p.x > x) hi = mid;
      else lo = mid + 1;
    }
    return pts.slice(lo);
  }

  // Add features until line reaches at least x.
  extendTo(x: number): void {
    if (this.features.length === 0 && this.xEnd < FIRST_FEATURE) this.pointAt(FIRST_FEATURE, this.yEnd);
    let guard = 0;
    while (this.xEnd < x && guard++ < 20000) {
      const d = this.difficultyAt(this.xEnd);
      this.addFeature(d);
      const x0 = this.xEnd;
      const y0 = this.yEnd;
      const t = Math.min(1, d / D_TOP);
      for (const [dx, dy] of connector(this.rng, t)) this.pointAt(x0 + dx, y0 + dy);
    }
  }

  // Weighted pick among allowed kinds; no kind twice in a row.
  private pick(d: number): Entry {
    const allowed = TABLE.filter((e) => e.min <= d && e.kind !== this.last);
    let total = 0;
    for (const e of allowed) total += e.weight;
    let r = this.rng.int(total);
    for (const e of allowed) {
      if (r < e.weight) return e;
      r -= e.weight;
    }
    return allowed[allowed.length - 1] as Entry;
  }

  private addFeature(d: number): void {
    const entry = this.pick(d);
    const t = Math.min(1, Math.max(0, (d - entry.min) / (D_TOP - entry.min)));
    const size = entry.minSize + (TOPS[entry.kind] - entry.minSize) * t;
    const x0 = this.xEnd;
    const y0 = this.yEnd;
    for (const [dx, dy] of buildFeature(entry.kind, size, this.rng)) this.pointAt(x0 + dx, y0 + dy);
    this.features.push({ kind: entry.kind, x0, x1: this.xEnd, size });
    this.last = entry.kind;
  }

  // Absolute metres, rounded to whole millimetres, x strictly increasing.
  private pointAt(x: number, y: number): void {
    let rx = Math.round(x * 1000) / 1000;
    const ry = Math.round(y * 1000) / 1000;
    if (rx <= this.xEnd) rx = Math.round((this.xEnd + 0.001) * 1000) / 1000;
    this.line.addPoint(rx, ry);
    this.xEnd = rx;
    this.yEnd = ry;
  }
}
