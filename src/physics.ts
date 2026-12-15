// Physics layer, physics.yaml: trials bike on track line. Fixed step, semi-implicit Euler, sequential impulses.
import {
  BIKE_INERTIA,
  BRAKE_TORQUE,
  FRAME_HEIGHT,
  FRAME_INERTIA,
  FRAME_MASS,
  FRICTION,
  FRONT_MOUNT,
  GRAVITY,
  type League,
  type Mount,
  REAR_MOUNT,
  ROLLING_RESISTANCE,
  SAG,
  TRAVEL,
  type Vec,
  WHEEL_INERTIA,
  WHEEL_MASS,
  WHEEL_RADIUS,
} from './bike.ts';

// s
export const STEP = 1 / 240;
const ITERATIONS = 10;
// speculative contact reach above line, m, plus travel in one step
const CONTACT_MARGIN = 0.02;
// s, engine torque zero to full and back, gd2004
const THROTTLE_RAMP = 0.2;

export type Axis = -1 | 0 | 1;

export interface Controls {
  throttle: Axis;
  lean: Axis;
}

export interface Frame {
  x: number;
  y: number;
  angle: number;
  vx: number;
  vy: number;
  // rad/s, counterclockwise
  spin: number;
}

export interface Wheel {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  // counterclockwise: rolling to +x gives negative spin
  angle: number;
  spin: number;
  contact: boolean;
}

export interface Bike {
  frame: Frame;
  rear: Wheel;
  front: Wheel;
}

export interface World {
  // m, x strictly increasing; tracks appends during ride
  track: Vec[];
  bike: Bike;
  league: League;
  // level, 1 is 9.81 m/s²
  gravity: number;
  // engine torque share, 0 to 1, follows throttle ramp
  engine: number;
  // last step impulses warm start next step
  impulses: Record<Side, Impulses>;
}

export type Side = 'rear' | 'front';

// per wheel: across axis, travel stops, contact, brake
interface Impulses {
  perp: number;
  low: number;
  high: number;
  normal: number;
  rolling: number;
  friction: number;
  brake: number;
}

const WHEELS = [
  ['rear', REAR_MOUNT],
  ['front', FRONT_MOUNT],
] as const;

// bike at rest on line, frame centre at x
export function createWorld(track: Vec[], league: League, gravity: number, x: number): World {
  const restX = (m: Mount): number => x + m.anchor.x + SAG * m.axis.x;
  const ground = Math.max(groundHeight(track, restX(REAR_MOUNT)), groundHeight(track, restX(FRONT_MOUNT)));
  const frame: Frame = { x, y: ground + FRAME_HEIGHT, angle: 0, vx: 0, vy: 0, spin: 0 };
  const wheel = (m: Mount): Wheel => {
    const p = toWorld(frame, { x: m.anchor.x + SAG * m.axis.x, y: m.anchor.y + SAG * m.axis.y });
    return { x: p.x, y: p.y, vx: 0, vy: 0, radius: WHEEL_RADIUS, angle: 0, spin: 0, contact: true };
  };
  const impulses = (): Impulses => ({ perp: 0, low: 0, high: 0, normal: 0, rolling: 0, friction: 0, brake: 0 });
  return {
    track,
    bike: { frame, rear: wheel(REAR_MOUNT), front: wheel(FRONT_MOUNT) },
    league,
    gravity,
    engine: 0,
    impulses: { rear: impulses(), front: impulses() },
  };
}

// compression along axis, m; 0 is full extension
export function wheelTravel(bike: Bike, side: Side): number {
  return joint(bike.frame, bike[side], side === 'rear' ? REAR_MOUNT : FRONT_MOUNT).s;
}

export function groundHeight(track: readonly Vec[], x: number): number {
  const i = segmentAt(track, x);
  const a = track[i];
  const b = track[i + 1];
  if (!a || !b) return a?.y ?? 0;
  const t = Math.min(1, Math.max(0, (x - a.x) / (b.x - a.x)));
  return a.y + t * (b.y - a.y);
}

export function step(world: World, controls: Controls): void {
  const { bike, track, league } = world;
  const f = bike.frame;
  const dt = STEP;
  const g = GRAVITY * world.gravity;
  const braking = controls.throttle === -1;

  world.engine = Math.min(1, Math.max(0, world.engine + (controls.throttle === 1 ? dt : -dt) / THROTTLE_RAMP));
  drive(f, bike.rear, league, world.engine);
  f.spin += (leanTorque(league, f.spin, controls.lean) * dt) / FRAME_INERTIA;
  f.vy -= g * dt;
  const links = WHEELS.map(([side, m]) => {
    const w = bike[side];
    w.vy -= g * dt;
    const j = joint(f, w, m);
    applyJoint(
      f,
      w,
      j.axis,
      j.crossAxis,
      -(m.stiffness * j.s + m.damping * relativeSpeed(f, w, j.axis, j.crossAxis)) * dt,
    );
    const c = findContact(track, w, CONTACT_MARGIN + Math.hypot(w.vx, w.vy) * dt);
    return { w, j, c, acc: world.impulses[side] };
  });

  for (const { w, j, c, acc } of links) {
    if (!braking) acc.brake = 0;
    warmStart(f, w, j, c, acc);
  }
  for (let iteration = 0; iteration < ITERATIONS; iteration++) {
    for (const { w, j, c, acc } of links) {
      solveJoint(f, w, j, acc);
      if (braking) solveBrake(f, w, acc);
      if (c) solveContact(w, c, acc);
    }
  }

  f.x += f.vx * dt;
  f.y += f.vy * dt;
  f.angle += f.spin * dt;
  for (const { w, acc } of links) {
    w.x += w.vx * dt;
    w.y += w.vy * dt;
    w.angle += w.spin * dt;
    w.contact = acc.normal > 0;
  }

  // ground push last: no wheel ends step inside line
  for (const [side, m] of WHEELS) projectJoint(f, bike[side], m);
  for (const [side] of WHEELS) projectGround(track, bike[side]);
}

interface Joint {
  axis: Vec;
  perp: Vec;
  // frame centre to wheel arm, crossed with direction
  crossAxis: number;
  crossPerp: number;
  s: number;
  e: number;
  massAxis: number;
  massPerp: number;
}

interface Contact {
  normal: Vec;
  tangent: Vec;
  gap: number;
}

function toWorld(f: Frame, p: Vec): Vec {
  const c = Math.cos(f.angle);
  const s = Math.sin(f.angle);
  return { x: f.x + c * p.x - s * p.y, y: f.y + s * p.x + c * p.y };
}

function rotate(f: Frame, v: Vec): Vec {
  const c = Math.cos(f.angle);
  const s = Math.sin(f.angle);
  return { x: c * v.x - s * v.y, y: s * v.x + c * v.y };
}

const cross = (ax: number, ay: number, b: Vec): number => ax * b.y - ay * b.x;

// wheel spin relative to frame, as brake sees it
const SPIN_MASS = 1 / (1 / WHEEL_INERTIA + 1 / FRAME_INERTIA);

// torque on wheel spin, opposite torque on frame
function applySpin(f: Frame, w: Wheel, impulse: number): void {
  w.spin += impulse / WHEEL_INERTIA;
  f.spin -= impulse / FRAME_INERTIA;
}

// one gear: wheel torque capped by peak power, cut at top spin; forward spin is negative
function drive(f: Frame, w: Wheel, league: League, engine: number): void {
  if (engine === 0) return;
  const forward = -w.spin;
  const topSpin = league.topSpeed / w.radius;
  const torque = engine * Math.min(league.torque, league.power / Math.max(forward, 1e-9));
  // push stops at top spin, never past it
  applySpin(f, w, -Math.min(torque * STEP, Math.max(0, topSpin - forward) * WHEEL_INERTIA));
}

// gd2004 arcade lean: whole bike gets league acceleration, push falls to zero at spin limit
function leanTorque(league: League, spin: number, lean: Axis): number {
  if (lean === 0) return 0;
  const share = Math.min(1, Math.max(0, 1 - (-lean * spin) / league.leanSpinLimit));
  return -lean * league.leanAcceleration * BIKE_INERTIA * share;
}

// point on line joint with travel range: catto2005 prismatic joint, no angle lock
function joint(f: Frame, w: Wheel, m: Mount): Joint {
  const axis = rotate(f, m.axis);
  const perp = { x: -axis.y, y: axis.x };
  const anchor = toWorld(f, m.anchor);
  const dx = w.x - anchor.x;
  const dy = w.y - anchor.y;
  const rx = w.x - f.x;
  const ry = w.y - f.y;
  const crossAxis = cross(rx, ry, axis);
  const crossPerp = cross(rx, ry, perp);
  return {
    axis,
    perp,
    crossAxis,
    crossPerp,
    s: dx * axis.x + dy * axis.y,
    e: dx * perp.x + dy * perp.y,
    massAxis: 1 / (1 / WHEEL_MASS + 1 / FRAME_MASS + crossAxis ** 2 / FRAME_INERTIA),
    massPerp: 1 / (1 / WHEEL_MASS + 1 / FRAME_MASS + crossPerp ** 2 / FRAME_INERTIA),
  };
}

function relativeSpeed(f: Frame, w: Wheel, d: Vec, crossD: number): number {
  return d.x * (w.vx - f.vx) + d.y * (w.vy - f.vy) - f.spin * crossD;
}

// opposite impulse on frame at wheel centre
function applyJoint(f: Frame, w: Wheel, d: Vec, crossD: number, impulse: number): void {
  w.vx += (impulse * d.x) / WHEEL_MASS;
  w.vy += (impulse * d.y) / WHEEL_MASS;
  f.vx -= (impulse * d.x) / FRAME_MASS;
  f.vy -= (impulse * d.y) / FRAME_MASS;
  f.spin -= (impulse * crossD) / FRAME_INERTIA;
}

function applyContact(w: Wheel, d: Vec, linear: number, spin: number): void {
  w.vx += (linear * d.x) / WHEEL_MASS;
  w.vy += (linear * d.y) / WHEEL_MASS;
  w.spin += spin / WHEEL_INERTIA;
}

// catto2005 warm start
function warmStart(f: Frame, w: Wheel, j: Joint, c: Contact | null, acc: Impulses): void {
  applyJoint(f, w, j.perp, j.crossPerp, acc.perp);
  applyJoint(f, w, j.axis, j.crossAxis, acc.low - acc.high);
  applySpin(f, w, acc.brake);
  if (!c) {
    acc.normal = acc.rolling = acc.friction = 0;
    return;
  }
  applyContact(w, c.normal, acc.normal, 0);
  applyContact(w, c.tangent, acc.friction, acc.rolling + acc.friction * w.radius);
}

// brake torque toward zero spin against frame; can lock wheel, grip then limits stop
function solveBrake(f: Frame, w: Wheel, acc: Impulses): void {
  const brake = clamp(acc.brake - (w.spin - f.spin) * SPIN_MASS, BRAKE_TORQUE * STEP);
  applySpin(f, w, brake - acc.brake);
  acc.brake = brake;
}

function solveJoint(f: Frame, w: Wheel, j: Joint, acc: Impulses): void {
  const perp = -relativeSpeed(f, w, j.perp, j.crossPerp) * j.massPerp;
  acc.perp += perp;
  applyJoint(f, w, j.perp, j.crossPerp, perp);

  // stops: wheel may close gap this step, not pass it
  const low = Math.max(0, acc.low + (-Math.max(j.s, 0) / STEP - relativeSpeed(f, w, j.axis, j.crossAxis)) * j.massAxis);
  applyJoint(f, w, j.axis, j.crossAxis, low - acc.low);
  acc.low = low;
  const room = Math.max(TRAVEL - j.s, 0) / STEP;
  const high = Math.max(0, acc.high + (-room + relativeSpeed(f, w, j.axis, j.crossAxis)) * j.massAxis);
  applyJoint(f, w, j.axis, j.crossAxis, acc.high - high);
  acc.high = high;
}

// nearest segment only; corners in physics-03
function findContact(track: readonly Vec[], w: Wheel, margin: number): Contact | null {
  const near = nearestPoint(track, w, margin);
  if (!near || near.gap > margin) return null;
  return { normal: near.normal, tangent: { x: near.normal.y, y: -near.normal.x }, gap: near.gap };
}

// no bounce; rolling resistance on spin; friction on slip, capped by normal impulse
function solveContact(w: Wheel, c: Contact, acc: Impulses): void {
  const n = c.normal;
  const normal = Math.max(0, acc.normal + (-Math.max(c.gap, 0) / STEP - (w.vx * n.x + w.vy * n.y)) * WHEEL_MASS);
  applyContact(w, n, normal - acc.normal, 0);
  acc.normal = normal;

  const rolling = clamp(acc.rolling - w.spin * WHEEL_INERTIA, ROLLING_RESISTANCE * w.radius * acc.normal);
  applyContact(w, n, 0, rolling - acc.rolling);
  acc.rolling = rolling;

  const t = c.tangent;
  const slip = w.vx * t.x + w.vy * t.y + w.spin * w.radius;
  const friction = clamp(acc.friction - slip * FRICTION_MASS, FRICTION * acc.normal);
  applyContact(w, t, friction - acc.friction, (friction - acc.friction) * w.radius);
  acc.friction = friction;
}

const FRICTION_MASS = 1 / (1 / WHEEL_MASS + WHEEL_RADIUS ** 2 / WHEEL_INERTIA);
const clamp = (v: number, limit: number): number => Math.min(limit, Math.max(-limit, v));

// move wheel and frame by mass back onto axis, within travel
function projectJoint(f: Frame, w: Wheel, m: Mount): void {
  const j = joint(f, w, m);
  const shift = (d: Vec, crossD: number, error: number, mass: number): void => {
    const impulse = -error * mass;
    w.x += (impulse * d.x) / WHEEL_MASS;
    w.y += (impulse * d.y) / WHEEL_MASS;
    f.x -= (impulse * d.x) / FRAME_MASS;
    f.y -= (impulse * d.y) / FRAME_MASS;
    f.angle -= (impulse * crossD) / FRAME_INERTIA;
  };
  shift(j.perp, j.crossPerp, j.e, j.massPerp);
  const over = j.s < 0 ? j.s : j.s > TRAVEL ? j.s - TRAVEL : 0;
  if (over !== 0) shift(j.axis, j.crossAxis, over, j.massAxis);
}

function projectGround(track: readonly Vec[], w: Wheel): void {
  const near = nearestPoint(track, w, 0);
  if (!near || near.gap >= 0) return;
  w.x -= near.gap * near.normal.x;
  w.y -= near.gap * near.normal.y;
}

// signed gap to nearest segment within margin, normal out of line
function nearestPoint(track: readonly Vec[], w: Wheel, margin: number): { gap: number; normal: Vec } | null {
  let best: { gap: number; normal: Vec } | null = null;
  const reach = w.radius + margin;
  for (let i = segmentAt(track, w.x - reach); i < track.length - 1; i++) {
    const a = track[i] as Vec;
    const b = track[i + 1] as Vec;
    if (a.x > w.x + reach) break;
    const ex = b.x - a.x;
    const ey = b.y - a.y;
    const t = Math.min(1, Math.max(0, ((w.x - a.x) * ex + (w.y - a.y) * ey) / (ex * ex + ey * ey)));
    const dx = w.x - (a.x + t * ex);
    const dy = w.y - (a.y + t * ey);
    const length = Math.hypot(dx, dy);
    const side = cross(ex, ey, { x: dx, y: dy });
    // solid side below line: centre under line gives negative distance
    const sign = side >= 0 ? 1 : -1;
    const normal = length > 1e-9 ? { x: (sign * dx) / length, y: (sign * dy) / length } : lineNormal(ex, ey);
    const gap = sign * length - w.radius;
    if (!best || gap < best.gap) best = { gap, normal };
  }
  return best;
}

function lineNormal(ex: number, ey: number): Vec {
  const length = Math.hypot(ex, ey);
  return { x: -ey / length, y: ex / length };
}

function segmentAt(track: readonly Vec[], x: number): number {
  let lo = 0;
  let hi = track.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if ((track[mid] as Vec).x <= x) lo = mid;
    else hi = mid;
  }
  return lo;
}
