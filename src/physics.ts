import { type League, PHYSICAL_INPUTS } from './physical-inputs.ts';

export const FIXED_STEP = 1 / 480;

const inputs = PHYSICAL_INPUTS;
const DOF = 5;
const CONTACT_MARGIN = 0.001;
const RESTITUTION_SPEED = 0.5;
const THROTTLE_RAMP_TIME = 0.2;
const BRAKE_TORQUE =
  0.35 *
  inputs.friction *
  (inputs.frameMass + inputs.wheelMassFront + inputs.wheelMassRear) *
  inputs.gravity *
  inputs.wheelRadius;

export interface Point {
  x: number;
  y: number;
}

export interface Controls {
  throttle: number;
  lean: number;
}

export type CrashCause = 'head' | null;

export interface FrameBody {
  x: number;
  y: number;
  angle: number;
  vx: number;
  vy: number;
  angularVelocity: number;
}

export interface WheelBody {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  spin: number;
  spinRate: number;
  travel: number;
  travelRate: number;
  contact: boolean;
}

export interface Bike {
  frame: FrameBody;
  frontWheel: WheelBody;
  rearWheel: WheelBody;
}

export interface Segment {
  ax: number;
  ay: number;
  bx: number;
  by: number;
}

export interface WorldOptions {
  dropHeight?: number;
  speed?: number;
  startX?: number;
}

export class TrackLine {
  readonly #points: Point[];

  constructor(points: readonly Point[]) {
    if (points.length < 2) throw new Error('track line needs at least two points');
    this.#points = [];
    for (const point of points) this.appendPoint(point.x, point.y);
  }

  get points(): readonly Point[] {
    return this.#points;
  }

  appendPoint(x: number, y: number): void {
    if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error('track point is not finite');
    const last = this.#points[this.#points.length - 1];
    if (last && x <= last.x) throw new Error('track x must strictly increase');
    this.#points.push({ x, y });
  }

  appendPoints(points: readonly Point[]): void {
    for (const point of points) this.appendPoint(point.x, point.y);
  }

  heightAt(x: number): number {
    const points = this.#points;
    const first = required(points[0]);
    const last = required(points[points.length - 1]);
    if (x <= first.x) return first.y;
    if (x >= last.x) return last.y;
    let low = 0;
    let high = points.length - 1;
    while (low < high - 1) {
      const middle = Math.floor((low + high) / 2);
      const point = points[middle];
      if (point && point.x <= x) low = middle;
      else high = middle;
    }
    const a = required(points[low]);
    const b = required(points[low + 1]);
    const fraction = (x - a.x) / (b.x - a.x);
    return a.y + fraction * (b.y - a.y);
  }

  nearSegments(x: number, reach: number): Segment[] {
    const points = this.#points;
    const low = x - reach;
    const high = x + reach;
    const out: Segment[] = [];
    let left = 0;
    let right = Math.max(0, points.length - 2);
    while (left < right) {
      const mid = Math.floor((left + right) / 2);
      const a = points[mid];
      const b = points[mid + 1];
      if (a && b && b.x < low) left = mid + 1;
      else right = mid;
    }
    for (let i = left; i < points.length - 1; i += 1) {
      const a = points[i];
      const b = points[i + 1];
      if (!a || !b) continue;
      if (a.x > high) break;
      if (b.x >= low) out.push({ ax: a.x, ay: a.y, bx: b.x, by: b.y });
    }
    return out;
  }

  nearVertices(x: number, reach: number): { x: number; y: number; index: number }[] {
    const points = this.#points;
    const low = x - reach;
    const high = x + reach;
    let left = 0;
    let right = points.length;
    while (left < right) {
      const mid = Math.floor((left + right) / 2);
      const point = points[mid];
      if (point && point.x < low) left = mid + 1;
      else right = mid;
    }
    const out: { x: number; y: number; index: number }[] = [];
    for (let i = left; i < points.length; i += 1) {
      const point = points[i];
      if (!point) continue;
      if (point.x > high) break;
      out.push({ x: point.x, y: point.y, index: i });
    }
    return out;
  }
}

interface WheelGeometry {
  r: Point;
  e: Point;
  u: Point;
  position: Point;
  q: number;
  qdot: number;
  mass: number;
  inertia: number;
  springRate: number;
  damperRate: number;
  index: number;
}

function required<T>(value: T | undefined): T {
  if (value === undefined) throw new Error('missing value');
  return value;
}

interface PoseState {
  px: number;
  py: number;
  theta: number;
  qf: number;
  qr: number;
}

function shiftPose(state: PoseState, delta: Float64Array, scale = 1): void {
  state.px += at(delta, 0) * scale;
  state.py += at(delta, 1) * scale;
  state.theta += at(delta, 2) * scale;
  state.qf += at(delta, 3) * scale;
  state.qr += at(delta, 4) * scale;
}

interface Contact {
  shape: 'wheel' | 'point';
  index: number;
  nx: number;
  ny: number;
  tx: number;
  ty: number;
  pen: number;
  normalImpulse: number;
  tangentImpulse: number;
}

interface FramePoint {
  x: number;
  y: number;
  head: boolean;
}

interface PointArm {
  r: Point;
  e: Point;
}

const FRONT_X = inputs.wheelbase / 2 - Math.sin(inputs.axisTilt) * (inputs.wheelRadius / Math.cos(inputs.axisTilt));
const REAR_X = -FRONT_X;
const AXIS_Y = -Math.cos(inputs.axisTilt);
const AXIS_X = Math.sin(inputs.axisTilt);
const MAX_SUBSTEP_TRAVEL = 0.002;
const CONTACT_ITERATIONS = 8;
const CORRECTION_ITERATIONS = 24;

const FRAME_POINTS: readonly FramePoint[] = [
  { x: 0.08, y: 0.56, head: true },
  { x: -0.2, y: -0.17, head: false },
  { x: 0, y: -0.19, head: false },
  { x: 0.2, y: -0.17, head: false },
];
const HEAD_POINT_INDEX = FRAME_POINTS.findIndex((point) => point.head);

function makeWheel(x: number, y: number, spin: number, spinRate: number, travel: number): WheelBody {
  return {
    x,
    y,
    vx: 0,
    vy: 0,
    radius: inputs.wheelRadius,
    spin,
    spinRate,
    travel,
    travelRate: 0,
    contact: false,
  };
}

function at(vec: Float64Array, i: number): number {
  const value = vec[i];
  if (value === undefined) throw new Error('vector index');
  return value;
}

function matrixAt(m: Float64Array, row: number, col: number): number {
  return at(m, row * DOF + col);
}

function setMatrix(m: Float64Array, row: number, col: number, value: number): void {
  m[row * DOF + col] = value;
}

function multiply(inv: Float64Array, vec: Float64Array): Float64Array {
  const out = new Float64Array(DOF);
  for (let row = 0; row < DOF; row += 1) {
    let sum = 0;
    for (let col = 0; col < DOF; col += 1) sum += matrixAt(inv, row, col) * at(vec, col);
    out[row] = sum;
  }
  return out;
}

function dot(a: Float64Array, b: Float64Array): number {
  let sum = 0;
  for (let i = 0; i < DOF; i += 1) sum += at(a, i) * at(b, i);
  return sum;
}

function addScaled(target: Float64Array, source: Float64Array, scale: number): void {
  for (let i = 0; i < DOF; i += 1) target[i] = at(target, i) + at(source, i) * scale;
}

function invert(m: Float64Array): Float64Array {
  const width = DOF * 2;
  const work = new Float64Array(DOF * width);
  for (let row = 0; row < DOF; row += 1) {
    for (let col = 0; col < DOF; col += 1) work[row * width + col] = matrixAt(m, row, col);
    work[row * width + DOF + row] = 1;
  }
  for (let col = 0; col < DOF; col += 1) {
    let pivot = col;
    for (let row = col + 1; row < DOF; row += 1) {
      if (Math.abs(at(work, row * width + col)) > Math.abs(at(work, pivot * width + col))) pivot = row;
    }
    const pivotValue = at(work, pivot * width + col);
    if (Math.abs(pivotValue) < 1e-12) throw new Error('singular mass matrix');
    if (pivot !== col) {
      for (let c = 0; c < width; c += 1) {
        const temp = at(work, col * width + c);
        work[col * width + c] = at(work, pivot * width + c);
        work[pivot * width + c] = temp;
      }
    }
    const divisor = at(work, col * width + col);
    for (let c = 0; c < width; c += 1) work[col * width + c] = at(work, col * width + c) / divisor;
    for (let row = 0; row < DOF; row += 1) {
      if (row === col) continue;
      const factor = at(work, row * width + col);
      if (factor === 0) continue;
      for (let c = 0; c < width; c += 1) {
        work[row * width + c] = at(work, row * width + c) - factor * at(work, col * width + c);
      }
    }
  }
  const out = new Float64Array(DOF * DOF);
  for (let row = 0; row < DOF; row += 1) {
    for (let col = 0; col < DOF; col += 1) out[row * DOF + col] = at(work, row * width + DOF + col);
  }
  return out;
}

function solveSmall(matrix: Float64Array, rhs: Float64Array, size: number): Float64Array {
  const width = size + 1;
  const work = new Float64Array(size * width);
  for (let row = 0; row < size; row += 1) {
    for (let col = 0; col < size; col += 1) work[row * width + col] = at(matrix, row * size + col);
    work[row * width + size] = at(rhs, row);
  }
  for (let col = 0; col < size; col += 1) {
    let pivot = col;
    for (let row = col + 1; row < size; row += 1) {
      if (Math.abs(at(work, row * width + col)) > Math.abs(at(work, pivot * width + col))) pivot = row;
    }
    if (Math.abs(at(work, pivot * width + col)) < 1e-12) throw new Error('singular constraint matrix');
    if (pivot !== col) {
      for (let c = 0; c < width; c += 1) {
        const temp = at(work, col * width + c);
        work[col * width + c] = at(work, pivot * width + c);
        work[pivot * width + c] = temp;
      }
    }
    const divisor = at(work, col * width + col);
    for (let c = col; c < width; c += 1) {
      work[col * width + c] = at(work, col * width + c) / divisor;
    }
    for (let row = 0; row < size; row += 1) {
      if (row === col) continue;
      const factor = at(work, row * width + col);
      if (factor === 0) continue;
      for (let c = col; c < width; c += 1) {
        work[row * width + c] = at(work, row * width + c) - factor * at(work, col * width + c);
      }
    }
  }
  const out = new Float64Array(size);
  for (let row = 0; row < size; row += 1) out[row] = at(work, row * width + size);
  return out;
}

export class PhysicsWorld {
  readonly track: TrackLine;
  readonly league: League;
  readonly gravityLevel: number;
  readonly gravity: number;
  readonly bike: Bike;
  crashCause: CrashCause = null;
  throttleRamp = 0;
  time = 0;

  constructor(track: TrackLine, league: League, gravityLevel: number, options: WorldOptions = {}) {
    this.track = track;
    this.league = league;
    this.gravityLevel = gravityLevel;
    this.gravity = inputs.gravity * gravityLevel;
    const startX = options.startX ?? track.points[0]?.x ?? 0;
    const groundY = track.points[0]?.y ?? 0;
    const centerX = startX + inputs.wheelbase / 2 + inputs.wheelbase * 0.25;
    const staticHeight = inputs.wheelRadius * 2;
    const dropHeight = options.dropHeight ?? 0;
    const speed = options.speed ?? 0;
    const frameY = groundY + staticHeight + dropHeight;
    const wheelY = groundY + inputs.wheelRadius + dropHeight;
    const q = inputs.staticSag;
    const front = makeWheel(centerX + inputs.wheelbase / 2, wheelY, 0, -speed / inputs.wheelRadius, q);
    const rear = makeWheel(centerX - inputs.wheelbase / 2, wheelY, 0, -speed / inputs.wheelRadius, q);
    front.vx = speed;
    rear.vx = speed;
    this.bike = {
      frame: {
        x: centerX,
        y: frameY,
        angle: 0,
        vx: speed,
        vy: 0,
        angularVelocity: 0,
      },
      frontWheel: front,
      rearWheel: rear,
    };
  }

  step(controls: Controls = { throttle: 0, lean: 0 }): void {
    let input = this.crashCause === null ? controls : { throttle: 0, lean: 0 };
    const count = this.substepCount();
    const dt = FIXED_STEP / count;
    for (let i = 0; i < count; i += 1) {
      this.substep(dt, input);
      if (this.crashCause !== null) input = { throttle: 0, lean: 0 };
    }
    this.time += FIXED_STEP;
  }

  private substepCount(): number {
    const frame = this.bike.frame;
    const front = this.bike.frontWheel;
    const rear = this.bike.rearWheel;
    let maxSpeed = Math.hypot(frame.vx, frame.vy);
    for (const arm of framePointArms(frame.angle)) {
      const vx = frame.vx - frame.angularVelocity * arm.r.y;
      const vy = frame.vy + frame.angularVelocity * arm.r.x;
      maxSpeed = Math.max(maxSpeed, Math.hypot(vx, vy));
    }
    const wheels = this.kinematics(
      frame.x,
      frame.y,
      frame.angle,
      front.travel,
      rear.travel,
      front.travelRate,
      rear.travelRate,
    );
    for (const wheel of wheels) {
      const vx = frame.vx + frame.angularVelocity * wheel.e.x - wheel.qdot * wheel.u.x;
      const vy = frame.vy + frame.angularVelocity * wheel.e.y - wheel.qdot * wheel.u.y;
      maxSpeed = Math.max(maxSpeed, Math.hypot(vx, vy));
    }
    const travel = maxSpeed * FIXED_STEP;
    const steps = Number.isFinite(travel) ? Math.ceil(travel / MAX_SUBSTEP_TRAVEL) : 1;
    return Math.max(1, Math.min(256, steps));
  }

  private substep(dt: number, controls: Controls): void {
    const frame = this.bike.frame;
    const front = this.bike.frontWheel;
    const rear = this.bike.rearWheel;
    let px = frame.x;
    let py = frame.y;
    let theta = frame.angle;
    let vx = frame.vx;
    let vy = frame.vy;
    let omega = frame.angularVelocity;
    let qf = front.travel;
    let qr = rear.travel;
    let qfd = front.travelRate;
    let qrd = rear.travelRate;
    let sfd = front.spinRate;
    let srd = rear.spinRate;
    const oldSpinFront = front.spin;
    const oldSpinRear = rear.spin;

    const wheels = this.kinematics(px, py, theta, qf, qr, qfd, qrd);
    const pointArms = framePointArms(theta);
    const invMass = invert(this.massMatrix(wheels));

    const rhs = new Float64Array(DOF);
    const totalFrameMass = inputs.frameMass;
    const masses = [inputs.wheelMassFront, inputs.wheelMassRear];
    const g = this.gravity;

    rhs[1] = -(totalFrameMass + required(masses[0]) + required(masses[1])) * g;
    rhs[2] = -(required(masses[0]) * wheels[0].r.x + required(masses[1]) * wheels[1].r.x) * g;

    const throttleInput = Math.max(-1, Math.min(1, controls.throttle));
    const leanInput = Math.max(-1, Math.min(1, controls.lean));
    const rampTarget = throttleInput > 0 ? 1 : 0;
    const rampStep = dt / THROTTLE_RAMP_TIME;
    if (this.throttleRamp < rampTarget) this.throttleRamp = Math.min(rampTarget, this.throttleRamp + rampStep);
    else if (this.throttleRamp > rampTarget) this.throttleRamp = Math.max(rampTarget, this.throttleRamp - rampStep);
    const braking = throttleInput < 0;
    let frameTorque = 0;
    let rearDriveTorque = 0;
    const topSpin = this.league.topSpeedKmh / 3.6 / inputs.wheelRadius;
    const rearSpin = Math.abs(srd);
    if (this.throttleRamp > 0 && rearSpin < topSpin) {
      const powerCap = rearSpin > 1e-9 ? (this.league.peakPowerKw * 1000) / rearSpin : Number.POSITIVE_INFINITY;
      const spinRoomTorque = ((topSpin - rearSpin) * inputs.wheelInertiaRear) / dt;
      const torque = Math.min(this.throttleRamp * Math.min(this.league.wheelTorqueNm, powerCap), spinRoomTorque);
      rearDriveTorque = -torque;
      frameTorque += torque;
    }

    for (let i = 0; i < 2; i += 1) {
      const wheel = required(wheels[i]);
      const massI = wheel.mass;
      const bx = -omega * omega * wheel.r.x + 2 * omega * wheel.qdot * wheel.u.y;
      const by = -omega * omega * wheel.r.y - 2 * omega * wheel.qdot * wheel.u.x;
      rhs[0] = at(rhs, 0) - massI * bx;
      rhs[1] = at(rhs, 1) - massI * by;
      rhs[2] = at(rhs, 2) - massI * (bx * wheel.e.x + by * wheel.e.y);
      const spring = -wheel.springRate * wheel.q - wheel.damperRate * wheel.qdot;
      const gravityAlong = massI * g * wheel.u.y;
      rhs[3 + i] = spring + gravityAlong + massI * (bx * wheel.u.x + by * wheel.u.y);
    }

    sfd += ((-Math.sign(sfd) * inputs.rollingResistanceTorque * this.gravityLevel) / inputs.wheelInertiaFront) * dt;
    srd +=
      ((rearDriveTorque - Math.sign(srd) * inputs.rollingResistanceTorque * this.gravityLevel) /
        inputs.wheelInertiaRear) *
      dt;
    if (braking) {
      const brakeImpulseLimit = BRAKE_TORQUE * dt;
      const stopFront = Math.max(-brakeImpulseLimit, Math.min(brakeImpulseLimit, -sfd * inputs.wheelInertiaFront));
      sfd += stopFront / inputs.wheelInertiaFront;
      frameTorque -= stopFront / dt;
      const stopRear = Math.max(-brakeImpulseLimit, Math.min(brakeImpulseLimit, -srd * inputs.wheelInertiaRear));
      srd += stopRear / inputs.wheelInertiaRear;
      frameTorque -= stopRear / dt;
    }
    if (leanInput !== 0) {
      const direction = -leanInput;
      const spinInDirection = omega * direction;
      if (spinInDirection < this.league.leanSpinLimit) {
        const factor = Math.min(1, 1 - spinInDirection / this.league.leanSpinLimit);
        const inertia = 1 / matrixAt(invMass, 2, 2);
        frameTorque += direction * this.league.leanAcceleration * factor * inertia;
      }
    }
    rhs[2] = at(rhs, 2) + frameTorque;

    const acc = multiply(invMass, rhs);
    vx += at(acc, 0) * dt;
    vy += at(acc, 1) * dt;
    omega += at(acc, 2) * dt;
    qfd += at(acc, 3) * dt;
    qrd += at(acc, 4) * dt;

    const velocity = new Float64Array([vx, vy, omega, qfd, qrd]);
    const contacts = this.detectContacts(wheels, px, py, theta);

    const deltaNormal: Float64Array[] = [];
    const deltaTangent: Float64Array[] = [];
    const normalMob: number[] = [];
    const tangentMob: number[] = [];
    const spinArms: number[] = [];

    for (const contact of contacts) {
      const nVec = contactRow(contact, wheels, pointArms, contact.nx, contact.ny);
      const tVec = contactRow(contact, wheels, pointArms, contact.tx, contact.ty);
      const arm =
        contact.shape === 'wheel' ? -inputs.wheelRadius * (contact.nx * contact.ty - contact.ny * contact.tx) : 0;
      spinArms.push(arm);
      const dn = multiply(invMass, nVec);
      const dtv = multiply(invMass, tVec);
      deltaNormal.push(dn);
      deltaTangent.push(dtv);
      normalMob.push(dot(nVec, dn));
      if (contact.shape === 'wheel') {
        const wheel = required(wheels[contact.index]);
        tangentMob.push(dot(tVec, dtv) + (arm * arm) / wheel.inertia);
      } else {
        tangentMob.push(dot(tVec, dtv));
      }
    }

    for (let iteration = 0; iteration < CONTACT_ITERATIONS; iteration += 1) {
      for (let ci = 0; ci < contacts.length; ci += 1) {
        const contact = required(contacts[ci]);
        const pointVelocity = contactVelocity(velocity, contact, wheels, pointArms);
        const vn = pointVelocity.vx * contact.nx + pointVelocity.vy * contact.ny;
        const gap = -contact.pen;
        const target = gap > 0 ? -gap / dt : -(-vn > RESTITUTION_SPEED ? inputs.contactRestitution * vn : 0);
        if (vn >= target) continue;
        const impulse = (target - vn) / required(normalMob[ci]);
        addScaled(velocity, required(deltaNormal[ci]), impulse);
        contact.normalImpulse += impulse;
      }
      for (let i = 0; i < 2; i += 1) {
        const q = i === 0 ? qf : qr;
        const qdot = at(velocity, 3 + i);
        const upper = inputs.travel;
        if (qdot > 0 && (q > upper || q >= upper - 1e-4)) {
          const mobility = matrixAt(invMass, 3 + i, 3 + i);
          const impulse = -qdot / mobility;
          addScaled(velocity, column(invMass, 3 + i), impulse);
        } else if (qdot < 0 && (q < 0 || q <= 1e-4)) {
          const mobility = matrixAt(invMass, 3 + i, 3 + i);
          const impulse = -qdot / mobility;
          addScaled(velocity, column(invMass, 3 + i), impulse);
        }
      }
      for (let ci = 0; ci < contacts.length; ci += 1) {
        const contact = required(contacts[ci]);
        const pointVelocity = contactVelocity(velocity, contact, wheels, pointArms);
        const spinRate = contact.shape === 'wheel' ? (contact.index === 0 ? sfd : srd) : 0;
        const arm = required(spinArms[ci]);
        const slip = pointVelocity.vx * contact.tx + pointVelocity.vy * contact.ty + spinRate * arm;
        const raw = -slip / required(tangentMob[ci]);
        const limit = inputs.friction * contact.normalImpulse;
        const total = Math.max(-limit, Math.min(limit, contact.tangentImpulse + raw));
        const delta = total - contact.tangentImpulse;
        contact.tangentImpulse = total;
        addScaled(velocity, required(deltaTangent[ci]), delta);
        if (contact.shape === 'wheel') {
          const wheel = required(wheels[contact.index]);
          if (contact.index === 0) sfd += (arm * delta) / wheel.inertia;
          else srd += (arm * delta) / wheel.inertia;
        }
      }
    }

    vx = at(velocity, 0);
    vy = at(velocity, 1);
    omega = at(velocity, 2);
    qfd = at(velocity, 3);
    qrd = at(velocity, 4);

    px += vx * dt;
    py += vy * dt;
    theta += omega * dt;
    qf += qfd * dt;
    qr += qrd * dt;

    const cornerState = { px, py, theta, qf, qr };
    for (let iteration = 0; iteration < CORRECTION_ITERATIONS; iteration += 1) {
      let changed = false;
      for (let i = 0; i < 2; i += 1) {
        const q = i === 0 ? cornerState.qf : cornerState.qr;
        if (q > inputs.travel || q < 0) {
          const mobility = matrixAt(invMass, 3 + i, 3 + i);
          const target = q > inputs.travel ? inputs.travel : 0;
          shiftPose(cornerState, column(invMass, 3 + i), (target - q) / mobility);
          changed = true;
        }
      }
      const correctionWheels = this.kinematics(
        cornerState.px,
        cornerState.py,
        cornerState.theta,
        cornerState.qf,
        cornerState.qr,
        qfd,
        qrd,
      );
      const correctionArms = framePointArms(cornerState.theta);
      const currentContacts = this.detectContacts(correctionWheels, cornerState.px, cornerState.py, cornerState.theta);
      for (const contact of currentContacts) {
        if (contact.pen <= 1e-7) continue;
        const nVec = contactRow(contact, correctionWheels, correctionArms, contact.nx, contact.ny);
        const locked: number[] = [];
        if (cornerState.qf >= inputs.travel - 1e-9 || cornerState.qf <= 1e-9) locked.push(3);
        if (cornerState.qr >= inputs.travel - 1e-9 || cornerState.qr <= 1e-9) locked.push(4);
        const count = 1 + locked.length;
        const gMat = new Float64Array(count * count);
        const rhsCorrection = new Float64Array(count);
        const vectors: Float64Array[] = [nVec];
        for (const index of locked) {
          const unit = new Float64Array(DOF);
          unit[index] = 1;
          vectors.push(unit);
        }
        for (let row = 0; row < count; row += 1) {
          const vecRow = required(vectors[row]);
          rhsCorrection[row] = row === 0 ? contact.pen : 0;
          for (let col = 0; col < count; col += 1) {
            const vecCol = required(vectors[col]);
            const moved = multiply(invMass, vecCol);
            gMat[row * count + col] = dot(vecRow, moved);
          }
        }
        const coeff = solveSmall(gMat, rhsCorrection, count);
        const forceVec = new Float64Array(DOF);
        for (let c = 0; c < count; c += 1) {
          const vec = required(vectors[c]);
          const value = at(coeff, c);
          addScaled(forceVec, vec, value);
        }
        shiftPose(cornerState, multiply(invMass, forceVec));
        changed = true;
      }
      if (!changed) break;
    }

    const finalWheels = this.kinematics(
      cornerState.px,
      cornerState.py,
      cornerState.theta,
      cornerState.qf,
      cornerState.qr,
      qfd,
      qrd,
    );
    const finalContacts = this.detectContacts(finalWheels, cornerState.px, cornerState.py, cornerState.theta);
    const headArm = required(framePointArms(cornerState.theta)[HEAD_POINT_INDEX]);
    const headX = cornerState.px + headArm.r.x;
    const headY = cornerState.py + headArm.r.y;
    if (headY <= this.track.heightAt(headX) + 1e-6) {
      this.crashCause = 'head';
    }

    frame.x = cornerState.px;
    frame.y = cornerState.py;
    frame.angle = cornerState.theta;
    frame.vx = vx;
    frame.vy = vy;
    frame.angularVelocity = omega;
    front.x = finalWheels[0].position.x;
    front.y = finalWheels[0].position.y;
    front.vx = vx + omega * finalWheels[0].e.x - qfd * finalWheels[0].u.x;
    front.vy = vy + omega * finalWheels[0].e.y - qfd * finalWheels[0].u.y;
    front.spin = oldSpinFront + sfd * dt;
    front.spinRate = sfd;
    front.travel = cornerState.qf;
    front.travelRate = qfd;
    front.contact = finalContacts.some((contact) => contact.shape === 'wheel' && contact.index === 0);
    rear.x = finalWheels[1].position.x;
    rear.y = finalWheels[1].position.y;
    rear.vx = vx + omega * finalWheels[1].e.x - qrd * finalWheels[1].u.x;
    rear.vy = vy + omega * finalWheels[1].e.y - qrd * finalWheels[1].u.y;
    rear.spin = oldSpinRear + srd * dt;
    rear.spinRate = srd;
    rear.travel = cornerState.qr;
    rear.travelRate = qrd;
    rear.contact = finalContacts.some((contact) => contact.shape === 'wheel' && contact.index === 1);
  }

  private kinematics(
    px: number,
    py: number,
    theta: number,
    qf: number,
    qr: number,
    qfd: number,
    qrd: number,
  ): [WheelGeometry, WheelGeometry] {
    const cos = Math.cos(theta);
    const sin = Math.sin(theta);
    const qs = [qf, qr];
    const qdots = [qfd, qrd];
    const localX = [FRONT_X, REAR_X];
    const axisLocalX = [AXIS_X, -AXIS_X];
    const masses = [inputs.wheelMassFront, inputs.wheelMassRear];
    const inertias = [inputs.wheelInertiaFront, inputs.wheelInertiaRear];
    const dampers = [inputs.damperRateFront, inputs.damperRateRear];
    const build = (i: number): WheelGeometry => {
      const q = required(qs[i]);
      const length = inputs.restLength - q;
      const axisX = required(axisLocalX[i]);
      const lx = required(localX[i]) + axisX * length;
      const ly = AXIS_Y * length;
      const rx = cos * lx - sin * ly;
      const ry = sin * lx + cos * ly;
      const ux = cos * axisX - sin * AXIS_Y;
      const uy = sin * axisX + cos * AXIS_Y;
      return {
        r: { x: rx, y: ry },
        e: { x: -ry, y: rx },
        u: { x: ux, y: uy },
        position: { x: px + rx, y: py + ry },
        q,
        qdot: required(qdots[i]),
        mass: required(masses[i]),
        inertia: required(inertias[i]),
        springRate: inputs.springRate,
        damperRate: required(dampers[i]),
        index: i,
      };
    };
    return [build(0), build(1)];
  }

  private massMatrix(wheels: WheelGeometry[]): Float64Array {
    const m = new Float64Array(DOF * DOF);
    const frameMass = inputs.frameMass;
    m[0] = frameMass;
    m[DOF + 1] = frameMass;
    m[2 * DOF + 2] = inputs.frameInertia;
    for (const wheel of wheels) {
      const { r, e, u, mass } = wheel;
      m[0] = at(m, 0) + mass;
      m[DOF + 1] = at(m, DOF + 1) + mass;
      m[2 * DOF + 2] = at(m, 2 * DOF + 2) + mass * (r.x * r.x + r.y * r.y);
      setMatrix(m, 0, 2, matrixAt(m, 0, 2) + mass * e.x);
      setMatrix(m, 1, 2, matrixAt(m, 1, 2) + mass * e.y);
      setMatrix(m, 2, 0, matrixAt(m, 2, 0) + mass * e.x);
      setMatrix(m, 2, 1, matrixAt(m, 2, 1) + mass * e.y);
      setMatrix(m, 0, 3 + wheel.index, -mass * u.x);
      setMatrix(m, 1, 3 + wheel.index, -mass * u.y);
      setMatrix(m, 2, 3 + wheel.index, -mass * (e.x * u.x + e.y * u.y));
      setMatrix(m, 3 + wheel.index, 0, -mass * u.x);
      setMatrix(m, 3 + wheel.index, 1, -mass * u.y);
      setMatrix(m, 3 + wheel.index, 2, -mass * (e.x * u.x + e.y * u.y));
      setMatrix(m, 3 + wheel.index, 3 + wheel.index, mass);
    }
    return m;
  }

  private detectContacts(wheels: WheelGeometry[], px: number, py: number, theta: number): Contact[] {
    const contacts: Contact[] = [];
    for (const wheel of wheels) {
      contacts.push(...this.collideShape(wheel.position.x, wheel.position.y, inputs.wheelRadius, 'wheel', wheel.index));
    }
    const arms = framePointArms(theta);
    for (let i = 0; i < FRAME_POINTS.length; i += 1) {
      const arm = required(arms[i]);
      const x = px + arm.r.x;
      const y = py + arm.r.y;
      contacts.push(...this.collideShape(x, y, 0, 'point', i));
    }
    return contacts;
  }

  private collideShape(x: number, y: number, radius: number, shape: 'wheel' | 'point', index: number): Contact[] {
    const contacts: Contact[] = [];
    const reach = radius + CONTACT_MARGIN + 1e-6;
    const segments = this.track.nearSegments(x, reach);
    for (const segment of segments) {
      const dx = segment.bx - segment.ax;
      const dy = segment.by - segment.ay;
      const length = Math.hypot(dx, dy);
      if (length === 0) continue;
      const tx = dx / length;
      const ty = dy / length;
      const along = (x - segment.ax) * tx + (y - segment.ay) * ty;
      if (along <= 0 || along >= length) continue;
      const nx = -ty;
      const ny = tx;
      const d = (x - segment.ax) * nx + (y - segment.ay) * ny;
      if (d < radius + CONTACT_MARGIN) {
        contacts.push(makeContact(shape, index, nx, ny, radius - d));
      }
    }
    const points = this.track.points;
    const vertices = this.track.nearVertices(x, reach);
    for (const vertex of vertices) {
      const i = vertex.index;
      const prev = i > 0 ? points[i - 1] : undefined;
      const next = i < points.length - 1 ? points[i + 1] : undefined;
      const prevDx = prev ? vertex.x - prev.x : 0;
      const prevDy = prev ? vertex.y - prev.y : 0;
      const prevLength = Math.hypot(prevDx, prevDy);
      const nextDx = next ? next.x - vertex.x : 0;
      const nextDy = next ? next.y - vertex.y : 0;
      const nextLength = Math.hypot(nextDx, nextDy);
      const prevOutside =
        !prev || prevLength === 0 || ((x - prev.x) * prevDx + (y - prev.y) * prevDy) / prevLength >= prevLength;
      const nextOutside =
        !next || nextLength === 0 || ((x - vertex.x) * nextDx + (y - vertex.y) * nextDy) / nextLength <= 0;
      const prevUx = prevLength > 0 ? prevDx / prevLength : 0;
      const prevUy = prevLength > 0 ? prevDy / prevLength : 0;
      const nextUx = nextLength > 0 ? nextDx / nextLength : 0;
      const nextUy = nextLength > 0 ? nextDy / nextLength : 0;
      const convex = prevLength > 0 && nextLength > 0 && prevUx * nextUy - prevUy * nextUx < -1e-6;
      const vx = x - vertex.x;
      const vy = y - vertex.y;
      const distance = Math.hypot(vx, vy);
      if (!prevOutside || !nextOutside) {
        if (!convex || distance >= radius + CONTACT_MARGIN) continue;
      }
      let fnx = 0;
      let fny = 0;
      if (prevLength > 0) {
        fnx += -prevUy;
        fny += prevUx;
      }
      if (nextLength > 0) {
        fnx += -nextUy;
        fny += nextUx;
      }
      const fallbackLength = Math.hypot(fnx, fny);
      if (fallbackLength > 1e-12) {
        fnx /= fallbackLength;
        fny /= fallbackLength;
      } else {
        fnx = 0;
        fny = 1;
      }
      let nx = fnx;
      let ny = fny;
      if (distance > 1e-9) {
        const cx = vx / distance;
        const cy = vy / distance;
        if (cx * fnx + cy * fny > 0) {
          nx = cx;
          ny = cy;
        }
      }
      const d = vx * nx + vy * ny;
      if (d < radius + CONTACT_MARGIN) {
        contacts.push(makeContact(shape, index, nx, ny, radius - d));
      }
    }
    if (y < this.track.heightAt(x) && contacts.length > 1) {
      let keep = 0;
      let bestPen = Number.POSITIVE_INFINITY;
      for (let i = 0; i < contacts.length; i += 1) {
        const contact = required(contacts[i]);
        if (contact.pen > 0 && contact.pen < bestPen) {
          bestPen = contact.pen;
          keep = i;
        }
      }
      if (bestPen < Number.POSITIVE_INFINITY) return [required(contacts[keep])];
    }
    return contacts;
  }
}

function makeContact(shape: 'wheel' | 'point', index: number, nx: number, ny: number, pen: number): Contact {
  return {
    shape,
    index,
    nx,
    ny,
    tx: ny,
    ty: -nx,
    pen,
    normalImpulse: 0,
    tangentImpulse: 0,
  };
}

function framePointArms(theta: number): PointArm[] {
  const cos = Math.cos(theta);
  const sin = Math.sin(theta);
  return FRAME_POINTS.map((point) => {
    const rx = cos * point.x - sin * point.y;
    const ry = sin * point.x + cos * point.y;
    return { r: { x: rx, y: ry }, e: { x: -ry, y: rx } };
  });
}

function contactRow(
  contact: Contact,
  wheels: readonly WheelGeometry[],
  pointArms: readonly PointArm[],
  nx: number,
  ny: number,
): Float64Array {
  const row = new Float64Array(DOF);
  row[0] = nx;
  row[1] = ny;
  if (contact.shape === 'wheel') {
    const wheel = required(wheels[contact.index]);
    row[2] = wheel.e.x * nx + wheel.e.y * ny;
    row[3 + contact.index] = -(wheel.u.x * nx + wheel.u.y * ny);
  } else {
    const arm = required(pointArms[contact.index]);
    row[2] = arm.e.x * nx + arm.e.y * ny;
  }
  return row;
}

function contactVelocity(
  velocity: Float64Array,
  contact: Contact,
  wheels: readonly WheelGeometry[],
  pointArms: readonly PointArm[],
): { vx: number; vy: number } {
  if (contact.shape === 'wheel') {
    const wheel = required(wheels[contact.index]);
    return {
      vx: at(velocity, 0) + at(velocity, 2) * wheel.e.x - at(velocity, 3 + contact.index) * wheel.u.x,
      vy: at(velocity, 1) + at(velocity, 2) * wheel.e.y - at(velocity, 3 + contact.index) * wheel.u.y,
    };
  }
  const arm = required(pointArms[contact.index]);
  return {
    vx: at(velocity, 0) + at(velocity, 2) * arm.e.x,
    vy: at(velocity, 1) + at(velocity, 2) * arm.e.y,
  };
}

function column(matrix: Float64Array, col: number): Float64Array {
  const out = new Float64Array(DOF);
  for (let row = 0; row < DOF; row += 1) out[row] = matrixAt(matrix, row, col);
  return out;
}
