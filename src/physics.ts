// Physics layer: one trials bike on one track line. Units: m, kg, s, rad.
// y points up, positive angles lift the nose. Semi-implicit Euler, fixed step.

import { bikeInputs, type League } from './inputs.ts';

export interface TrackPoint {
  x: number;
  y: number;
}

export interface Controls {
  throttle: number;
  lean: number;
}

export interface Wheel {
  x: number;
  y: number;
  vx: number;
  vy: number;
  spin: number; // rad/s, positive rolls forward
  spinAngle: number; // rad
  contact: boolean; // last step contact flag
}

export interface Frame {
  x: number;
  y: number;
  angle: number; // rad, positive lifts the nose
  vx: number;
  vy: number;
  omega: number; // rad/s
}

export interface FramePoint {
  x: number;
  y: number;
  head: boolean;
}

export type CrashCause = 'head';

export const stepTime = 0.005; // s, one fixed physics step
const minSubsteps = 4; // per step, keeps friction kick small
const maxSubsteps = 256;
const travelCap = 0.02; // m, travel bound cap on a fine line
const pushRounds = 8; // position rounds per contact

// Frame points fixed to the frame shape: rider head at helmet height,
// engine points at crankcase underside below axle line.
export const framePoints: readonly FramePoint[] = [
  { x: 0.1, y: 0.62, head: true },
  { x: 0.18, y: -0.58, head: false },
  { x: -0.18, y: -0.58, head: false },
];

const maxPointRadius = framePoints.reduce((max, p) => Math.max(max, Math.hypot(p.x, p.y)), 0);

const {
  wheelbase,
  wheelRadius,
  tyreFriction,
  wheelMass,
  frameMass,
  frameInertia,
  wheelInertia,
  springRate,
  springFreeLength,
  restLength,
  damperRate,
  rollingResist,
  throttleRamp,
} = bikeInputs;

// Wheel anchors: front fork, rear swingarm, one rest length above axle,
// below frame centre.
const suspDrop = restLength;
export const anchors = {
  front: { x: wheelbase / 2, y: -suspDrop },
  rear: { x: -wheelbase / 2, y: -suspDrop },
} as const;

// Lean inertia: whole bike about rear contact, wheelie pivot. Frame rod plus
// parallel term; wheels as point masses with spin inertia.
const leanInertia =
  frameInertia + frameMass * (wheelbase / 2) * (wheelbase / 2) + wheelMass * wheelbase * wheelbase + 2 * wheelInertia;

// Guide across wheel axis: rate under stability limit, damping critical.
const guideRate = 200000;
const guideDamp = 2 * Math.sqrt(guideRate * wheelMass);

function segmentIndexAt(points: readonly TrackPoint[], x: number): number {
  const count = points.length;
  if (count < 2) return 0;
  const first = points[0];
  const last = points[count - 1];
  if (!first || !last || x <= first.x) return 0;
  if (x >= last.x) return count - 2;
  let lo = 0;
  let hi = count - 2;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    const start = points[mid];
    if (!start || start.x > x) hi = mid - 1;
    else lo = mid;
  }
  return lo;
}

export function lineHeight(points: readonly TrackPoint[], x: number): number {
  const count = points.length;
  const first = points[0];
  const last = points[count - 1];
  if (!first || !last) return 0;
  if (x <= first.x) return first.y;
  if (x >= last.x) return last.y;
  const i = segmentIndexAt(points, x);
  const p1 = points[i];
  const p2 = points[i + 1];
  if (!p1 || !p2) return 0;
  const s = (x - p1.x) / (p2.x - p1.x);
  return p1.y + (p2.y - p1.y) * s;
}

// Shortest distance from a point to the track line, over every segment.
export function nearestTrackDistance(points: readonly TrackPoint[], x: number, y: number): number {
  let best = Infinity;
  for (let i = 0; i + 1 < points.length; i += 1) {
    const p1 = points[i];
    const p2 = points[i + 1];
    if (!p1 || !p2) continue;
    const sx = p2.x - p1.x;
    const sy = p2.y - p1.y;
    const len2 = sx * sx + sy * sy;
    const s = len2 > 0 ? Math.max(0, Math.min(1, ((x - p1.x) * sx + (y - p1.y) * sy) / len2)) : 0;
    const dx = x - (p1.x + s * sx);
    const dy = y - (p1.y + s * sy);
    const d = Math.hypot(dx, dy);
    if (d < best) best = d;
  }
  return best;
}

interface Hit {
  pen: number; // m, penetration depth
  nx: number;
  ny: number; // unit normal, out of the solid
  tx: number;
  ty: number; // unit tangent, forward along the segment
}

// Segment indices whose x span reaches the window [x - reach, x + reach].
function segmentWindow(points: readonly TrackPoint[], x: number, reach: number): [number, number] {
  const last = points.length - 2;
  if (last < 0) return [0, 0];
  const mid = segmentIndexAt(points, x);
  let lo = mid;
  let hi = mid;
  while (lo > 0) {
    const p = points[lo];
    if (!p || p.x < x - reach) break;
    lo -= 1;
  }
  while (hi < last) {
    const p = points[hi + 1];
    if (!p || p.x > x + reach) break;
    hi += 1;
  }
  return [lo, hi];
}

// Deepest circle overlap with the line, over window segments.
// Overlap counts on touching a segment or its end point.
function circleHit(points: readonly TrackPoint[], cx: number, cy: number, r: number): Hit | null {
  const [lo, hi] = segmentWindow(points, cx, r);
  let best: Hit | null = null;
  for (let i = lo; i <= hi; i += 1) {
    const p1 = points[i];
    const p2 = points[i + 1];
    if (!p1 || !p2) continue;
    const sx = p2.x - p1.x;
    const sy = p2.y - p1.y;
    const len2 = sx * sx + sy * sy;
    const s = len2 > 0 ? Math.max(0, Math.min(1, ((cx - p1.x) * sx + (cy - p1.y) * sy) / len2)) : 0;
    const dx = cx - (p1.x + s * sx);
    const dy = cy - (p1.y + s * sy);
    const dist2 = dx * dx + dy * dy;
    if (dist2 > r * r) continue;
    const dist = Math.sqrt(dist2);
    const pen = r - dist;
    if (best && pen <= best.pen) continue;
    const segLen = Math.sqrt(len2);
    let nx: number;
    let ny: number;
    if (dist > 1e-9) {
      nx = dx / dist;
      ny = dy / dist;
    } else {
      nx = segLen > 0 ? -sy / segLen : 0;
      ny = segLen > 0 ? sx / segLen : 1;
    }
    best = { pen, nx, ny, tx: segLen > 0 ? sx / segLen : 1, ty: segLen > 0 ? sy / segLen : 0 };
  }
  return best;
}

// Point penetration below the line. Point inside solid sits below segments
// owning its x; at a vertex both own it, deeper wins.
function pointHit(points: readonly TrackPoint[], px: number, py: number): Hit | null {
  const mid = segmentIndexAt(points, px);
  let best: Hit | null = null;
  for (const i of [mid - 1, mid, mid + 1]) {
    const p1 = points[i];
    const p2 = points[i + 1];
    if (!p1 || !p2 || px < p1.x || px > p2.x) continue;
    const sx = p2.x - p1.x;
    const sy = p2.y - p1.y;
    const segLen = Math.hypot(sx, sy);
    if (segLen <= 0) continue;
    const nx = -sy / segLen;
    const ny = sx / segLen;
    const d = (px - p1.x) * nx + (py - p1.y) * ny;
    if (d >= 0) continue;
    if (!best || -d > best.pen) best = { pen: -d, nx, ny, tx: sx / segLen, ty: sy / segLen };
  }
  return best;
}

function restWheel(x: number, y: number): Wheel {
  return { x, y, vx: 0, vy: 0, spin: 0, spinAngle: 0, contact: false };
}

export class World {
  readonly points: readonly TrackPoint[];
  readonly league: League;
  readonly gravity: number; // m/s2, gravity base times the gravity level
  readonly frame: Frame;
  readonly front: Wheel;
  readonly rear: Wheel;
  controls: Controls = { throttle: 0, lean: 0 };
  crashCause: CrashCause | null = null;
  frameContact = false; // frame point touched the line last step
  private ramp = 0; // throttle ramp, 0 released to 1 held
  private minSegLen: number; // m, shortest segment of the line

  constructor(points: readonly TrackPoint[], league: League, gravityLevel: number) {
    const first = points[0];
    const last = points[points.length - 1];
    if (!first || !last || points.length < 2) throw new Error('track line needs two points');
    for (let i = 1; i < points.length; i += 1) {
      const prev = points[i - 1];
      const cur = points[i];
      if (!prev || !cur || cur.x <= prev.x) throw new Error('track line x must increase');
    }
    let minSeg = Infinity;
    for (let i = 0; i + 1 < points.length; i += 1) {
      const a = points[i];
      const b = points[i + 1];
      if (!a || !b) continue;
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      if (len < minSeg) minSeg = len;
    }
    this.minSegLen = minSeg;
    this.points = points;
    this.league = league;
    this.gravity = bikeInputs.gravityBase * gravityLevel;
    const startX = (first.x + last.x) / 2;
    const yFront = lineHeight(points, startX + wheelbase / 2);
    const yRear = lineHeight(points, startX - wheelbase / 2);
    this.frame = {
      x: startX,
      y: (yFront + yRear) / 2 + wheelRadius + suspDrop + restLength,
      angle: 0,
      vx: 0,
      vy: 0,
      omega: 0,
    };
    this.front = restWheel(startX + wheelbase / 2, yFront + wheelRadius);
    this.rear = restWheel(startX - wheelbase / 2, yRear + wheelRadius);
  }

  // One fixed step with controls. After a head crash the controls no longer
  // act and the world steps on.
  step(controls: Controls): void {
    this.controls = this.crashCause !== null ? { throttle: 0, lean: 0 } : controls;
    this.frameContact = false;
    // Substeps keep one substep travel under half the shortest segment, so no
    // body passes a thin part of the line between two contact tests.
    const bound = Math.min(this.minSegLen * 0.5, travelCap);
    const travel = this.maxBodyTravel();
    const count = Math.min(maxSubsteps, Math.max(minSubsteps, Math.ceil(travel / bound)));
    const dt = stepTime / count;
    for (let i = 0; i < count; i += 1) this.substep(dt);
  }

  // Largest travel of one body point in a full step at the current speeds.
  private maxBodyTravel(): number {
    const { frame, front, rear } = this;
    const frameTravel = (Math.hypot(frame.vx, frame.vy) + Math.abs(frame.omega) * maxPointRadius) * stepTime;
    const wheelTravel = Math.max(Math.hypot(front.vx, front.vy), Math.hypot(rear.vx, rear.vy)) * stepTime;
    return Math.max(frameTravel, wheelTravel);
  }

  private substep(dt: number): void {
    const { frame, front, rear } = this;

    // Throttle ramp: torque rises to full in 0.2 s, falls on release.
    const throttle = this.controls.throttle;
    if (throttle > 0) this.ramp = Math.min(1, this.ramp + dt / throttleRamp);
    else this.ramp = Math.max(0, this.ramp - dt / throttleRamp);

    const frontSpring = this.suspensionForce(front, anchors.front);
    const rearSpring = this.suspensionForce(rear, anchors.rear);

    // Engine, brake reaction and lean act on frame, ground and air.
    const engine = this.engineTorque(dt);
    const lean = this.leanTorque();
    const brakeFront = this.brakeTorque(front, dt);
    const brakeRear = this.brakeTorque(rear, dt);

    const frameFx = -(frontSpring.fx + rearSpring.fx);
    const frameFy = -(frontSpring.fy + rearSpring.fy) - frameMass * this.gravity;
    const frameTorque = frontSpring.torque + rearSpring.torque + engine + lean + brakeFront + brakeRear;

    const frontFx = frontSpring.fx;
    const frontFy = frontSpring.fy - wheelMass * this.gravity;
    const frontTorque = this.rollTorque(front, dt) + brakeFront;
    const rearFx = rearSpring.fx;
    const rearFy = rearSpring.fy - wheelMass * this.gravity;
    const rearTorque = this.rollTorque(rear, dt) + engine + brakeRear;

    // Semi-implicit Euler: velocities first, then positions with the new ones.
    frame.vx += (frameFx / frameMass) * dt;
    frame.vy += (frameFy / frameMass) * dt;
    frame.omega += (frameTorque / frameInertia) * dt;
    front.vx += (frontFx / wheelMass) * dt;
    front.vy += (frontFy / wheelMass) * dt;
    front.spin += (frontTorque / wheelInertia) * dt;
    rear.vx += (rearFx / wheelMass) * dt;
    rear.vy += (rearFy / wheelMass) * dt;
    rear.spin += (rearTorque / wheelInertia) * dt;

    frame.x += frame.vx * dt;
    frame.y += frame.vy * dt;
    frame.angle += frame.omega * dt;
    front.x += front.vx * dt;
    front.y += front.vy * dt;
    front.spinAngle += front.spin * dt;
    rear.x += rear.vx * dt;
    rear.y += rear.vy * dt;
    rear.spinAngle += rear.spin * dt;

    // Contact resolves the moved positions, so no body ends a step inside
    // the solid side of the line.
    this.contactWheel(front);
    this.contactWheel(rear);
    for (const point of framePoints) this.contactFramePoint(point);
  }

  // One gear engine: wheel torque on rear spin, capped by peak power over
  // spin. The cut lands spin on top spin.
  private engineTorque(dt: number): number {
    const spin = this.rear.spin;
    const topSpin = this.league.topSpeedMs / wheelRadius;
    if (spin >= topSpin) return 0;
    const ramped = this.ramp * this.league.wheelTorque;
    const torque = spin <= 1e-6 ? ramped : Math.min(ramped, this.league.peakPower / spin);
    return Math.min(torque, (wheelInertia * (topSpin - spin)) / dt);
  }

  // Brake torque toward zero spin on one wheel. Cap locks wheel at zero spin.
  // Grip limits stop.
  private brakeTorque(wheel: Wheel, dt: number): number {
    if (this.controls.throttle >= 0) return 0;
    const spin = wheel.spin;
    if (spin === 0) return 0;
    const perStep = (wheelInertia * Math.abs(spin)) / dt;
    return -Math.sign(spin) * Math.min(this.league.wheelTorque, perStep);
  }

  // Arcade lean torque on frame, ground and air. Gives whole bike lean
  // acceleration about rear contact, zero at spin limit.
  private leanTorque(): number {
    const dir = -this.controls.lean; // lean +1 turns the nose down
    if (dir === 0) return 0;
    const usedSpin = dir * this.frame.omega;
    const fall = Math.min(1, Math.max(0, 1 - usedSpin / this.league.leanSpinLimit));
    return dir * leanInertia * this.league.leanAccel * fall;
  }

  // Spring and damper along fork or swingarm axis. Guide holds wheel on axis
  // line. Returns force on wheel and frame torque.
  private suspensionForce(wheel: Wheel, anchor: { x: number; y: number }): { fx: number; fy: number; torque: number } {
    const { frame } = this;
    const cos = Math.cos(frame.angle);
    const sin = Math.sin(frame.angle);
    const ax = sin;
    const ay = -cos;
    const rx = anchor.x * cos - anchor.y * sin;
    const ry = anchor.x * sin + anchor.y * cos;
    const anchorVx = frame.vx - frame.omega * ry;
    const anchorVy = frame.vy + frame.omega * rx;
    const relX = wheel.x - (frame.x + rx);
    const relY = wheel.y - (frame.y + ry);
    const s = relX * ax + relY * ay;
    const relVx = wheel.vx - anchorVx;
    const relVy = wheel.vy - anchorVy;
    const sDot = relVx * ax + relVy * ay;
    const mag = springRate * (springFreeLength - s) - damperRate * sDot;
    const fx = mag * ax - guideRate * (relX - s * ax) - guideDamp * (relVx - sDot * ax);
    const fy = mag * ay - guideRate * (relY - s * ay) - guideDamp * (relVy - sDot * ay);
    return { fx, fy, torque: ry * fx - rx * fy };
  }

  // Small torque on each wheel spin, opposing the spin, only under load.
  private rollTorque(wheel: Wheel, dt: number): number {
    if (!wheel.contact || wheel.spin === 0) return 0;
    const load = (frameMass * this.gravity) / 2 + wheelMass * this.gravity;
    const max = (wheelInertia * Math.abs(wheel.spin)) / dt;
    const mag = Math.min(rollingResist * load * wheelRadius, max);
    return -Math.sign(wheel.spin) * mag;
  }

  // Wheel contact: push out along normal, remove speed into ground, then grip
  // on slip under friction limit. Rounds repeat over each segment met.
  private contactWheel(wheel: Wheel): void {
    wheel.contact = false;
    for (let round = 0; round < pushRounds; round += 1) {
      const hit = circleHit(this.points, wheel.x, wheel.y, wheelRadius);
      if (!hit) break;
      wheel.x += hit.nx * hit.pen;
      wheel.y += hit.ny * hit.pen;
      const vN = wheel.vx * hit.nx + wheel.vy * hit.ny;
      if (vN >= 0) {
        if (hit.pen <= 1e-9) break; // touching with no approach: resting
        continue;
      }
      wheel.vx -= hit.nx * vN;
      wheel.vy -= hit.ny * vN;
      const jn = wheelMass * -vN;
      wheel.contact = true;
      const vT = wheel.vx * hit.tx + wheel.vy * hit.ty;
      const slip = wheel.spin * wheelRadius - vT;
      let j = slip / (1 / wheelMass + (wheelRadius * wheelRadius) / wheelInertia);
      const limit = tyreFriction * jn;
      j = Math.max(-limit, Math.min(limit, j));
      wheel.vx += (j / wheelMass) * hit.tx;
      wheel.vy += (j / wheelMass) * hit.ty;
      wheel.spin -= (j * wheelRadius) / wheelInertia;
    }
  }

  // Frame point contact: like wheel contact, no spin. Contact turns and slows
  // frame. Head point ends ride with head crash.
  private contactFramePoint(point: FramePoint): void {
    const { frame } = this;
    const cos = Math.cos(frame.angle);
    const sin = Math.sin(frame.angle);
    const rx = point.x * cos - point.y * sin;
    const ry = point.x * sin + point.y * cos;
    for (let round = 0; round < pushRounds; round += 1) {
      const hit = pointHit(this.points, frame.x + rx, frame.y + ry);
      if (!hit) break;
      this.frameContact = true;
      if (point.head) {
        this.crashCause = 'head';
        this.controls = { throttle: 0, lean: 0 };
      }
      frame.x += hit.nx * hit.pen;
      frame.y += hit.ny * hit.pen;
      const vN = (frame.vx - frame.omega * ry) * hit.nx + (frame.vy + frame.omega * rx) * hit.ny;
      if (vN >= 0) {
        if (hit.pen <= 1e-9) break; // touching with no approach: resting
        continue;
      }
      const rn = rx * hit.ny - ry * hit.nx;
      const jn = -vN / (1 / frameMass + (rn * rn) / frameInertia);
      frame.vx += (jn * hit.nx) / frameMass;
      frame.vy += (jn * hit.ny) / frameMass;
      frame.omega += (rn * jn) / frameInertia;
      const vT = (frame.vx - frame.omega * ry) * hit.tx + (frame.vy + frame.omega * rx) * hit.ty;
      const rt = rx * hit.ty - ry * hit.tx;
      let jt = -vT / (1 / frameMass + (rt * rt) / frameInertia);
      const limit = tyreFriction * jn;
      jt = Math.max(-limit, Math.min(limit, jt));
      frame.vx += (jt * hit.tx) / frameMass;
      frame.vy += (jt * hit.ty) / frameMass;
      frame.omega += (rt * jt) / frameInertia;
    }
  }
}
