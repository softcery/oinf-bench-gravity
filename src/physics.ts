// Physics layer, physics.yaml. Fixed step, semi-implicit Euler, sequential impulses.
import {
  BIKE_INERTIA,
  BIKE_MASS,
  BRAKE_TORQUE,
  FRAME_HEIGHT,
  FRAME_INERTIA,
  FRAME_MASS,
  FRAME_POINTS,
  FRICTION,
  FRONT_MOUNT,
  type FramePoint,
  GRAVITY,
  HEAD,
  type League,
  type Mount,
  REAR_MOUNT,
  RIDER_MASS,
  RIDER_SHIFT,
  ROLLING_RESISTANCE,
  SAG,
  TAIL,
  TRAVEL,
  type Vec,
  WHEEL_INERTIA,
  WHEEL_MASS,
  WHEEL_RADIUS,
} from './bike.ts';

// s
export const STEP = 1 / 240;
const ITERATIONS = 10;
// speculative contact reach above line, m, plus travel in one substep
const CONTACT_MARGIN = 0.02;
// s, engine torque zero to full and back, gd2004
const THROTTLE_RAMP = 0.2;
// m per substep: half smallest body radius, so no body skips past thin spike
const MAX_MOVE = Math.min(WHEEL_RADIUS, ...FRAME_POINTS.map((p) => p.radius)) / 2;
const MAX_SUBSTEPS = 32;
// m, frame centre to farthest frame point edge
const FRAME_REACH = Math.max(...FRAME_POINTS.map((p) => Math.hypot(p.at.x, p.at.y) + p.radius));
// push passes after step; push ends this far past line, m, against rounding
const PUSH_PASSES = 8;
const PUSH_SLOP = 1e-9;
// m, whole bike centre of mass shift on full lean
const SHIFT = (RIDER_SHIFT * RIDER_MASS) / BIKE_MASS;

export type Axis = -1 | 0 | 1;

export interface Controls {
  throttle: Axis;
  lean: Axis;
}

const IDLE: Controls = { throttle: 0, lean: 0 };

export interface Frame {
  x: number;
  y: number;
  angle: number;
  vx: number;
  vy: number;
  // rad/s, counterclockwise
  spin: number;
  // a frame point touches the line
  contact: boolean;
}

export interface Wheel {
  x: number;
  y: number;
  vx: number;
  vy: number;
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

// head touches line, or bike loops out onto tail
export type Crash = 'head' | 'tail';

export interface World {
  // m, x strictly increasing; tracks appends during ride
  track: Vec[];
  bike: Bike;
  league: League;
  // level, 1 is 9.81 m/s²
  gravity: number;
  // engine torque share, 0 to 1, follows throttle ramp
  engine: number;
  // set once; world steps on with idle controls
  crash: Crash | null;
  // last substep impulses warm start next substep
  impulses: Record<Side, Impulses>;
  contacts: Contact[];
  // s, length of last substep, scales warm start
  substep: number;
}

export type Side = 'rear' | 'front';

// per wheel: across axis, travel stops, brake
interface Impulses {
  perp: number;
  low: number;
  high: number;
  brake: number;
}

// one body touching one line feature
interface Contact {
  // 0 rear, 1 front, then frame points in order
  body: number;
  // wheel, or null for frame point
  wheel: Wheel | null;
  // feature id: 2 i for segment i, 2 i + 1 for corner at point i
  feature: number;
  normal: Vec;
  tangent: Vec;
  gap: number;
  // frame centre to contact point, frame points only
  arm: Vec;
  massNormal: number;
  massTangent: number;
  normalImpulse: number;
  friction: number;
  rolling: number;
}

const CRASHES = new Map<FramePoint, Crash>([
  [HEAD, 'head'],
  [TAIL, 'tail'],
]);

const WHEELS = [
  ['rear', REAR_MOUNT],
  ['front', FRONT_MOUNT],
] as const;

// bike at rest on line, frame centre at x
export function createWorld(track: Vec[], league: League, gravity: number, x: number): World {
  const restX = (m: Mount): number => x + m.anchor.x + SAG * m.axis.x;
  const ground = Math.max(groundHeight(track, restX(REAR_MOUNT)), groundHeight(track, restX(FRONT_MOUNT)));
  const frame: Frame = { x, y: ground + FRAME_HEIGHT, angle: 0, vx: 0, vy: 0, spin: 0, contact: false };
  const wheel = (m: Mount): Wheel => {
    const p = toWorld(frame, { x: m.anchor.x + SAG * m.axis.x, y: m.anchor.y + SAG * m.axis.y });
    return { x: p.x, y: p.y, vx: 0, vy: 0, angle: 0, spin: 0, contact: false };
  };
  const impulses = (): Impulses => ({ perp: 0, low: 0, high: 0, brake: 0 });
  return {
    track,
    bike: { frame, rear: wheel(REAR_MOUNT), front: wheel(FRONT_MOUNT) },
    league,
    gravity,
    engine: 0,
    crash: null,
    impulses: { rear: impulses(), front: impulses() },
    contacts: [],
    substep: STEP,
  };
}

// compression along axis, m; 0 is full extension
export function wheelTravel(bike: Bike, side: Side): number {
  return joint(bike.frame, bike[side], side === 'rear' ? REAR_MOUNT : FRONT_MOUNT).s;
}

// world centre of frame point
export function framePoint(frame: Frame, point: FramePoint): Vec {
  return toWorld(frame, point.at);
}

// frame coordinates, from frame centre of mass, to world
export function toWorld(f: Frame, p: Vec): Vec {
  const c = Math.cos(f.angle);
  const s = Math.sin(f.angle);
  return { x: f.x + c * p.x - s * p.y, y: f.y + s * p.x + c * p.y };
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
  const active = world.crash ? IDLE : controls;
  const { bike, league } = world;
  world.engine = Math.min(1, Math.max(0, world.engine + (active.throttle === 1 ? STEP : -STEP) / THROTTLE_RAMP));
  if (active.throttle !== -1) world.impulses.rear.brake = world.impulses.front.brake = 0;
  const count = substeps(bike);
  // engine push set once per step, shared by substeps
  const push = drive(bike.rear, league, world.engine) / count;
  for (let i = 0; i < count; i++) substep(world, active, push, STEP / count);
}

// substeps short enough that fastest body moves MAX_MOVE at most
function substeps(bike: Bike): number {
  const f = bike.frame;
  const speed = Math.max(
    Math.hypot(bike.rear.vx, bike.rear.vy),
    Math.hypot(bike.front.vx, bike.front.vy),
    Math.hypot(f.vx, f.vy) + Math.abs(f.spin) * FRAME_REACH,
  );
  return Math.min(MAX_SUBSTEPS, Math.max(1, Math.ceil((speed * STEP) / MAX_MOVE)));
}

function substep(world: World, controls: Controls, push: number, dt: number): void {
  const { bike, league } = world;
  const f = bike.frame;
  const g = GRAVITY * world.gravity;
  const braking = controls.throttle === -1;
  const scale = dt / world.substep;
  world.substep = dt;

  applySpin(f, bike.rear, push);
  f.spin += (leanTorque(league, world.gravity, f.spin, controls.lean) * dt) / FRAME_INERTIA;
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
    const acc = world.impulses[side];
    acc.perp *= scale;
    acc.low *= scale;
    acc.high *= scale;
    acc.brake *= scale;
    return { w, j, acc };
  });
  const contacts = findContacts(world, dt, scale);
  shiftRider(f, contacts, controls.lean);

  for (const { w, j, acc } of links) {
    applyJoint(f, w, j.perp, j.crossPerp, acc.perp);
    applyJoint(f, w, j.axis, j.crossAxis, acc.low - acc.high);
    applySpin(f, w, acc.brake);
  }
  for (const c of contacts) {
    applyContact(f, c, c.normal, c.normalImpulse, 0);
    applyContact(f, c, c.tangent, c.friction, c.rolling + c.friction * WHEEL_RADIUS);
  }
  for (let iteration = 0; iteration < ITERATIONS; iteration++) {
    for (const { w, j, acc } of links) {
      solveJoint(f, w, j, acc, dt);
      if (braking) solveBrake(f, w, acc, dt);
    }
    for (const c of contacts) solveContact(f, c, dt);
  }

  f.x += f.vx * dt;
  f.y += f.vy * dt;
  f.angle += f.spin * dt;
  for (const { w } of links) {
    w.x += w.vx * dt;
    w.y += w.vy * dt;
    w.angle += w.spin * dt;
  }
  bike.rear.contact = bike.front.contact = f.contact = false;
  for (const c of contacts) {
    if (c.normalImpulse <= 0) continue;
    if (c.wheel) c.wheel.contact = true;
    else f.contact = true;
    const point = FRAME_POINTS[c.body - 2];
    if (point) world.crash ??= CRASHES.get(point) ?? null;
  }
  world.contacts = contacts;

  // ground push last: no body ends step inside line
  for (const [side, m] of WHEELS) projectJoint(f, bike[side], m);
  projectGround(world);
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

// one gear: spin impulse of one step, wheel torque capped by peak power, stops at top spin; forward spin negative
function drive(w: Wheel, league: League, engine: number): number {
  if (engine === 0) return 0;
  const forward = -w.spin;
  const torque = engine * Math.min(league.torque, league.power / Math.max(forward, 1e-9));
  return -Math.min(torque * STEP, Math.max(0, league.topSpeed / WHEEL_RADIUS - forward) * WHEEL_INERTIA);
}

// gd2004 arcade lean: league acceleration times gravity level; push falls to zero at spin limit
function leanTorque(league: League, gravity: number, spin: number, lean: Axis): number {
  if (lean === 0) return 0;
  const share = Math.min(1, Math.max(0, 1 - (-lean * spin) / league.leanSpinLimit));
  return -lean * league.leanAcceleration * gravity * BIKE_INERTIA * share;
}

// rider moves centre of mass; warm started ground impulse turns frame about it
function shiftRider(f: Frame, contacts: readonly Contact[], lean: Axis): void {
  if (lean === 0) return;
  let jx = 0;
  let jy = 0;
  for (const c of contacts) {
    jx += c.normal.x * c.normalImpulse + c.tangent.x * c.friction;
    jy += c.normal.y * c.normalImpulse + c.tangent.y * c.friction;
  }
  const d = rotate(f, { x: lean * SHIFT, y: 0 });
  f.spin -= cross(d.x, d.y, { x: jx, y: jy }) / FRAME_INERTIA;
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

// brake torque toward zero spin against frame; can lock wheel, grip then limits stop
function solveBrake(f: Frame, w: Wheel, acc: Impulses, dt: number): void {
  const brake = clamp(acc.brake - (w.spin - f.spin) * SPIN_MASS, BRAKE_TORQUE * dt);
  applySpin(f, w, brake - acc.brake);
  acc.brake = brake;
}

function solveJoint(f: Frame, w: Wheel, j: Joint, acc: Impulses, dt: number): void {
  const perp = -relativeSpeed(f, w, j.perp, j.crossPerp) * j.massPerp;
  acc.perp += perp;
  applyJoint(f, w, j.perp, j.crossPerp, perp);

  // stops: wheel may close gap this substep, not pass it
  const low = Math.max(0, acc.low + (-Math.max(j.s, 0) / dt - relativeSpeed(f, w, j.axis, j.crossAxis)) * j.massAxis);
  applyJoint(f, w, j.axis, j.crossAxis, low - acc.low);
  acc.low = low;
  const room = Math.max(TRAVEL - j.s, 0) / dt;
  const high = Math.max(0, acc.high + (-room + relativeSpeed(f, w, j.axis, j.crossAxis)) * j.massAxis);
  applyJoint(f, w, j.axis, j.crossAxis, acc.high - high);
  acc.high = high;
}

// each wheel and frame point against each near line feature; warm start from last substep by feature
function findContacts(world: World, dt: number, scale: number): Contact[] {
  const { bike, track } = world;
  const f = bike.frame;
  const contacts: Contact[] = [];
  const add = (body: number, wheel: Wheel | null, centre: Vec, radius: number, reach: number): void => {
    nearFeatures(track, centre, radius, reach, (feature, normal, gap) => {
      const tangent = { x: normal.y, y: -normal.x };
      const arm = { x: centre.x - radius * normal.x - f.x, y: centre.y - radius * normal.y - f.y };
      const old = world.contacts.find((c) => c.body === body && c.feature === feature);
      contacts.push({
        body,
        wheel,
        feature,
        normal,
        tangent,
        gap,
        arm,
        massNormal: wheel ? WHEEL_MASS : pointMass(arm, normal),
        massTangent: wheel ? WHEEL_FRICTION_MASS : pointMass(arm, tangent),
        normalImpulse: (old?.normalImpulse ?? 0) * scale,
        friction: (old?.friction ?? 0) * scale,
        rolling: (old?.rolling ?? 0) * scale,
      });
    });
  };
  for (const [i, w] of [bike.rear, bike.front].entries()) {
    add(i, w, w, WHEEL_RADIUS, CONTACT_MARGIN + Math.hypot(w.vx, w.vy) * dt);
  }
  const frameSpeed = Math.hypot(f.vx, f.vy);
  for (const [i, p] of FRAME_POINTS.entries()) {
    const reach = CONTACT_MARGIN + (frameSpeed + Math.abs(f.spin) * Math.hypot(p.at.x, p.at.y)) * dt;
    add(2 + i, null, toWorld(f, p.at), p.radius, reach);
  }
  return contacts;
}

const WHEEL_FRICTION_MASS = 1 / (1 / WHEEL_MASS + WHEEL_RADIUS ** 2 / WHEEL_INERTIA);
const pointMass = (arm: Vec, d: Vec): number => 1 / (1 / FRAME_MASS + cross(arm.x, arm.y, d) ** 2 / FRAME_INERTIA);
const clamp = (v: number, limit: number): number => Math.min(limit, Math.max(-limit, v));

// speed of contact point along d
function contactSpeed(f: Frame, c: Contact, d: Vec): number {
  if (c.wheel) return c.wheel.vx * d.x + c.wheel.vy * d.y;
  return (f.vx - f.spin * c.arm.y) * d.x + (f.vy + f.spin * c.arm.x) * d.y;
}

// linear impulse along d; spin impulse on wheel only
function applyContact(f: Frame, c: Contact, d: Vec, linear: number, spin: number): void {
  const w = c.wheel;
  if (w) {
    w.vx += (linear * d.x) / WHEEL_MASS;
    w.vy += (linear * d.y) / WHEEL_MASS;
    w.spin += spin / WHEEL_INERTIA;
    return;
  }
  f.vx += (linear * d.x) / FRAME_MASS;
  f.vy += (linear * d.y) / FRAME_MASS;
  f.spin += (linear * cross(c.arm.x, c.arm.y, d)) / FRAME_INERTIA;
}

// no bounce; wheel: rolling resistance on spin, friction on slip; frame point: friction on sliding speed
function solveContact(f: Frame, c: Contact, dt: number): void {
  const n = c.normal;
  const normal = Math.max(0, c.normalImpulse + (-Math.max(c.gap, 0) / dt - contactSpeed(f, c, n)) * c.massNormal);
  applyContact(f, c, n, normal - c.normalImpulse, 0);
  c.normalImpulse = normal;

  const w = c.wheel;
  if (w) {
    const rolling = clamp(c.rolling - w.spin * WHEEL_INERTIA, ROLLING_RESISTANCE * WHEEL_RADIUS * normal);
    applyContact(f, c, n, 0, rolling - c.rolling);
    c.rolling = rolling;
  }
  const t = c.tangent;
  const slip = contactSpeed(f, c, t) + (w ? w.spin * WHEEL_RADIUS : 0);
  const friction = clamp(c.friction - slip * c.massTangent, FRICTION * normal);
  applyContact(f, c, t, friction - c.friction, w ? (friction - c.friction) * WHEEL_RADIUS : 0);
  c.friction = friction;
}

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

// push each wheel, then whole frame, out along deepest overlap; repeat while one moves
function projectGround(world: World): void {
  const { bike, track } = world;
  const f = bike.frame;
  for (let pass = 0; pass < PUSH_PASSES; pass++) {
    let moved = false;
    for (const w of [bike.rear, bike.front]) {
      const deep = deepest(track, w, WHEEL_RADIUS);
      if (!deep) continue;
      w.x -= (deep.gap - PUSH_SLOP) * deep.normal.x;
      w.y -= (deep.gap - PUSH_SLOP) * deep.normal.y;
      moved = true;
    }
    for (const p of FRAME_POINTS) {
      const deep = deepest(track, toWorld(f, p.at), p.radius);
      if (!deep) continue;
      f.x -= (deep.gap - PUSH_SLOP) * deep.normal.x;
      f.y -= (deep.gap - PUSH_SLOP) * deep.normal.y;
      f.contact = moved = true;
      world.crash ??= CRASHES.get(p) ?? null;
    }
    if (!moved) return;
  }
}

// exact overlap with line: closest point of near segments, side from ground height
function deepest(track: readonly Vec[], p: Vec, radius: number): { gap: number; normal: Vec } | null {
  const ground = groundHeight(track, p.x);
  const inside = p.y < ground;
  const range = radius + (inside ? ground - p.y : 0);
  let best = Number.POSITIVE_INFINITY;
  let closest: Vec = p;
  let segment = 0;
  for (let i = segmentAt(track, p.x - range); i < track.length - 1; i++) {
    const a = track[i] as Vec;
    const b = track[i + 1] as Vec;
    if (a.x > p.x + range) break;
    const t = Math.min(1, Math.max(0, along(track, i, p)));
    const q = { x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) };
    const distance = Math.hypot(p.x - q.x, p.y - q.y);
    if (distance < best) {
      best = distance;
      closest = q;
      segment = i;
    }
  }
  const gap = (inside ? -best : best) - radius;
  if (best === Number.POSITIVE_INFINITY || gap >= 0) return null;
  if (best < 1e-9) {
    const a = track[segment] as Vec;
    const b = track[segment + 1] as Vec;
    return { gap, normal: lineNormal(b.x - a.x, b.y - a.y) };
  }
  const side = inside ? -1 : 1;
  return { gap, normal: { x: (side * (p.x - closest.x)) / best, y: (side * (p.y - closest.y)) / best } };
}

// segment faces and convex corners within reach of circle; normal out of line, gap negative on overlap.
// face counts when centre projects onto it from outer side; line ends extend.
function nearFeatures(
  track: readonly Vec[],
  p: Vec,
  radius: number,
  reach: number,
  visit: (feature: number, normal: Vec, gap: number) => void,
): void {
  const last = track.length - 1;
  const range = radius + reach;
  for (let i = segmentAt(track, p.x - range); i < last; i++) {
    const a = track[i] as Vec;
    const b = track[i + 1] as Vec;
    if (a.x > p.x + range) break;
    const t = along(track, i, p);
    if ((t >= 0 || i === 0) && (t <= 1 || i + 1 === last)) {
      const normal = lineNormal(b.x - a.x, b.y - a.y);
      const distance = (p.x - a.x) * normal.x + (p.y - a.y) * normal.y;
      // centre behind face: far side of thin spike, not a contact
      if (distance >= 0 && distance - radius <= reach) visit(2 * i, normal, distance - radius);
    }
    // convex corner at b: centre in wedge between both segment normals
    if (t > 1 && i + 1 < last && turn(track, i + 1) < 0 && along(track, i + 1, p) < 0) {
      const dx = p.x - b.x;
      const dy = p.y - b.y;
      const length = Math.hypot(dx, dy);
      if (length > 0 && length - radius <= reach) {
        visit(2 * (i + 1) + 1, { x: dx / length, y: dy / length }, length - radius);
      }
    }
  }
}

// projection of p onto segment i, 0 at start, 1 at end
function along(track: readonly Vec[], i: number, p: Vec): number {
  const a = track[i] as Vec;
  const b = track[i + 1] as Vec;
  const ex = b.x - a.x;
  const ey = b.y - a.y;
  return ((p.x - a.x) * ex + (p.y - a.y) * ey) / (ex * ex + ey * ey);
}

// line turn at inner point i: negative at convex corner
function turn(track: readonly Vec[], i: number): number {
  const a = track[i - 1] as Vec;
  const b = track[i] as Vec;
  const c = track[i + 1] as Vec;
  return cross(b.x - a.x, b.y - a.y, { x: c.x - b.x, y: c.y - b.y });
}

function lineNormal(ex: number, ey: number): Vec {
  const length = Math.hypot(ex, ey);
  return { x: -ey / length, y: ex / length };
}

// last point at or left of x
export function segmentAt(track: readonly Vec[], x: number): number {
  let lo = 0;
  let hi = track.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if ((track[mid] as Vec).x <= x) lo = mid;
    else hi = mid;
  }
  return lo;
}
