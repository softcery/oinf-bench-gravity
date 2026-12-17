// Tracks layer: endless angular track from a seed. See docs/spec/tracks.yaml.

import type { LeagueValues } from './physics-inputs.ts';
import {
  GRAVITY,
  LEAGUES,
  PITCH_INERTIA,
  SAG,
  springRate,
  TOTAL_MASS,
  TRAVEL,
  TYRE_FRICTION,
  WHEEL_RADIUS,
  WHEELBASE,
} from './physics-inputs.ts';

// Track point in metres, each coordinate whole millimetres.
export interface Point {
  x: number;
  y: number;
}

export type Difficulty = 'easy' | 'medium' | 'hard';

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

function clampInt(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function lerp(lo: number, hi: number, t: number): number {
  return lo + (hi - lo) * t;
}

// --- Random numbers ---

// Mulberry32 from the seed; draws integers only.
class Rng {
  private state: number;

  constructor(seed: number) {
    this.state = seed >>> 0;
  }

  private next(): number {
    this.state = (this.state + 0x6d2b79f5) | 0;
    let t = Math.imul(this.state ^ (this.state >>> 15), 1 | this.state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  // Integer in [lo, hi], both ends in.
  int(lo: number, hi: number): number {
    return lo + Math.floor(this.next() * (hi - lo + 1));
  }

  // Index into a weight list, by weight.
  weighted(weights: number[]): number {
    let total = 0;
    for (const w of weights) total += w;
    let r = this.next() * total;
    for (let i = 0; i < weights.length; i++) {
      r -= weights[i] ?? 0;
      if (r < 0) return i;
    }
    return weights.length - 1;
  }
}

// --- Difficulty ---

interface Curve {
  start: number;
  top: number;
  toTop: number; // metres to the top level
}

// Difficulty curves. Easy stays below Medium; Hard starts above Medium and
// tops out sooner.
const CURVES: Record<Difficulty, Curve> = {
  easy: { start: 0.05, top: 0.55, toTop: 800 },
  medium: { start: 0.15, top: 0.85, toTop: 600 },
  hard: { start: 0.55, top: 1.0, toTop: 300 },
};

// Difficulty at distance x metres, start level to top level.
export function difficultyAt(difficulty: Difficulty, x: number): number {
  const curve = CURVES[difficulty];
  const t = Math.min(1, Math.max(0, x) / curve.toTop);
  return curve.start + (curve.top - curve.start) * t;
}

// --- Range tops ---

export interface RangeTops {
  climbAngle: number; // degrees
  descentAngle: number; // degrees
  pitWallAngle: number; // degrees
  stepHeight: number; // mm
  pitDepth: number; // mm
  rampHeight: number; // mm
  dropHeight: number; // mm
  spikeHeight: number; // mm
}

// Gravity levels of the game.
const GRAVITY_LEVELS = [0.5, 0.75, 1, 1.25, 1.5];

// Derivation factors keep each top below pair capability.
const USE_CLIMB = 0.75; // engine torque share left for the climb
const USE_DESCENT = 0.8; // landing speed share the suspension takes
const USE_STEP = 0.85; // wheel radius share a step may reach
const USE_WHEELIE = 0.5; // wheelie lift share a step may reach
const USE_DROP = 3; // landing absorption over the spring energy
const USE_RAMP = 0.45; // drop top share the ramp height may reach
const USE_SPIKE = 0.45; // wheel radius share a spike may reach
const PIT_WALL_RUN = 1200; // mm, wall run the pit depth grows from

// Energy one spring pair takes from a landing, over travel from sag.
function springEnergy(g: number): number {
  return springRate(g) * (TRAVEL * TRAVEL - SAG * SAG);
}

// Climb angle of one pair: engine torque against weight gravity part.
function climbAngleOf(league: LeagueValues, g: number): number {
  const drive = league.wheelTorque / WHEEL_RADIUS;
  const sinLimit = Math.min(TYRE_FRICTION, (USE_CLIMB * drive) / (TOTAL_MASS * g));
  return Math.min(Math.asin(sinLimit), Math.atan(TYRE_FRICTION));
}

// Descent angle of one pair: suspension takes speed into ground at slope foot,
// at league top speed.
function descentAngleOf(league: LeagueValues, g: number): number {
  const fall = Math.sqrt((2 * springEnergy(g)) / TOTAL_MASS);
  return Math.asin(Math.min(1, (USE_DESCENT * fall) / league.topSpeed));
}

// Fall height of one pair: suspension takes fall energy over travel from sag.
function fallHeightOf(g: number): number {
  return (USE_DROP * springEnergy(g)) / (TOTAL_MASS * g);
}

// Front wheel lift in a wheelie of one pair, to the lean-weight balance angle.
function wheelieLiftOf(league: LeagueValues, g: number): number {
  const leanTorque = league.leanAccel * PITCH_INERTIA;
  const weightMoment = TOTAL_MASS * g * (WHEELBASE / 2);
  if (leanTorque >= weightMoment) return Math.hypot(WHEELBASE, WHEEL_RADIUS) - WHEEL_RADIUS;
  const phi = Math.acos(leanTorque / weightMoment);
  return WHEELBASE * Math.sin(phi) + WHEEL_RADIUS * Math.cos(phi) - WHEEL_RADIUS;
}

// Top of each range, from the pair limiting it most. Whole degrees and mm.
export function rangeTops(): RangeTops {
  let climbAngle = Number.POSITIVE_INFINITY;
  let descentAngle = Number.POSITIVE_INFINITY;
  let stepHeight = Number.POSITIVE_INFINITY;
  let dropHeight = Number.POSITIVE_INFINITY;
  for (const league of Object.values(LEAGUES)) {
    for (const level of GRAVITY_LEVELS) {
      const g = GRAVITY * level;
      climbAngle = Math.min(climbAngle, climbAngleOf(league, g));
      descentAngle = Math.min(descentAngle, descentAngleOf(league, g));
      stepHeight = Math.min(stepHeight, USE_STEP * WHEEL_RADIUS, USE_WHEELIE * wheelieLiftOf(league, g));
      dropHeight = Math.min(dropHeight, fallHeightOf(g));
    }
  }
  const rad2deg = 180 / Math.PI;
  const wallAngle = Math.min(climbAngle, descentAngle);
  return {
    climbAngle: Math.floor(climbAngle * rad2deg),
    descentAngle: Math.floor(descentAngle * rad2deg),
    pitWallAngle: Math.floor(wallAngle * rad2deg),
    stepHeight: Math.floor(stepHeight * 1000),
    pitDepth: Math.floor(PIT_WALL_RUN * Math.tan(wallAngle)),
    rampHeight: Math.floor(USE_RAMP * dropHeight * 1000),
    dropHeight: Math.floor(dropHeight * 1000),
    spikeHeight: Math.floor(USE_SPIKE * WHEEL_RADIUS * 1000),
  };
}

// --- Feature table ---

interface TableEntry {
  minDifficulty: number;
  weight: number;
}

// Feature table: minimum difficulty, weight and growing ranges per kind.
const TABLE: Record<FeatureKind, TableEntry> = {
  rough: { minDifficulty: 0.0, weight: 5 },
  climb: { minDifficulty: 0.05, weight: 3 },
  descent: { minDifficulty: 0.05, weight: 3 },
  stepUp: { minDifficulty: 0.12, weight: 3 },
  stepDown: { minDifficulty: 0.12, weight: 3 },
  pit: { minDifficulty: 0.3, weight: 2 },
  ramp: { minDifficulty: 0.2, weight: 2 },
  drop: { minDifficulty: 0.4, weight: 2 },
  spike: { minDifficulty: 0.6, weight: 2 },
};

// --- Feature shapes ---
// Straight segments, uneven length, sudden slope changes. x strictly increases.

interface Seg {
  dx: number;
  dy: number;
}

type Emit = (dx: number, dy: number) => void;

function roughShape(emit: Emit, segs: Seg[], tail: number): void {
  for (const s of segs) emit(s.dx, s.dy);
  emit(tail, 0);
}

function climbShape(emit: Emit, run: number, rise: number, top: number): void {
  emit(run, rise);
  emit(top, 0);
}

function descentShape(emit: Emit, run: number, drop: number, bottom: number): void {
  emit(run, -drop);
  emit(bottom, 0);
}

function stepUpShape(emit: Emit, face: number, height: number, top: number): void {
  emit(face, height);
  emit(top, 0);
}

function stepDownShape(emit: Emit, face: number, height: number, bottom: number): void {
  emit(face, -height);
  emit(bottom, 0);
}

function pitShape(emit: Emit, wall: number, depth: number, bottom: number, tail: number): void {
  emit(wall, -depth);
  emit(bottom, 0);
  emit(wall, depth);
  emit(tail, 0);
}

function rampShape(emit: Emit, run: number, height: number, face: number, drop: number, landing: number): void {
  emit(run, height);
  emit(face, -(height + drop));
  emit(landing, 0);
}

function dropShape(emit: Emit, face: number, height: number, bottom: number): void {
  emit(face, -height);
  emit(bottom, 0);
}

function spikeShape(emit: Emit, segs: Seg[], tail: number): void {
  for (const s of segs) emit(s.dx, s.dy);
  emit(tail, 0);
}

function riseOf(run: number, angleDeg: number): number {
  return Math.round(run * Math.tan((angleDeg * Math.PI) / 180));
}

function runOf(height: number, angleDeg: number): number {
  return Math.round(height / Math.tan((angleDeg * Math.PI) / 180));
}

// --- Generator ---

const RUN_IN_M = 30; // flat run-in before the first feature
const AHEAD_M = 60; // features reach this far ahead of the asked x
const RUN_IN_STEP_MM = 2000;

export class TrackGenerator {
  private readonly rng: Rng;
  private readonly difficulty: Difficulty;
  private readonly tops: RangeTops;
  private readonly xs: number[] = []; // whole millimetres, strictly increasing
  private readonly ys: number[] = [];
  private lastKind: FeatureKind | null = null;
  private featureCount = 0;

  constructor(seed: number, difficulty: Difficulty) {
    this.rng = new Rng(seed);
    this.difficulty = difficulty;
    this.tops = rangeTops();
    this.addRunIn();
  }

  // Add features until line covers past x plus look-ahead.
  ensureAhead(x: number): void {
    const limit = (x + AHEAD_M) * 1000;
    while (this.lastXmm() < limit) this.addFeature();
  }

  // Track line in metres, each point whole millimetres.
  points(): Point[] {
    const pts: Point[] = [];
    for (let i = 0; i < this.xs.length; i++) {
      pts.push({ x: (this.xs[i] ?? 0) / 1000, y: (this.ys[i] ?? 0) / 1000 });
    }
    return pts;
  }

  private lastXmm(): number {
    return this.xs[this.xs.length - 1] ?? 0;
  }

  private lastYmm(): number {
    return this.ys[this.ys.length - 1] ?? 0;
  }

  private addRunIn(): void {
    const end = RUN_IN_M * 1000;
    for (let x = 0; x <= end; x += RUN_IN_STEP_MM) this.push(x, 0);
  }

  private push(xmm: number, ymm: number): void {
    if (this.xs.length > 0 && xmm <= this.lastXmm()) throw new Error('track x must strictly increase');
    this.xs.push(xmm);
    this.ys.push(ymm);
  }

  private move(dx: number, dy: number): void {
    this.push(this.lastXmm() + dx, this.lastYmm() + dy);
  }

  private addFeature(): void {
    // Short rough piece joins two features.
    if (this.featureCount > 0) this.addJoiner();
    const d = difficultyAt(this.difficulty, this.lastXmm() / 1000);
    const kind = this.pickKind(d);
    this.featureCount++;
    const emit: Emit = (dx, dy) => this.move(dx, dy);
    this.build(kind, d, emit);
    this.lastKind = kind;
  }

  // Weighted pick among kinds allowed at difficulty. Never one kind twice in
  // row.
  private pickKind(difficulty: number): FeatureKind {
    const allowed = FEATURE_KINDS.filter((k) => TABLE[k].minDifficulty <= difficulty);
    const fresh = allowed.filter((k) => k !== this.lastKind);
    const pool = fresh.length > 0 ? fresh : allowed;
    const weights = pool.map((k) => TABLE[k].weight);
    return pool[this.rng.weighted(weights)] ?? 'rough';
  }

  // Short rough piece: few short segments in small band.
  private addJoiner(): void {
    const n = this.rng.int(3, 5);
    for (let i = 0; i < n; i++) {
      this.move(this.rng.int(80, 160), this.rng.int(-15, 15));
    }
    this.move(this.rng.int(150, 300), 0);
  }

  // Feature of one kind from current point, parameters inside growing ranges.
  private build(kind: FeatureKind, d: number, emit: Emit): void {
    const tops = this.tops;
    switch (kind) {
      case 'rough': {
        const amp = this.rng.int(Math.round(lerp(25, 50, d)), Math.round(lerp(60, 90, d)));
        const count = this.rng.int(8, 8 + Math.round(12 * d));
        const segs: Seg[] = [];
        let cur = 0;
        for (let i = 0; i < count; i++) {
          const want = cur + this.rng.int(-amp, amp);
          const next = clampInt(want, -amp, amp);
          segs.push({ dx: this.rng.int(60, 160), dy: next - cur });
          cur = next;
        }
        roughShape(emit, segs, this.rng.int(200, 400));
        break;
      }
      case 'climb': {
        const hi = Math.max(3, Math.floor(tops.climbAngle * (0.45 + 0.5 * d)));
        const angle = this.rng.int(Math.max(3, Math.floor(hi / 2)), hi);
        const run = this.rng.int(Math.round(lerp(600, 900, d)), Math.round(lerp(1400, 2200, d)));
        climbShape(emit, run, riseOf(run, angle), this.rng.int(300, 700));
        break;
      }
      case 'descent': {
        const hi = Math.max(3, Math.floor(tops.descentAngle * (0.45 + 0.5 * d)));
        const angle = this.rng.int(Math.max(3, Math.floor(hi / 2)), hi);
        const run = this.rng.int(Math.round(lerp(600, 900, d)), Math.round(lerp(1400, 2000, d)));
        descentShape(emit, run, riseOf(run, angle), this.rng.int(300, 700));
        break;
      }
      case 'stepUp': {
        const height = this.rng.int(
          Math.max(50, Math.round(lerp(60, 100, d))),
          Math.max(60, Math.floor(tops.stepHeight * (0.6 + 0.35 * d))),
        );
        // Face stays within climb top: wheel rolls up it, top transition gentle at every league speed.
        const runMin = Math.max(40, runOf(height, tops.climbAngle));
        stepUpShape(emit, this.rng.int(runMin, Math.round(runMin * 1.5)), height, this.rng.int(400, 900));
        break;
      }
      case 'stepDown': {
        const height = this.rng.int(
          Math.max(50, Math.round(lerp(60, 100, d))),
          Math.max(60, Math.floor(tops.stepHeight * (0.6 + 0.35 * d))),
        );
        const runMin = Math.max(40, runOf(height, tops.climbAngle));
        stepDownShape(emit, this.rng.int(runMin, Math.round(runMin * 1.5)), height, this.rng.int(400, 900));
        break;
      }
      case 'pit': {
        const angleHi = Math.max(3, Math.floor(tops.pitWallAngle * (0.6 + 0.4 * d)));
        const angle = this.rng.int(Math.max(3, Math.floor(angleHi / 2)), angleHi);
        const depthHi = Math.max(60, Math.floor(tops.pitDepth * (0.7 + 0.3 * d)));
        const depth = this.rng.int(Math.max(50, Math.round(depthHi * 0.5)), depthHi);
        const wall = Math.max(60, runOf(depth, angle));
        pitShape(emit, wall, depth, this.rng.int(300, 600), this.rng.int(200, 400));
        break;
      }
      case 'ramp': {
        const angleHi = Math.max(4, Math.floor(tops.climbAngle * (0.5 + 0.45 * d)));
        const angle = this.rng.int(Math.max(3, Math.floor(angleHi / 2)), angleHi);
        const heightHi = Math.max(80, Math.floor(tops.rampHeight * (0.5 + 0.5 * d)));
        const height = this.rng.int(Math.max(60, Math.round(heightHi * 0.55)), heightHi);
        const drop = this.rng.int(Math.round(height * 0.5), height);
        const run = Math.max(100, runOf(height, angle));
        rampShape(emit, run, height, this.rng.int(40, 70), drop, this.rng.int(7500, 9000));
        break;
      }
      case 'drop': {
        const heightHi = Math.max(150, Math.floor(tops.dropHeight * (0.55 + 0.45 * d)));
        const height = this.rng.int(Math.max(120, Math.round(heightHi * 0.6)), heightHi);
        dropShape(emit, this.rng.int(40, 70), height, this.rng.int(4500, 6000));
        break;
      }
      case 'spike': {
        const heightHi = Math.max(60, Math.floor(tops.spikeHeight * (0.6 + 0.4 * d)));
        const height = this.rng.int(Math.max(50, Math.round(heightHi * 0.6)), heightHi);
        const gap = this.rng.int(Math.round(lerp(420, 260, d)), Math.round(lerp(520, 380, d)));
        const count = this.rng.int(3, 4 + Math.round(4 * d));
        const base = this.rng.int(40, 60);
        const segs: Seg[] = [];
        for (let i = 0; i < count; i++) {
          segs.push({ dx: Math.round(base / 2), dy: height });
          segs.push({ dx: Math.round(base / 2), dy: -height });
          if (i < count - 1) segs.push({ dx: gap - base, dy: 0 });
        }
        spikeShape(emit, segs, this.rng.int(300, 600));
        break;
      }
    }
  }
}

// Largest feature of one kind, from (0, 0), metres. Checks ride it alone.
export function maxFeature(kind: FeatureKind): Point[] {
  const tops = rangeTops();
  const pts: Point[] = [];
  let x = 0;
  let y = 0;
  const emit: Emit = (dx, dy) => {
    x += dx;
    y += dy;
    pts.push({ x: x / 1000, y: y / 1000 });
  };
  switch (kind) {
    case 'rough': {
      // Most segments, widest band, shortest segments, each rise at band edge.
      const segs: Seg[] = [];
      let cur = 0;
      for (let i = 0; i < 20; i++) {
        const want = cur + (i % 2 === 0 ? 90 : -90);
        const next = clampInt(want, -90, 90);
        segs.push({ dx: 60, dy: next - cur });
        cur = next;
      }
      roughShape(emit, segs, 200);
      break;
    }
    case 'climb': {
      const angle = Math.max(3, Math.floor(tops.climbAngle * 0.95));
      climbShape(emit, 2200, riseOf(2200, angle), 300);
      break;
    }
    case 'descent': {
      const angle = Math.max(3, Math.floor(tops.descentAngle * 0.95));
      descentShape(emit, 2000, riseOf(2000, angle), 300);
      break;
    }
    case 'stepUp': {
      // Steepest legal face: the climb top angle.
      const height = Math.max(60, Math.floor(tops.stepHeight * 0.95));
      stepUpShape(emit, Math.max(40, runOf(height, tops.climbAngle)), height, 400);
      break;
    }
    case 'stepDown': {
      const height = Math.max(60, Math.floor(tops.stepHeight * 0.95));
      stepDownShape(emit, Math.max(40, runOf(height, tops.climbAngle)), height, 400);
      break;
    }
    case 'pit': {
      const angle = Math.max(3, tops.pitWallAngle);
      const depth = Math.max(60, tops.pitDepth);
      pitShape(emit, Math.max(60, runOf(depth, angle)), depth, 300, 200);
      break;
    }
    case 'ramp': {
      const angle = Math.max(4, Math.floor(tops.climbAngle * 0.95));
      const height = Math.max(80, tops.rampHeight);
      rampShape(emit, Math.max(100, runOf(height, angle)), height, 40, height, 7500);
      break;
    }
    case 'drop':
      dropShape(emit, 40, Math.max(150, tops.dropHeight), 4500);
      break;
    case 'spike': {
      // Tightest row generator can draw: widest base, shortest gap, most spikes.
      const height = Math.max(60, tops.spikeHeight);
      const segs: Seg[] = [];
      for (let i = 0; i < 8; i++) {
        segs.push({ dx: 30, dy: height });
        segs.push({ dx: 30, dy: -height });
        if (i < 7) segs.push({ dx: 200, dy: 0 });
      }
      spikeShape(emit, segs, 300);
      break;
    }
  }
  return pts;
}
