// Headless ride helpers shared by tests and ride harness.
import assert from 'node:assert/strict';
import { FRAME_POINTS, LEAGUES, type Vec, WHEEL_RADIUS } from '../src/bike.ts';
import {
  type Bike,
  type Controls,
  createWorld,
  framePoint,
  groundHeight,
  STEP,
  step,
  type World,
} from '../src/physics.ts';

export type LeagueName = keyof typeof LEAGUES;
export const LEAGUE_NAMES = Object.keys(LEAGUES) as LeagueName[];

// depth of circle inside solid side of line: centre below line, or circle over line
function depth(track: readonly Vec[], c: Vec, radius: number): number {
  let lo = 0;
  while (lo < track.length - 2 && (track[lo + 1] as Vec).x < c.x - radius - 1) lo++;
  let distance = Number.POSITIVE_INFINITY;
  for (let i = lo; i < track.length - 1 && (track[i] as Vec).x <= c.x + radius + 1; i++) {
    const a = track[i] as Vec;
    const b = track[i + 1] as Vec;
    const ex = b.x - a.x;
    const ey = b.y - a.y;
    const t = Math.min(1, Math.max(0, ((c.x - a.x) * ex + (c.y - a.y) * ey) / (ex * ex + ey * ey)));
    distance = Math.min(distance, Math.hypot(c.x - a.x - t * ex, c.y - a.y - t * ey));
  }
  return c.y < groundHeight(track, c.x) ? distance + radius : Math.max(0, radius - distance);
}

export function centres(b: Bike): { c: Vec; radius: number }[] {
  return [
    { c: b.rear, radius: WHEEL_RADIUS },
    { c: b.front, radius: WHEEL_RADIUS },
    ...FRAME_POINTS.map((p) => ({ c: framePoint(b.frame, p), radius: p.radius })),
  ];
}

// m, deepest body inside line
function deepest(w: World): number {
  return Math.max(...centres(w.bike).map(({ c, radius }) => depth(w.track, c, radius)));
}

export function assertAboveLine(w: World): void {
  const d = deepest(w);
  assert.ok(d < 1e-9, `body ${d} m inside the line at x ${w.bike.frame.x}`);
}

function segmentAngle(points: readonly Vec[], x: number): number {
  let i = 0;
  while (i < points.length - 2 && (points[i + 1] as Vec).x <= x) i++;
  const [a, b] = [points[i], points[i + 1]] as [Vec, Vec];
  return Math.max(-0.7, Math.min(0.7, Math.atan2(b.y - a.y, b.x - a.x)));
}

// skilled rider: holds speed, levels frame to ground under wheels in contact, brakes out of a wheelie
export const rider =
  (speed: number) =>
  (w: World): Controls => {
    const { rear, front, frame } = w.bike;
    const ground = rear.contact ? rear : front.contact ? front : frame;
    const tilt = rear.contact && front.contact ? 0 : frame.angle - segmentAngle(w.track, ground.x);
    return {
      throttle: tilt > 0.5 ? -1 : rear.vx < speed && tilt < 0.2 ? 1 : 0,
      lean: tilt > 0.1 ? 1 : tilt < -0.1 ? -1 : 0,
    };
  };

const ACTIONS: Controls[] = [1, 0, -1].flatMap((throttle) =>
  [0, 1, -1].map((lean) => ({ throttle, lean }) as Controls),
);

function clone(w: World): World {
  const { track, ...rest } = w;
  return { ...structuredClone(rest), track };
}

export interface Plan {
  pass: boolean;
  // m, frame x at the end
  far: number;
}

// how the search ranks states: progress less weight times the frame angle and spin past a free part
export interface Style {
  weight: number;
  // rad, and rad/s is three times it
  free: number;
}

// skilled rider: beam search over the nine controls, held 0.1 s each. Keeps the states of best rank,
// one per cell of position, angle, spin and speed.
export function plan(
  points: Vec[],
  x: number,
  goal: number,
  league: LeagueName,
  gravity: number,
  style: Style,
  limit = 60,
): Plan {
  const { weight, free } = style;
  const BEAM = 24;
  const HOLD = 24;
  let states = [{ w: createWorld(points, LEAGUES[league], gravity, x), score: 0 }];
  let far = x;
  let gain = 0;
  for (let t = 0; (t - gain) * HOLD * STEP < 8 && t * HOLD * STEP < limit; t++) {
    const next: typeof states = [];
    for (const s of states) {
      for (const controls of ACTIONS) {
        const w = clone(s.w);
        for (let i = 0; i < HOLD && !w.crash; i++) step(w, controls);
        const f = w.bike.frame;
        if (w.crash) continue;
        if (f.x > goal) return { pass: true, far: f.x };
        const tilt = Math.max(0, Math.abs(f.angle) - free) + Math.max(0, Math.abs(f.spin) - 3 * free) / 3;
        next.push({ w, score: f.x - weight * tilt });
      }
    }
    const cells = new Map<string, (typeof next)[number]>();
    for (const s of next) {
      const f = s.w.bike.frame;
      const key = [f.x / 0.25, f.angle / 0.3, f.spin / 1.5, f.vx / 1.5, f.vy / 1.5].map(Math.round).join();
      if ((cells.get(key)?.score ?? -Infinity) < s.score) cells.set(key, s);
    }
    states = [...cells.values()].sort((a, b) => b.score - a.score).slice(0, BEAM);
    if (!states.length) break;
    const best = Math.max(...states.map((s) => s.w.bike.frame.x));
    if (best > far + 0.05) {
      far = best;
      gain = t;
    }
  }
  return { pass: false, far };
}

// pure progress first. Weight with no free part stalls on lifted front wheel; with free part, tilts too far
export const STYLES: readonly Style[] = [
  { weight: 0, free: 0 },
  { weight: 0.3, free: 0.3 },
  { weight: 0.3, free: 0 },
  { weight: 0.6, free: 0.3 },
];

// skilled rider passes: any style of the search
export function passes(points: Vec[], x: number, goal: number, league: LeagueName, gravity: number): Plan {
  let far = x;
  for (const style of STYLES) {
    const p = plan(points, x, goal, league, gravity, style);
    if (p.pass) return p;
    far = Math.max(far, p.far);
  }
  return { pass: false, far };
}

// m: window of the line from x, after a flat run-in of 12 m at the height of x
export function window(points: readonly Vec[], x: number): Vec[] {
  const first = points.findIndex((p) => p.x >= x);
  const at = points[first] as Vec;
  return [{ x: at.x - 12, y: at.y }, ...points.slice(first)];
}
