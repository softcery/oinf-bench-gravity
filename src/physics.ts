// The physics layer of architecture.yaml. It moves one trials bike with its rider over
// one track line, with semi implicit Euler integration at a fixed step.

import {
  brakeTorqueNm,
  DAMPER,
  FIXED_STEP,
  FRAME_INERTIA,
  FRAME_MASS,
  FRAME_POINTS,
  FRAME_REACH,
  FRONT_ANCHOR,
  FRONT_AXIS,
  type FramePoint,
  GRAVITY_BASE,
  LEAN_INERTIA,
  type League,
  REAR_ANCHOR,
  REAR_AXIS,
  RESTITUTION,
  ROLLING_COEFF,
  SPRING_FREE,
  SPRING_RATE,
  STATIC_SAG,
  STOP_RATE,
  SUBSTEP_MAX_COUNT,
  SUBSTEP_MAX_MOVE,
  THROTTLE_RAMP_S,
  TRAVEL,
  TYRE_FRICTION,
  topSpinRadS,
  WHEEL_INERTIA,
  WHEEL_MASS,
  WHEEL_RADIUS,
  WHEELBASE,
} from './physics-inputs.ts';

export interface Vec2 {
  x: number;
  y: number;
}

// The track line is a list of points in metres with x strictly increasing.
export interface TrackPoint {
  x: number;
  y: number;
}
export type TrackLine = TrackPoint[];

// Append a point; Tracks extends the line.
export function appendTrackPoint(line: TrackLine, x: number, y: number): void {
  const last = line.at(-1);
  if (last !== undefined && x <= last.x) {
    throw new Error('track x must strictly increase');
  }
  line.push({ x, y });
}

// Controls: throttle and lean, each axis minus one, zero or plus one.
export type Axis = -1 | 0 | 1;
export interface Controls {
  throttle: Axis;
  lean: Axis;
}

// Rigid frame with rider; reference point is centre of mass, positive angle lifts nose.
export interface Frame {
  x: number;
  y: number;
  angle: number;
  vx: number;
  vy: number;
  spinRate: number;
}

// Wheel on spring and damper; sag is compression along the axis.
export interface Wheel {
  x: number;
  y: number;
  vx: number;
  vy: number;
  spinAngle: number;
  spinRate: number;
  sag: number;
}

export interface Bike {
  frame: Frame;
  front: Wheel;
  rear: Wheel;
}

// Head crash: ride ends when rider head point touches track.
export type CrashCause = 'head';

// Controls after crash: no longer act.
const IDLE_CONTROLS: Controls = { throttle: 0, lean: 0 };

interface WheelSpec {
  wheel: Wheel;
  anchor: Vec2;
  axis: Vec2;
  rear: boolean;
}

// Wheel for contact resolution, with its resting normal impulse.
interface WheelStep {
  spec: WheelSpec;
  restImpulse: number;
}

function wheelSpecs(bike: Bike): WheelSpec[] {
  return [
    { wheel: bike.front, anchor: FRONT_ANCHOR, axis: FRONT_AXIS, rear: false },
    { wheel: bike.rear, anchor: REAR_ANCHOR, axis: REAR_AXIS, rear: true },
  ];
}

// Line height at x, by interpolation.
function lineHeightAt(line: TrackLine, x: number): number {
  const first = line.at(0);
  if (line.length === 0 || first === undefined) return 0;
  if (x <= first.x) return first.y;
  const last = line.at(-1);
  if (last !== undefined && x >= last.x) return last.y;
  for (let i = 0; i + 1 < line.length; i += 1) {
    const a = line[i];
    const b = line[i + 1];
    if (a === undefined || b === undefined) continue;
    if (x <= b.x) {
      const t = (x - a.x) / (b.x - a.x);
      return a.y + t * (b.y - a.y);
    }
  }
  return last?.y ?? first.y;
}

// Bike at rest on the line at x: springs at static sag, velocities zero.
function bikeAtRest(line: TrackLine, x: number): Bike {
  const ground = lineHeightAt(line, x);
  const staticDistance = SPRING_FREE - STATIC_SAG;
  const axleY = ground + WHEEL_RADIUS;
  const frontAxleX = x + WHEELBASE / 2;
  const frontAnchorX = frontAxleX - staticDistance * FRONT_AXIS.x;
  const frontAnchorY = axleY - staticDistance * FRONT_AXIS.y;
  const frameX = frontAnchorX - FRONT_ANCHOR.x;
  const frameY = frontAnchorY - FRONT_ANCHOR.y;
  const wheel = (wx: number): Wheel => ({
    x: wx,
    y: axleY,
    vx: 0,
    vy: 0,
    spinAngle: 0,
    spinRate: 0,
    sag: STATIC_SAG,
  });
  return {
    frame: { x: frameX, y: frameY, angle: 0, vx: 0, vy: 0, spinRate: 0 },
    front: wheel(frontAxleX),
    rear: wheel(frontAxleX - WHEELBASE),
  };
}

export class World {
  readonly line: TrackLine;
  readonly league: League;
  readonly gravity: number;
  bike: Bike;
  controls: Controls = { throttle: 0, lean: 0 };
  // Throttle ramp state.
  throttleLevel = 0;
  time = 0;
  // Last step contact flags and crash cause.
  frontContact = false;
  rearContact = false;
  frameContact = false;
  crashCause: CrashCause | null = null;

  constructor(line: TrackLine, league: League, gravityLevel: number) {
    this.line = line;
    this.league = league;
    this.gravity = GRAVITY_BASE * gravityLevel;
    this.bike = bikeAtRest(line, 0);
  }

  // Advance one fixed step in substeps; no body passes through a thin line part.
  // After a crash controls no longer act, and the world still steps.
  step(controls: Controls): void {
    this.controls = this.crashCause === null ? controls : IDLE_CONTROLS;
    this.frontContact = false;
    this.rearContact = false;
    this.frameContact = false;
    const count = substepCount(this.bike);
    const dt = FIXED_STEP / count;
    for (let i = 0; i < count; i += 1) {
      substep(this, dt);
    }
    this.time += FIXED_STEP;
  }
}

function substepCount(bike: Bike): number {
  const frame = bike.frame;
  const frameSpeed = Math.hypot(frame.vx, frame.vy) + Math.abs(frame.spinRate) * FRAME_REACH;
  const frontSpeed = Math.hypot(bike.front.vx, bike.front.vy);
  const rearSpeed = Math.hypot(bike.rear.vx, bike.rear.vy);
  const speed = Math.max(frameSpeed, frontSpeed, rearSpeed);
  const needed = Math.ceil((speed * FIXED_STEP) / SUBSTEP_MAX_MOVE);
  return Math.max(1, Math.min(SUBSTEP_MAX_COUNT, needed));
}

interface Contact {
  nx: number;
  ny: number;
  tx: number;
  ty: number;
  depth: number;
}

// Segment indices whose x span reaches into [x0, x1].
function nearbySegments(line: TrackLine, x0: number, x1: number): [number, number] | undefined {
  const last = line.length - 2;
  if (last < 0) return undefined;
  const first = line.at(0);
  const end = line.at(-1);
  if (first === undefined || end === undefined) return undefined;
  if (x1 < first.x || x0 > end.x) return undefined;
  // First segment whose end x is at least x0.
  let lo = 0;
  let hi = last;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    const b = line[mid + 1];
    if (b !== undefined && b.x < x0) lo = mid + 1;
    else hi = mid;
  }
  // Last segment whose start x is at most x1.
  let hi2 = last;
  let lo2 = 0;
  while (lo2 < hi2) {
    const mid = (lo2 + hi2 + 1) >> 1;
    const a = line[mid];
    if (a !== undefined && a.x <= x1) lo2 = mid;
    else hi2 = mid - 1;
  }
  if (lo > lo2) return undefined;
  return [lo, lo2];
}

// Contact skin: body just above line still counts as contact.
const CONTACT_SKIN = 1e-4;

// Wheel contact: deepest overlap of circle with nearby segments and end points.
// Returns normal, tangent, depth.
function findWheelContact(line: TrackLine, wx: number, wy: number): Contact | undefined {
  const range = nearbySegments(line, wx - WHEEL_RADIUS - CONTACT_SKIN, wx + WHEEL_RADIUS + CONTACT_SKIN);
  if (range === undefined) return undefined;
  const [lo, hi] = range;
  let best: Contact | undefined;
  let bestDist = Infinity;
  for (let i = lo; i <= hi; i += 1) {
    const a = line[i];
    const b = line[i + 1];
    if (a === undefined || b === undefined) continue;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len2 = dx * dx + dy * dy;
    if (len2 === 0) continue;
    const len = Math.sqrt(len2);
    let t = ((wx - a.x) * dx + (wy - a.y) * dy) / len2;
    t = Math.max(0, Math.min(1, t));
    const cx = wx - (a.x + t * dx);
    const cy = wy - (a.y + t * dy);
    const dist = Math.hypot(cx, cy);
    if (dist > WHEEL_RADIUS + CONTACT_SKIN || dist >= bestDist) continue;
    bestDist = dist;
    if (dist === 0) {
      // Centre on line: push out along upward segment normal.
      best = { nx: -dy / len, ny: dx / len, tx: dx / len, ty: dy / len, depth: WHEEL_RADIUS };
    } else {
      best = { nx: cx / dist, ny: cy / dist, tx: dx / len, ty: dy / len, depth: WHEEL_RADIUS - dist };
    }
  }
  return best;
}

// Push wheel out; remove speed into ground. Passes repeat so a wheel over a
// corner clears every segment. Grip acts once, capped by friction times normal impulse.
function resolveContact(world: World, spec: WheelSpec, restImpulse: number): void {
  const { wheel, rear } = spec;
  let normalImpulse = restImpulse;
  let first: Contact | undefined;
  for (let pass = 0; pass < 3; pass += 1) {
    const contact = findWheelContact(world.line, wheel.x, wheel.y);
    if (contact === undefined) return;
    if (rear) world.rearContact = true;
    else world.frontContact = true;
    if (first === undefined) first = contact;
    const { nx, ny, depth } = contact;
    wheel.x += nx * depth;
    wheel.y += ny * depth;
    const vn = wheel.vx * nx + wheel.vy * ny;
    if (vn < 0) {
      const impulse = -vn * WHEEL_MASS * (1 + RESTITUTION);
      wheel.vx += (impulse / WHEEL_MASS) * nx;
      wheel.vy += (impulse / WHEEL_MASS) * ny;
      normalImpulse += impulse;
    }
    if (depth <= 0) break; // skin only; no more segments to clear
  }
  if (first === undefined || normalImpulse <= 0) return;
  const { nx, ny, tx, ty } = first;
  const frame = world.bike.frame;
  const systemMass = FRAME_MASS + 2 * WHEEL_MASS;
  const vt = frame.vx * tx + frame.vy * ty;
  const cross = nx * ty - ny * tx;
  const slip = vt - WHEEL_RADIUS * wheel.spinRate * cross;
  const slipMass = 1 / systemMass + (WHEEL_RADIUS * WHEEL_RADIUS * cross * cross) / WHEEL_INERTIA;
  const stopImpulse = -slip / slipMass;
  const limit = TYRE_FRICTION * normalImpulse;
  const tangentImpulse = Math.abs(stopImpulse) <= limit ? stopImpulse : -Math.sign(slip) * limit;
  frame.vx += (tangentImpulse / systemMass) * tx;
  frame.vy += (tangentImpulse / systemMass) * ty;
  wheel.spinRate += (-WHEEL_RADIUS * tangentImpulse * cross) / WHEEL_INERTIA;
}

// Frame point contact with the line, end points included. Solid side below, so
// normal points up. Deepest gap under skin gives push depth.
function findPointContact(line: TrackLine, px: number, py: number): Contact | undefined {
  const range = nearbySegments(line, px - CONTACT_SKIN, px + CONTACT_SKIN);
  if (range === undefined) return undefined;
  const [lo, hi] = range;
  let best: Contact | undefined;
  let bestGap = Infinity;
  for (let i = lo; i <= hi; i += 1) {
    const a = line[i];
    const b = line[i + 1];
    if (a === undefined || b === undefined) continue;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len2 = dx * dx + dy * dy;
    if (len2 === 0) continue;
    const len = Math.sqrt(len2);
    const t = ((px - a.x) * dx + (py - a.y) * dy) / len2;
    if (t > 0 && t < 1) {
      // Interior: signed gap along upward normal.
      const gap = ((px - a.x) * -dy + (py - a.y) * dx) / len;
      if (gap >= CONTACT_SKIN || gap >= bestGap) continue;
      bestGap = gap;
      best = { nx: -dy / len, ny: dx / len, tx: dx / len, ty: dy / len, depth: CONTACT_SKIN - gap };
    } else {
      // End point: gap to end point.
      const tc = Math.max(0, Math.min(1, t));
      const cx = px - (a.x + tc * dx);
      const cy = py - (a.y + tc * dy);
      const dist = Math.hypot(cx, cy);
      if (dist >= bestGap || dist > CONTACT_SKIN || dist === 0) continue;
      bestGap = dist;
      best = { nx: cx / dist, ny: cy / dist, tx: dx / len, ty: dy / len, depth: CONTACT_SKIN - dist };
    }
  }
  return best;
}

// Frame point collides with line like a wheel, no spin. Impulse turns and slows
// the frame; does not end ride except at head.
function resolveFramePoint(world: World, point: FramePoint): void {
  const frame = world.bike.frame;
  const cos = Math.cos(frame.angle);
  const sin = Math.sin(frame.angle);
  const px = frame.x + point.x * cos - point.y * sin;
  const py = frame.y + point.x * sin + point.y * cos;
  const contact = findPointContact(world.line, px, py);
  if (contact === undefined) return;
  world.frameContact = true;
  if (point.head) world.crashCause = 'head';
  const { nx, ny, tx, ty, depth } = contact;
  // Lever arm from centre of mass to point; push translation leaves it unchanged.
  const rx = px - frame.x;
  const ry = py - frame.y;
  frame.x += nx * depth;
  frame.y += ny * depth;
  const avx = frame.vx - frame.spinRate * ry;
  const avy = frame.vy + frame.spinRate * rx;
  const vn = avx * nx + avy * ny;
  let normalImpulse = 0;
  if (vn < 0) {
    const cross = rx * ny - ry * nx;
    const invMass = 1 / FRAME_MASS + (cross * cross) / FRAME_INERTIA;
    const impulse = (-vn * (1 + RESTITUTION)) / invMass;
    frame.vx += (impulse / FRAME_MASS) * nx;
    frame.vy += (impulse / FRAME_MASS) * ny;
    frame.spinRate += (impulse * cross) / FRAME_INERTIA;
    normalImpulse = impulse;
  }
  if (normalImpulse <= 0) return;
  const vt = avx * tx + avy * ty;
  const crossT = rx * ty - ry * tx;
  const invMassT = 1 / FRAME_MASS + (crossT * crossT) / FRAME_INERTIA;
  const stopImpulse = -vt / invMassT;
  const limit = TYRE_FRICTION * normalImpulse;
  const tangentImpulse = Math.abs(stopImpulse) <= limit ? stopImpulse : -Math.sign(vt) * limit;
  frame.vx += (tangentImpulse / FRAME_MASS) * tx;
  frame.vy += (tangentImpulse / FRAME_MASS) * ty;
  frame.spinRate += (tangentImpulse * crossT) / FRAME_INERTIA;
}

// Keep each wheel on its suspension axis: it slides along the axis, not across it.
function projectWheel(world: World, spec: WheelSpec, cos: number, sin: number): void {
  const { wheel, anchor, axis } = spec;
  const frame = world.bike.frame;
  const ax = frame.x + anchor.x * cos - anchor.y * sin;
  const ay = frame.y + anchor.x * sin + anchor.y * cos;
  const ux = axis.x * cos - axis.y * sin;
  const uy = axis.x * sin + axis.y * cos;
  const rx = wheel.x - ax;
  const ry = wheel.y - ay;
  const along = rx * ux + ry * uy;
  wheel.x = ax + along * ux;
  wheel.y = ay + along * uy;
  const rax = ax - frame.x;
  const ray = ay - frame.y;
  const avx = frame.vx - frame.spinRate * ray;
  const avy = frame.vy + frame.spinRate * rax;
  const perpX = -uy;
  const perpY = ux;
  const across = (wheel.vx - avx) * perpX + (wheel.vy - avy) * perpY;
  // Impulse shared by wheel and frame removes the across velocity, conserving momentum.
  const c = rax * perpY - ray * perpX;
  const invMass = 1 / WHEEL_MASS + 1 / FRAME_MASS + (c * c) / FRAME_INERTIA;
  const impulse = -across / invMass;
  wheel.vx += (impulse / WHEEL_MASS) * perpX;
  wheel.vy += (impulse / WHEEL_MASS) * perpY;
  frame.vx -= (impulse / FRAME_MASS) * perpX;
  frame.vy -= (impulse / FRAME_MASS) * perpY;
  frame.spinRate -= (impulse * c) / FRAME_INERTIA;
  wheel.sag = SPRING_FREE - along;
}

// Engine: league torque on rear spin; power cap, top spin cut, ramp scale.
function engineTorque(world: World): number {
  const league = world.league;
  const spin = -world.bike.rear.spinRate; // positive when rolling forward
  if (spin > topSpinRadS(league)) return 0;
  const cap = spin > 1e-9 ? (league.peakPowerKw * 1000) / spin : Infinity;
  return -Math.min(league.wheelTorqueNm, cap) * world.throttleLevel;
}

// Brake as strong as engine; toward zero spin, can lock a wheel; grip limits.
function brakeWheelTorque(world: World, wheel: Wheel, dt: number): number {
  const maxStep = (Math.abs(wheel.spinRate) * WHEEL_INERTIA) / dt;
  const magnitude = Math.min(brakeTorqueNm(world.league), maxStep);
  return -Math.sign(wheel.spinRate) * magnitude;
}

// Lean: arcade frame torque; whole bike at league accel, zero at spin limit. Minus one lifts.
function leanTorque(world: World): number {
  const lean = world.controls.lean;
  if (lean === 0) return 0;
  const direction = -lean; // spin direction the lean pushes
  const spin = world.bike.frame.spinRate * direction;
  const falloff = Math.max(0, Math.min(1, 1 - spin / world.league.leanSpinLimitRadS));
  return direction * LEAN_INERTIA * world.league.leanAccelRadS2 * falloff;
}

function substep(world: World, dt: number): void {
  const bike = world.bike;
  const frame = bike.frame;
  const g = world.gravity;
  const cos = Math.cos(frame.angle);
  const sin = Math.sin(frame.angle);

  // Throttle ramp: zero to full torque in ramp time, and back.
  const target = world.controls.throttle === 1 ? 1 : 0;
  const rate = dt / THROTTLE_RAMP_S;
  world.throttleLevel += Math.max(-rate, Math.min(rate, target - world.throttleLevel));

  let forceX = 0;
  let forceY = -FRAME_MASS * g;
  let torque = 0;
  const steps: WheelStep[] = [];

  for (const spec of wheelSpecs(bike)) {
    const { wheel, anchor, axis } = spec;
    const ax = frame.x + anchor.x * cos - anchor.y * sin;
    const ay = frame.y + anchor.x * sin + anchor.y * cos;
    const ux = axis.x * cos - axis.y * sin;
    const uy = axis.x * sin + axis.y * cos;
    const rx = ax - frame.x;
    const ry = ay - frame.y;
    const avx = frame.vx - frame.spinRate * ry;
    const avy = frame.vy + frame.spinRate * rx;

    const along = (wheel.x - ax) * ux + (wheel.y - ay) * uy;
    const sag = SPRING_FREE - along;
    const sagRate = (wheel.vx - avx) * ux + (wheel.vy - avy) * uy;

    // Spring and damper along the axis; bottom stop resists past travel.
    let axial = SPRING_RATE * sag - DAMPER * sagRate;
    if (sag > TRAVEL) axial += STOP_RATE * (sag - TRAVEL);

    // Wheel forces without contact: suspension and gravity.
    let wheelX = axial * ux;
    let wheelY = axial * uy - WHEEL_MASS * g;

    const contact = findWheelContact(world.line, wheel.x, wheel.y);
    let restImpulse = 0;
    if (contact !== undefined) {
      // Resting normal force cancels push into line, settling wheel.
      // Rolling resistance opposes spin, growing with this normal load.
      const intoGround = wheelX * contact.nx + wheelY * contact.ny;
      if (intoGround < 0) {
        const rest = -intoGround;
        wheelX += rest * contact.nx;
        wheelY += rest * contact.ny;
        restImpulse = rest * dt;
        const spinTorque = -ROLLING_COEFF * rest * WHEEL_RADIUS * Math.sign(wheel.spinRate);
        wheel.spinRate += (spinTorque / WHEEL_INERTIA) * dt;
      }
    }

    wheel.vx += (wheelX / WHEEL_MASS) * dt;
    wheel.vy += (wheelY / WHEEL_MASS) * dt;

    // Equal and opposite torque acts on frame, ground and air.
    let spinTorque = 0;
    if (spec.rear && world.controls.throttle === 1) {
      spinTorque = engineTorque(world);
    }
    if (world.controls.throttle === -1) {
      spinTorque += brakeWheelTorque(world, wheel, dt);
    }
    if (spinTorque !== 0) {
      wheel.spinRate += (spinTorque / WHEEL_INERTIA) * dt;
      torque -= spinTorque;
    }

    // Spring and damper push the frame back at each anchor.
    forceX += -axial * ux;
    forceY += -axial * uy;
    torque += axial * (ry * ux - rx * uy);

    steps.push({ spec, restImpulse });
  }

  torque += leanTorque(world);

  frame.vx += (forceX / FRAME_MASS) * dt;
  frame.vy += (forceY / FRAME_MASS) * dt;
  frame.spinRate += (torque / FRAME_INERTIA) * dt;

  frame.x += frame.vx * dt;
  frame.y += frame.vy * dt;
  frame.angle += frame.spinRate * dt;
  for (const { spec } of steps) {
    const { wheel } = spec;
    wheel.x += wheel.vx * dt;
    wheel.y += wheel.vy * dt;
    wheel.spinAngle += wheel.spinRate * dt;
  }

  for (const { spec, restImpulse } of steps) {
    resolveContact(world, spec, restImpulse);
    projectWheel(world, spec, cos, sin);
  }
  for (const point of FRAME_POINTS) {
    resolveFramePoint(world, point);
  }
}
