// Tracks layer: endless angular line from one seed. Inside: whole millimetres.
// Points leave as metres. No clock, no DOM, no physics import.

export type DifficultySetting = 'easy' | 'medium' | 'hard';

export type FeatureKind = 'rough' | 'climb' | 'descent' | 'stepUp' | 'stepDown' | 'pit' | 'ramp' | 'drop' | 'spikes';

// Curves of tracks.yaml Difficulty: start level, top level, metres to top.
// Easy stays below Medium; Hard starts above Medium and tops out sooner.
const CURVES: Record<DifficultySetting, readonly [number, number, number]> = {
  easy: [0.35, 1.15, 500],
  medium: [0.7, 2.0, 300],
  hard: [1.3, 2.6, 200],
};

// Severity: level mapped onto feature growth factor, 0 to 1.
const SEV_MIN = 0.35;
const SEV_SPAN = 2.25;

export function difficultyAt(setting: DifficultySetting, xM: number): number {
  const curve = CURVES[setting];
  const t = Math.max(0, Math.min(1, xM / curve[2]));
  return curve[0] + (curve[1] - curve[0]) * t;
}

function severity(d: number): number {
  return Math.max(0, Math.min(1, (d - SEV_MIN) / SEV_SPAN));
}

// Mulberry32 with integer draws; one seed feeds every random number.
class IntRand {
  private state: number;

  constructor(seed: number) {
    this.state = seed >>> 0;
  }

  // Raw mulberry32 value in [0, 1).
  next(): number {
    this.state = (this.state + 0x6d2b79f5) | 0;
    let t = this.state;
    t = Math.imul(t ^ (t >>> 15), 1 | t);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  // Integer in [0, upper).
  int(upper: number): number {
    return Math.floor(this.next() * upper);
  }

  // Integer in [lo, hi], inclusive.
  between(lo: number, hi: number): number {
    return lo + this.int(hi - lo + 1);
  }
}

// Line cursor, whole millimetres; emit takes each new point in metres.
interface Cursor {
  xMm: number;
  yMm: number;
}

export interface TrackSink {
  append(xM: number, yM: number): void;
}

// Shape dimension draw inside [lo, hi]; solo shapes take midpoints, fixed.
type Jitter = (lo: number, hi: number) => number;

const MID_JITTER: Jitter = (lo, hi) => Math.round((lo + hi) / 2);

// Angles stay fixed; sizes grow with difficulty.
const CLIMB_DX_PER_DY = 2.246; // 24 degree slopes
const ROUGH_BUMPS = 6;
const ROUGH_WAVELENGTH_MM = 900;
const SPIKE_PITCH_MM = 450;
const SPIKE_TEETH = 5;
const PIT_FLOOR_MM = 2400;

function seg(cur: Cursor, emit: (xM: number, yM: number) => void, dxMm: number, dyMm: number): void {
  cur.xMm += dxMm;
  cur.yMm += dyMm;
  emit(cur.xMm / 1000, cur.yMm / 1000);
}

// Straight segments with sudden slope changes; x moves forward on every step.
function buildFeature(
  cur: Cursor,
  emit: (xM: number, yM: number) => void,
  kind: FeatureKind,
  size: number,
  jit: Jitter,
): void {
  switch (kind) {
    case 'rough': {
      for (let i = 0; i < ROUGH_BUMPS; i++) {
        const wave = ROUGH_WAVELENGTH_MM + jit(-150, 150);
        seg(cur, emit, Math.round(wave / 2), size);
        seg(cur, emit, Math.round(wave / 2), -size);
      }
      break;
    }
    case 'climb': {
      seg(cur, emit, Math.round(size * CLIMB_DX_PER_DY), size);
      seg(cur, emit, jit(800, 2000), 0);
      break;
    }
    case 'descent': {
      seg(cur, emit, Math.round(size * CLIMB_DX_PER_DY), -size);
      seg(cur, emit, jit(600, 1500), 0);
      break;
    }
    case 'stepUp': {
      seg(cur, emit, jit(60, 140), size);
      seg(cur, emit, jit(600, 1600), 0);
      break;
    }
    case 'stepDown': {
      seg(cur, emit, jit(600, 1200), 0);
      seg(cur, emit, jit(60, 140), -size);
      seg(cur, emit, jit(600, 1600), 0);
      break;
    }
    case 'pit': {
      seg(cur, emit, jit(80, 160), -size);
      seg(cur, emit, PIT_FLOOR_MM, 0);
      seg(cur, emit, jit(80, 160), size);
      break;
    }
    case 'ramp': {
      // Incline to lip, face back to baseline, long landing flat.
      seg(cur, emit, Math.round(size * CLIMB_DX_PER_DY), size);
      seg(cur, emit, jit(120, 260), -size);
      seg(cur, emit, jit(4500, 6000), 0);
      break;
    }
    case 'drop': {
      seg(cur, emit, jit(800, 1500), 0);
      seg(cur, emit, jit(60, 120), -size);
      seg(cur, emit, jit(4500, 6000), 0);
      break;
    }
    case 'spikes': {
      for (let i = 0; i < SPIKE_TEETH; i++) {
        seg(cur, emit, Math.round(SPIKE_PITCH_MM / 2), size);
        seg(cur, emit, Math.round(SPIKE_PITCH_MM / 2), -size);
      }
      break;
    }
  }
}

// Joining rough piece: zigzag of uneven halves.
function emitJoin(cur: Cursor, emit: (xM: number, yM: number) => void, rand: IntRand): void {
  const halves = rand.between(2, 4);
  let sign = rand.int(2) === 0 ? 1 : -1;
  for (let i = 0; i < halves; i++) {
    seg(cur, emit, rand.between(300, 700), sign * rand.between(15, 45));
    sign = -sign;
  }
}

// Range tops, whole mm, sized so every league and gravity pair passes each kind alone.
// Scripts/tracks-range-tops.mjs derives them from solo rides over all twenty pairs.
export const RANGE_TOPS_MM: Record<FeatureKind, number> = {
  rough: 218,
  climb: 1716,
  descent: 6000,
  stepUp: 241,
  stepDown: 1296,
  pit: 272,
  ramp: 1145,
  drop: 535,
  spikes: 177,
};

interface KindRow {
  kind: FeatureKind;
  // Level joining the pick pool.
  minD: number;
  // Pick weight among eligible kinds.
  weight: number;
  // Size at severity 0; grows toward the range top.
  minSizeMm: number;
}

// Feature table of tracks.yaml.
const TABLE: readonly KindRow[] = [
  { kind: 'rough', minD: 0.35, weight: 5, minSizeMm: 25 },
  { kind: 'climb', minD: 0.35, weight: 3, minSizeMm: 250 },
  { kind: 'descent', minD: 0.35, weight: 3, minSizeMm: 250 },
  { kind: 'stepUp', minD: 0.9, weight: 2, minSizeMm: 120 },
  { kind: 'stepDown', minD: 0.9, weight: 2, minSizeMm: 120 },
  { kind: 'pit', minD: 1.2, weight: 2, minSizeMm: 150 },
  { kind: 'drop', minD: 1.2, weight: 2, minSizeMm: 300 },
  { kind: 'ramp', minD: 1.5, weight: 2, minSizeMm: 150 },
  { kind: 'spikes', minD: 1.9, weight: 2, minSizeMm: 60 },
];

export const FEATURE_KINDS: readonly FeatureKind[] = TABLE.map((row) => row.kind);

// Flat run-in and generation lookahead, metres.
export const RUN_IN_M = 15;
export const LOOKAHEAD_M = 25;

export interface PlacedFeature {
  kind: FeatureKind;
  // Start x of feature, metres.
  xM: number;
  // Chosen primary size, whole mm.
  sizeMm: number;
}

// One kind alone on flats: approach, feature, exit. Headless checks ride these.
export function emitSoloFeature(sink: TrackSink, kind: FeatureKind, sizeMm: number): void {
  const cur: Cursor = { xMm: 0, yMm: 0 };
  const emit = (xM: number, yM: number): void => sink.append(xM, yM);
  emit(0, 0);
  for (let i = 0; i < 10; i++) seg(cur, emit, 1000, 0);
  buildFeature(cur, emit, kind, sizeMm, MID_JITTER);
  for (let i = 0; i < 12; i++) seg(cur, emit, 1000, 0);
}

// Endless line from one seed and setting; extend covers x plus lookahead.
// No stored point list survives a call.
export class EndlessTrack {
  private readonly sink: TrackSink;
  private readonly rand: IntRand;
  private readonly setting: DifficultySetting;
  private readonly features: PlacedFeature[] = [];
  private readonly cur: Cursor = { xMm: 0, yMm: 0 };
  private lastKind: FeatureKind | null = null;

  constructor(seed: number, setting: DifficultySetting, sink: TrackSink) {
    this.sink = sink;
    this.rand = new IntRand(seed);
    this.setting = setting;
    this.rawEmit(0, 0);
    for (let x = 1000; x <= RUN_IN_M * 1000; x += 1000) this.seg(1000, 0);
  }

  difficultyAt(xM: number): number {
    return difficultyAt(this.setting, xM);
  }

  // Placed feature metadata, oldest first.
  placedFeatures(): readonly PlacedFeature[] {
    return this.features;
  }

  extend(xM: number): void {
    const targetMm = Math.round((xM + LOOKAHEAD_M) * 1000);
    while (this.cur.xMm < targetMm) this.addFeature();
  }

  private addFeature(): void {
    const d = this.difficultyAt(this.cur.xMm / 1000);
    const row = this.pickKind(d);
    const size = Math.round(row.minSizeMm + (RANGE_TOPS_MM[row.kind] - row.minSizeMm) * severity(d));
    const startX = this.cur.xMm;
    if (this.lastKind !== null) emitJoin(this.cur, this.rawEmit, this.rand);
    buildFeature(this.cur, this.rawEmit, row.kind, size, (lo, hi) => this.rand.between(lo, hi));
    this.features.push({ kind: row.kind, xM: startX / 1000, sizeMm: size });
    this.lastKind = row.kind;
  }

  // Weighted pick among allowed kinds; never the last kind while another fits.
  private pickKind(d: number): KindRow {
    const allowed = TABLE.filter((row) => row.minD <= d && row.kind !== this.lastKind);
    const pool = allowed.length > 0 ? allowed : TABLE.filter((row) => row.minD <= d);
    let total = 0;
    for (const row of pool) total += row.weight;
    let left = this.rand.int(total);
    for (const row of pool) {
      left -= row.weight;
      if (left < 0) return row;
    }
    throw new Error('feature weights do not cover the draw');
  }

  private readonly rawEmit = (xM: number, yM: number): void => {
    this.sink.append(xM, yM);
  };

  private seg(dxMm: number, dyMm: number): void {
    this.cur.xMm += dxMm;
    this.cur.yMm += dyMm;
    this.rawEmit(this.cur.xMm / 1000, this.cur.yMm / 1000);
  }
}
