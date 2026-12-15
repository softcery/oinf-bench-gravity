// Tracks layer: one endless angular track from one seed and one difficulty setting.
// Geometry grows in whole millimetres from mulberry32 integers; points export in metres.

import { leagues, sourced } from './inputs.ts';
import type { TrackPoint } from './physics.ts';

export type DifficultyName = 'easy' | 'medium' | 'hard';

export interface DifficultySetting {
  name: DifficultyName;
  startLevel: number; // difficulty level at ride start
  topLevel: number; // level kept after top distance
  topDistanceM: number; // distance where the level reaches its top
}

// Easy stays below Medium at each distance. Hard starts above Medium and reaches its top sooner.
export const difficultySettings: readonly DifficultySetting[] = [
  { name: 'easy', startLevel: 0.1, topLevel: 0.5, topDistanceM: 1200 },
  { name: 'medium', startLevel: 0.3, topLevel: 0.7, topDistanceM: 800 },
  { name: 'hard', startLevel: 0.55, topLevel: 0.95, topDistanceM: 400 },
];

// Difficulty level at a distance. It rises with distance and keeps the top level.
export function difficultyLevel(setting: DifficultySetting, distanceM: number): number {
  const t = Math.min(1, Math.max(0, distanceM / setting.topDistanceM));
  return setting.startLevel + (setting.topLevel - setting.startLevel) * t;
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

export type FeatureName = 'rough' | 'climb' | 'descent' | 'stepUp' | 'stepDown' | 'pit' | 'ramp' | 'drop' | 'spikes';

export interface FeatureKind {
  name: FeatureName;
  minLevel: number; // difficulty level that admits the kind
  weight: number; // pick weight among the allowed kinds
}

export const featureKinds: readonly FeatureKind[] = [
  { name: 'rough', minLevel: 0, weight: 3 },
  { name: 'climb', minLevel: 0, weight: 3 },
  { name: 'descent', minLevel: 0, weight: 3 },
  { name: 'stepUp', minLevel: 0.25, weight: 2 },
  { name: 'stepDown', minLevel: 0.15, weight: 2 },
  { name: 'pit', minLevel: 0.55, weight: 2 },
  { name: 'ramp', minLevel: 0.65, weight: 2 },
  { name: 'drop', minLevel: 0.75, weight: 1 },
  { name: 'spikes', minLevel: 0.5, weight: 2 },
];

// Mulberry32, one unsigned 32-bit integer per call. All feature sampling stays integer.
class Random {
  private state: number;

  constructor(seed: number) {
    this.state = seed >>> 0;
  }

  uint32(): number {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = this.state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (t ^ (t >>> 14)) >>> 0;
  }

  int(lo: number, hi: number): number {
    if (lo > hi) throw new RangeError('random.int needs lo at or below hi');
    return lo + (this.uint32() % (hi - lo + 1));
  }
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

// Straight segments of uneven length with sudden slope changes; no smooth curves.
// Each emitter measures its pushes from the feature start, because line.x grows with every push.
function emitTeeth(
  line: LineState,
  random: Random,
  count: readonly [number, number],
  ampBase: number,
  ampTop: number,
  spacing: readonly [number, number],
): void {
  const n = random.int(count[0], count[1]);
  const amp = random.int(ampBase, ampTop);
  const startX = line.x;
  const startY = line.y;
  let x = startX;
  for (let i = 0; i < n; i++) {
    const s = random.int(spacing[0], spacing[1]);
    line.push(x + Math.round(s / 2), startY + amp);
    line.push(x + s, startY);
    x += s;
  }
}

function emitClimb(line: LineState, random: Random, slopeTop: number): void {
  for (let i = 0; i < 2; i++) {
    const run = random.int(1500, 4000);
    const slope = random.int(80, slopeTop);
    line.push(line.x + run, line.y + Math.round((run * slope) / 1000));
  }
}

function emitStep(line: LineState, random: Random, rise: number): void {
  const startX = line.x;
  const startY = line.y;
  const pre = random.int(800, 2500);
  const wall = random.int(40, 120);
  const post = random.int(800, 2500);
  line.push(startX + pre, startY);
  line.push(startX + pre + wall, startY + rise);
  line.push(startX + pre + wall + post, startY + rise);
}

function emitFeature(line: LineState, random: Random, kind: FeatureName, level: number): void {
  const minLevel = featureKinds.find((k) => k.name === kind)?.minLevel ?? 0;
  const t = levelScale(level, minLevel);
  // Climb slope cap at this level; the climb, descent and pit exit wall are climbs.
  const climbSlopeTop = grow(80, rangeTops.climbSlopePermille, level);
  switch (kind) {
    case 'rough':
      emitTeeth(line, random, [8, 24], 40, grow(40, rangeTops.roughMm, t), [250, 450]);
      break;
    case 'climb':
      emitClimb(line, random, climbSlopeTop);
      break;
    case 'descent':
      for (let i = 0; i < 2; i++) {
        const run = random.int(1500, 4000);
        const slope = random.int(80, climbSlopeTop);
        line.push(line.x + run, line.y - Math.round((run * slope) / 1000));
      }
      break;
    case 'stepUp':
      emitStep(line, random, random.int(150, grow(150, rangeTops.stepUpMm, t)));
      break;
    case 'stepDown':
      emitStep(line, random, -random.int(150, grow(150, rangeTops.stepDownMm, t)));
      break;
    case 'pit': {
      const startX = line.x;
      const startY = line.y;
      const depth = random.int(250, grow(250, rangeTops.pitDepthMm, t));
      const entry = random.int(80, 200);
      const bottom = random.int(300, 1200);
      const exitSlope = random.int(80, climbSlopeTop);
      line.push(startX + entry, startY - depth);
      line.push(startX + entry + bottom, startY - depth);
      line.push(startX + entry + bottom + Math.round((depth * 1000) / exitSlope), startY);
      break;
    }
    case 'ramp': {
      const startX = line.x;
      const startY = line.y;
      const run = random.int(1200, 3200);
      const slope = random.int(200, grow(200, rangeTops.rampSlopePermille, t));
      const height = Math.round((run * slope) / 1000);
      line.push(startX + run, startY + height);
      line.push(startX + run + random.int(20, 60), startY);
      break;
    }
    case 'drop': {
      const startX = line.x;
      const startY = line.y;
      const depth = random.int(600, grow(600, rangeTops.dropDepthMm, t));
      const edge = random.int(30, 100);
      const lower = random.int(3000, 8000);
      line.push(startX + edge, startY - depth);
      line.push(startX + edge + lower, startY - depth);
      break;
    }
    case 'spikes':
      emitTeeth(line, random, [5, 12], 60, grow(60, rangeTops.spikeMm, t), [250, 450]);
      break;
  }
}

// A short rough piece joins two features.
function emitJoiner(line: LineState, random: Random): void {
  emitTeeth(line, random, [4, 9], 25, 60, [280, 480]);
}

export const RUN_IN_END_M = 12; // flat run-in ends here; features start after it
const RUN_IN_END_MM = RUN_IN_END_M * 1000;
const LOOKAHEAD_M = 60; // the line grows ahead of the bike before it comes into view

export class TrackGenerator {
  readonly points: TrackPoint[];
  private readonly random: Random;
  private readonly setting: DifficultySetting;
  private readonly line: LineState;
  private lastKind: FeatureName | null = null;

  constructor(seed: number, difficulty: DifficultyName) {
    const setting = difficultySettings.find((s) => s.name === difficulty);
    if (!setting) throw new RangeError(`unknown difficulty ${difficulty}`);
    this.random = new Random(seed);
    this.setting = setting;
    this.line = new LineState();
    // Run-in: flat behind and ahead of the start point.
    this.line.push(-10000, 0);
    this.line.push(RUN_IN_END_MM, 0);
    this.points = this.line.points;
  }

  // Add features until line covers given x plus lookahead.
  aheadOf(xM: number): void {
    const target = Math.round((xM + LOOKAHEAD_M) * 1000);
    while (this.line.x < target) {
      const level = difficultyLevel(this.setting, this.line.x / 1000);
      const kind = this.pickKind(level);
      this.lastKind = kind;
      emitFeature(this.line, this.random, kind, level);
      emitJoiner(this.line, this.random);
    }
  }

  // Pick by weight among the kinds the level allows, and never one kind twice in a row.
  private pickKind(level: number): FeatureName {
    const pool = featureKinds.filter((k) => k.minLevel <= level && k.name !== this.lastKind);
    let total = 0;
    for (const k of pool) total += k.weight;
    let r = this.random.uint32() % total;
    for (const k of pool) {
      r -= k.weight;
      if (r < 0) return k.name;
    }
    const last = pool[pool.length - 1];
    if (!last) throw new RangeError('the feature pool is empty');
    return last.name;
  }
}

// One feature of one kind at the top range, alone on a flat line. The passability check rides it.
export function featureTrack(kind: FeatureName, seed: number): TrackPoint[] {
  const line = new LineState();
  const random = new Random(seed);
  line.push(-10000, 0);
  line.push(RUN_IN_END_MM, 0);
  emitFeature(line, random, kind, 1);
  line.push(line.x + 15000, line.y); // flat run-out past the feature
  return line.points;
}
