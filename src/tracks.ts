// Endless angular track from seed and difficulty setting.
// All geometry stays in whole millimetres, so one seed gives one line on each engine.
import type { TrackPoint } from './physics.ts';
import {
  DAMPER_N_S_M,
  GRAVITY_MS2,
  LEAGUES,
  ROLLING_RESISTANCE,
  TOTAL_MASS_KG,
  TRAVEL_M,
  TYRE_FRICTION,
  WHEEL_RADIUS_M,
} from './physics-inputs.ts';

export type DifficultyName = 'easy' | 'medium' | 'hard';

export type FeatureKind = 'rough' | 'climb' | 'descent' | 'stepUp' | 'stepDown' | 'pit' | 'ramp' | 'drop' | 'spikeRow';

// Caps of each feature range, in metres or as rise over run.
export type TrackLimits = {
  climbRatio: number;
  descentRatio: number;
  stepUpM: number;
  stepDownM: number;
  dropM: number;
  rampM: number;
  pitWidthM: number;
  spikeM: number;
};

export type Track = {
  readonly points: TrackPoint[];
  extendTo(xM: number): void;
};

// Gravity levels of the game setting, game.yaml.
const GRAVITY_LEVELS = [0.5, 0.75, 1, 1.25, 1.5];

// Safety factors over the physical limits, one per range.
const CLIMB_SAFETY = 0.8; // share of torque-limited slope each climb takes
const DESCENT_FRACTION = 0.6; // share of friction slope each descent takes
const STEP_GEOMETRY = 0.65; // share of wheel radius each step up reaches
const STEP_MOMENTUM = 0.5; // share of lift energy each step takes from top speed
const SPIKE_GEOMETRY = 0.5; // share of wheel radius each spike reaches
const SPIKE_MOMENTUM = 0.25; // share of hop energy each spike takes from top speed
const PIT_SAFETY = 0.55; // share of jump range each pit gap takes
// Landing speed credit over one stroke of the two dampers, per landing kind.
const LANDING_CREDIT = { step: 1.3, ramp: 2, drop: 3 };

const RUN_IN_MM = 25000;
const START_X_MM = -5000;

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 10), 7 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randInt(rng: () => number, lo: number, hi: number): number {
  return lo + Math.floor(rng() * (hi - lo + 1));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function clamp(value: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, value));
}

// Each top comes from the league and gravity pair that limits it most.
export function deriveLimits(): TrackLimits {
  // Climb first, because the pit and the ramp take their launch angle from it.
  let climbRatio = TYRE_FRICTION;
  for (const league of Object.values(LEAGUES)) {
    for (const level of GRAVITY_LEVELS) {
      const weightN = TOTAL_MASS_KG * GRAVITY_MS2 * level;
      const driveN = league.wheelTorqueNm / WHEEL_RADIUS_M;
      const sinMax = Math.max(0, driveN / weightN - ROLLING_RESISTANCE);
      const sinSafe = sinMax * CLIMB_SAFETY;
      const ratio = sinSafe >= 1 ? TYRE_FRICTION : sinSafe / Math.sqrt(1 - sinSafe * sinSafe);
      climbRatio = Math.min(climbRatio, ratio);
    }
  }
  const sinLaunch = climbRatio / Math.sqrt(1 + climbRatio * climbRatio);
  let stepUpM = STEP_GEOMETRY * WHEEL_RADIUS_M;
  let spikeM = SPIKE_GEOMETRY * WHEEL_RADIUS_M;
  let stepDownM = Number.POSITIVE_INFINITY;
  let dropM = Number.POSITIVE_INFINITY;
  let rampM = Number.POSITIVE_INFINITY;
  let pitWidthM = Number.POSITIVE_INFINITY;
  for (const league of Object.values(LEAGUES)) {
    for (const level of GRAVITY_LEVELS) {
      const g = GRAVITY_MS2 * level;
      const v = league.topSpeedMs;
      // Steps and spikes need lift energy from the top speed.
      stepUpM = Math.min(stepUpM, (STEP_MOMENTUM * v * v) / (2 * g));
      spikeM = Math.min(spikeM, (SPIKE_MOMENTUM * v * v) / (2 * g));
      // Landing speed the dampers stop within suspension stroke.
      const landBase = (2 * DAMPER_N_S_M * TRAVEL_M) / TOTAL_MASS_KG;
      // Squares stay products, because engines may round ** differently.
      const stepLand = LANDING_CREDIT.step * landBase;
      const dropLand = LANDING_CREDIT.drop * landBase;
      const rampLand = LANDING_CREDIT.ramp * landBase;
      stepDownM = Math.min(stepDownM, (stepLand * stepLand) / (2 * g));
      dropM = Math.min(dropM, (dropLand * dropLand) / (2 * g));
      // Ramp launch adds launch speed share to landing fall.
      const launch = v * sinLaunch;
      rampM = Math.min(rampM, Math.max(0, rampLand * rampLand - launch * launch) / (2 * g));
      // Pit gap takes share of jump range at lip angle.
      const range = (v * v * 2 * climbRatio) / ((1 + climbRatio * climbRatio) * g);
      pitWidthM = Math.min(pitWidthM, PIT_SAFETY * range);
    }
  }
  return {
    climbRatio,
    descentRatio: DESCENT_FRACTION * TYRE_FRICTION,
    stepUpM,
    stepDownM,
    dropM,
    rampM,
    pitWidthM,
    spikeM,
  };
}

const LIMITS = deriveLimits();

// Difficulty setting sets start level, top level and distance to top.
// Easy stays below Medium; Hard starts above Medium, reaches top sooner.
const CURVES: Record<DifficultyName, { start: number; top: number; rampM: number }> = {
  easy: { start: 0.05, top: 0.45, rampM: 400 },
  medium: { start: 0.2, top: 0.75, rampM: 300 },
  hard: { start: 0.55, top: 1, rampM: 200 },
};

function difficultyAt(xM: number, setting: DifficultyName): number {
  const curve = CURVES[setting];
  return curve.start + (curve.top - curve.start) * clamp(xM / curve.rampM, 0, 1);
}

type Builder = {
  points: TrackPoint[];
  x: number;
  y: number;
  prevDx: number;
  prev2Dx: number;
  prevDy: number;
  d: number;
  rng: () => number;
};

// One straight segment. The line keeps x strictly increasing, never joins two
// segments of one slope, and never repeats one length three times in a row.
function push(b: Builder, dx: number, dy: number): void {
  let run = dx;
  if (run === b.prevDx && run === b.prev2Dx) run += 1;
  let rise = dy;
  if (b.prevDx * rise - b.prevDy * run === 0) rise += rise >= 0 ? 1 : -1;
  b.x += run;
  b.y += rise;
  b.points.push({ x: b.x / 1000, y: b.y / 1000 });
  b.prev2Dx = b.prevDx;
  b.prevDx = run;
  b.prevDy = rise;
}

function buildRough(b: Builder): void {
  const count = 4 + Math.round(6 * b.d);
  const rMax = Math.min(0.08 + 0.25 * b.d, 0.9 * LIMITS.climbRatio);
  let sign = b.rng() < 0.5 ? 1 : -1;
  for (let i = 0; i < count; i += 1) {
    const dx = randInt(b.rng, 250, 650);
    const ratio = rMax * lerp(0.4, 1, b.rng());
    const dy = sign * Math.max(1, Math.round(dx * ratio));
    push(b, dx, dy);
    sign = -sign;
  }
}

function buildClimb(b: Builder): void {
  const count = b.rng() < 0.5 ? 1 : 2;
  const rMin = lerp(0.05, 0.12, b.d);
  const rMax = LIMITS.climbRatio * lerp(0.55, 1, b.d);
  for (let i = 0; i < count; i += 1) {
    const dx = randInt(b.rng, 1500, 4000);
    const dy = Math.max(1, Math.round(dx * lerp(rMin, rMax, b.rng())));
    push(b, dx, dy);
  }
}

function buildDescent(b: Builder): void {
  const count = b.rng() < 0.5 ? 1 : 2;
  const rMin = lerp(0.05, 0.12, b.d);
  const rMax = LIMITS.descentRatio * lerp(0.55, 1, b.d);
  for (let i = 0; i < count; i += 1) {
    const dx = randInt(b.rng, 1500, 4000);
    const dy = -Math.max(1, Math.round(dx * lerp(rMin, rMax, b.rng())));
    push(b, dx, dy);
  }
}

function buildStepUp(b: Builder): void {
  const height = Math.max(1, Math.round(1000 * LIMITS.stepUpM * lerp(0.45, 1, b.d) * lerp(0.85, 1, b.rng())));
  push(b, randInt(b.rng, 40, 150), height);
  push(b, randInt(b.rng, 300, 900), 0);
}

function buildStepDown(b: Builder): void {
  const height = Math.max(1, Math.round(1000 * LIMITS.stepDownM * lerp(0.4, 1, b.d) * lerp(0.85, 1, b.rng())));
  push(b, randInt(b.rng, 40, 150), -height);
  push(b, randInt(b.rng, 300, 900), 0);
}

function buildDrop(b: Builder): void {
  const height = Math.max(1, Math.round(1000 * LIMITS.dropM * lerp(0.45, 1, b.d) * lerp(0.85, 1, b.rng())));
  push(b, randInt(b.rng, 60, 160), -height);
  // Landing slope takes fall; drop runs deeper than step down.
  const dx = randInt(b.rng, 1200, 2600);
  push(b, dx, -Math.max(1, Math.round(dx * lerp(0.12, 0.3, b.d))));
}

function buildRamp(b: Builder): void {
  const count = b.rng() < 0.5 ? 1 : 2;
  const rMax = LIMITS.climbRatio * lerp(0.6, 1, b.d);
  let height = 0;
  const cap = Math.round(1000 * LIMITS.rampM);
  for (let i = 0; i < count; i += 1) {
    const dx = randInt(b.rng, 1000, 2800);
    let dy = Math.max(1, Math.round(dx * rMax * lerp(0.5, 1, b.rng())));
    if (height + dy > cap) dy = Math.max(0, cap - height);
    if (dy === 0) break;
    push(b, dx, dy);
    height += dy;
  }
  // Kicker face drops away; bike launches from top.
  push(b, randInt(b.rng, 150, 400), -(200 + randInt(b.rng, 0, 300)));
}

function buildPit(b: Builder): void {
  // Lip launches bike over hole; walls stay too steep to climb back out.
  const lipDx = randInt(b.rng, 700, 1400);
  const lipRise = Math.max(1, Math.round(lipDx * LIMITS.climbRatio * lerp(0.5, 1, b.d)));
  push(b, lipDx, lipRise);
  const below = Math.round(1000 * lerp(0.5, 1, b.d));
  const gap = Math.max(100, Math.round(1000 * LIMITS.pitWidthM * lerp(0.35, 1, b.d) * lerp(0.8, 1, b.rng())));
  const nearDx = randInt(b.rng, 50, 110);
  const farDx = randInt(b.rng, 50, 110);
  push(b, nearDx, -(lipRise + below));
  push(b, Math.max(50, gap - nearDx - farDx), 0);
  const fall = Math.round(300 * b.rng());
  push(b, farDx, below - fall);
}

function buildSpikeRow(b: Builder): void {
  const count = 2 + Math.round(4 * b.d);
  for (let i = 0; i < count; i += 1) {
    const height = Math.max(1, Math.round(1000 * LIMITS.spikeM * lerp(0.35, 1, b.d) * lerp(0.8, 1, b.rng())));
    push(b, randInt(b.rng, 40, 90), height);
    push(b, randInt(b.rng, 60, 140), -height);
  }
}

type FeatureDef = { minD: number; weight: number; build: (b: Builder) => void };

const FEATURES: Record<FeatureKind, FeatureDef> = {
  rough: { minD: 0, weight: 3, build: buildRough },
  climb: { minD: 0, weight: 2, build: buildClimb },
  descent: { minD: 0, weight: 2, build: buildDescent },
  stepUp: { minD: 0.08, weight: 2, build: buildStepUp },
  spikeRow: { minD: 0.15, weight: 2, build: buildSpikeRow },
  ramp: { minD: 0.25, weight: 2, build: buildRamp },
  stepDown: { minD: 0.35, weight: 1, build: buildStepDown },
  pit: { minD: 0.45, weight: 1, build: buildPit },
  drop: { minD: 0.6, weight: 1, build: buildDrop },
};

const KINDS = Object.keys(FEATURES) as FeatureKind[];

// Weighted pick among kinds difficulty allows, never one kind twice in a row.
function pickKind(b: Builder, last: FeatureKind | null): FeatureKind {
  let total = 0;
  for (const kind of KINDS) {
    const def = FEATURES[kind];
    if (def.minD <= b.d && kind !== last) total += def.weight;
  }
  let r = Math.floor(b.rng() * total);
  for (const kind of KINDS) {
    const def = FEATURES[kind];
    if (def.minD > b.d || kind === last) continue;
    r -= def.weight;
    if (r < 0) return kind;
  }
  return 'rough';
}

// A short rough piece joins two features.
function appendConnector(b: Builder): void {
  const count = 3 + randInt(b.rng, 0, 2);
  let sign = b.rng() < 0.5 ? 1 : -1;
  for (let i = 0; i < count; i += 1) {
    const dx = randInt(b.rng, 150, 600);
    const ratio = (0.06 + 0.06 * b.d) * lerp(0.4, 1, b.rng());
    push(b, dx, sign * Math.max(1, Math.round(dx * ratio)));
    sign = -sign;
  }
}

export function createTrack(seed: number, difficulty: DifficultyName): Track {
  const points: TrackPoint[] = [
    { x: START_X_MM / 1000, y: 0 },
    { x: RUN_IN_MM / 1000, y: 0 },
  ];
  const b: Builder = {
    points,
    x: RUN_IN_MM,
    y: 0,
    prevDx: RUN_IN_MM - START_X_MM,
    prev2Dx: 0,
    prevDy: 0,
    d: 0,
    rng: mulberry32(seed),
  };
  let last: FeatureKind | null = null;
  return {
    points,
    extendTo(xM: number): void {
      const target = Math.round(xM * 1000);
      while (b.x < target) {
        b.d = difficultyAt(b.x / 1000, difficulty);
        const kind = pickKind(b, last);
        last = kind;
        FEATURES[kind].build(b);
        appendConnector(b);
      }
    },
  };
}

// One kind alone on a flat line, with a flat run-out. The headless pass checks build their lines with it.
export function singleFeatureLine(kind: FeatureKind, d: number, seed: number): { points: TrackPoint[]; endX: number } {
  const points: TrackPoint[] = [
    { x: START_X_MM / 1000, y: 0 },
    { x: 15, y: 0 },
  ];
  const b: Builder = {
    points,
    x: 15000,
    y: 0,
    prevDx: 20000,
    prev2Dx: 0,
    prevDy: 0,
    d: clamp(d, 0, 1),
    rng: mulberry32(seed),
  };
  FEATURES[kind].build(b);
  const endX = b.x / 1000;
  push(b, 12500, 0);
  push(b, 12500, 0);
  return { points, endX };
}
