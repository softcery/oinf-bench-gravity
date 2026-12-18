// Endless angular track from one seed, the difficulty setting and the physical inputs.
// Points are whole millimetres, so one seed gives one point list on every engine.

import { BIKE, LEAGUES, type League } from './inputs.ts';

export interface Point {
  x: number;
  y: number;
}

export const DIFFICULTIES = ['easy', 'medium', 'hard'] as const;
export type Difficulty = (typeof DIFFICULTIES)[number];

export const FEATURE_KINDS = [
  'rough',
  'climb',
  'descent',
  'stepUp',
  'stepDown',
  'pit',
  'ramp',
  'drop',
  'spikes',
] as const;
export type FeatureKind = (typeof FEATURE_KINDS)[number];

export const RUN_IN_FROM = -30; // m, flat line start before the spawn
export const RUN_IN_TO = 15; // m, features start here

// Level rises from start to top across the rise distance.
// Easy stays below Medium; Hard starts above Medium and tops sooner.
const CURVES: Record<Difficulty, { start: number; top: number; rise: number }> = {
  easy: { start: 0.0, top: 0.5, rise: 800 },
  medium: { start: 0.15, top: 0.8, rise: 600 },
  hard: { start: 0.4, top: 1.0, rise: 300 },
};

const GRAVITY_LEVELS = [0.5, 0.75, 1, 1.25, 1.5];
const STEP_RUN = 2600; // mm, longest step riser
const TABLE_MIN = 400; // mm, shortest table under launch lip
const DOWN_TAN = 3; // near-vertical step-down, drop and ramp face; tan 3

interface Tops {
  slope: number; // rad, steepest climb on the line
  roughSlope: number; // rad
  stepUp: number; // m
  pit: number; // m
  rampRise: number; // m
  drop: number; // m
  floorMin: number; // m, floor under launch lip
  spike: number; // m
}

// Tops for one league and gravity pair; the climb needs weight(sin + crr cos) under traction.
function pairTops(league: League, gravityLevel: number): Omit<Tops, 'floorMin'> {
  const g = BIKE.gravity * gravityLevel;
  const weight = (BIKE.frameMass + BIKE.frontWheelMass + BIKE.rearWheelMass) * g;
  const traction = Math.min(league.wheelTorque / BIKE.wheelRadius, BIKE.frictionCoefficient * weight);
  const crr = BIKE.rollingResistanceCoefficient;
  const ratio = traction / weight;
  const climb = Math.asin(Math.min(1, ratio / Math.hypot(1, crr))) - Math.atan(crr);
  const grip = Math.atan(BIKE.frictionCoefficient - crr);
  const slope = Math.max(0, Math.min(climb, grip));
  const v = league.topSpeed;
  const drop = (0.6 * v) ** 2 / (2 * g); // fall that buys 0.6 of forward speed at landing
  return {
    slope,
    roughSlope: 0.6 * slope,
    stepUp: 2.4 * Math.tan(slope),
    pit: Math.min(1.6 * drop, 5 * Math.tan(slope)),
    rampRise: 1.6 * Math.tan(slope),
    drop,
    // Tip height fits the unused travel at the heaviest gravity, so no needle hits the bump stop.
    spike: BIKE.suspensionTravel - BIKE.staticSag * Math.max(...GRAVITY_LEVELS),
  };
}

// Longest flight off a launch lip: the pair with most speed and least gravity carries farthest.
function popReach(league: League, gravityLevel: number, rise: number, depth: number, slope: number): number {
  const g = BIKE.gravity * gravityLevel;
  const vy = league.topSpeed * Math.sin(slope);
  const vx = league.topSpeed * Math.cos(slope);
  return (vx * (vy + Math.sqrt(vy * vy + 2 * g * (rise + depth)))) / g;
}

// Each top comes from the pair that limits it most, over every league and gravity.
function deriveTops(): Tops {
  let t: Omit<Tops, 'floorMin'> | undefined;
  for (const league of Object.values(LEAGUES)) {
    for (const gl of GRAVITY_LEVELS) {
      const p = pairTops(league, gl);
      t = t
        ? {
            slope: Math.min(t.slope, p.slope),
            roughSlope: Math.min(t.roughSlope, p.roughSlope),
            stepUp: Math.min(t.stepUp, p.stepUp),
            pit: Math.min(t.pit, p.pit),
            rampRise: Math.min(t.rampRise, p.rampRise),
            drop: Math.min(t.drop, p.drop),
            spike: Math.min(t.spike, p.spike),
          }
        : p;
    }
  }
  if (!t) throw new Error('no leagues');
  let floorMin = 0;
  for (const league of Object.values(LEAGUES)) {
    for (const gl of GRAVITY_LEVELS) {
      floorMin = Math.max(floorMin, popReach(league, gl, t.rampRise, t.drop, t.slope));
    }
  }
  return { ...t, floorMin: 1.2 * floorMin + 1 };
}

const TRACK_TOPS: Tops = deriveTops();

// Mulberry32 from one seed; 32-bit whole outputs only.
class Rand {
  private state: number;
  constructor(seed: number) {
    this.state = seed >>> 0;
  }
  uint32(): number {
    this.state = (this.state + 0x6d2b79f5) | 0;
    let t = Math.imul(this.state ^ (this.state >>> 15), 1 | this.state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return (t ^ (t >>> 14)) >>> 0;
  }
  int(n: number): number {
    return this.uint32() % n;
  }
  mm(lo: number, hi: number): number {
    return lo + this.int(hi - lo + 1);
  }
  grow(lo: number, hi: number, level: number): number {
    const span = Math.max(0, Math.round((hi - lo) * level));
    return lo + this.int(span + 1);
  }
}

interface Cursor {
  x: number; // mm
  y: number; // mm
  pts: Point[];
}

function push(c: Cursor, dxMm: number, dyMm: number): void {
  c.x += dxMm;
  c.y += dyMm;
  c.pts.push({ x: c.x / 1000, y: c.y / 1000 });
}

// Line starts at the cursor; later points come from pushes.
function anchor(c: Cursor): void {
  c.pts.push({ x: c.x / 1000, y: c.y / 1000 });
}

function tan(mrad: number): number {
  return Math.tan(mrad / 1000);
}

// Grown samples run from lo up to their level-scaled top; fixed samples ride a level-free
// range. Top mode takes range tops and the worst fixed endpoints.
interface Built {
  level: number;
  rand: Rand;
  t: Tops;
  top: boolean;
}

function grown(b: Built, lo: number, hi: number): number {
  return b.top ? hi : b.rand.grow(lo, hi, b.level);
}

function fixed(b: Built, lo: number, hi: number, worst: number): number {
  return b.top ? worst : b.rand.mm(lo, hi);
}

// Bumps on alternating slopes, so the piece closes back on its own level.
function bumps(c: Cursor, b: Built, count: number, slopeHi: number): void {
  let up = b.rand.uint32() & 1 ? 1 : -1;
  for (let i = 0; i < count; i += 1) {
    const half = fixed(b, 250, 650, 250);
    push(c, half, Math.round(half * tan(grown(b, 40, slopeHi))) * up);
    up = -up;
  }
}

const BUILD: Record<FeatureKind, (c: Cursor, b: Built) => void> = {
  rough(c, b) {
    bumps(c, b, 2 * (2 + grown(b, 0, 3)), Math.round(b.t.roughSlope * 1000));
  },
  climb(c, b) {
    const run = grown(b, 4000, 18000);
    push(c, run, Math.round(run * tan(grown(b, 80, Math.round(b.t.slope * 1000)))));
  },
  descent(c, b) {
    const run = grown(b, 4000, 18000);
    push(c, run, -Math.round(run * tan(grown(b, 80, Math.round(b.t.slope * 1000)))));
  },
  stepUp(c, b) {
    const s = grown(b, 80, Math.round(b.t.slope * 1000));
    const h = Math.min(grown(b, 120, Math.round(b.t.stepUp * 1000)), Math.round(STEP_RUN * tan(s)));
    push(c, Math.max(1000, Math.ceil(h / tan(s))), h);
    push(c, fixed(b, 800, 2200, 800), 0);
  },
  stepDown(c, b) {
    const h = grown(b, 120, Math.round(Math.min(b.t.drop, b.t.stepUp * 1.2) * 1000));
    push(c, Math.round(h / DOWN_TAN), -h);
    push(c, fixed(b, 900, 2400, 900), 0);
  },
  pit(c, b) {
    const depth = grown(b, 250, Math.round(b.t.pit * 1000));
    const slopeHi = Math.round(b.t.slope * 1000);
    push(c, Math.ceil(depth / tan(grown(b, 80, slopeHi))), -depth);
    push(c, fixed(b, 2000, 5500, 2000), 0);
    push(c, Math.ceil(depth / tan(grown(b, 80, slopeHi))), depth);
  },
  // Lip, table, face down, floor, climb back; the floor covers the farthest flight.
  ramp(c, b) {
    const rise = grown(b, 150, Math.round(b.t.rampRise * 1000));
    const slopeHi = Math.round(b.t.slope * 1000);
    const depth = grown(b, 150, Math.round(b.t.drop * 1000));
    push(c, Math.ceil(rise / tan(grown(b, 100, slopeHi))), rise);
    push(c, fixed(b, TABLE_MIN, 900, TABLE_MIN), 0);
    push(c, Math.round((rise + depth) / DOWN_TAN), -(rise + depth));
    push(c, grown(b, Math.round(b.t.floorMin * 1000), Math.round(b.t.floorMin * 1000) + 3500), 0);
    push(c, Math.ceil(depth / tan(grown(b, 80, slopeHi))), depth);
  },
  drop(c, b) {
    const h = grown(b, 150, Math.round(b.t.drop * 1000));
    push(c, Math.round(h / DOWN_TAN), -h);
  },
  spikes(c, b) {
    const count = 3 + grown(b, 0, 3);
    const side = fixed(b, 45, 90, 45);
    for (let i = 0; i < count; i += 1) {
      const h = grown(b, 70, Math.round(b.t.spike * 1000));
      push(c, side, h);
      push(c, side, -h);
      push(c, fixed(b, 1200, 2600, 1200), 0);
    }
  },
};

const KIND_TABLE: { kind: FeatureKind; min: number; weight: number; up: number; down: number }[] = [
  { kind: 'rough', min: 0.0, weight: 14, up: 0, down: 0 },
  { kind: 'climb', min: 0.12, weight: 11, up: 1, down: 0 },
  { kind: 'descent', min: 0.12, weight: 11, up: 0, down: 1 },
  { kind: 'stepUp', min: 0.3, weight: 9, up: 1, down: 0 },
  { kind: 'stepDown', min: 0.3, weight: 9, up: 0, down: 1 },
  { kind: 'pit', min: 0.45, weight: 8, up: 0, down: 0 },
  { kind: 'ramp', min: 0.55, weight: 7, up: 0, down: 1 },
  { kind: 'drop', min: 0.65, weight: 6, up: 0, down: 1 },
  { kind: 'spikes', min: 0.75, weight: 5, up: 0, down: 0 },
];

export class TrackGenerator {
  readonly points: Point[] = [];
  readonly kindsUsed: FeatureKind[] = [];
  private readonly rand: Rand;
  private readonly curve: { start: number; top: number; rise: number };
  private readonly cursor: Cursor;
  private last: FeatureKind | '' = '';

  constructor(seed: number, difficulty: Difficulty) {
    this.rand = new Rand(seed);
    this.curve = CURVES[difficulty];
    this.cursor = { x: RUN_IN_FROM * 1000, y: 0, pts: this.points };
    anchor(this.cursor);
    push(this.cursor, (RUN_IN_TO - RUN_IN_FROM) * 1000, 0);
  }

  get coveredX(): number {
    return this.cursor.x / 1000;
  }

  // Add features until the line runs at least lookahead past x.
  ensureAhead(x: number, lookahead = 50): void {
    while (this.cursor.x < (x + lookahead) * 1000) {
      const built: Built = { level: this.level(), rand: this.rand, t: TRACK_TOPS, top: false };
      const kind = this.pick();
      if (kind !== null) {
        this.kindsUsed.push(kind);
        BUILD[kind](this.cursor, built);
        this.last = kind;
      }
      bumps(this.cursor, built, 2 + this.rand.int(3), Math.round(TRACK_TOPS.roughSlope * 500));
    }
  }

  private level(): number {
    const d = this.cursor.x / 1000 - RUN_IN_TO;
    if (d <= 0) return this.curve.start;
    const span = this.curve.top - this.curve.start;
    return this.curve.start + span * Math.min(1, d / this.curve.rise);
  }

  // Weighted pick among level-allowed kinds, never one twice; shed-height kinds gain
  // weight while the line runs high. Null when only the last kind stands.
  private pick(): FeatureKind | null {
    const level = this.level();
    let total = 0;
    const options: { kind: FeatureKind; weight: number }[] = [];
    for (const row of KIND_TABLE) {
      if (row.kind === this.last || row.min > level) continue;
      let w = row.weight;
      if (this.cursor.y > 4000) w *= 1 + row.down;
      if (this.cursor.y < -4000) w *= 1 + row.up;
      options.push({ kind: row.kind, weight: w });
      total += w;
    }
    if (options.length === 0) return null;
    let r = this.rand.int(total);
    for (const o of options) {
      if (r < o.weight) return o.kind;
      r -= o.weight;
    }
    return options.at(-1)?.kind ?? null;
  }
}

// One feature alone at its range tops, on flat run-in and run-out, for the headless check.
export function soloTrack(kind: FeatureKind, seed = 7): { points: Point[]; endX: number } {
  const pts: Point[] = [];
  const c: Cursor = { x: RUN_IN_FROM * 1000, y: 0, pts };
  anchor(c);
  push(c, (-8 - RUN_IN_FROM) * 1000, 0);
  BUILD[kind](c, { level: 1, rand: new Rand(seed), t: TRACK_TOPS, top: true });
  const endX = c.x / 1000;
  push(c, 60000, 0);
  return { points: pts, endX };
}
