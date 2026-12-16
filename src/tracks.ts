// Tracks layer: one endless angular track from one seed and one difficulty value.
// Value noise rolls the ground; obstacle kinds cut trials features into it.
// Geometry grows in whole millimetres; points export in metres.

import { leagues, sourced } from './inputs.ts';
import type { TrackPoint } from './physics.ts';

// Difficulty is one value in 0..1 that the slider sets.
export const DIFFICULTY_MIN = 0;
export const DIFFICULTY_MAX = 1;
export const DIFFICULTY_STEP = 0.05;
export const DEFAULT_DIFFICULTY = 0.4;

// The level rises with distance from the start level to a top level and keeps the top.
// The top adds 0.45 to the start level, capped at 1, so one slider keeps one curve.
const TOP_RISE = 0.45;
const TOP_DISTANCE_M = 1200;

// Difficulty level at a distance. It rises with distance and keeps the top level.
export function difficultyLevel(startLevel: number, distanceM: number): number {
  const t = Math.min(1, Math.max(0, distanceM / TOP_DISTANCE_M));
  const top = Math.min(1, startLevel + TOP_RISE);
  return startLevel + (top - startLevel) * t;
}

// Range tops. The 100cc league at 1.5G limits each range: least wheel force, most weight.
// Each derivation states its rule, from that wheel force over weight or from the wheel geometry.
const totalMassKg = sourced.dryMassKg + sourced.riderMassKg;
const weakestLeague = leagues[0];
if (!weakestLeague) throw new RangeError('the league table must hold a league');
const limitingGravity = 1.5;
const wheelForceN = weakestLeague.wheelTorqueNm / sourced.wheelRadiusM;
const weightN = totalMassKg * sourced.gravityBaseMps2 * limitingGravity;
const climbSlopePermille = Math.round(((0.8 * wheelForceN) / weightN) * 1000);

export const rangeTops = {
  climbSlopePermille,
  rampSlopePermille: climbSlopePermille,
  stepUpMm: Math.round(0.6 * sourced.wheelRadiusM * 1000),
  spikeMm: Math.round(0.4 * sourced.wheelRadiusM * 1000),
  pitDepthMm: Math.round(2.5 * sourced.suspensionTravelM * 1000),
  stepDownMm: Math.round(1.5 * sourced.suspensionTravelM * 1000),
  dropDepthMm: Math.round(4 * sourced.suspensionTravelM * 1000),
  roughMm: Math.round(0.7 * sourced.suspensionTravelM * 1000),
} as const;

export const rangeTopDerivations: Record<keyof typeof rangeTops, string> = {
  climbSlopePermille: 'the 100cc wheel force over the weight at 1.5G, with a margin of 0.8',
  rampSlopePermille:
    'the climb slope of the limiting pair, because a steeper ramp launches a flip the bike cannot recover from',
  stepUpMm: '0.6 of the wheel radius; momentum rolls the wheel over part of the radius',
  spikeMm: '0.4 of the wheel radius; a row of edges needs more momentum than one edge',
  pitDepthMm: '2.5 of the suspension travel; the springs and dampers absorb the fall',
  stepDownMm: '1.5 of the suspension travel; the dampers absorb the fall off the step',
  dropDepthMm: '4 of the suspension travel; the dampers absorb the fall at the landing',
  roughMm: '0.7 of the suspension travel; a bump stays under the travel that holds the wheel',
};

export type ObstacleKind = 'rough' | 'table' | 'blocks' | 'spikes' | 'pit' | 'kicker' | 'drop';

export interface ObstacleInfo {
  name: ObstacleKind;
  minLevel: number; // difficulty level that admits the kind
  weight: number; // pick weight among the allowed kinds
}

export const obstacleKinds: readonly ObstacleInfo[] = [
  { name: 'rough', minLevel: 0, weight: 3 },
  { name: 'table', minLevel: 0.05, weight: 2 },
  { name: 'blocks', minLevel: 0.1, weight: 2 },
  { name: 'spikes', minLevel: 0.15, weight: 2 },
  { name: 'pit', minLevel: 0.4, weight: 2 },
  { name: 'kicker', minLevel: 0.35, weight: 2 },
  { name: 'drop', minLevel: 0.7, weight: 1 },
];

// One well mixed 32-bit step, the final mixer of mulberry32.
function mix32(a: number): number {
  let t = (a + 0x6d2b79f5) >>> 0;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return (t ^ (t >>> 14)) >>> 0;
}

// Mulberry32, one unsigned 32-bit integer per call. All feature sampling stays integer.
class Random {
  private state: number;

  constructor(seed: number) {
    this.state = seed >>> 0;
  }

  uint32(): number {
    const value = mix32(this.state);
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    return value;
  }

  int(lo: number, hi: number): number {
    if (lo > hi) throw new RangeError('random.int needs lo at or below hi');
    return lo + (this.uint32() % (hi - lo + 1));
  }
}

// Lattice value in -1..1 from seed, octave and node index.
function lattice(seed: number, octave: number, node: number): number {
  let h = seed >>> 0;
  h = Math.imul(h ^ (octave + 1), 2654435761);
  h = (h + Math.imul(node, 374761393)) >>> 0;
  return mix32(h) / 2147483648 - 1;
}

// Octaves of the ground: wavelength in metres, share of relief.
// Last two shares give small kinks, keeping the line angular.
const OCTAVES: readonly (readonly [number, number])[] = [
  [9, 0.45],
  [4.5, 0.28],
  [2.0, 0.12],
  [0.9, 0.05],
  [0.38, 0.02],
];

// Relief in metres of the whole noise; it grows with the difficulty level.
function relief(level: number): number {
  return 0.7 + 1.3 * level;
}

// Slow character modulation: calm stretches and wild stretches, as in the exported levels.
function character(seed: number, xM: number): number {
  const t = xM / 45;
  const node = Math.floor(t);
  const f = t - node;
  const u = f * f * f * (f * (f * 6 - 15) + 10);
  const a = lattice(seed, 99, node);
  const b = lattice(seed, 99, node + 1);
  return 1 + 0.45 * (a + (b - a) * u);
}

export const RUN_IN_END_M = 12; // flat run-in ends here; the rolling ground starts after it
const RUN_IN_END_MM = RUN_IN_END_M * 1000;

// Fade of noise over first metres past run-in, keeping the line continuous.
function noiseFade(xMm: number): number {
  return Math.min(1, Math.max(0, (xMm - RUN_IN_END_MM) / 8000));
}

// Height of ground in metres at x, sum of octave shares.
// Each octave is value noise: integer lattice values, smootherstep between them.
function terrainM(seed: number, xM: number, level: number): number {
  const r = relief(level);
  let sum = 0;
  for (let o = 0; o < OCTAVES.length; o++) {
    const octave = OCTAVES[o];
    if (!octave) continue;
    const [wavelength, share] = octave;
    const t = xM / wavelength;
    const node = Math.floor(t);
    const f = t - node;
    const u = f * f * f * (f * (f * 6 - 15) + 10);
    const a = lattice(seed, o, node);
    const b = lattice(seed, o, node + 1);
    sum += share * (a + (b - a) * u);
  }
  return sum * r * character(seed, xM);
}

// The line grows in whole millimetres; each point exports in metres on the millimetre grid.
class LineState {
  readonly points: TrackPoint[] = [];
  x = 0; // mm
  y = 0; // mm

  push(xMm: number, yMm: number): void {
    this.points.push({ x: xMm / 1000, y: yMm / 1000 });
    this.x = xMm;
    this.y = yMm;
  }
}

// Parameter range at one difficulty level: top grows from base with level.
function grow(base: number, top: number, t: number): number {
  return Math.round(base + (top - base) * t);
}

function levelScale(level: number, minLevel: number): number {
  return Math.min(1, Math.max(0, (level - minLevel) / (1 - minLevel)));
}

// Stretch of line in mm: drift moves d0 to d1 from x0 to x1.
// A wall is a short stretch, so the line gains height over few centimetres.
interface Piece {
  x0: number;
  x1: number;
  d0: number;
  d1: number;
  wall: boolean;
}

// The obstacle kinds as piece runs on the rolling ground, in mm.
// Walls rise or fall over 20 to 80 mm; slopes stay under the climb top.
function obstaclePieces(random: Random, kind: ObstacleKind, level: number, x0: number, d0: number): Piece[] {
  const info = obstacleKinds.find((k) => k.name === kind);
  const t = levelScale(level, info?.minLevel ?? 0);
  const climbTop = grow(100, rangeTops.climbSlopePermille, level);
  const pieces: Piece[] = [];
  let x = x0;
  let d = d0;
  const add = (dx: number, dd: number): void => {
    pieces.push({ x0: x, x1: x + dx, d0: d, d1: d + dd, wall: dx <= 100 });
    x += dx;
    d += dd;
  };
  const slope = (runMm: number, slopePermille: number, sign: number): number => {
    const rise = Math.round((runMm * slopePermille) / 1000);
    add(runMm, sign * rise);
    return rise;
  };
  switch (kind) {
    case 'rough': {
      const count = random.int(3, 8);
      const amp = random.int(20, rangeTops.roughMm);
      for (let i = 0; i < count; i++) {
        add(random.int(20, 40), amp);
        add(random.int(180, 320), -amp);
      }
      break;
    }
    case 'table': {
      slope(random.int(1500, 4000), random.int(100, climbTop), 1);
      add(random.int(800, 3000), 0);
      slope(random.int(1500, 4000), random.int(100, climbTop), -1);
      break;
    }
    case 'blocks': {
      const steps = random.int(1, 3);
      for (let i = 0; i < steps; i++) {
        add(random.int(40, 80), random.int(80, grow(80, rangeTops.stepUpMm, t)));
        add(random.int(500, 1600), 0);
        if (i < steps - 1 && random.int(0, 1) === 1) {
          add(random.int(40, 80), -random.int(60, grow(60, rangeTops.stepDownMm, t)));
        }
      }
      break;
    }
    case 'spikes': {
      const teeth = random.int(6, 16);
      const amp = random.int(25, grow(25, rangeTops.spikeMm, t));
      for (let i = 0; i < teeth; i++) {
        add(random.int(25, 45), amp);
        add(random.int(160, 300), -amp);
      }
      break;
    }
    case 'pit': {
      const depth = random.int(150, grow(150, rangeTops.pitDepthMm, t));
      add(random.int(40, 80), -depth);
      add(random.int(350, 1200), 0);
      const exitSlope = random.int(120, climbTop);
      add(Math.round((depth * 1000) / exitSlope), depth);
      break;
    }
    case 'kicker': {
      const run = random.int(1500, 3500);
      const h = slope(run, random.int(150, grow(150, rangeTops.rampSlopePermille, level)), 1);
      add(random.int(40, 80), -h);
      break;
    }
    case 'drop': {
      add(random.int(40, 80), -random.int(300, grow(300, rangeTops.dropDepthMm, t)));
      add(random.int(1500, 5000), 0);
      break;
    }
  }
  return pieces;
}

// The short rough piece that joins two obstacles is a 'rough' run of obstaclePieces.
const LOOKAHEAD_M = 60; // the line grows ahead of the bike before it comes into view
const SPACING: readonly [number, number] = [150, 450]; // vertex spacing of one piece, in mm

export class TrackGenerator {
  readonly points: TrackPoint[];
  private readonly random: Random;
  private readonly seed: number;
  private readonly startLevel: number;
  private readonly line: LineState;
  private readonly queue: Piece[] = [];
  private driftMm = 0; // ground height under noise, in mm
  private started = false; // first stretch after run-in rolls, no obstacle
  private lastKind: ObstacleKind | null = null;

  constructor(seed: number, difficulty: number) {
    if (difficulty < DIFFICULTY_MIN || difficulty > DIFFICULTY_MAX) {
      throw new RangeError('the difficulty value lies outside 0..1');
    }
    this.random = new Random(seed);
    this.seed = seed >>> 0;
    this.startLevel = difficulty;
    this.line = new LineState();
    // Run-in: flat behind and ahead of the start point.
    this.line.push(-10000, 0);
    this.line.push(RUN_IN_END_MM, 0);
    this.points = this.line.points;
  }

  // Add ground until the line covers given x plus lookahead.
  aheadOf(xM: number): void {
    const target = Math.round((xM + LOOKAHEAD_M) * 1000);
    while (this.line.x < target) {
      if (this.queue.length === 0) this.schedule();
      const piece = this.queue.shift();
      if (!piece) throw new RangeError('the piece queue is empty');
      this.emit(piece);
    }
  }

  // One noise stretch, or one obstacle with its joining piece, by weight and level.
  private schedule(): void {
    const level = difficultyLevel(this.startLevel, this.line.x / 1000);
    const roll = this.random.uint32() % 100;
    const kind = this.started && roll < 30 + 50 * level ? this.pickKind(level) : null;
    if (kind) {
      this.lastKind = kind;
      const obstacle = obstaclePieces(this.random, kind, level, this.line.x, this.driftMm);
      const end = obstacle[obstacle.length - 1];
      // A short rough piece joins the obstacle to the next stretch.
      const joiner = obstaclePieces(this.random, 'rough', level, end?.x1 ?? this.line.x, end?.d1 ?? this.driftMm);
      for (const piece of [...obstacle, ...joiner]) this.queue.push(piece);
      this.driftMm = joiner[joiner.length - 1]?.d1 ?? this.driftMm;
      this.started = true;
      return;
    }
    this.queue.push({
      x0: this.line.x,
      x1: this.line.x + this.random.int(3000, 9000),
      d0: this.driftMm,
      d1: this.driftMm,
      wall: false,
    });
    this.started = true;
  }

  // Emit one piece as vertices of uneven spacing; walls emit their end point at once.
  private emit(piece: Piece): void {
    const span = piece.x1 - piece.x0;
    const heightAt = (xMm: number): number => {
      const t = (xMm - piece.x0) / span;
      const drift = piece.d0 + (piece.d1 - piece.d0) * t;
      const level = difficultyLevel(this.startLevel, xMm / 1000);
      const noise = Math.round(terrainM(this.seed, xMm / 1000, level) * noiseFade(xMm) * 1000);
      return Math.round(drift) + noise;
    };
    if (piece.wall) {
      this.line.push(piece.x1, heightAt(piece.x1));
      return;
    }
    let x = piece.x0;
    while (x < piece.x1) {
      const next = Math.min(piece.x1, x + this.random.int(SPACING[0], SPACING[1]));
      this.line.push(next, heightAt(next));
      x = next;
    }
  }

  // Pick by weight among kinds the level allows; avoid last kind while another stays allowed.
  // A lone kind repeats, so the track never stalls.
  private pickKind(level: number): ObstacleKind | null {
    let pool = obstacleKinds.filter((k) => k.minLevel <= level && k.name !== this.lastKind);
    if (pool.length === 0) pool = obstacleKinds.filter((k) => k.minLevel <= level);
    let total = 0;
    for (const k of pool) total += k.weight;
    if (total === 0) return null;
    let r = this.random.uint32() % total;
    for (const k of pool) {
      r -= k.weight;
      if (r < 0) return k.name;
    }
    return null;
  }
}

// One obstacle kind at the top range, alone on a flat line. The passability check rides it.
export function obstacleTrack(kind: ObstacleKind, seed: number): TrackPoint[] {
  const line = new LineState();
  const random = new Random(seed);
  line.push(-10000, 0);
  line.push(RUN_IN_END_MM, 0);
  const pieces = obstaclePieces(random, kind, 1, line.x, line.y);
  for (const piece of pieces) line.push(piece.x1, piece.d1);
  line.push(line.x + 15000, line.y); // flat run-out past the obstacle
  return line.points;
}
