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

export const stepTime = 0.005; // s, one fixed physics step
const substeps = 4; // per step, keeps friction kick small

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

function lineHeightAt(points: readonly TrackPoint[], x: number): number {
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
  private ramp = 0; // throttle ramp, 0 released to 1 held

  constructor(points: readonly TrackPoint[], league: League, gravityLevel: number) {
    const first = points[0];
    const last = points[points.length - 1];
    if (!first || !last || points.length < 2) throw new Error('track line needs two points');
    for (let i = 1; i < points.length; i += 1) {
      const prev = points[i - 1];
      const cur = points[i];
      if (!prev || !cur || cur.x <= prev.x) throw new Error('track line x must increase');
    }
    this.points = points;
    this.league = league;
    this.gravity = bikeInputs.gravityBase * gravityLevel;
    const startX = (first.x + last.x) / 2;
    const yFront = lineHeightAt(points, startX + wheelbase / 2);
    const yRear = lineHeightAt(points, startX - wheelbase / 2);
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

  // One fixed step with controls.
  step(controls: Controls): void {
    this.controls = controls;
    const dt = stepTime / substeps;
    for (let i = 0; i < substeps; i += 1) this.substep(dt);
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

    this.contactWheel(front);
    this.contactWheel(rear);

    frame.x += frame.vx * dt;
    frame.y += frame.vy * dt;
    frame.angle += frame.omega * dt;
    front.x += front.vx * dt;
    front.y += front.vy * dt;
    front.spinAngle += front.spin * dt;
    rear.x += rear.vx * dt;
    rear.y += rear.vy * dt;
    rear.spinAngle += rear.spin * dt;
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

  // Wheel contact on the line: push out along the normal, remove speed into
  // the ground, then grip on the slip, limited by friction times normal impulse.
  private contactWheel(wheel: Wheel): void {
    wheel.contact = false;
    const radius = wheelRadius;
    const idx = segmentIndexAt(this.points, wheel.x);
    let pen = 0;
    let nx = 0;
    let ny = 0;
    let tx = 1;
    let ty = 0;
    let found = false;
    for (let i = idx - 1; i <= idx + 1; i += 1) {
      const p1 = this.points[i];
      const p2 = this.points[i + 1];
      if (!p1 || !p2) continue;
      const sx = p2.x - p1.x;
      const sy = p2.y - p1.y;
      const segLen2 = sx * sx + sy * sy;
      let s = segLen2 > 0 ? ((wheel.x - p1.x) * sx + (wheel.y - p1.y) * sy) / segLen2 : 0;
      s = Math.max(0, Math.min(1, s));
      const dx = wheel.x - (p1.x + s * sx);
      const dy = wheel.y - (p1.y + s * sy);
      const dist2 = dx * dx + dy * dy;
      // Touching counts as contact, so ground holds a resting wheel instead
      // of letting it fall one step each cycle.
      if (dist2 > radius * radius) continue;
      const dist = Math.sqrt(dist2);
      const depth = radius - dist;
      if (!found || depth > pen) {
        found = true;
        pen = depth;
        const segLen = Math.sqrt(segLen2);
        if (dist > 1e-9) {
          nx = dx / dist;
          ny = dy / dist;
        } else {
          nx = segLen > 0 ? -sy / segLen : 0;
          ny = segLen > 0 ? sx / segLen : 1;
        }
        if (segLen > 0) {
          tx = sx / segLen;
          ty = sy / segLen;
        }
      }
    }
    if (!found) return;
    wheel.x += nx * pen;
    wheel.y += ny * pen;
    const vN = wheel.vx * nx + wheel.vy * ny;
    let jn = 0;
    if (vN < 0) {
      wheel.vx -= nx * vN;
      wheel.vy -= ny * vN;
      jn = wheelMass * -vN;
    }
    wheel.contact = jn > 0;
    if (jn <= 0) return;
    const vT = wheel.vx * tx + wheel.vy * ty;
    const slip = wheel.spin * radius - vT;
    let j = slip / (1 / wheelMass + (radius * radius) / wheelInertia);
    const limit = tyreFriction * jn;
    j = Math.max(-limit, Math.min(limit, j));
    wheel.vx += (j / wheelMass) * tx;
    wheel.vy += (j / wheelMass) * ty;
    wheel.spin -= (j * radius) / wheelInertia;
  }
}
