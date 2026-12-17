// Tracks layer. One endless angular line from one seed. Units m, y up. No clock, no DOM.

import type { LeagueKey } from './bike-inputs.ts';
import { LEAGUES } from './bike-inputs.ts';
import type { Controls, TrackPoint } from './physics.ts';
import { createWorld, STEP_DT } from './physics.ts';

export type DifficultyKey = 'easy' | 'medium' | 'hard';

export interface DifficultyCurve {
  start: number;
  top: number;
  distanceToTopM: number;
}

// Easy stays under Medium everywhere. Hard starts over Medium, tops sooner.
export const DIFFICULTY_CURVES: Record<DifficultyKey, DifficultyCurve> = {
  easy: { start: 0.05, top: 0.45, distanceToTopM: 350 },
  medium: { start: 0.3, top: 0.75, distanceToTopM: 250 },
  hard: { start: 0.8, top: 1, distanceToTopM: 120 },
};

// Flat run-in past spawn before first feature, in metres.
export const RUN_IN_M = 30;
const TRACK_START_X_M = -12;
const RUN_IN_POINT_STEP_M = 1;
// Drawn size: top x (0.3 + 0.6 d) x (0.7 + 0.3 u), under top at any difficulty.
const SIZE_LO_FRAC = 0.3;
const SIZE_D_GAIN = 0.6;
const SIZE_U_LO = 0.7;
const SIZE_U_GAIN = 0.3;

export type FeatureKindName =
  'rough' | 'climb' | 'descent' | 'step-up' | 'step-down' | 'pit' | 'ramp' | 'drop' | 'spike-row';

export interface FeatureKind {
  name: FeatureKindName;
  minDifficulty: number;
  weight: number;
}

export const FEATURE_KINDS: readonly FeatureKind[] = [
  { name: 'rough', minDifficulty: 0, weight: 3 },
  { name: 'climb', minDifficulty: 0.05, weight: 2 },
  { name: 'descent', minDifficulty: 0.05, weight: 2 },
  { name: 'step-up', minDifficulty: 0.2, weight: 2 },
  { name: 'step-down', minDifficulty: 0.25, weight: 2 },
  { name: 'pit', minDifficulty: 0.4, weight: 1.5 },
  { name: 'ramp', minDifficulty: 0.5, weight: 1.5 },
  { name: 'drop', minDifficulty: 0.65, weight: 1 },
  { name: 'spike-row', minDifficulty: 0.8, weight: 1 },
];

// Mulberry32 from the seed. All shape randomness draws integers via nextInt.
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return (): number => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Integer draw in [lo, hi], closed. All randomness flows through this.
function nextInt(rnd: () => number, lo: number, hi: number): number {
  return lo + Math.floor(rnd() * (hi - lo + 1));
}

// Round to whole millimetres, as the track rule requires.
function mm(v: number): number {
  return Math.round(v * 1000) / 1000;
}

interface ShapeRng {
  f: () => number;
  int: (lo: number, hi: number) => number;
}

function shapeRng(rnd: () => number): ShapeRng {
  return { f: rnd, int: (lo, hi) => nextInt(rnd, lo, hi) };
}

// Feature geometry: straight segments from origin (x0, y0); size s scales all.
function buildRaw(kind: FeatureKindName, s: number, x0: number, y0: number, rng: ShapeRng): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  const push = (x: number, y: number): void => {
    out.push([x, y]);
  };
  switch (kind) {
    case 'rough': {
      const len = 4 + 8 * s;
      const band = 0.16 * s;
      let x = x0;
      let y = y0;
      while (x < x0 + len - 0.3) {
        const dx = 0.15 + 0.35 * rng.f();
        const lift = y - y0;
        let dir = rng.int(0, 1) === 0 ? -1 : 1;
        if (lift > band) dir = -1;
        if (lift < -band) dir = 1;
        const dy = dir * (0.03 + 0.12 * rng.f()) * s;
        x += dx;
        y += dy;
        push(x, y);
      }
      push(x0 + len, y0);
      break;
    }
    case 'climb': {
      const rise = 2.2 * s;
      const run = rise / Math.tan((21 * Math.PI) / 180);
      push(x0 + run, y0 + rise);
      break;
    }
    case 'descent': {
      const drop = 2 * s;
      const run = drop / Math.tan((21 * Math.PI) / 180);
      push(x0 + run, y0 - drop);
      break;
    }
    case 'step-up': {
      const h = 0.4 * s;
      const riserX = Math.max(0.03, 0.07 * s);
      push(x0 + 0.5 * s, y0);
      push(x0 + 0.5 * s + riserX, y0 + h);
      push(x0 + 0.5 * s + riserX + 0.7 * s, y0 + h);
      break;
    }
    case 'step-down': {
      const h = 0.4 * s;
      const fallX = Math.max(0.03, 0.07 * s);
      push(x0 + 0.5 * s, y0);
      push(x0 + 0.5 * s + fallX, y0 - h);
      push(x0 + 0.5 * s + fallX + 0.7 * s, y0 - h);
      break;
    }
    case 'pit': {
      const depth = 1.1 * s;
      const wall = depth / Math.tan((43 * Math.PI) / 180);
      push(x0 + wall, y0 - depth);
      push(x0 + wall + 0.6 * s, y0 - depth);
      push(x0 + 2 * wall + 0.6 * s, y0);
      break;
    }
    case 'ramp': {
      const rise = 1.15 * s;
      const run = 3.4 * s;
      push(x0 + run, y0 + rise);
      push(x0 + run + 0.35 * s, y0);
      break;
    }
    case 'drop': {
      const h = 1.3 * s;
      const edgeX = Math.max(0.03, 0.06 * s);
      push(x0 + 0.6 * s, y0);
      push(x0 + 0.6 * s + edgeX, y0 - h);
      break;
    }
    case 'spike-row': {
      const pitch = 0.6 * s;
      const h = 0.2 * s;
      const count = Math.min(8, Math.max(3, Math.round(2 + 4 * s)));
      let x = x0;
      const y = y0;
      for (let i = 0; i < count; i++) {
        push(x + pitch / 2, y + h);
        x += pitch / 2;
        push(x + pitch / 2, y);
        x += pitch / 2;
      }
      break;
    }
  }
  return out;
}

// Feature at origin as millimetre points, x forced to increase; origin excluded.
export function buildFeature(
  kind: FeatureKindName,
  s: number,
  x0: number,
  y0: number,
  rnd: () => number,
): TrackPoint[] {
  const raw = buildRaw(kind, s, x0, y0, shapeRng(rnd));
  const out: TrackPoint[] = [];
  let prevX = x0;
  for (const [rx, ry] of raw) {
    let x = mm(rx);
    const y = mm(ry);
    if (x <= prevX) x = prevX + 0.001;
    out.push({ x, y });
    prevX = x;
  }
  return out;
}

// Short rough piece joining two features.
function connectorPoints(x0: number, y0: number, rnd: () => number): TrackPoint[] {
  const rng = shapeRng(rnd);
  const n = rng.int(2, 4);
  const out: TrackPoint[] = [];
  let x = x0;
  let y = y0;
  const band = 0.06;
  for (let i = 0; i < n; i++) {
    let dir = rng.int(0, 1) === 0 ? -1 : 1;
    const lift = y - y0;
    if (lift > band) dir = -1;
    if (lift < -band) dir = 1;
    x += 0.25 + 0.4 * rng.f();
    y += dir * (0.08 + 0.14 * rng.f());
    out.push({ x: mm(x), y: mm(y) });
  }
  return out;
}

export interface TrackGenerator {
  // Full line so far, flat run-in first. Grows on ensureAhead only.
  readonly points: readonly TrackPoint[];
  // Add features until line passes targetX.
  ensureAhead(targetX: number): void;
}

// Difficulty level at track x, on curve of setting.
function difficultyAt(curve: DifficultyCurve, x: number): number {
  if (x <= RUN_IN_M) return curve.start;
  const t = Math.min(1, (x - RUN_IN_M) / curve.distanceToTopM);
  return curve.start + (curve.top - curve.start) * t;
}

// Advanced kinds gain weight as level rises; plain kinds stay flat.
const WEIGHT_BIAS_FLOOR = 0.4;
const WEIGHT_BIAS_GAIN = 1.6;

function kindWeight(kind: FeatureKind, level: number): number {
  if (kind.minDifficulty <= 0) return kind.weight;
  return kind.weight * (WEIGHT_BIAS_FLOOR + WEIGHT_BIAS_GAIN * level);
}

function pickKind(
  kinds: readonly FeatureKind[],
  last: FeatureKindName | null,
  level: number,
  rnd: () => number,
): FeatureKind {
  const pool = kinds.filter((k) => k.name !== last);
  const lastKindInPool = pool[pool.length - 1];
  if (!lastKindInPool) throw new Error('tracks: empty kind pool');
  let total = 0;
  for (const k of pool) total += kindWeight(k, level);
  let roll = rnd() * total;
  for (const k of pool) {
    roll -= kindWeight(k, level);
    // Float residue lands on the last pooled kind.
    if (roll < 0) return k;
  }
  return lastKindInPool;
}

export interface TrackOptions {
  seed: number;
  difficulty: DifficultyKey;
}

export function createTrackGenerator(options: TrackOptions): TrackGenerator {
  const curve = DIFFICULTY_CURVES[options.difficulty];
  const rnd = mulberry32(options.seed);
  const points: TrackPoint[] = [];
  // Flat run-in at y 0, wide enough for the spawn span of physics.
  for (let x = TRACK_START_X_M; x < RUN_IN_M; x += RUN_IN_POINT_STEP_M) {
    points.push({ x: mm(x), y: 0 });
  }
  points.push({ x: mm(RUN_IN_M), y: 0 });
  let lastKind: FeatureKindName | null = null;

  const append = (pts: TrackPoint[]): void => {
    let prevX = points[points.length - 1]?.x ?? -Infinity;
    for (const p of pts) {
      if (!(p.x > prevX)) throw new Error(`tracks: x must strictly increase past ${prevX}`);
      points.push(p);
      prevX = p.x;
    }
  };

  const generator: TrackGenerator = {
    points,
    ensureAhead(targetX: number): void {
      let guard = 0;
      while ((points[points.length - 1]?.x ?? -Infinity) < targetX) {
        if (++guard > 10000) throw new Error('tracks: feature loop did not converge');
        const head = points[points.length - 1];
        if (!head) break;
        const level = difficultyAt(curve, head.x);
        const allowed = FEATURE_KINDS.filter((k) => k.minDifficulty <= level);
        const kind = pickKind(allowed.length > 0 ? allowed : FEATURE_KINDS.slice(0, 1), lastKind, level, rnd);
        lastKind = kind.name;
        const top = rangeTopOf(kind.name);
        const size = top * (SIZE_LO_FRAC + SIZE_D_GAIN * level) * (SIZE_U_LO + SIZE_U_GAIN * rnd());
        append(buildFeature(kind.name, size, head.x, head.y, rnd));
        const tail = points[points.length - 1];
        if (tail) append(connectorPoints(tail.x, tail.y, rnd));
      }
    },
  };
  return generator;
}

// Range tops from what bike can do: probes over every league and gravity pair.
const PROBE_LEAGUES: readonly LeagueKey[] = ['100cc', '175cc', '220cc', '325cc'];
const PROBE_GRAVITIES: readonly number[] = [0.5, 0.75, 1, 1.25, 1.5];
// Ladder walked up from smallest size; top stops at first failure.
const PROBE_LADDER: readonly number[] = [0.1, 0.14, 0.2, 0.28, 0.38, 0.5, 0.65, 0.8, 1, 1.3, 1.6, 2, 2.5];
const PROBE_FEATURE_X_M = 12;
const PROBE_APPROACH_M = 30;
const PROBE_RUNOUT_M = 35;
const PROBE_TIMEOUT_S = 14;
const PROBE_CLEAR_M = 6;
// Fixed shape seed per probe, so ladder steps compare equal shapes.
const PROBE_SHAPE_SEED = 975311;

function isolatedTrack(kind: FeatureKindName, s: number): { track: TrackPoint[]; endX: number } {
  const track: TrackPoint[] = [];
  for (let x = -PROBE_APPROACH_M; x < PROBE_FEATURE_X_M; x += 1) {
    track.push({ x: mm(x), y: 0 });
  }
  track.push({ x: mm(PROBE_FEATURE_X_M), y: 0 });
  const feature = buildFeature(kind, s, PROBE_FEATURE_X_M, 0, mulberry32(PROBE_SHAPE_SEED));
  track.push(...feature);
  const tail = feature[feature.length - 1];
  const endX = tail?.x ?? PROBE_FEATURE_X_M;
  const y = tail?.y ?? 0;
  for (let x = Math.ceil(endX) + 1; x < endX + PROBE_RUNOUT_M; x += 1) {
    track.push({ x: mm(x), y: mm(y) });
  }
  return { track, endX };
}

// Probe rider: cruise speed as fraction of top speed, nose held under limits.
const PROBE_SPEED_FRAC = 0.6;
const PROBE_NOSE_LIFT_RAD = 0.45;
const PROBE_NOSE_BRAKE_RAD = 0.9;

// Probe run: rider arrives at cruise speed, holds gas, keeps nose down.
// Pass means no crash and clear progress past feature.
function probePasses(kind: FeatureKindName, s: number, league: LeagueKey, gravityLevel: number): boolean {
  const { track, endX } = isolatedTrack(kind, s);
  const world = createWorld({ league: LEAGUES[league], gravityLevel, track });
  const v0 = PROBE_SPEED_FRAC * LEAGUES[league].topSpeedMs;
  const bike = world.bike;
  bike.frame.vel.x = v0;
  bike.front.vel.x = v0;
  bike.rear.vel.x = v0;
  bike.front.spinRate = -v0 / bike.front.radius;
  bike.rear.spinRate = -v0 / bike.rear.radius;
  const maxSteps = Math.ceil(PROBE_TIMEOUT_S / STEP_DT);
  for (let i = 0; i < maxSteps; i++) {
    const angle = bike.frame.angle;
    const controls: Controls =
      angle > PROBE_NOSE_BRAKE_RAD
        ? { throttle: -1, lean: 0 }
        : angle > PROBE_NOSE_LIFT_RAD
          ? { throttle: 0, lean: 0 }
          : { throttle: 1, lean: 0 };
    world.step(controls);
    if (world.crashed) return false;
    if (bike.front.pos.x > endX + PROBE_CLEAR_M) return true;
  }
  return false;
}

const probeCache = new Map<string, boolean>();

function probeCached(kind: FeatureKindName, s: number, league: LeagueKey, gravityLevel: number): boolean {
  const key = `${kind}|${s}|${league}|${gravityLevel}`;
  const hit = probeCache.get(key);
  if (hit !== undefined) return hit;
  const ok = probePasses(kind, s, league, gravityLevel);
  probeCache.set(key, ok);
  return ok;
}

const topCache = new Map<FeatureKindName, number>();

// Top of one kind: largest ladder size every pair passes with all smaller
// sizes; minimum over pairs, so limiting pair owns top.
export function rangeTopOf(kind: FeatureKindName): number {
  const cached = topCache.get(kind);
  if (cached !== undefined) return cached;
  let top = Infinity;
  for (const league of PROBE_LEAGUES) {
    for (const gravityLevel of PROBE_GRAVITIES) {
      let best = 0;
      for (const s of PROBE_LADDER) {
        if (!probeCached(kind, s, league, gravityLevel)) break;
        best = s;
      }
      if (best === 0) {
        throw new Error(`tracks: no probe size passes ${kind} on ${league} at ${gravityLevel}G`);
      }
      top = Math.min(top, best);
    }
  }
  topCache.set(kind, top);
  return top;
}
