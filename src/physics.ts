// Physics layer: one rigid frame, two wheels on springs and dampers, over a track line.
// Depends on nothing but the physical inputs.

import type { League } from './inputs.ts';
import {
  ANCHOR_LOCAL_X_M,
  ANCHOR_LOCAL_Y_M,
  COM_HEIGHT_M,
  damperRateNsPerM,
  FRAME_INERTIA_KG_M2,
  FRAME_MASS_KG,
  FRONT_WHEEL_INERTIA_KG_M2,
  FRONT_WHEEL_MASS_KG,
  GRAVITY_BASE,
  REAR_WHEEL_INERTIA_KG_M2,
  REAR_WHEEL_MASS_KG,
  REST_LENGTH_M,
  ROLLING_RESISTANCE,
  STEP_S,
  springRateNPerM,
  TRAVEL_M,
  TYRE_FRICTION,
  WHEEL_RADIUS_M,
  WHEELBASE_M,
} from './inputs.ts';

export interface Controls {
  throttle: number;
  lean: number;
}

export interface TrackPoint {
  x: number;
  y: number;
}

// The track is a polyline with x strictly increasing. The solid side is below the line.
export type TrackLine = TrackPoint[];

export interface FrameState {
  x: number;
  y: number;
  angle: number;
  vx: number;
  vy: number;
  spin: number;
}

export interface WheelState {
  x: number;
  y: number;
  vx: number;
  vy: number;
  spinAngle: number;
  spinRate: number;
  touching: boolean;
}

export interface WorldState {
  frame: FrameState;
  front: WheelState;
  rear: WheelState;
}

export interface WorldOptions {
  line: TrackLine;
  league: League;
  gravityLevel: number;
  startX?: number;
  startHeight?: number;
  startSpeed?: number;
}

export interface World {
  readonly state: WorldState;
  step(controls: Controls): void;
}

interface Vec {
  x: number;
  y: number;
}

interface FrameBody {
  x: number;
  y: number;
  angle: number;
  vx: number;
  vy: number;
  spin: number;
}

interface WheelBody {
  x: number;
  y: number;
  vx: number;
  vy: number;
  spinAngle: number;
  spinRate: number;
  mass: number;
  inertia: number;
  radius: number;
  damper: number;
  anchorSign: number;
  touching: boolean;
}

interface WorldCore {
  line: TrackLine;
  league: League;
  gravity: number;
  springRate: number;
  frame: FrameBody;
  front: WheelBody;
  rear: WheelBody;
}

interface Contact {
  nx: number;
  ny: number;
  depth: number;
}

interface WheelImpulse {
  wheel: WheelBody;
  anchorSign: number;
  contact: Contact | null;
  coneSustained: number;
  jn: number;
}

// Full extension carries no spring force; full compression sits one travel lower.
const MAX_LENGTH_M = REST_LENGTH_M + TRAVEL_M / 3;
const MIN_LENGTH_M = MAX_LENGTH_M - TRAVEL_M;
const SKIN = 1e-4;
const ITERATIONS = 4;

function clamp(value: number, lo: number, hi: number): number {
  return Math.min(Math.max(value, lo), hi);
}

function cross2(ax: number, ay: number, bx: number, by: number): number {
  return ax * by - ay * bx;
}

// Effective inverse mass the wheel and frame present to an impulse along a direction,
// counting the frame spin it induces. c is the arm crossed with the direction.
function effectiveInvMass(wheelMass: number, c: number): number {
  return 1 / wheelMass + 1 / FRAME_MASS_KG + (c * c) / FRAME_INERTIA_KG_M2;
}

function segmentIndexAt(line: TrackLine, x: number): number {
  let lo = 0;
  let hi = line.length - 2;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    const point = line[mid];
    if (point === undefined) break;
    if (point.x <= x) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

function lineYAt(line: TrackLine, x: number): number {
  const index = segmentIndexAt(line, x);
  const a = line[index];
  const b = line[index + 1];
  if (!a || !b) return 0;
  if (x <= a.x) return a.y;
  if (x >= b.x) return b.y;
  return a.y + ((x - a.x) / (b.x - a.x)) * (b.y - a.y);
}

function tangentAt(line: TrackLine, x: number): Vec {
  const index = segmentIndexAt(line, x);
  const a = line[index];
  const b = line[index + 1];
  if (!a || !b) return { x: 1, y: 0 };
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy);
  return len > 0 ? { x: dx / len, y: dy / len } : { x: 1, y: 0 };
}

// The deepest contact of the wheel circle within the reach of its x position.
function findContact(line: TrackLine, px: number, py: number, radius: number, skin: number): Contact | null {
  const reach = radius + skin;
  let best: Contact | null = null;
  let bestDist = Infinity;
  const last = line.length - 2;
  for (let i = segmentIndexAt(line, px - reach); i <= last; i++) {
    const a = line[i];
    const b = line[i + 1];
    if (!a || !b) break;
    if (a.x > px + reach) break;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len2 = dx * dx + dy * dy;
    const t = len2 > 0 ? clamp(((px - a.x) * dx + (py - a.y) * dy) / len2, 0, 1) : 0;
    const ox = px - (a.x + t * dx);
    const oy = py - (a.y + t * dy);
    const dist = Math.hypot(ox, oy);
    if (dist >= bestDist || dist >= reach) continue;
    bestDist = dist;
    let nx: number;
    let ny: number;
    if (dist > 1e-12) {
      nx = ox / dist;
      ny = oy / dist;
    } else {
      const len = Math.sqrt(len2);
      nx = len > 0 ? -dy / len : 0;
      ny = len > 0 ? dx / len : 1;
    }
    best = { nx, ny, depth: radius - dist };
  }
  return best;
}

function anchorWorld(frame: FrameBody, sign: number): Vec {
  const lx = sign * ANCHOR_LOCAL_X_M;
  const ly = ANCHOR_LOCAL_Y_M;
  const cos = Math.cos(frame.angle);
  const sin = Math.sin(frame.angle);
  return { x: frame.x + lx * cos - ly * sin, y: frame.y + lx * sin + ly * cos };
}

// One fixed step: sum the forces, update the velocities, solve the constraints,
// then update the positions with the new velocities and project the bodies out.
function stepWorld(core: WorldCore): void {
  const dt = STEP_S;
  const g = core.gravity;
  const frame = core.frame;
  const wheels = [core.front, core.rear];

  const cos = Math.cos(frame.angle);
  const sin = Math.sin(frame.angle);
  // The suspension axis of each wheel, fixed to the frame and vertical at angle zero.
  const axis = { x: sin, y: -cos };
  const perp = { x: cos, y: sin };

  let frameFx = 0;
  let frameFy = -FRAME_MASS_KG * g;
  let frameTorque = 0;
  const impulses: WheelImpulse[] = [];

  for (const wheel of wheels) {
    const anchor = anchorWorld(frame, wheel.anchorSign);
    const ra = { x: anchor.x - frame.x, y: anchor.y - frame.y };
    const d = (wheel.x - anchor.x) * axis.x + (wheel.y - anchor.y) * axis.y;
    const dClamped = clamp(d, MIN_LENGTH_M, MAX_LENGTH_M);
    const vAx = frame.vx - frame.spin * ra.y;
    const vAy = frame.vy + frame.spin * ra.x;
    const vRel = (wheel.vx - vAx) * axis.x + (wheel.vy - vAy) * axis.y;
    const spring = core.springRate * (MAX_LENGTH_M - dClamped);
    // A damper dissipates and must not reverse the relative motion in one step, so
    // cap the rate at the no-overshoot bound from the axial effective inverse mass.
    const cAxis = cross2(ra.x, ra.y, axis.x, axis.y);
    const damper = Math.min(wheel.damper, 1 / (dt * effectiveInvMass(wheel.mass, cAxis)));
    const fAxial = spring - damper * vRel;

    wheel.vx += ((fAxial * axis.x) / wheel.mass) * dt;
    wheel.vy += ((fAxial * axis.y) / wheel.mass - g) * dt;
    frameFx -= fAxial * axis.x;
    frameFy -= fAxial * axis.y;
    frameTorque -= fAxial * cross2(ra.x, ra.y, axis.x, axis.y);

    const contact = findContact(core.line, wheel.x, wheel.y, wheel.radius, SKIN);
    let coneSustained = 0;
    let spinTorque = 0;
    if (contact) {
      const axialNormal = axis.x * contact.nx + axis.y * contact.ny;
      coneSustained = Math.max(0, -spring * axialNormal) * dt;
      const load = Math.max(0, -fAxial * axialNormal + wheel.mass * g * contact.ny);
      if (wheel.spinRate !== 0) {
        spinTorque = -Math.sign(wheel.spinRate) * ROLLING_RESISTANCE * wheel.radius * load;
      }
    }
    // Rolling resistance opposes the spin and eases it to a stop; it never reverses
    // the spin, so a spin too small for one step of torque is set to rest, not held.
    const nextSpin = wheel.spinRate + (spinTorque / wheel.inertia) * dt;
    if (wheel.spinRate > 0) wheel.spinRate = Math.max(0, nextSpin);
    else if (wheel.spinRate < 0) wheel.spinRate = Math.min(0, nextSpin);

    impulses.push({ wheel, anchorSign: wheel.anchorSign, contact, coneSustained, jn: 0 });
  }

  frame.vx += (frameFx / FRAME_MASS_KG) * dt;
  frame.vy += (frameFy / FRAME_MASS_KG) * dt;
  frame.spin += (frameTorque / FRAME_INERTIA_KG_M2) * dt;

  // Velocity level constraints, solved in turns: the travel limits, the axis of
  // each wheel, then the contact normal and the grip on the slip.
  for (let iter = 0; iter < ITERATIONS; iter++) {
    for (const item of impulses) {
      const wheel = item.wheel;
      const anchor = anchorWorld(frame, item.anchorSign);
      const ra = { x: anchor.x - frame.x, y: anchor.y - frame.y };
      const d = (wheel.x - anchor.x) * axis.x + (wheel.y - anchor.y) * axis.y;
      const vAx = frame.vx - frame.spin * ra.y;
      const vAy = frame.vy + frame.spin * ra.x;
      const vRel = (wheel.vx - vAx) * axis.x + (wheel.vy - vAy) * axis.y;

      if ((d < MIN_LENGTH_M && vRel < 0) || (d > MAX_LENGTH_M && vRel > 0)) {
        const c = cross2(ra.x, ra.y, axis.x, axis.y);
        const p = -vRel / effectiveInvMass(wheel.mass, c);
        wheel.vx += (p * axis.x) / wheel.mass;
        wheel.vy += (p * axis.y) / wheel.mass;
        frame.vx -= (p * axis.x) / FRAME_MASS_KG;
        frame.vy -= (p * axis.y) / FRAME_MASS_KG;
        frame.spin -= (p * c) / FRAME_INERTIA_KG_M2;
      }

      const cPerp = (wheel.vx - vAx) * perp.x + (wheel.vy - vAy) * perp.y;
      if (cPerp !== 0) {
        const c = cross2(ra.x, ra.y, perp.x, perp.y);
        const q = -cPerp / effectiveInvMass(wheel.mass, c);
        wheel.vx += (q * perp.x) / wheel.mass;
        wheel.vy += (q * perp.y) / wheel.mass;
        frame.vx -= (q * perp.x) / FRAME_MASS_KG;
        frame.vy -= (q * perp.y) / FRAME_MASS_KG;
        frame.spin -= (q * c) / FRAME_INERTIA_KG_M2;
      }

      const contact = item.contact;
      if (contact) {
        const vn = wheel.vx * contact.nx + wheel.vy * contact.ny;
        if (vn < 0) {
          const j = -wheel.mass * vn;
          wheel.vx += (j * contact.nx) / wheel.mass;
          wheel.vy += (j * contact.ny) / wheel.mass;
          item.jn += j;
        }
        const tx = contact.ny;
        const ty = -contact.nx;
        const slip = wheel.vx * tx + wheel.vy * ty - wheel.spinRate * wheel.radius;
        if (slip !== 0) {
          const full = Math.abs(slip) / (1 / wheel.mass + (wheel.radius * wheel.radius) / wheel.inertia);
          const capped = Math.min(full, TYRE_FRICTION * (item.jn + item.coneSustained));
          const dir = slip > 0 ? 1 : -1;
          wheel.vx -= (dir * capped * tx) / wheel.mass;
          wheel.vy -= (dir * capped * ty) / wheel.mass;
          wheel.spinRate += (dir * capped * wheel.radius) / wheel.inertia;
        }
      }
    }
  }

  frame.x += frame.vx * dt;
  frame.y += frame.vy * dt;
  frame.angle += frame.spin * dt;
  for (const wheel of wheels) {
    wheel.x += wheel.vx * dt;
    wheel.y += wheel.vy * dt;
    wheel.spinAngle += wheel.spinRate * dt;
  }

  // Position level projection: the wheel stays on its axis line, the travel stays
  // within its limits, and the wheel ends the step outside the solid side.
  const cos2 = Math.cos(frame.angle);
  const sin2 = Math.sin(frame.angle);
  const axis2 = { x: sin2, y: -cos2 };
  const perp2 = { x: cos2, y: sin2 };
  for (const item of impulses) {
    const wheel = item.wheel;
    const anchor = anchorWorld(frame, item.anchorSign);
    const off = (wheel.x - anchor.x) * perp2.x + (wheel.y - anchor.y) * perp2.y;
    wheel.x -= off * perp2.x;
    wheel.y -= off * perp2.y;
    const d = (wheel.x - anchor.x) * axis2.x + (wheel.y - anchor.y) * axis2.y;
    if (d < MIN_LENGTH_M) {
      wheel.x += (MIN_LENGTH_M - d) * axis2.x;
      wheel.y += (MIN_LENGTH_M - d) * axis2.y;
    } else if (d > MAX_LENGTH_M) {
      wheel.x += (MAX_LENGTH_M - d) * axis2.x;
      wheel.y += (MAX_LENGTH_M - d) * axis2.y;
    }
    const contact = findContact(core.line, wheel.x, wheel.y, wheel.radius, SKIN);
    if (contact && contact.depth > 0) {
      wheel.x += contact.depth * contact.nx;
      wheel.y += contact.depth * contact.ny;
    }
    wheel.touching = contact !== null;
  }
}

function wheelView(wheel: WheelBody): WheelState {
  return {
    x: wheel.x,
    y: wheel.y,
    vx: wheel.vx,
    vy: wheel.vy,
    spinAngle: wheel.spinAngle,
    spinRate: wheel.spinRate,
    touching: wheel.touching,
  };
}

export function createWorld(options: WorldOptions): World {
  const line = options.line;
  const first = line[0];
  if (line.length < 2 || !first) throw new Error('the track line needs at least two points');
  const gravity = GRAVITY_BASE * options.gravityLevel;
  // The centre of mass starts one wheelbase past the first point, so both wheels
  // rest on the line with margin and a drop cannot walk a wheel off the end.
  const startX = options.startX ?? first.x + WHEELBASE_M;
  const startHeight = options.startHeight ?? 0;
  const startSpeed = options.startSpeed ?? 0;

  const frame: FrameBody = {
    x: startX,
    y: lineYAt(line, startX) + COM_HEIGHT_M + startHeight,
    angle: 0,
    vx: 0,
    vy: 0,
    spin: 0,
  };
  const dir = tangentAt(line, startX);
  frame.vx = startSpeed * dir.x;
  frame.vy = startSpeed * dir.y;

  const makeWheel = (sign: number, mass: number, inertia: number): WheelBody => {
    const x = startX + sign * (WHEELBASE_M / 2);
    return {
      x,
      y: lineYAt(line, x) + WHEEL_RADIUS_M + startHeight,
      vx: frame.vx,
      vy: frame.vy,
      spinAngle: 0,
      spinRate: startSpeed / WHEEL_RADIUS_M,
      mass,
      inertia,
      radius: WHEEL_RADIUS_M,
      damper: damperRateNsPerM(gravity),
      anchorSign: sign,
      touching: false,
    };
  };
  const front = makeWheel(1, FRONT_WHEEL_MASS_KG, FRONT_WHEEL_INERTIA_KG_M2);
  const rear = makeWheel(-1, REAR_WHEEL_MASS_KG, REAR_WHEEL_INERTIA_KG_M2);

  const core: WorldCore = {
    line,
    league: options.league,
    gravity,
    springRate: springRateNPerM(gravity),
    frame,
    front,
    rear,
  };
  for (const wheel of [front, rear]) {
    wheel.touching = findContact(line, wheel.x, wheel.y, wheel.radius, SKIN) !== null;
  }

  return {
    get state(): WorldState {
      return {
        frame: {
          x: frame.x,
          y: frame.y,
          angle: frame.angle,
          vx: frame.vx,
          vy: frame.vy,
          spin: frame.spin,
        },
        front: wheelView(front),
        rear: wheelView(rear),
      };
    },
    step(_controls: Controls): void {
      stepWorld(core);
    },
  };
}
