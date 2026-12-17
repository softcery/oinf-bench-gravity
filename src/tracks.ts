// Tracks layer of tracks.yaml: endless angular line from one seed, harder with distance.
// Metres and radians as in physics. y up. x increasing along the line.
import { BIKE_SPEC, deriveInputs, GRAVITY_MS2, LEAGUES, type LeagueName } from './bike-inputs.ts';

const DEG = Math.PI / 180;

export interface TrackPoint {
  x: number;
  y: number;
}

export type DifficultyName = 'easy' | 'medium' | 'hard';

// Gravity levels the range tops span.
export const GRAVITY_LEVELS: readonly number[] = [0.5, 0.75, 1, 1.25, 1.5];

// Flat run-in: start behind spawn, features begin past here.
const LINE_START_X_M = -24;
const RUN_IN_END_X_M = 14;
// Growth margin past any requested x.
const LOOKAHEAD_M = 60;
// Min x step, above rounding noise.
const MIN_STEP_X_M = 0.004;

// Mulberry32 stream; integers come from randInt.
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Rand = () => number;

// Integer in [lo, hi].
function randInt(rand: Rand, lo: number, hi: number): number {
  return lo + Math.floor(rand() * (hi - lo + 1));
}

// Start, top and reach of one difficulty curve.
export interface DifficultyCurve {
  start: number;
  top: number;
  reachM: number;
}

export const DIFFICULTY_CURVES: Readonly<Record<DifficultyName, DifficultyCurve>> = Object.freeze({
  easy: Object.freeze({ start: 0, top: 0.5, reachM: 400 }),
  medium: Object.freeze({ start: 0.15, top: 0.85, reachM: 250 }),
  hard: Object.freeze({ start: 0.5, top: 1, reachM: 120 }),
});

// Linear rise to top, then hold.
export function difficultyAt(curve: DifficultyCurve, x: number): number {
  const t = Math.min(1, Math.max(0, x / curve.reachM));
  return curve.start + (curve.top - curve.start) * t;
}

export type FeatureKind =
  'rough' | 'climb' | 'descent' | 'step-up' | 'step-down' | 'pit' | 'ramp' | 'drop' | 'spike-row';

interface KindRule {
  minDifficulty: number;
  weight: number;
}

export const FEATURE_KINDS: Readonly<Record<FeatureKind, KindRule>> = Object.freeze({
  rough: Object.freeze({ minDifficulty: 0, weight: 2 }),
  climb: Object.freeze({ minDifficulty: 0, weight: 3 }),
  descent: Object.freeze({ minDifficulty: 0, weight: 3 }),
  'step-up': Object.freeze({ minDifficulty: 0.08, weight: 2 }),
  'step-down': Object.freeze({ minDifficulty: 0.08, weight: 2 }),
  pit: Object.freeze({ minDifficulty: 0.3, weight: 2 }),
  'spike-row': Object.freeze({ minDifficulty: 0.35, weight: 2 }),
  ramp: Object.freeze({ minDifficulty: 0.45, weight: 2 }),
  drop: Object.freeze({ minDifficulty: 0.6, weight: 1.5 }),
});

const KIND_ORDER: readonly FeatureKind[] = Object.keys(FEATURE_KINDS) as FeatureKind[];

// Range tops. Capability tops take the tightest league-gravity pair value;
// shape tops are design bounds proven across pairs. Track reads neither.
export interface FeatureTops {
  climbAngleRad: number;
  descentAngleRad: number;
  stepUpM: number;
  stepDownM: number;
  spikeM: number;
  pitM: number;
  dropM: number;
  rampAngleRad: number;
  rampLengthM: number;
  roughAngleRad: number;
  roughWaveMaxM: number;
}

// Landing impact bound; probes turn chaotic near 7 m/s.
const DROP_IMPACT_MS = 5.5;
// Momentum-carry shares; probes stall beyond these rises.
const STEP_UP_ENERGY_SHARE = 0.17;
const STEP_DOWN_ENERGY_SHARE = 0.24;
const PIT_ENERGY_SHARE = 0.45;
// Climb margin; ramp dynamic bonus over it.
const CLIMB_SAFETY = 0.85;
const RAMP_DYNAMIC_BONUS = 1.5;
// Spike relief share of wheel radius; wheel rolls over.
const SPIKE_RADIUS_SHARE = 1 / 2;

export function deriveFeatureTops(): FeatureTops {
  const inputs = deriveInputs(BIKE_SPEC);
  const mass = inputs.totalMassKg;
  const radius = BIKE_SPEC.wheelRadiusM;
  const drag = inputs.rollingResistCoef;
  let climbAngle = Number.POSITIVE_INFINITY;
  let carryHeight = Number.POSITIVE_INFINITY;
  let dropHeight = Number.POSITIVE_INFINITY;
  for (const name of Object.keys(LEAGUES) as LeagueName[]) {
    const league = LEAGUES[name];
    const driveForce = league.wheelTorqueNm / radius;
    const topSpeed = league.topSpeedKmh / 3.6;
    for (const level of GRAVITY_LEVELS) {
      const weight = mass * GRAVITY_MS2 * level;
      // Sustained climb balances drive force against weight part and drag.
      const ratio = driveForce / weight;
      const theta = Math.asin(Math.min(1, ratio / Math.sqrt(1 + drag * drag))) - Math.atan(drag);
      climbAngle = Math.min(climbAngle, Math.max(0, theta));
      // Momentum carry: kinetic energy at top speed over weight.
      carryHeight = Math.min(carryHeight, (topSpeed * topSpeed) / (2 * GRAVITY_MS2 * level));
      // Fall trades weight for speed; greatest weight limits safe height.
      dropHeight = Math.min(dropHeight, (DROP_IMPACT_MS * DROP_IMPACT_MS) / (2 * GRAVITY_MS2 * level));
    }
  }
  return Object.freeze({
    climbAngleRad: climbAngle * CLIMB_SAFETY,
    descentAngleRad: 26 * DEG,
    stepUpM: carryHeight * STEP_UP_ENERGY_SHARE,
    stepDownM: carryHeight * STEP_DOWN_ENERGY_SHARE,
    spikeM: radius * SPIKE_RADIUS_SHARE,
    pitM: carryHeight * PIT_ENERGY_SHARE,
    dropM: dropHeight,
    rampAngleRad: climbAngle * CLIMB_SAFETY * RAMP_DYNAMIC_BONUS,
    rampLengthM: 1.6,
    roughAngleRad: 26 * DEG,
    roughWaveMaxM: 0.95,
  });
}

interface Ctx {
  pts: TrackPoint[];
  x: number;
  y: number;
  rand: Rand;
}

// Straight segment onto millimetre grid; x increases.
function walk(ctx: Ctx, angleRad: number, lengthM: number): void {
  if (!(lengthM > 0)) throw new Error('segment length must be positive');
  let dx = Math.round(lengthM * Math.cos(angleRad) * 1000) / 1000;
  const dy = Math.round(lengthM * Math.sin(angleRad) * 1000) / 1000;
  if (dx < MIN_STEP_X_M) dx = MIN_STEP_X_M;
  ctx.x = Math.round((ctx.x + dx) * 1000) / 1000;
  ctx.y = Math.round((ctx.y + dy) * 1000) / 1000;
  ctx.pts.push({ x: ctx.x, y: ctx.y });
}

function buildRough(ctx: Ctx, d: number, tops: FeatureTops): void {
  const teeth = randInt(ctx.rand, 5, 9);
  // Tooth bounds and rise cap grow with difficulty.
  const slopeLo = Math.round((10 + 8 * d) * 10);
  const slopeHi = Math.min(Math.floor((tops.roughAngleRad / DEG) * 10), Math.round((16 + 10 * d) * 10));
  const riseCap = 0.06 + 0.1 * d;
  for (let i = 0; i < teeth; i++) {
    const slopeDeg = randInt(ctx.rand, slopeLo, slopeHi) / 10;
    const waveM = randInt(ctx.rand, 45, Math.floor(tops.roughWaveMaxM * 100)) / 100;
    const rise = Math.min(riseCap, (waveM / 2) * Math.tan(slopeDeg * DEG));
    walk(ctx, Math.atan2(rise, waveM / 2), Math.hypot(waveM / 2, rise));
    walk(ctx, Math.atan2(-rise, waveM / 2), Math.hypot(waveM / 2, rise));
  }
}

function buildClimb(ctx: Ctx, d: number, tops: FeatureTops): void {
  const parts = d > 0.55 ? 3 : 2;
  const lenMax = Math.round((1.6 + 1.2 * d) * 10);
  const angleLo = Math.round((6 + 6 * d) * 10);
  const angleTop = Math.floor((tops.climbAngleRad / DEG) * 10);
  for (let i = 0; i < parts; i++) {
    const angle = randInt(ctx.rand, angleLo, angleTop) / 10;
    const len = randInt(ctx.rand, 12, lenMax) / 10;
    walk(ctx, angle * DEG, len);
  }
}

function buildDescent(ctx: Ctx, d: number, tops: FeatureTops): void {
  const parts = d > 0.55 ? 3 : 2;
  const lenMax = Math.round((1.6 + 1.2 * d) * 10);
  const angleLo = Math.round((8 + 8 * d) * 10);
  const angleTop = Math.floor((tops.descentAngleRad / DEG) * 10);
  for (let i = 0; i < parts; i++) {
    const angle = -randInt(ctx.rand, angleLo, angleTop) / 10;
    const len = randInt(ctx.rand, 12, lenMax) / 10;
    walk(ctx, angle * DEG, len);
  }
}

function buildStepUp(ctx: Ctx, d: number, tops: FeatureTops): void {
  const height = (randInt(ctx.rand, 15, Math.floor(tops.stepUpM * 100)) / 100) * (0.6 + 0.4 * d);
  const face = randInt(ctx.rand, 45, 55) * DEG;
  // Hypotenuse length lifts the full step height.
  walk(ctx, face, height / Math.sin(face));
  walk(ctx, 0, randInt(ctx.rand, 8, 16) / 10);
  if (d > 0.7 && randInt(ctx.rand, 0, 1) === 1) {
    const second = height * 0.6;
    walk(ctx, face, second / Math.sin(face));
    walk(ctx, 0, randInt(ctx.rand, 6, 12) / 10);
  }
}

function buildStepDown(ctx: Ctx, d: number, tops: FeatureTops): void {
  const height = (randInt(ctx.rand, 15, Math.floor(tops.stepDownM * 100)) / 100) * (0.6 + 0.4 * d);
  walk(ctx, 0, randInt(ctx.rand, 6, 14) / 10);
  const face = -randInt(ctx.rand, 50, 62) * DEG;
  walk(ctx, face, height / Math.sin(-face));
}

function buildPit(ctx: Ctx, d: number, tops: FeatureTops): void {
  const depth = (randInt(ctx.rand, 35, Math.floor(tops.pitM * 100)) / 100) * (0.6 + 0.4 * d);
  // Far wall shallower than near, so exit climbs instead of reflecting.
  const down = -randInt(ctx.rand, 34, 40) * DEG;
  const up = randInt(ctx.rand, 24, 28) * DEG;
  walk(ctx, down, depth / Math.sin(-down));
  walk(ctx, 0, randInt(ctx.rand, 8, 14) / 10);
  walk(ctx, up, depth / Math.sin(up));
}

function buildRamp(ctx: Ctx, d: number, tops: FeatureTops): void {
  const entry = ctx.y;
  // Up face deepens with difficulty, near climb bound.
  const upTop = Math.floor((tops.rampAngleRad / DEG) * 10);
  const up = randInt(ctx.rand, Math.round((12 + 6 * d) * 10), upTop) / 10;
  const upLen = randInt(ctx.rand, 8, Math.round((0.9 + 0.7 * d) * 10)) / 10;
  walk(ctx, up * DEG, upLen);
  const rise = ctx.y - entry;
  // Down face returns to entry at matched angle, never a plunge.
  const downTop = Math.min(Math.floor((tops.descentAngleRad / DEG) * 10), Math.round(up * 10) + 60);
  const downLo = Math.max(100, Math.round(up * 10) - 60);
  const down = -randInt(ctx.rand, downLo, downTop) / 10;
  walk(ctx, down * DEG, rise / Math.sin(-down * DEG));
  walk(ctx, 0, randInt(ctx.rand, 6, 12) / 10);
}

function buildDrop(ctx: Ctx, d: number, tops: FeatureTops): void {
  const height = (randInt(ctx.rand, 6, Math.floor(tops.dropM * 100)) / 100) * (0.6 + 0.4 * d);
  // Level ledge, then long landing floor settling the fall.
  walk(ctx, 0, randInt(ctx.rand, 6, 12) / 10);
  const face = -randInt(ctx.rand, 62, 74) * DEG;
  walk(ctx, face, height / Math.sin(-face));
  walk(ctx, -randInt(ctx.rand, 0, 6) * DEG, randInt(ctx.rand, 40, 55) / 10);
}

function buildSpikeRow(ctx: Ctx, d: number, tops: FeatureTops): void {
  const spikes = randInt(ctx.rand, 2, 2 + Math.round(2 * d));
  const height = (randInt(ctx.rand, 8, Math.floor(tops.spikeM * 100)) / 100) * (0.6 + 0.4 * d);
  walk(ctx, 0, randInt(ctx.rand, 2, 5) / 10);
  for (let i = 0; i < spikes; i++) {
    const width = randInt(ctx.rand, 32, 52) / 100;
    // Share keeps up face mountable by slow wheel.
    const share = randInt(ctx.rand, 4, 6) / 10;
    walk(ctx, Math.atan2(height, width * share), Math.hypot(width * share, height));
    walk(ctx, Math.atan2(-height, width * (1 - share)), Math.hypot(width * (1 - share), height));
    if (i < spikes - 1) walk(ctx, 0, randInt(ctx.rand, 3, 6) / 10);
  }
}

const BUILDERS: Record<FeatureKind, (ctx: Ctx, d: number, tops: FeatureTops) => void> = {
  rough: buildRough,
  climb: buildClimb,
  descent: buildDescent,
  'step-up': buildStepUp,
  'step-down': buildStepDown,
  pit: buildPit,
  ramp: buildRamp,
  drop: buildDrop,
  'spike-row': buildSpikeRow,
};

// Short rough piece joining two features.
function buildJoin(ctx: Ctx): void {
  const pieces = randInt(ctx.rand, 2, 3);
  for (let i = 0; i < pieces; i++) {
    const rise = randInt(ctx.rand, 8, 30) / 1000;
    const len = randInt(ctx.rand, 15, 40) / 100;
    const sign = i % 2 === 0 ? 1 : -1;
    walk(ctx, sign * Math.atan2(rise, len), Math.hypot(len, rise));
  }
}

// Weighted pick among kinds the difficulty allows; no kind twice in a row.
function pickKind(rand: Rand, d: number, last: FeatureKind | null): FeatureKind {
  const pool = KIND_ORDER.filter((kind) => FEATURE_KINDS[kind].minDifficulty <= d && kind !== last);
  const totalTenths = pool.reduce((sum, kind) => sum + Math.round(FEATURE_KINDS[kind].weight * 10), 0);
  let ticket = randInt(rand, 0, totalTenths - 1);
  for (const kind of pool) {
    ticket -= Math.round(FEATURE_KINDS[kind].weight * 10);
    if (ticket < 0) return kind;
  }
  throw new Error('kind pool exhausted');
}

export interface TrackGenerator {
  readonly seed: number;
  readonly difficulty: DifficultyName;
  // Grow line past pastX plus lookahead.
  ensure(pastX: number): void;
  // Fresh copy of the line.
  points(): TrackPoint[];
}

export function createTrack(seed: number, difficulty: DifficultyName): TrackGenerator {
  if (!(difficulty in DIFFICULTY_CURVES)) throw new Error('unknown difficulty name');
  const curve = DIFFICULTY_CURVES[difficulty];
  const safeSeed = Number.isFinite(seed) ? Math.floor(seed) : 0;
  const rand = mulberry32(safeSeed);
  const tops = deriveFeatureTops();
  const ctx: Ctx = {
    pts: [
      { x: LINE_START_X_M, y: 0 },
      { x: RUN_IN_END_X_M, y: 0 },
    ],
    x: RUN_IN_END_X_M,
    y: 0,
    rand,
  };
  let last: FeatureKind | null = null;

  function placeNext(): void {
    const d = difficultyAt(curve, ctx.x);
    const kind = pickKind(rand, d, last);
    last = kind;
    BUILDERS[kind](ctx, d, tops);
    buildJoin(ctx);
  }

  function ensure(pastX: number): void {
    if (!Number.isFinite(pastX)) throw new Error('ensure needs a finite x');
    while (ctx.x < pastX + LOOKAHEAD_M) placeNext();
  }

  function points(): TrackPoint[] {
    return ctx.pts.map((p) => ({ ...p }));
  }

  return Object.freeze({ seed: safeSeed, difficulty, ensure, points });
}
