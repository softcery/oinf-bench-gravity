// Trials bike physics; units m, s, kg, rad, y up, positive angle counterclockwise.
// Rigid frame, two wheels on springs and dampers, contact and grip, fixed step.

import {
  BUMP_RATE,
  DAMPING,
  FRAME_INERTIA,
  FRAME_MASS,
  FREE_LENGTH,
  GRAVITY,
  type League,
  REST_LENGTH,
  RIDER_MASS,
  ROLLING_TORQUE,
  SPRING_RATE,
  TRAVEL,
  TYRE_FRICTION,
  WHEEL_INERTIA,
  WHEEL_MASS,
  WHEEL_RADIUS,
  WHEELBASE,
} from './bike-inputs.ts';

export interface Point {
  x: number;
  y: number;
}

// Control axes, each minus one, zero, plus one. Act from physics-02.
export interface Controls {
  throttle: number;
  lean: number;
}

export interface Wheel {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  mass: number;
  inertia: number;
  spin: number;
  spinRate: number;
  grounded: boolean;
}

export interface Bike {
  x: number;
  y: number;
  vx: number;
  vy: number;
  angle: number;
  spinRate: number;
  mass: number;
  inertia: number;
  wheels: [Wheel, Wheel];
}

export interface World {
  track: Point[];
  bike: Bike;
  league: League;
  gravity: number;
}

// Fixed step: suspension frequency stays inside half period per step, so
// semi-implicit Euler keeps springs stable.
export const STEP = 1 / 120;

// Suspension anchors in the frame, front and rear; centre of mass at origin.
// Axes run straight down in the frame; real fork and swingarm angles not sourced.
const ANCHORS: [Point, Point] = [
  { x: WHEELBASE / 2, y: 0 },
  { x: -WHEELBASE / 2, y: 0 },
];

function rotate(px: number, py: number, angle: number): Point {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return { x: px * c - py * s, y: px * s + py * c };
}

function anchorWorld(bike: Bike, i: 0 | 1): Point {
  const a = rotate(ANCHORS[i].x, ANCHORS[i].y, bike.angle);
  return { x: bike.x + a.x, y: bike.y + a.y };
}

function axisWorld(bike: Bike): Point {
  return { x: Math.sin(bike.angle), y: -Math.cos(bike.angle) };
}

function perpWorld(bike: Bike): Point {
  return { x: Math.cos(bike.angle), y: Math.sin(bike.angle) };
}

export function suspensionLength(world: World, i: 0 | 1): number {
  const bike = world.bike;
  const anchor = anchorWorld(bike, i);
  const axis = axisWorld(bike);
  const w = bike.wheels[i];
  return (w.x - anchor.x) * axis.x + (w.y - anchor.y) * axis.y;
}

function lowerBound(track: Point[], target: number): number {
  let lo = 0;
  let hi = track.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    const p = track[mid];
    if (p !== undefined && p.x < target) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

// Closest track point to a wheel within reach; line is a polyline with x
// increasing, so only near segments can be closest.
function closestTrackPoint(track: Point[], px: number, py: number, reach: number): Point | null {
  const n = track.length;
  if (n < 2) return null;
  const start = Math.max(0, lowerBound(track, px - reach) - 1);
  const end = Math.min(n - 2, lowerBound(track, px + reach));
  let best: Point | null = null;
  let bestDist2 = Infinity;
  for (let i = start; i <= end; i++) {
    const a = track[i];
    const b = track[i + 1];
    if (a === undefined || b === undefined) continue;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len2 = dx * dx + dy * dy;
    let t = len2 > 0 ? ((px - a.x) * dx + (py - a.y) * dy) / len2 : 0;
    t = Math.max(0, Math.min(1, t));
    const qx = a.x + t * dx;
    const qy = a.y + t * dy;
    const dist2 = (px - qx) ** 2 + (py - qy) ** 2;
    if (dist2 < bestDist2) {
      bestDist2 = dist2;
      best = { x: qx, y: qy };
    }
  }
  return best;
}

// Effective mass for a two-body impulse along u between wheel and frame at
// the anchor, cancelling relative velocity along u.
function constraintMass(bike: Bike, w: Wheel, rax: number, ray: number, ux: number, uy: number): number {
  const cross = rax * uy - ray * ux;
  return 1 / w.mass + 1 / bike.mass + (cross * cross) / bike.inertia;
}

function applyImpulse(bike: Bike, w: Wheel, rax: number, ray: number, ux: number, uy: number, lam: number): void {
  w.vx += (lam / w.mass) * ux;
  w.vy += (lam / w.mass) * uy;
  bike.vx -= (lam / bike.mass) * ux;
  bike.vy -= (lam / bike.mass) * uy;
  bike.spinRate -= (lam * (rax * uy - ray * ux)) / bike.inertia;
}

// Wheel contact and grip: push wheel out along contact normal, remove speed
// into ground, then friction on slip, limited by friction times normal impulse.
function solveContact(world: World, w: Wheel): void {
  const hit = closestTrackPoint(world.track, w.x, w.y, w.radius);
  w.grounded = false;
  if (hit === null) return;
  let nx = w.x - hit.x;
  let ny = w.y - hit.y;
  const dist = Math.hypot(nx, ny);
  if (dist < 1e-9) {
    nx = 0;
    ny = 1;
  } else {
    nx /= dist;
    ny /= dist;
  }
  if (ny < 0) {
    nx = -nx;
    ny = -ny;
  }
  const depth = w.radius - dist;
  if (depth <= 0) return;
  w.grounded = true;
  w.x += nx * depth;
  w.y += ny * depth;
  const vn = w.vx * nx + w.vy * ny;
  let jn = 0;
  if (vn < 0) {
    jn = -w.mass * vn;
    w.vx -= nx * vn;
    w.vy -= ny * vn;
  }
  if (jn <= 0) return;
  const tx = ny;
  const ty = -nx;
  const slip = w.vx * tx + w.vy * ty + w.spinRate * w.radius;
  const invMass = 1 / w.mass + (w.radius * w.radius) / w.inertia;
  let jt = -slip / invMass;
  const maxJt = TYRE_FRICTION * jn;
  if (jt > maxJt) jt = maxJt;
  if (jt < -maxJt) jt = -maxJt;
  w.vx += (jt / w.mass) * tx;
  w.vy += (jt / w.mass) * ty;
  w.spinRate += (jt * w.radius) / w.inertia;
}

// Keep wheel on suspension axis line. Rail takes force perpendicular to axis,
// so frame feels grip force on wheel.
function solveRail(bike: Bike, w: Wheel, anchor: Point, axis: Point, perp: Point): void {
  const rx = w.x - anchor.x;
  const ry = w.y - anchor.y;
  const along = rx * axis.x + ry * axis.y;
  w.x -= rx - along * axis.x;
  w.y -= ry - along * axis.y;
  const rax = anchor.x - bike.x;
  const ray = anchor.y - bike.y;
  const avx = bike.vx - bike.spinRate * ray;
  const avy = bike.vy + bike.spinRate * rax;
  const vRel = (w.vx - avx) * perp.x + (w.vy - avy) * perp.y;
  const kmass = constraintMass(bike, w, rax, ray, perp.x, perp.y);
  applyImpulse(bike, w, rax, ray, perp.x, perp.y, -vRel / kmass);
}

// Hold wheel at free length: spring cannot pull it back, so clamp position
// and cancel outward speed. Bump stop holds top of travel, not this.
function solveLimits(bike: Bike, w: Wheel, anchor: Point, axis: Point): void {
  const rax = anchor.x - bike.x;
  const ray = anchor.y - bike.y;
  const len = (w.x - anchor.x) * axis.x + (w.y - anchor.y) * axis.y;
  if (len <= FREE_LENGTH) return;
  const avx = bike.vx - bike.spinRate * ray;
  const avy = bike.vy + bike.spinRate * rax;
  const vRel = (w.vx - avx) * axis.x + (w.vy - avy) * axis.y;
  const off = len - FREE_LENGTH;
  w.x -= off * axis.x;
  w.y -= off * axis.y;
  if (vRel <= 0) return;
  const kmass = constraintMass(bike, w, rax, ray, axis.x, axis.y);
  applyImpulse(bike, w, rax, ray, axis.x, axis.y, -vRel / kmass);
}

function makeWheel(x: number): Wheel {
  return {
    x,
    y: WHEEL_RADIUS,
    vx: 0,
    vy: 0,
    radius: WHEEL_RADIUS,
    mass: WHEEL_MASS,
    inertia: WHEEL_INERTIA,
    spin: 0,
    spinRate: 0,
    grounded: false,
  };
}

export function createWorld(track: Point[], league: League, gravityLevel: number): World {
  for (let i = 1; i < track.length; i++) {
    const prev = track[i - 1];
    const cur = track[i];
    if (prev === undefined || cur === undefined || cur.x <= prev.x) {
      throw new Error('track x must strictly increase');
    }
  }
  const bike: Bike = {
    x: 0,
    y: WHEEL_RADIUS + REST_LENGTH,
    vx: 0,
    vy: 0,
    angle: 0,
    spinRate: 0,
    mass: FRAME_MASS + RIDER_MASS,
    inertia: FRAME_INERTIA,
    wheels: [makeWheel(WHEELBASE / 2), makeWheel(-WHEELBASE / 2)],
  };
  return { track: track.map((p) => ({ x: p.x, y: p.y })), bike, league, gravity: GRAVITY * gravityLevel };
}

export function appendTrackPoint(world: World, x: number, y: number): void {
  const last = world.track[world.track.length - 1];
  if (last !== undefined && x <= last.x) {
    throw new Error('track x must strictly increase');
  }
  world.track.push({ x, y });
}

export function stepWorld(world: World, _controls: Controls): void {
  const dt = STEP;
  const g = world.gravity;
  const bike = world.bike;
  const axis = axisWorld(bike);

  let ffx = 0;
  let ffy = -bike.mass * g;
  let ftq = 0;

  for (const i of [0, 1] as const) {
    const w = bike.wheels[i];
    const rot = rotate(ANCHORS[i].x, ANCHORS[i].y, bike.angle);
    const rax = rot.x;
    const ray = rot.y;
    const anchor = { x: bike.x + rax, y: bike.y + ray };
    const len = (w.x - anchor.x) * axis.x + (w.y - anchor.y) * axis.y;
    const avx = bike.vx - bike.spinRate * ray;
    const avy = bike.vy + bike.spinRate * rax;
    const vRel = (w.vx - avx) * axis.x + (w.vy - avy) * axis.y;
    // Compression spring pushes wheels away, never pulls. Bump stop stiffens
    // near top of travel, so hard landing does not pass travel.
    const comp = Math.max(0, FREE_LENGTH - len);
    let fax = SPRING_RATE * comp - DAMPING * vRel;
    if (len < FREE_LENGTH - TRAVEL) fax += BUMP_RATE * (FREE_LENGTH - TRAVEL - len);
    w.vx += ((fax * axis.x) / w.mass) * dt;
    w.vy += ((fax * axis.y) / w.mass - g) * dt;
    if (w.spinRate !== 0) {
      const tau = -Math.sign(w.spinRate) * ROLLING_TORQUE;
      let rate = w.spinRate + (tau / WHEEL_INERTIA) * dt;
      if (w.spinRate * rate < 0) rate = 0;
      w.spinRate = rate;
    }
    w.x += w.vx * dt;
    w.y += w.vy * dt;
    w.spin += w.spinRate * dt;
    ffx -= fax * axis.x;
    ffy -= fax * axis.y;
    ftq -= fax * (rax * axis.y - ray * axis.x);
  }

  bike.vx += (ffx / bike.mass) * dt;
  bike.vy += (ffy / bike.mass) * dt;
  bike.spinRate += (ftq / bike.inertia) * dt;
  bike.x += bike.vx * dt;
  bike.y += bike.vy * dt;
  bike.angle += bike.spinRate * dt;

  const axisEnd = axisWorld(bike);
  const perpEnd = perpWorld(bike);
  for (const i of [0, 1] as const) {
    const w = bike.wheels[i];
    const anchor = anchorWorld(bike, i);
    solveContact(world, w);
    solveRail(bike, w, anchor, axisEnd, perpEnd);
    solveLimits(bike, w, anchor, axisEnd);
  }
}
