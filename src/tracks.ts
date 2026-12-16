// Tracks layer. One endless angular track from a seed and a difficulty number.
// A random walk of straight segments in the style of Gravity Defied: flat runs,
// slopes, spikes, pits, steps, rough patches, ramps. The terrain level wanders.
import { BIKE, GRAVITY, LEAGUES } from './inputs.ts';
import { runIn, TrackLine, type Vec2 } from './physics.ts';

export type ChunkKind = 'flat' | 'slope' | 'spike' | 'pit' | 'stepUp' | 'stepDown' | 'rough' | 'ramp';

export interface ChunkRecord {
  kind: ChunkKind;
  x0: number;
  x1: number;
  size: number;
}

type P = [number, number]; // relative point from the chunk start, metres

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return (t ^ (t >>> 14)) >>> 0;
  };
}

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

// The weakest league and the strongest gravity limit each range.
const M = BIKE.dryMass + BIKE.riderMass;
const R = BIKE.wheelRadius;
const G_HI = GRAVITY * 1.5;
const G_LO = GRAVITY * 0.5;
const V_WEAK = LEAGUES['100cc'].topSpeed;
const V_STRONG = LEAGUES['325cc'].topSpeed;
// Wheel force of the weakest league as an acceleration of the whole bike.
const A_ENG = LEAGUES['100cc'].torque / (R * M);
const DEG = Math.PI / 180;

// Max face length the weakest bike sprints up from a flat approach at top
// speed, strongest gravity. Along-face entry speed is top speed times cosine.
function faceLenBudget(theta: number): number {
  const dec = G_HI * Math.sin(theta) - A_ENG;
  if (dec <= 0.2) return 100;
  return (0.7 * (V_WEAK * Math.cos(theta)) ** 2) / (2 * dec);
}

// Max face height the weakest bike sprints up at top speed, strongest gravity.
// The along-face entry speed must cover the face. Engine-held: unbounded.
function faceBudget(theta: number): number {
  const dec = G_HI * Math.sin(theta) - A_ENG;
  if (dec <= 0.2) return 100;
  const v = 0.95 * V_WEAK * Math.cos(theta);
  return (v * v * Math.sin(theta)) / (2 * dec);
}

// Range tops at difficulty one, each passable alone by the weakest bike at
// top speed under the strongest gravity, with margin.
const SLOPE_MIN_ANGLE = 8 * DEG;
const SLOPE_MAX_RISE = 3.5;
const SPIKE_MIN_HEIGHT = 0.25;
const SPIKE_MAX_HEIGHT = 0.9;
const SPIKE_MIN_FACE = 45 * DEG;
const SPIKE_MAX_FACE = 65 * DEG;
const PIT_MIN_DEPTH = 0.4;
const PIT_MAX_DEPTH = 1.5;
const PIT_EXIT = 35 * DEG; // climbable out of the pit at riding speed
const STEP_UP_MIN = 0.25;
const STEP_UP_MAX = 0.64;
const STEP_UP_MIN_FACE = 45 * DEG;
const STEP_UP_MAX_FACE = 50 * DEG;
const STEP_DOWN_MIN = 0.4;
const STEP_DOWN_MAX = 2.0;
const ROUGH_MIN_AMP = 0.05;
const ROUGH_MAX_AMP = 0.18;
const RAMP_MIN_ANGLE = 30 * DEG;
const RAMP_MAX_ANGLE = 45 * DEG;

// Run of a near-vertical face, m.
const WALL_RUN = 0.15;

// Landing flat past a drop: strongest bike at top speed, weakest gravity.
function landingFlat(h: number): number {
  return V_STRONG * Math.sqrt((2 * h) / G_LO) + 1.5;
}

// Platform flat past a ramp lip: strongest bike launches off at the lip angle.
function platformFlat(theta: number): number {
  return (V_STRONG * V_STRONG * Math.sin(2 * theta)) / G_LO + 1.5;
}

// Size of a kind at difficulty t, with a random draw.
function sizeAt(t: number, min: number, max: number, rng: Rng): number {
  return min + (max - min) * t * (0.6 + 0.4 * rng.float());
}

// Slope points up; the generator flips them down.
function slopeChunk(t: number, rng: Rng, dir: 1 | -1, rise: number): P[] {
  const thetaMax = (25 + 15 * t) * DEG; // 25 deg at zero, 40 deg at one
  const theta = SLOPE_MIN_ANGLE + (thetaMax - SLOPE_MIN_ANGLE) * rng.float();
  const len = Math.min(1.5 + 3.5 * rng.float(), rise / Math.sin(theta), faceLenBudget(theta));
  return [[len * Math.cos(theta), dir * len * Math.sin(theta)]];
}

// Chunk shapes, points relative to the chunk start. Max caps the size.
export function buildChunk(kind: ChunkKind, t: number, rng: Rng, dir?: 1 | -1, max = Infinity): P[] {
  switch (kind) {
    case 'flat': {
      const len = 1.2 + 5.5 * rng.float() * rng.float() * (1.1 - 0.4 * t);
      return [[len, 0]];
    }
    case 'slope': {
      const rise = Math.min(sizeAt(t, 0.8, SLOPE_MAX_RISE, rng), max);
      return slopeChunk(t, rng, dir ?? 1, rise);
    }
    case 'spike': {
      const f1 = SPIKE_MIN_FACE + (SPIKE_MAX_FACE - SPIKE_MIN_FACE) * rng.float();
      const f2 = SPIKE_MIN_FACE + (SPIKE_MAX_FACE - SPIKE_MIN_FACE) * rng.float();
      const top = 0.2 + 0.3 * rng.float();
      const budget = Math.min(faceBudget(f1), faceBudget(f2)) * 0.9;
      const h = Math.min(sizeAt(t, SPIKE_MIN_HEIGHT, SPIKE_MAX_HEIGHT, rng), budget);
      const r1 = h / Math.tan(f1);
      const r2 = h / Math.tan(f2);
      return [
        [r1, h],
        [r1 + top, h],
        [r1 + top + r2, 0],
      ];
    }
    case 'pit': {
      const d = sizeAt(t, PIT_MIN_DEPTH, PIT_MAX_DEPTH, rng);
      // Falling face at most 45 degrees, a floor to slow before the climb out.
      const fall = Math.max(d, 0.25 + 0.5 * rng.float());
      const floor = 1.2 + 1.5 * d;
      const exit = d / Math.tan(PIT_EXIT);
      return [
        [fall, -d],
        [fall + floor, -d],
        [fall + floor + exit, 0],
      ];
    }
    case 'stepUp': {
      const face = STEP_UP_MIN_FACE + (STEP_UP_MAX_FACE - STEP_UP_MIN_FACE) * rng.float();
      const top = 0.6 + 0.9 * rng.float();
      const budget = faceBudget(face) * 0.9;
      const h = Math.min(sizeAt(t, STEP_UP_MIN, STEP_UP_MAX, rng), budget, max);
      const run = h / Math.tan(face);
      return [
        [run, h],
        [run + top, h],
      ];
    }
    case 'stepDown': {
      const h = Math.min(sizeAt(t, STEP_DOWN_MIN, STEP_DOWN_MAX, rng), max);
      return [[WALL_RUN, -h]];
    }
    case 'rough': {
      const amp = sizeAt(t, ROUGH_MIN_AMP, ROUGH_MAX_AMP, rng);
      const wl = 1.0 + 0.7 * rng.float();
      const n = 3 + rng.int(3);
      const pts: P[] = [];
      let x = 0;
      for (let i = 0; i < n; i++) {
        x += wl / 2;
        pts.push([x, amp]);
        x += wl / 2;
        pts.push([x, 0]);
      }
      return pts;
    }
    case 'ramp': {
      const theta = RAMP_MIN_ANGLE + (RAMP_MAX_ANGLE - RAMP_MIN_ANGLE) * t * rng.float();
      // A fraction of the sprint budget at this angle, capped by the band.
      const len = Math.min(faceLenBudget(theta) * (0.5 + 0.5 * rng.float()), max / Math.sin(theta));
      return [[len * Math.cos(theta), len * Math.sin(theta)]];
    }
  }
}

const RUNIN_END = 30; // x where the run-in ends, from the physics
const START_CALM = 40; // no bold features this far past the run-in
// Max net rise between recoveries; flats recover a third of a metre per metre.
const MAX_DEFICIT = 2.5;
// Level band around the start level, m.
const band = (t: number) => 3 + 4 * t;

// Chunk weights at difficulty t.
function weights(t: number): Record<ChunkKind, number> {
  return {
    flat: 0.32 - 0.08 * t,
    slope: 0.4 - 0.1 * t,
    rough: 0.06 + 0.04 * t,
    spike: 0.02 + 0.07 * t,
    pit: 0.02 + 0.06 * t,
    stepUp: 0.03 + 0.05 * t,
    stepDown: 0.03 + 0.06 * t,
    ramp: 0.09 * t,
  };
}

export class Track {
  readonly line: TrackLine;
  readonly chunks: ChunkRecord[] = [];
  private readonly rng: Rng;
  private readonly t: number;
  private xEnd: number;
  private yEnd: number;
  private last: ChunkKind | null = null;
  private flatRun = 0;
  private slopeRun = 0;
  private lastSlopeDir: 0 | 1 | -1 = 0;
  private deficit = 0; // net rise the bike must absorb, m; flats and descents recover it
  private pending: { kind: ChunkKind; chunk: P[] } | null = null;

  constructor(seed: number, difficulty: number) {
    this.rng = rngFor(seed);
    this.t = Math.min(1, Math.max(0, difficulty));
    const pts = runIn();
    this.line = new TrackLine(pts);
    const last = pts[pts.length - 1] as Vec2;
    this.xEnd = last.x;
    this.yEnd = last.y;
  }

  // Difficulty, zero to one.
  get difficulty(): number {
    return this.t;
  }

  // Line points past x, for the shell to copy on.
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

  // Add chunks until the line reaches at least x.
  extendTo(x: number): void {
    let guard = 0;
    while (this.xEnd < x && guard++ < 50000) this.addChunk();
  }

  // Add one chunk, or the pending landing flat.
  private addChunk(): void {
    if (this.pending !== null) {
      const p = this.pending;
      this.pending = null;
      this.emit(p.kind, p.chunk);
      return;
    }
    let kind = this.pick();
    const b = band(this.t);
    // The level-changing chunks stay inside the band, a rise within the deficit.
    let dir: 1 | -1 | undefined;
    let cap = Infinity;
    if (kind === 'slope') {
      dir = this.slopeDir();
      cap = dir === 1 ? Math.min(MAX_DEFICIT - this.deficit, b - this.yEnd) : this.yEnd + b;
    } else if (kind === 'stepDown') {
      cap = this.yEnd + b;
    } else if (kind === 'stepUp' || kind === 'ramp') {
      cap = b - this.yEnd;
    }
    let chunk = buildChunk(kind, this.t, this.rng, dir, cap);
    // A slope with no rise left builds a flat instead.
    if (kind === 'slope' && Math.abs((chunk[chunk.length - 1] as P)[1]) < 0.5) {
      kind = 'flat';
      chunk = buildChunk(kind, this.t, this.rng);
    }
    this.emit(kind, chunk);
    // Drops and ramps land on the next flat; bold features need a settling flat.
    if (kind === 'stepDown' || kind === 'ramp') {
      const last = chunk[chunk.length - 1] as P;
      const len = kind === 'stepDown' ? landingFlat(-last[1]) : platformFlat(Math.atan2(last[1], last[0]));
      this.pending = { kind: 'flat', chunk: [[len, 0]] };
    } else if (kind === 'spike' || kind === 'pit' || kind === 'stepUp') {
      const len = 5 + 2 * this.rng.float();
      this.pending = { kind: 'flat', chunk: [[len, 0]] };
    }
  }

  // Weighted pick among the kinds the placement rules allow.
  private pick(): ChunkKind {
    const w = weights(this.t);
    const level = this.yEnd;
    const b = band(this.t);
    const gate = this.xEnd < RUNIN_END + START_CALM;
    const list = (Object.keys(w) as ChunkKind[]).filter((k) => {
      if (w[k] <= 0) return false;
      // No bold feature early, past the run-in.
      if (gate && k !== 'flat' && k !== 'slope' && k !== 'rough') return false;
      // No kind twice in a row, flats and slopes excepted to three.
      if (this.last === k) {
        if (k === 'flat') return this.flatRun < 3;
        if (k === 'slope') return this.slopeRun < 3;
        return false;
      }
      // A bold feature needs a flat run-in, so the bike arrives with speed.
      if (k !== 'flat' && k !== 'slope' && k !== 'rough' && this.last !== 'flat') return false;
      // Level band: no raise at the top, no lower at the bottom, and a
      // feature keeps its whole body inside the band.
      if ((k === 'stepUp' || k === 'ramp') && level >= b * 0.75) return false;
      if (k === 'stepDown' && level <= -b * 0.75) return false;
      if (k === 'spike' && b - level < SPIKE_MAX_HEIGHT) return false;
      if (k === 'pit' && level + b < PIT_MAX_DEPTH) return false;
      if (k === 'rough' && b - level < ROUGH_MAX_AMP) return false;
      return true;
    });
    let total = 0;
    for (const k of list) total += w[k] ?? 0;
    let r = this.rng.float() * total;
    for (const k of list) {
      r -= w[k] ?? 0;
      if (r < 0) return k;
    }
    return list[list.length - 1] ?? 'flat';
  }

  // Direction of the next slope: back toward start level at the band edge,
  // half the time the continued run otherwise.
  private slopeDir(): 1 | -1 {
    if (Math.abs(this.yEnd) >= band(this.t) * 0.75) return this.yEnd > 0 ? -1 : 1;
    if (this.lastSlopeDir !== 0 && this.rng.float() < 0.5) return this.lastSlopeDir;
    return this.rng.float() < 0.5 ? -1 : 1;
  }

  // Append a chunk at the line end, rounded and logged.
  private emit(kind: ChunkKind, chunk: P[]): void {
    const prev = this.last;
    const x0 = this.xEnd;
    const y0 = this.yEnd;
    for (const [dx, dy] of chunk) this.pointAt(x0 + dx, y0 + dy);
    const end = chunk[chunk.length - 1] as P;
    let size = 0;
    for (const [, dy] of chunk) size = Math.max(size, Math.abs(dy));
    this.chunks.push({ kind, x0, x1: this.xEnd, size: kind === 'flat' ? this.xEnd - x0 : size });
    if (kind === 'slope') {
      const dir = (end[1] > 0 ? 1 : -1) as 1 | -1;
      const rise = Math.abs(end[1]);
      this.slopeRun = prev === 'slope' && this.lastSlopeDir === dir ? this.slopeRun + 1 : 1;
      this.deficit = dir === 1 ? this.deficit + rise : Math.max(0, this.deficit - rise);
      this.lastSlopeDir = dir;
    } else {
      this.lastSlopeDir = 0;
      this.slopeRun = 0;
      if (kind === 'flat') this.deficit = Math.max(0, this.deficit - 0.3 * (this.xEnd - x0));
      else if (kind === 'stepUp' || kind === 'ramp') this.deficit += Math.abs(end[1]);
      else if (kind === 'stepDown') this.deficit = Math.max(0, this.deficit - Math.abs(end[1]));
    }
    this.last = kind;
    this.flatRun = kind === 'flat' ? (prev === 'flat' ? this.flatRun + 1 : 1) : 0;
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
