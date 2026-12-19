// Endless angular track: Gravity Defied ground from one seed and one difficulty slider.
// A hill field carries relief; thirteen feature kinds cut in; points keep millimetres.

import { BIKE, GRAVITY_LEVELS, LEAGUES, type League } from './inputs.ts';

export interface Point {
  x: number;
  y: number;
}

// One continuous slider value, 0 to 1.
export type Difficulty = number;
export const DIFFICULTY_MIN = 0;
export const DIFFICULTY_MAX = 1;
export const DIFFICULTY_DEFAULT = 0.5;

export const FEATURE_KINDS = [
  'notches',
  'slots',
  'spikes',
  'stairsUp',
  'stairsDown',
  'block',
  'tower',
  'stepUp',
  'bowl',
  'pit',
  'crest',
  'ramp',
  'cliff',
] as const;
export type FeatureKind = (typeof FEATURE_KINDS)[number];

const RUN_IN_FROM = -30; // m, flat line start before the spawn
const RUN_IN_TO = 15; // m, the ground walk starts here

function curveOf(difficulty: Difficulty): { start: number; top: number; rise: number } {
  const top = Math.min(DIFFICULTY_MAX, Math.max(DIFFICULTY_MIN, difficulty));
  return { start: 0.45 * top, top, rise: 1500 - 1000 * top };
}

const TABLE_MIN = 400; // mm, shortest table under launch lip
const DOWN_TAN = 3; // near-vertical step-down and ramp face; tan 3
const WALL_MM = 2; // mm run of a near-vertical face; x stays increasing
const MRAD = 1000; // mrad per rad
const M_MM = 1000; // mm per m

function degRad(d: number): number {
  return (d * Math.PI) / 180;
}

// Measured tops: biggest size passing every pair alone, held gas, five approach
// phases (scripts/tracks-check.mjs).
const MEASURED = {
  descent: 40, // deg, steepest plain descent face
  stepUp: 1.5, // m, riser behind a 30 degree face
  riser: 0.22, // m, vertical block up
  stairUp: 0.2, // m, stair riser up
  stairDown: 1.0, // m, stair riser down
  notch: 0.3, // m, notch depth; mouth is 3 times depth
  slotDepth: 0.75, // m, slot depth in a row
  slotWidth: 0.25, // m, slot mouth
  cliff: 8, // m, free drop off a vertical face
  tower: 0.9, // m, wall hop height behind a 35 degree face
  bowl: 1.5, // m, bowl depth behind 18 and 15 degree walls
};

interface Tops {
  slope: number; // rad, steepest sustained climb on the line
  pit: number; // m
  rampRise: number; // m
  drop: number; // m
  floorMin: number; // m, floor under launch lip
  spike: number; // m
}

// Tops for one pair; climb needs weight(sin + crr cos) under traction.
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
  const drop = (0.6 * v) ** 2 / (2 * g); // fall buying 0.6 of forward speed at landing
  return {
    slope,
    pit: Math.min(1.6 * drop, 5 * Math.tan(slope)),
    rampRise: 1.6 * Math.tan(slope),
    drop,
    // Tip fits unused travel at heaviest gravity: no needle hits the stop.
    spike: BIKE.suspensionTravel - BIKE.staticSag * Math.max(...GRAVITY_LEVELS),
  };
}

// Longest flight off a launch lip: most speed, least gravity carries farthest.
function popReach(league: League, gravityLevel: number, rise: number, depth: number, slope: number): number {
  const g = BIKE.gravity * gravityLevel;
  const vy = league.topSpeed * Math.sin(slope);
  const vx = league.topSpeed * Math.cos(slope);
  return (vx * (vy + Math.sqrt(vy * vy + 2 * g * (rise + depth)))) / g;
}

// Each derived top comes from the limiting pair, over every league and gravity.
function deriveTops(): Tops {
  let t: Omit<Tops, 'floorMin'> | undefined;
  for (const league of Object.values(LEAGUES)) {
    for (const gl of GRAVITY_LEVELS) {
      const p = pairTops(league, gl);
      t = t
        ? {
            slope: Math.min(t.slope, p.slope),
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

// Mulberry32: 32-bit whole outputs only.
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

// Lattice hash: value per index, from the seed alone.
function lattice(seed: number, i: number): number {
  let h = Math.imul(seed ^ Math.imul(i + 1, 0x27d4eb2f), 0x165667b1);
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d);
  h ^= h >>> 12;
  return (h >>> 0) / 4294967296; // [0,1)
}

// Value noise octave, linear between lattice points, [-1,1].
function octave(seed: number, xM: number, wavelength: number): number {
  const i = Math.floor(xM / wavelength);
  const f = xM / wavelength - i;
  const a = lattice(seed, i) * 2 - 1;
  const b = lattice(seed, i + 1) * 2 - 1;
  return a + (b - a) * f;
}

// Hill field: one parabola per lattice cell, apex at the hashed point, base at cell ends.
// Summed over four widths: the rolling relief of GD ground.
const HILLS = [
  { seed: 0x7a11, wavelength: 120, amp: 50 }, // m, height at level 1
  { seed: 0x3f57, wavelength: 70, amp: 30 },
  { seed: 0x8c2d, wavelength: 34, amp: 16 },
  { seed: 0x2e64, wavelength: 13, amp: 5 },
] as const;

function hill(seed: number, xM: number, wavelength: number): number {
  const i = Math.floor(xM / wavelength);
  const t = xM / wavelength - i;
  const apex = 0.2 + 0.6 * lattice(seed, i);
  const h = lattice(seed, i + 512) * 2 - 1;
  const d = t < apex ? t / apex : (1 - t) / (1 - apex);
  return h * (2 * d - d * d); // 1 at the apex, 0 at the cell ends
}

function heightField(xM: number, level: number): number {
  // Relief keeps a floor at the lowest slider; level scales sizes, density, steepness.
  const amp = 0.4 + 0.6 * level;
  let h = 0;
  for (const o of HILLS) h += o.amp * amp * hill(o.seed, xM, o.wavelength);
  // Ease relief in over the first 40 m: climb onto the field, do not jump.
  const rise = Math.min(1, Math.max(0, (xM - RUN_IN_TO) / 40));
  return h * rise;
}

// Short-scale slope noise rides on the field aim: GD ground jaggedness.
const NOISE = [
  { seed: 0x51a7, wavelength: 42, amp: 4 },
  { seed: 0x9e3f, wavelength: 11, amp: 4 },
] as const;

interface Cursor {
  x: number; // mm
  y: number; // mm
  pts: Point[];
}

function push(c: Cursor, dxMm: number, dyMm: number): void {
  c.x += Math.max(WALL_MM, dxMm);
  c.y += dyMm;
  c.pts.push({ x: c.x / 1000, y: c.y / 1000 });
}

function anchor(c: Cursor): void {
  c.pts.push({ x: c.x / 1000, y: c.y / 1000 });
}

function tan(mrad: number): number {
  return Math.tan(mrad / MRAD);
}

interface Built {
  level: number;
  rand: Rand;
  t: Tops;
  top: boolean; // range tops mode: every size at its top
}

function grown(b: Built, lo: number, hi: number): number {
  return b.top ? hi : b.rand.grow(lo, hi, Math.sqrt(b.level));
}

function run(c: Cursor, lenMm: number, slopeMrad: number): void {
  push(c, lenMm, Math.round(lenMm * tan(slopeMrad)));
}

interface Walk {
  slope: number; // mrad, last ground slope
}

// Valley corners dig the nose in; fast crests over steep faces launch the bike.
// Both round through mid-slope faces; other corners stay sharp, as GD ground does.
function valleyCorner(from: number, to: number): boolean {
  return (to > from && from < -180 && to > -80) || (to < from && from > 150 && to < -550);
}

// Added faces turn at most the limit: corners split into rounded chains.
function round(c: Cursor, b: Built, w: Walk, to: number): void {
  const limit = 250; // mrad slope change per corner
  let guard = 0;
  while (Math.abs(to - w.slope) > limit && guard < 4) {
    const step = w.slope + Math.sign(to - w.slope) * Math.min(limit, Math.abs(to - w.slope) / 2 + 60);
    run(c, b.rand.mm(1300, 2600), step);
    w.slope = step;
    guard += 1;
  }
}

function ground(c: Cursor, b: Built, w: Walk, untilXMm: number): void {
  while (c.x < untilXMm) {
    const xM = c.x / 1000;
    const hi = 3400 - Math.round(1200 * b.level);
    const len = b.rand.mm(700, hi);
    // Each straight aims at the field height at its end. Where the field outruns physics,
    // the clamp lags and crests sharpen.
    let mrad = Math.atan2(heightField(xM + len / 1000, b.level) - c.y / 1000, len / 1000) * MRAD;
    for (const o of NOISE) mrad += degRad(o.amp) * MRAD * b.level * octave(o.seed, xM, o.wavelength);
    mrad += b.rand.mm(-Math.round(30 + 60 * b.level), Math.round(30 + 60 * b.level));
    // Steep ground is short: long steep faces outrun what every league can climb or land.
    const up = Math.round(degRad(24) * MRAD * (0.35 + 0.65 * b.level));
    const down = -Math.round(degRad(MEASURED.descent) * MRAD * (0.4 + 0.6 * b.level));
    mrad = Math.round(mrad + b.rand.mm(-30, 30)); // jitter: every corner stays a corner
    // At the clamp scatter inward: chains of equal saturated faces dull the line.
    if (mrad >= up) mrad = up - b.rand.int(130);
    else if (mrad <= down) mrad = down + b.rand.int(130);
    let run2 = len;
    if (mrad > 300 || mrad < -610) run2 = Math.min(run2, 2600);
    if (mrad !== w.slope && valleyCorner(w.slope, mrad)) round(c, b, w, mrad);
    run(c, run2, mrad);
    w.slope = mrad;
  }
}

const BUILD: Record<FeatureKind, (c: Cursor, b: Built) => void> = {
  // Thin V notches cut into the line: GD ground's fine bite.
  notches(c, b) {
    const n = 2 + grown(b, 0, 1);
    for (let i = 0; i < n; i += 1) {
      const d = grown(b, 120, Math.round(MEASURED.notch * M_MM));
      const half = Math.max(WALL_MM, Math.round((d * 3) / 2));
      push(c, b.top ? 2000 : b.rand.mm(1500, 3000), 0);
      push(c, half, -d);
      push(c, half, d);
    }
    push(c, b.top ? 2500 : b.rand.mm(2000, 3000), 0);
  },
  // Narrow deep slots, vertical walls: GD spikeholes. A rolling wheel bridges the mouth,
  // a landed one does not.
  slots(c, b) {
    const n = 1 + grown(b, 0, 2);
    for (let i = 0; i < n; i += 1) {
      const depth = grown(b, 250, Math.round(MEASURED.slotDepth * M_MM));
      const w = grown(b, 150, Math.round(MEASURED.slotWidth * M_MM));
      push(c, b.top ? 2500 : b.rand.mm(1500, 3000), 0);
      push(c, WALL_MM, -depth);
      push(c, w, 0);
      push(c, WALL_MM, depth);
    }
    push(c, b.top ? 3000 : b.rand.mm(2500, 3500), 0);
  },
  spikes(c, b) {
    const n = 2 + grown(b, 0, 2);
    push(c, 2500, 0); // land before the first tip
    for (let i = 0; i < n; i += 1) {
      const h = grown(b, 40, Math.round(b.t.spike * M_MM));
      const side = b.top ? 50 : b.rand.mm(40, 60);
      push(c, side, h);
      push(c, side, -h);
      push(c, b.top ? 1600 : b.rand.mm(1200, 2500), 0);
    }
    push(c, 1500, 0);
  },
  // Vertical risers, flat treads: GD blocks going up.
  stairsUp(c, b) {
    const n = 2 + grown(b, 0, 1);
    for (let i = 0; i < n; i += 1) {
      push(c, WALL_MM, grown(b, 80, Math.round(MEASURED.stairUp * M_MM)));
      push(c, b.top ? 1600 : b.rand.mm(1200, 2000), 0);
    }
  },
  stairsDown(c, b) {
    const n = 2 + grown(b, 0, 2);
    for (let i = 0; i < n; i += 1) {
      push(c, b.top ? 1800 : b.rand.mm(1400, 2200), 0);
      push(c, WALL_MM, -grown(b, 300, Math.round(MEASURED.stairDown * M_MM)));
    }
    push(c, 1500, 0);
  },
  block(c, b) {
    push(c, WALL_MM, grown(b, 80, Math.round(MEASURED.riser * M_MM)));
    push(c, grown(b, 4000, 12000), 0);
    push(c, WALL_MM, -grown(b, 400, 2000));
    push(c, 2000, 0);
  },
  // Wall hop: run-up table, steep face, long landing table.
  tower(c, b) {
    push(c, grown(b, 1500, 3000), 0);
    const h = grown(b, 400, Math.round(MEASURED.tower * M_MM));
    const s = Math.round(degRad(35) * MRAD);
    push(c, Math.ceil(h / tan(s)), h);
    push(c, grown(b, 4000, 8000), 0);
  },
  stepUp(c, b) {
    const h = grown(b, 300, Math.round(MEASURED.stepUp * M_MM));
    const s = Math.round(degRad(30) * MRAD); // 30 degree face
    push(c, Math.ceil(h / tan(s)), h);
    push(c, grown(b, 3000, 6000), 0);
  },
  // Flat-floored dip behind gentle walls: GD holes.
  bowl(c, b) {
    const d = grown(b, 350, Math.round(MEASURED.bowl * M_MM));
    push(c, Math.ceil(d / tan(degRad(18) * MRAD)), -d);
    push(c, grown(b, 2500, 5000), 0);
    push(c, Math.ceil(d / tan(degRad(15) * MRAD)), d);
    push(c, 1500, 0);
  },
  // Wide trench behind traction-capped walls: passable alone at top.
  pit(c, b) {
    const depth = grown(b, 250, Math.round(b.t.pit * M_MM));
    const slopeHi = Math.round(b.t.slope * M_MM);
    push(c, Math.ceil(depth / tan(grown(b, 80, slopeHi))), -depth);
    push(c, b.top ? 3000 : b.rand.mm(2000, 5500), 0);
    push(c, Math.ceil(depth / tan(grown(b, 80, slopeHi))), depth);
    push(c, 1500, 0);
  },
  // Climb to a table, descent back: GD rolling hill, rounded at both ends.
  crest(c, b) {
    const h = grown(b, 600, 1800);
    const up = Math.round(degRad(18) * MRAD);
    const ease = Math.round(degRad(9) * MRAD);
    const down = Math.round(degRad(15) * MRAD);
    push(c, Math.ceil(h / tan(up)), h);
    push(c, Math.ceil(h / 2 / tan(ease)), Math.round(h / 2));
    push(c, grown(b, 1000, 3000), 0);
    push(c, Math.ceil(h / 2 / tan(ease)), -Math.round(h / 2));
    push(c, Math.ceil(h / tan(down)), -h);
    push(c, 2000, 0);
  },
  // Launch lip, table, face down, floor wide for longest flight, climb back.
  ramp(c, b) {
    const rise = grown(b, 150, Math.round(b.t.rampRise * M_MM));
    const slopeHi = Math.round(b.t.slope * M_MM);
    const depth = grown(b, 150, Math.round(b.t.drop * M_MM));
    push(c, Math.ceil(rise / tan(grown(b, 100, slopeHi))), rise);
    push(c, b.top ? TABLE_MIN : b.rand.mm(TABLE_MIN, 900), 0);
    push(c, Math.round((rise + depth) / DOWN_TAN), -(rise + depth));
    push(c, grown(b, Math.round(b.t.floorMin * M_MM), Math.round(b.t.floorMin * M_MM) + 3500), 0);
    push(c, Math.ceil(depth / tan(grown(b, 80, slopeHi))), depth);
    push(c, 1500, 0);
  },
  // Vertical face down from a table, flat landing: GD cliffs.
  cliff(c, b) {
    push(c, grown(b, 3000, 6000), 0);
    push(c, WALL_MM, -grown(b, 2000, Math.round(MEASURED.cliff * M_MM)));
    push(c, grown(b, 3000, 6000), 0);
  },
};

const KIND_TABLE: { kind: FeatureKind; min: number; weight: number; up: number; down: number }[] = [
  { kind: 'notches', min: 0.0, weight: 11, up: 0, down: 0 },
  { kind: 'slots', min: 0.08, weight: 10, up: 0, down: 0 },
  { kind: 'spikes', min: 0.16, weight: 7, up: 0, down: 0 },
  { kind: 'stairsUp', min: 0.22, weight: 7, up: 1, down: 0 },
  { kind: 'stairsDown', min: 0.26, weight: 8, up: 0, down: 1 },
  { kind: 'block', min: 0.32, weight: 7, up: 1, down: 0 },
  { kind: 'stepUp', min: 0.38, weight: 7, up: 1, down: 0 },
  { kind: 'bowl', min: 0.44, weight: 7, up: 0, down: 1 },
  { kind: 'tower', min: 0.5, weight: 7, up: 1, down: 0 },
  { kind: 'pit', min: 0.54, weight: 6, up: 0, down: 0 },
  { kind: 'crest', min: 0.52, weight: 7, up: 1, down: 0 },
  { kind: 'ramp', min: 0.66, weight: 6, up: 0, down: 1 },
  { kind: 'cliff', min: 0.62, weight: 9, up: 0, down: 1 },
];

export class TrackGenerator {
  readonly points: Point[] = [];
  readonly kindsUsed: FeatureKind[] = [];
  private readonly rand: Rand;
  private readonly curve: { start: number; top: number; rise: number };
  private readonly cursor: Cursor;
  private readonly walk: Walk = { slope: 0 };
  private last: FeatureKind | '' = '';

  constructor(seed: number, difficulty: Difficulty) {
    this.rand = new Rand(seed);
    this.curve = curveOf(difficulty);
    this.cursor = { x: RUN_IN_FROM * 1000, y: 0, pts: this.points };
    anchor(this.cursor);
    push(this.cursor, (RUN_IN_TO - RUN_IN_FROM) * 1000, 0);
  }

  get coveredX(): number {
    return this.cursor.x / 1000;
  }

  // Feature, then joining ground, until the line runs lookahead past x. Feature is actor,
  // ground tissue: motifs stand every few metres, as in GD levels.
  ensureAhead(x: number, lookahead = 50): void {
    while (this.cursor.x < (x + lookahead) * 1000) {
      const built: Built = { level: this.level(), rand: this.rand, t: TRACK_TOPS, top: false };
      const kind = this.pick();
      if (kind !== null) {
        this.kindsUsed.push(kind);
        round(this.cursor, built, this.walk, 0); // level ground, then a flat landing pad
        push(this.cursor, 2000, 0);
        BUILD[kind](this.cursor, built);
        this.last = kind;
        this.walk.slope = 0; // every motif ends on a flat piece
      }
      const gap = Math.max(4000, this.rand.mm(9000, 26000) - Math.round(14000 * built.level));
      ground(this.cursor, built, this.walk, this.cursor.x + gap);
    }
  }

  private level(): number {
    const d = this.cursor.x / 1000 - RUN_IN_TO;
    if (d <= 0) return this.curve.start;
    const span = this.curve.top - this.curve.start;
    return this.curve.start + span * Math.min(1, d / this.curve.rise);
  }

  // Weighted pick among level-allowed kinds, never one twice; shed-height kinds gain
  // weight high on the line. Null when only the last kind stands.
  private pick(): FeatureKind | null {
    const level = this.level();
    let total = 0;
    const options: { kind: FeatureKind; weight: number }[] = [];
    for (const row of KIND_TABLE) {
      if (row.kind === this.last || row.min > level) continue;
      let w = row.weight;
      if (this.cursor.y > 15000) w *= 1 + row.down;
      if (this.cursor.y < -15000) w *= 1 + row.up;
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

// Feature alone at its range tops, flat run-in and run-out, for the headless check.
// Seed moves it along the line; each phase checks again.
export function soloTrack(kind: FeatureKind, seed = 7): { points: Point[]; endX: number } {
  const pts: Point[] = [];
  const c: Cursor = { x: RUN_IN_FROM * 1000, y: 0, pts };
  anchor(c);
  const start = 20 + (seed % 5) * 6; // m: a new phase per seed
  push(c, (start - RUN_IN_FROM) * 1000, 0);
  BUILD[kind](c, { level: 1, rand: new Rand(seed), t: TRACK_TOPS, top: true });
  const endX = c.x / 1000;
  push(c, 60000, 0);
  return { points: pts, endX };
}
