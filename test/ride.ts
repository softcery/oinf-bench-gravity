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
import {
  builder,
  buildFeature,
  createTrack,
  type Draw,
  type Kind,
  nextRandom,
  SEED,
  TOPS,
  type Tops,
} from '../src/tracks.ts';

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

// run-in, one feature at difficulty 1, flat run-out
export function course(kind: Kind, draw: Draw, tops: Readonly<Tops> = TOPS): { points: Vec[]; end: number } {
  const t = createTrack(SEED, 'Hard');
  const b = builder(t, draw);
  b.to(5000, 0);
  buildFeature(t, kind, 1, draw, tops);
  const end = t.x / 1000;
  b.to(40000, 0);
  return { points: t.points, end };
}

export function passes(points: Vec[], end: number, league: LeagueName, gravity: number, speed: number): boolean {
  const w = createWorld(points, LEAGUES[league], gravity, 0);
  const drive = rider(speed);
  for (let i = 0; i < 40 / STEP && !w.crash; i++) {
    step(w, drive(w));
    if (w.bike.frame.x > end + 8) return true;
  }
  return false;
}

export const TOP_DRAW: Draw = (_lo, hi) => hi;

// mulberry32 draws from seed, apart from track seed
export function seededDraw(seed: number): Draw {
  const state = { state: seed };
  return (lo, hi) => lo + Math.floor((nextRandom(state) * (hi - lo + 1)) / 2 ** 32);
}
