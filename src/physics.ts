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
  wheel: number;
  nx: number;
  ny: number;
  tx: number;
  ty: number;
  pen: number;
  normalImpulse: number;
  tangentImpulse: number;
}

const FRONT_X = inputs.wheelbase / 2 - Math.sin(inputs.axisTilt) * (inputs.wheelRadius / Math.cos(inputs.axisTilt));
const REAR_X = -FRONT_X;
const AXIS_Y = -Math.cos(inputs.axisTilt);
const AXIS_X = Math.sin(inputs.axisTilt);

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
    const dt = FIXED_STEP;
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
    const contacts = this.detectContacts(wheels);

    const deltaNormal: Float64Array[] = [];
    const deltaTangent: Float64Array[] = [];
    const normalMob: number[] = [];
    const tangentMob: number[] = [];
    const spinArms: number[] = [];

    for (const contact of contacts) {
      const wheel = required(wheels[contact.wheel]);
      const arm = -inputs.wheelRadius * (contact.nx * contact.ty - contact.ny * contact.tx);
      spinArms.push(arm);
      const nVec = new Float64Array(DOF);
      nVec[0] = contact.nx;
      nVec[1] = contact.ny;
      nVec[2] = wheel.e.x * contact.nx + wheel.e.y * contact.ny;
      nVec[3 + contact.wheel] = -(wheel.u.x * contact.nx + wheel.u.y * contact.ny);
      const tVec = new Float64Array(DOF);
      tVec[0] = contact.tx;
      tVec[1] = contact.ty;
      tVec[2] = wheel.e.x * contact.tx + wheel.e.y * contact.ty;
      tVec[3 + contact.wheel] = -(wheel.u.x * contact.tx + wheel.u.y * contact.ty);
      const dn = multiply(invMass, nVec);
      const dtv = multiply(invMass, tVec);
      deltaNormal.push(dn);
      deltaTangent.push(dtv);
      normalMob.push(dot(nVec, dn));
      tangentMob.push(dot(tVec, dtv) + (arm * arm) / wheel.inertia);
    }

    for (let iteration = 0; iteration < 6; iteration += 1) {
      for (let ci = 0; ci < contacts.length; ci += 1) {
        const contact = required(contacts[ci]);
        const wheel = required(wheels[contact.wheel]);
        const wvx = at(velocity, 0) + at(velocity, 2) * wheel.e.x - at(velocity, 3 + contact.wheel) * wheel.u.x;
        const wvy = at(velocity, 1) + at(velocity, 2) * wheel.e.y - at(velocity, 3 + contact.wheel) * wheel.u.y;
        const vn = wvx * contact.nx + wvy * contact.ny;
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
        const wheel = required(wheels[contact.wheel]);
        const wvx = at(velocity, 0) + at(velocity, 2) * wheel.e.x - at(velocity, 3 + contact.wheel) * wheel.u.x;
        const wvy = at(velocity, 1) + at(velocity, 2) * wheel.e.y - at(velocity, 3 + contact.wheel) * wheel.u.y;
        const spinRate = contact.wheel === 0 ? sfd : srd;
        const arm = required(spinArms[ci]);
        const slip = wvx * contact.tx + wvy * contact.ty + spinRate * arm;
        const raw = -slip / required(tangentMob[ci]);
        const limit = inputs.friction * contact.normalImpulse;
        const total = Math.max(-limit, Math.min(limit, contact.tangentImpulse + raw));
        const delta = total - contact.tangentImpulse;
        contact.tangentImpulse = total;
        addScaled(velocity, required(deltaTangent[ci]), delta);
        if (contact.wheel === 0) sfd += (arm * delta) / wheel.inertia;
        else srd += (arm * delta) / wheel.inertia;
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
    for (let iteration = 0; iteration < 16; iteration += 1) {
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
      const currentContacts = this.detectContacts(correctionWheels);
      for (const contact of currentContacts) {
        if (contact.pen <= 0) continue;
        const wheel = required(correctionWheels[contact.wheel]);
        const nVec = new Float64Array(DOF);
        nVec[0] = contact.nx;
        nVec[1] = contact.ny;
        nVec[2] = wheel.e.x * contact.nx + wheel.e.y * contact.ny;
        nVec[3 + contact.wheel] = -(wheel.u.x * contact.nx + wheel.u.y * contact.ny);
        const locked: number[] = [];
        if (cornerState.qf >= inputs.travel - 1e-9 || cornerState.qf <= 1e-9) locked.push(3);
        if (cornerState.qr >= inputs.travel - 1e-9 || cornerState.qr <= 1e-9) locked.push(4);
        const count = 1 + locked.length;
        const gMat = new Float64Array(count * count);
        const rhs = new Float64Array(count);
        const vectors: Float64Array[] = [nVec];
        for (const index of locked) {
          const unit = new Float64Array(DOF);
          unit[index] = 1;
          vectors.push(unit);
        }
        for (let row = 0; row < count; row += 1) {
          const vecRow = required(vectors[row]);
          rhs[row] = row === 0 ? contact.pen : 0;
          for (let col = 0; col < count; col += 1) {
            const vecCol = required(vectors[col]);
            const moved = multiply(invMass, vecCol);
            gMat[row * count + col] = dot(vecRow, moved);
          }
        }
        const coeff = solveSmall(gMat, rhs, count);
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
    const finalContacts = this.detectContacts(finalWheels);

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
    front.contact = finalContacts.some((contact) => contact.wheel === 0);
    rear.x = finalWheels[1].position.x;
    rear.y = finalWheels[1].position.y;
    rear.vx = vx + omega * finalWheels[1].e.x - qrd * finalWheels[1].u.x;
    rear.vy = vy + omega * finalWheels[1].e.y - qrd * finalWheels[1].u.y;
    rear.spin = oldSpinRear + srd * dt;
    rear.spinRate = srd;
    rear.travel = cornerState.qr;
    rear.travelRate = qrd;
    rear.contact = finalContacts.some((contact) => contact.wheel === 1);
    this.time += dt;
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

  private detectContacts(wheels: WheelGeometry[]): Contact[] {
    const contacts: Contact[] = [];
    for (const wheel of wheels) {
      const radius = inputs.wheelRadius;
      const segments = this.track.nearSegments(wheel.position.x, radius * 2);
      let best: Contact | null = null;
      for (const segment of segments) {
        const dx = segment.bx - segment.ax;
        const dy = segment.by - segment.ay;
        const length2 = dx * dx + dy * dy;
        if (length2 === 0) continue;
        const length = Math.sqrt(length2);
        let t = ((wheel.position.x - segment.ax) * dx + (wheel.position.y - segment.ay) * dy) / length2;
        t = Math.max(0, Math.min(1, t));
        const cx = segment.ax + t * dx;
        const cy = segment.ay + t * dy;
        const ox = wheel.position.x - cx;
        const oy = wheel.position.y - cy;
        const distance = Math.sqrt(ox * ox + oy * oy);
        if (distance > radius + CONTACT_MARGIN) continue;
        const tx = dx / length;
        const ty = dy / length;
        let nx = -ty;
        let ny = tx;
        if (distance > 1e-9) {
          nx = ox / distance;
          ny = oy / distance;
        }
        const pen = radius - distance;
        if (!best || pen > best.pen) {
          best = {
            wheel: wheel.index,
            nx,
            ny,
            tx,
            ty,
            pen,
            normalImpulse: 0,
            tangentImpulse: 0,
          };
        }
      }
      if (best) contacts.push(best);
    }
    return contacts;
  }
}

function column(matrix: Float64Array, col: number): Float64Array {
  const out = new Float64Array(DOF);
  for (let row = 0; row < DOF; row += 1) out[row] = matrixAt(matrix, row, col);
  return out;
}
