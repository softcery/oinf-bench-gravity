export type Difficulty = number;

export interface DifficultyCurve {
  start: number;
  top: number;
  distance: number;
}

export interface TrackPoint {
  x: number;
  y: number;
}

const RUN_IN = 16;
const TRACK_START_X = 0;
const EVENT_CELL = 5;
const EVENT_REACH = 10;
const MIN_DX = 0.02;
const EPS = 1e-6;
const MIN_EVENT_X = RUN_IN + 8;
const EASE_LENGTH = 8;
const NOISE_ORIGIN = RUN_IN;

function clamp(value: number, low: number, high: number): number {
  return Math.max(low, Math.min(high, value));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function difficultyCurve(setting: number): DifficultyCurve {
  if (!Number.isFinite(setting)) throw new Error('difficulty is not finite');
  const s = clamp(setting, 0, 1);
  return {
    start: s,
    top: 1 - (1 - s) * 0.45,
    distance: lerp(1200, 500, s),
  };
}

interface Octave {
  length: number;
  amplitude: number;
}

interface TerrainParams {
  octaves: readonly Octave[];
  sampleMin: number;
  sampleMax: number;
  samplePower: number;
  eventChance: number;
  eventAmp: number;
  wallMin: number;
  wallMax: number;
  mesaProb: number;
  mesaMax: number;
}

interface TrackEvent {
  s: number;
  wL: number;
  wR: number;
  p: number;
  amp: number;
}

function hashUnit(seed: number, index: number): number {
  let h = (Math.imul(index | 0, 0x9e3779b1) + Math.imul(seed | 0, 0x85ebca6b)) >>> 0;
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b) >>> 0;
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35) >>> 0;
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

function valueNoise(seed: number, x: number): number {
  const cell = Math.floor(x);
  const fraction = x - cell;
  const a = hashUnit(seed, cell) * 2 - 1;
  const b = hashUnit(seed, cell + 1) * 2 - 1;
  return a + (b - a) * fraction;
}

function terrainParams(difficulty: number): TerrainParams {
  const d = clamp(difficulty, 0, 1);
  return {
    octaves: [
      { length: 26, amplitude: lerp(4.1, 5.95, d) },
      { length: 8, amplitude: lerp(2.33, 3.63, d) },
      { length: 2.5, amplitude: lerp(1.53, 2.42, d) },
      { length: 0.85, amplitude: lerp(0.73, 1.26, d) },
      { length: 0.32, amplitude: lerp(0.27, 0.54, d) },
    ],
    sampleMin: lerp(0.14, 0.1, d),
    sampleMax: lerp(3, 2.4, d),
    samplePower: lerp(1.8, 1.7, d),
    eventChance: lerp(0.25, 0.64, d * d),
    eventAmp: 2.6 + 1.6 * d * d,
    wallMin: lerp(0.055, 0.035, d),
    wallMax: lerp(0.32, 0.22, d),
    mesaProb: lerp(0.3, 0.45, d),
    mesaMax: lerp(2.8, 2.2, d),
  };
}

function fbm(seed: number, x: number, params: TerrainParams): number {
  let sum = 0;
  for (let i = 0; i < params.octaves.length; i += 1) {
    const octave = params.octaves[i];
    if (!octave) continue;
    const octaveSeed = (seed ^ Math.imul(i + 1, 0x9e3779b1)) >>> 0;
    sum += octave.amplitude * valueNoise(octaveSeed, x / octave.length);
  }
  return sum;
}

function eventHeight(events: readonly TrackEvent[], x: number): number {
  let y = 0;
  for (const event of events) {
    const end = event.s + event.wL + event.p + event.wR;
    if (x <= event.s || x >= end) continue;
    if (x < event.s + event.wL) {
      y += (event.amp * (x - event.s)) / event.wL;
    } else if (x <= event.s + event.wL + event.p) {
      y += event.amp;
    } else {
      y += (event.amp * (end - x)) / event.wR;
    }
  }
  return y;
}

function required<T>(value: T | undefined): T {
  if (value === undefined) throw new Error('missing value');
  return value;
}

function wholeMillimetres(value: number): number {
  return Math.round(value * 1000) / 1000;
}

export class Mulberry32 {
  #state: number;

  constructor(seed: number) {
    if (!Number.isFinite(seed)) throw new Error('seed is not finite');
    this.#state = Math.trunc(seed) >>> 0;
  }

  nextUint32(): number {
    this.#state = (this.#state + 0x6d2b79f5) >>> 0;
    let value = this.#state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return (value ^ (value >>> 14)) >>> 0;
  }

  nextInt(limit: number): number {
    if (!Number.isInteger(limit) || limit <= 0) throw new Error('random limit must be a positive integer');
    return Math.floor((this.nextUint32() / 0x100000000) * limit);
  }
}

export class TrackGenerator {
  readonly seed: number;
  readonly setting: number;
  #points: TrackPoint[] = [];
  #rng: Mulberry32;
  #lastX = 0;
  #baseX = RUN_IN;
  #nextBaseX: number;
  #nextCell: number;
  #pending: number[] = [];
  #eventCache = new Map<number, TrackEvent | null>();
  #origin: number;

  constructor(seed: number, difficulty: Difficulty) {
    if (!Number.isFinite(seed)) throw new Error('seed is not finite');
    if (!Number.isFinite(difficulty)) throw new Error('difficulty is not finite');
    this.seed = Math.trunc(seed) >>> 0;
    this.setting = clamp(difficulty, 0, 1);
    this.#rng = new Mulberry32(this.seed);
    this.#origin = fbm(this.seed, NOISE_ORIGIN, terrainParams(this.difficultyAt(NOISE_ORIGIN)));
    this.#pushPoint(-RUN_IN, 0);
    this.#pushPoint(TRACK_START_X, 0);
    this.#pushPoint(RUN_IN, 0);
    this.#nextCell = Math.floor(RUN_IN / EVENT_CELL) - 1;
    this.#nextBaseX = this.#baseX + this.#sampleStep(this.#baseX);
  }

  get points(): readonly TrackPoint[] {
    return Object.freeze([...this.#points]);
  }

  get startX(): number {
    return TRACK_START_X;
  }

  difficultyAt(x: number): number {
    const curve = difficultyCurve(this.setting);
    const progress = clamp(x / curve.distance, 0, 1);
    return curve.start + (curve.top - curve.start) * progress;
  }

  extendTo(x: number): void {
    if (!Number.isFinite(x)) throw new Error('track extent is not finite');
    this.#scanCells(x + EVENT_REACH);
    let guard = 0;
    while (this.#lastX < x) {
      guard += 1;
      if (guard > 1000000) throw new Error('track extension did not advance');
      while (this.#pending.length > 0 && required(this.#pending[0]) <= this.#lastX + EPS) {
        this.#pending.shift();
      }
      let skipGuard = 0;
      while (this.#nextBaseX <= this.#lastX + MIN_DX || this.#insideFootprint(this.#nextBaseX)) {
        skipGuard += 1;
        if (skipGuard > 10000) break;
        this.#advanceBase();
      }
      const criticalX = this.#pending[0] ?? Number.POSITIVE_INFINITY;
      const baseX = this.#nextBaseX;
      if (baseX <= criticalX) {
        this.#pushPoint(baseX, this.#heightAt(baseX));
        this.#baseX = baseX;
        this.#advanceBase();
      } else {
        this.#pushPoint(criticalX, this.#heightAt(criticalX));
        this.#pending.shift();
      }
    }
  }

  extendAhead(x: number, ahead = 30): void {
    this.extendTo(x + ahead);
  }

  #sampleStep(x: number): number {
    const params = terrainParams(this.difficultyAt(x));
    const roll = this.#rng.nextUint32() / 0x100000000;
    return params.sampleMin + (params.sampleMax - params.sampleMin) * roll ** params.samplePower;
  }

  #advanceBase(): void {
    const from = Math.max(this.#baseX, this.#nextBaseX);
    this.#baseX = from;
    this.#nextBaseX = from + this.#sampleStep(from);
  }

  #eventForCell(cell: number): TrackEvent | null {
    if (this.#eventCache.has(cell)) return this.#eventCache.get(cell) ?? null;
    const startSeed = (this.seed + 0x1234567) >>> 0;
    const h1 = hashUnit(startSeed, cell * 7 + 1);
    const s0 = cell * EVENT_CELL + EVENT_CELL * hashUnit(startSeed, cell * 7 + 2) * 0.65;
    const d = this.difficultyAt(s0);
    const params = terrainParams(d);
    if (h1 > params.eventChance || s0 < MIN_EVENT_X) {
      this.#eventCache.set(cell, null);
      return null;
    }
    const h3 = hashUnit(startSeed, cell * 7 + 3);
    const h4 = hashUnit(startSeed, cell * 7 + 4);
    const h5 = hashUnit(startSeed, cell * 7 + 5);
    const h6 = hashUnit(startSeed, cell * 7 + 6);
    const sign = h3 < 0.5 ? -1 : 1;
    const amp = params.eventAmp * (0.15 + 0.85 * h4 ** 1.6);
    const wL = lerp(params.wallMin, params.wallMax, h5);
    const wR = lerp(params.wallMin, params.wallMax, h6);
    const mesa = h4 < params.mesaProb;
    const p = mesa ? params.mesaMax * hashUnit(startSeed, cell * 7 + 2) ** 1.5 : 0;
    const event: TrackEvent = { s: s0, wL, wR, p, amp: sign * amp };
    this.#eventCache.set(cell, event);
    return event;
  }

  #scanCells(limit: number): void {
    while ((this.#nextCell + 1) * EVENT_CELL <= limit) {
      this.#nextCell += 1;
      const event = this.#eventForCell(this.#nextCell);
      if (!event) continue;
      this.#pending.push(
        event.s,
        event.s + event.wL,
        event.s + event.wL + event.p,
        event.s + event.wL + event.p + event.wR,
      );
    }
    if (this.#pending.length > 1) this.#pending.sort((a, b) => a - b);
  }

  #nearbyEvents(x: number): TrackEvent[] {
    const center = Math.floor(x / EVENT_CELL);
    const out: TrackEvent[] = [];
    for (let cell = center - 1; cell <= center + 1; cell += 1) {
      const event = this.#eventForCell(cell);
      if (event) out.push(event);
    }
    return out;
  }

  #insideFootprint(x: number): boolean {
    for (const event of this.#nearbyEvents(x)) {
      const end = event.s + event.wL + event.p + event.wR;
      if (x >= event.s - MIN_DX && x <= end + MIN_DX) return true;
    }
    return false;
  }

  #heightAt(x: number): number {
    if (x <= RUN_IN) return 0;
    const params = terrainParams(this.difficultyAt(x));
    const baseline = fbm(this.seed, x, params) - this.#origin;
    const t = clamp((x - RUN_IN) / EASE_LENGTH, 0, 1);
    const ease = t * t * (3 - 2 * t);
    return baseline * ease + eventHeight(this.#nearbyEvents(x), x);
  }

  #pushPoint(x: number, y: number): void {
    let nextX = wholeMillimetres(x);
    if (this.#points.length > 0 && nextX <= this.#lastX) nextX = wholeMillimetres(this.#lastX + 0.001);
    const nextY = wholeMillimetres(y);
    this.#points.push(Object.freeze({ x: nextX, y: nextY }));
    this.#lastX = nextX;
  }
}

export function generateTrack(seed: number, difficulty: Difficulty, toX = 200): readonly TrackPoint[] {
  const generator = new TrackGenerator(seed, difficulty);
  generator.extendTo(toX);
  return generator.points;
}
