import type { PhysicsSettings } from './inputs.ts';
import {
  CENTRE_HEIGHT,
  FIXED_STEP,
  FRAME_INERTIA,
  FRAME_MASS,
  FRICTION_COEFFICIENT,
  type LeagueName,
  physicsSettings,
  REST_SAG,
  ROLLING_TORQUE,
  SUSPENSION_TRAVEL,
  SUSPENSIONS,
  WHEEL_INERTIA,
  WHEEL_MASS,
  WHEEL_RADIUS,
  WHEELBASE,
} from './inputs.ts';

export type Vec2 = { x: number; y: number };
export type TrackPoint = Vec2;
export type TrackLine = TrackPoint[];

export type Controls = {
  readonly throttle: -1 | 0 | 1;
  readonly lean: -1 | 0 | 1;
};

export type CrashCause = 'none' | 'head';

const THROTTLE_RAMP = 0.2;
const CONTACT_TOLERANCE = 1e-6;

type Drive = {
  readonly frame: number;
  readonly frontSpin: number;
  readonly rearSpin: number;
};

export type FrameState = {
  position: Vec2;
  angle: number;
  velocity: Vec2;
  angularVelocity: number;
};

export type WheelState = {
  position: Vec2;
  velocity: Vec2;
  readonly radius: number;
  spinAngle: number;
  spinRate: number;
  travel: number;
  travelRate: number;
  contact: boolean;
};

type WheelGeometry = {
  axis: Vec2;
  rho: Vec2;
  position: Vec2;
};

type Contact = {
  normal: Vec2;
  penetration: number;
};

class Matrix {
  readonly size: number;
  private readonly data: Float64Array;

  constructor(size: number) {
    this.size = size;
    this.data = new Float64Array(size * size);
  }

  get(row: number, column: number): number {
    return this.data[row * this.size + column] ?? 0;
  }

  set(row: number, column: number, value: number): void {
    this.data[row * this.size + column] = value;
  }

  add(row: number, column: number, value: number): void {
    this.set(row, column, this.get(row, column) + value);
  }

  addSymmetric(row: number, column: number, value: number): void {
    this.add(row, column, value);
    if (row !== column) this.add(column, row, value);
  }
}

function add(a: Vec2, b: Vec2): Vec2 {
  return { x: a.x + b.x, y: a.y + b.y };
}

function scale(a: Vec2, factor: number): Vec2 {
  return { x: a.x * factor, y: a.y * factor };
}

function dot(a: Vec2, b: Vec2): number {
  return a.x * b.x + a.y * b.y;
}

function cross(a: Vec2, b: Vec2): number {
  return a.x * b.y - a.y * b.x;
}

function perpendicular(a: Vec2): Vec2 {
  return { x: -a.y, y: a.x };
}

function rotate(a: Vec2, angle: number): Vec2 {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return { x: a.x * cos - a.y * sin, y: a.x * sin + a.y * cos };
}

function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
}

function solve(matrix: Matrix, vector: readonly number[]): number[] {
  const size = matrix.size;
  const coefficients = new Matrix(size);
  for (let row = 0; row < size; row += 1) {
    for (let column = 0; column < size; column += 1) {
      coefficients.set(row, column, matrix.get(row, column));
    }
  }
  const result = vector.slice();
  for (let column = 0; column < size; column += 1) {
    let pivot = column;
    for (let row = column + 1; row < size; row += 1) {
      if (Math.abs(coefficients.get(row, column)) > Math.abs(coefficients.get(pivot, column))) pivot = row;
    }
    if (Math.abs(coefficients.get(pivot, column)) < 1e-12) throw new Error('singular mass matrix');
    if (pivot !== column) {
      for (let index = 0; index < size; index += 1) {
        const value = coefficients.get(column, index);
        coefficients.set(column, index, coefficients.get(pivot, index));
        coefficients.set(pivot, index, value);
      }
      const value = result[column] ?? 0;
      result[column] = result[pivot] ?? 0;
      result[pivot] = value;
    }
    const pivotValue = coefficients.get(column, column);
    for (let row = column + 1; row < size; row += 1) {
      const factor = coefficients.get(row, column) / pivotValue;
      if (factor === 0) continue;
      for (let index = column; index < size; index += 1) {
        coefficients.set(row, index, coefficients.get(row, index) - factor * coefficients.get(column, index));
      }
      result[row] = (result[row] ?? 0) - factor * (result[column] ?? 0);
    }
  }
  for (let row = size - 1; row >= 0; row -= 1) {
    let value = result[row] ?? 0;
    for (let column = row + 1; column < size; column += 1) {
      value -= coefficients.get(row, column) * (result[column] ?? 0);
    }
    result[row] = value / coefficients.get(row, row);
  }
  return result;
}

function wheelGeometry(frame: FrameState, index: 0 | 1, travel: number): WheelGeometry {
  const suspension = SUSPENSIONS[index];
  const axis = rotate(suspension.axis, frame.angle);
  const distance = SUSPENSION_TRAVEL - travel;
  const local = {
    x: suspension.anchor.x + suspension.axis.x * distance,
    y: suspension.anchor.y + suspension.axis.y * distance,
  };
  const rho = rotate(local, frame.angle);
  return { axis, rho, position: add(frame.position, rho) };
}

function addWheel(matrix: Matrix, wheel: WheelGeometry, travelIndex: number, spinIndex: number): void {
  matrix.add(0, 0, WHEEL_MASS);
  matrix.add(1, 1, WHEEL_MASS);
  matrix.add(2, 2, WHEEL_MASS * dot(wheel.rho, wheel.rho));
  matrix.addSymmetric(0, 2, WHEEL_MASS * -wheel.rho.y);
  matrix.addSymmetric(1, 2, WHEEL_MASS * wheel.rho.x);
  matrix.addSymmetric(0, travelIndex, WHEEL_MASS * -wheel.axis.x);
  matrix.addSymmetric(1, travelIndex, WHEEL_MASS * -wheel.axis.y);
  matrix.addSymmetric(2, travelIndex, WHEEL_MASS * -cross(wheel.rho, wheel.axis));
  matrix.add(travelIndex, travelIndex, WHEEL_MASS);
  matrix.set(spinIndex, spinIndex, WHEEL_INERTIA);
}

function massMatrix(geometry: readonly [WheelGeometry, WheelGeometry]): Matrix {
  const matrix = new Matrix(7);
  matrix.set(0, 0, FRAME_MASS);
  matrix.set(1, 1, FRAME_MASS);
  matrix.set(2, 2, FRAME_INERTIA);
  addWheel(matrix, geometry[0], 3, 5);
  addWheel(matrix, geometry[1], 4, 6);
  return matrix;
}

function resistTorque(rate: number, limit: number): number {
  if (rate === 0) return 0;
  const stop = (WHEEL_INERTIA * Math.abs(rate)) / FIXED_STEP;
  return -Math.sign(rate) * Math.min(limit, stop);
}

function engineTorque(settings: PhysicsSettings, rate: number, throttle: number): number {
  const topSpin = settings.league.topSpeed / WHEEL_RADIUS;
  if (-rate >= topSpin) return 0;
  const spin = Math.abs(rate);
  const powerCap = spin > 0 ? settings.league.power / spin : Number.POSITIVE_INFINITY;
  const torqueToTop = (WHEEL_INERTIA * (topSpin + rate)) / FIXED_STEP;
  return -Math.min(settings.league.torque, powerCap, torqueToTop) * throttle;
}

function leanTorque(
  settings: PhysicsSettings,
  controls: Controls,
  frameSpin: number,
  geometry: readonly [WheelGeometry, WheelGeometry],
): number {
  const direction = -controls.lean;
  if (direction === 0) return 0;
  const limit = settings.league.leanSpinLimit;
  const fade = clamp(1 - Math.max(0, direction * frameSpin) / limit, 0, 1);
  if (fade === 0) return 0;
  const bikeInertia =
    FRAME_INERTIA + WHEEL_MASS * (dot(geometry[0].rho, geometry[0].rho) + dot(geometry[1].rho, geometry[1].rho));
  return direction * bikeInertia * settings.league.leanAcceleration * fade;
}

function forceVector(
  settings: PhysicsSettings,
  wheels: readonly [WheelState, WheelState],
  geometry: readonly [WheelGeometry, WheelGeometry],
  drive: Drive,
): number[] {
  const force = new Array<number>(7).fill(0);
  force[1] = -(FRAME_MASS + 2 * WHEEL_MASS) * settings.gravity;
  force[2] = -settings.gravity * WHEEL_MASS * (geometry[0].rho.x + geometry[1].rho.x) + drive.frame;
  force[3] =
    -SUSPENSIONS[0].springRate * wheels[0].travel -
    SUSPENSIONS[0].damping * wheels[0].travelRate +
    WHEEL_MASS * settings.gravity * geometry[0].axis.y;
  force[4] =
    -SUSPENSIONS[1].springRate * wheels[1].travel -
    SUSPENSIONS[1].damping * wheels[1].travelRate +
    WHEEL_MASS * settings.gravity * geometry[1].axis.y;
  force[5] = resistTorque(wheels[0].spinRate, ROLLING_TORQUE) + drive.frontSpin;
  force[6] = resistTorque(wheels[1].spinRate, ROLLING_TORQUE) + drive.rearSpin;
  return force;
}

function firstSegmentAt(track: TrackLine, x: number): number {
  let low = 0;
  let high = track.length - 1;
  while (low < high) {
    const middle = (low + high) >>> 1;
    const point = track[middle];
    if (point && point.x < x) low = middle + 1;
    else high = middle;
  }
  return low;
}

function findContact(position: Vec2, radius: number, track: TrackLine, margin = 0): Contact | null {
  let best: Contact | null = null;
  const reach = radius + margin;
  const low = position.x - reach;
  const high = position.x + reach;
  for (let index = Math.max(0, firstSegmentAt(track, low) - 1); index < track.length - 1; index += 1) {
    const start = track[index];
    const end = track[index + 1];
    if (!start || !end) continue;
    if (end.x < low) continue;
    if (start.x > high) break;
    const delta = { x: end.x - start.x, y: end.y - start.y };
    const lengthSquared = dot(delta, delta);
    if (lengthSquared === 0) continue;
    const projection = clamp(dot({ x: position.x - start.x, y: position.y - start.y }, delta) / lengthSquared, 0, 1);
    const closest = { x: start.x + delta.x * projection, y: start.y + delta.y * projection };
    const away = { x: position.x - closest.x, y: position.y - closest.y };
    if (dot(away, away) > reach * reach) continue;
    const length = Math.sqrt(lengthSquared);
    const normal = { x: -delta.y / length, y: delta.x / length };
    const signed = dot({ x: position.x - start.x, y: position.y - start.y }, normal);
    const penetration = radius - signed;
    if (penetration < -margin - 1e-9) continue;
    if (!best || penetration > best.penetration) best = { normal, penetration };
  }
  return best;
}

function contactJacobian(geometry: WheelGeometry, wheelIndex: 0 | 1, normal: Vec2, direction: Vec2): number[] {
  const jacobian = [direction.x, direction.y, cross(geometry.rho, direction), 0, 0, 0, 0];
  jacobian[3 + wheelIndex] = -dot(direction, geometry.axis);
  const contactPoint = scale(normal, -WHEEL_RADIUS);
  jacobian[5 + wheelIndex] = cross(contactPoint, direction);
  return jacobian;
}

function dotProduct(a: readonly number[], b: readonly number[]): number {
  let sum = 0;
  for (let index = 0; index < a.length; index += 1) sum += (a[index] ?? 0) * (b[index] ?? 0);
  return sum;
}

function applyImpulse(velocity: number[], response: readonly number[], impulse: number): void {
  for (let index = 0; index < velocity.length; index += 1) {
    velocity[index] = (velocity[index] ?? 0) + (response[index] ?? 0) * impulse;
  }
}

function clampTravel(wheel: WheelState): void {
  if (wheel.travel < 0) {
    wheel.travel = 0;
    if (wheel.travelRate < 0) wheel.travelRate = 0;
  } else if (wheel.travel > SUSPENSION_TRAVEL) {
    wheel.travel = SUSPENSION_TRAVEL;
    if (wheel.travelRate > 0) wheel.travelRate = 0;
  }
}

function lineHeightAt(track: TrackLine, x: number): number {
  for (let index = 0; index < track.length - 1; index += 1) {
    const start = track[index];
    const end = track[index + 1];
    if (!start || !end) continue;
    if (x < start.x || x > end.x) continue;
    const span = end.x - start.x;
    if (span === 0) return start.y;
    return start.y + ((x - start.x) / span) * (end.y - start.y);
  }
  const first = track[0];
  return first?.y ?? 0;
}

function createWheel(): WheelState {
  return {
    position: { x: 0, y: 0 },
    velocity: { x: 0, y: 0 },
    radius: WHEEL_RADIUS,
    spinAngle: 0,
    spinRate: 0,
    travel: REST_SAG,
    travelRate: 0,
    contact: true,
  };
}

export class World {
  readonly track: TrackLine;
  readonly settings: PhysicsSettings;
  readonly stepSeconds = FIXED_STEP;
  readonly frame: FrameState;
  readonly wheels: readonly [WheelState, WheelState];
  crash: CrashCause = 'none';
  private throttle = 0;

  constructor(track: TrackLine, leagueName: LeagueName, gravityLevel: number) {
    if (track.length < 2) throw new Error('the track needs at least two points');
    for (let index = 1; index < track.length; index += 1) {
      const previous = track[index - 1];
      const point = track[index];
      if (!previous || !point || point.x <= previous.x) throw new Error('track x must increase');
    }
    this.track = track;
    this.settings = physicsSettings(leagueName, gravityLevel);
    this.frame = {
      position: { x: 0, y: 0 },
      angle: 0,
      velocity: { x: 0, y: 0 },
      angularVelocity: 0,
    };
    this.wheels = [createWheel(), createWheel()];
    this.placeOnLine();
  }

  step(controls: Controls): void {
    this.throttle = this.rampThrottle(controls.throttle === 1);
    const geometry = this.geometry();
    const matrix = massMatrix(geometry);
    const drive = this.drive(controls, geometry);
    const acceleration = solve(matrix, forceVector(this.settings, this.wheels, geometry, drive));
    const velocity = [
      this.frame.velocity.x,
      this.frame.velocity.y,
      this.frame.angularVelocity,
      this.wheels[0].travelRate,
      this.wheels[1].travelRate,
      this.wheels[0].spinRate,
      this.wheels[1].spinRate,
    ];
    for (let index = 0; index < velocity.length; index += 1) {
      velocity[index] = (velocity[index] ?? 0) + (acceleration[index] ?? 0) * FIXED_STEP;
    }
    this.resolveContacts(matrix, geometry, velocity, WHEEL_RADIUS);
    this.writeVelocity(velocity);
    this.integratePose();
    this.updateWheels();
  }

  private rampThrottle(on: boolean): number {
    const change = FIXED_STEP / THROTTLE_RAMP;
    return on ? Math.min(1, this.throttle + change) : Math.max(0, this.throttle - change);
  }

  private drive(controls: Controls, geometry: readonly [WheelGeometry, WheelGeometry]): Drive {
    const load = (FRAME_MASS / 2 + WHEEL_MASS) * this.settings.gravity;
    const brakeLimit = FRICTION_COEFFICIENT * load * WHEEL_RADIUS;
    const frontSpin = controls.throttle === -1 ? resistTorque(this.wheels[0].spinRate, brakeLimit) : 0;
    const rearBrake = controls.throttle === -1 ? resistTorque(this.wheels[1].spinRate, brakeLimit) : 0;
    const rearSpin = rearBrake + engineTorque(this.settings, this.wheels[1].spinRate, this.throttle);
    const frame = -frontSpin - rearSpin + leanTorque(this.settings, controls, this.frame.angularVelocity, geometry);
    return { frame, frontSpin, rearSpin };
  }

  private geometry(): [WheelGeometry, WheelGeometry] {
    return [wheelGeometry(this.frame, 0, this.wheels[0].travel), wheelGeometry(this.frame, 1, this.wheels[1].travel)];
  }

  private placeOnLine(): void {
    const first = this.track[0];
    if (!first) throw new Error('the track has no start point');
    const rearX = first.x;
    const frontX = first.x + WHEELBASE;
    const rearY = lineHeightAt(this.track, rearX) + WHEEL_RADIUS;
    const frontY = lineHeightAt(this.track, frontX) + WHEEL_RADIUS;
    const angle = Math.atan2(frontY - rearY, WHEELBASE);
    const midpoint = { x: (rearX + frontX) / 2, y: (rearY + frontY) / 2 };
    const up = { x: -Math.sin(angle), y: Math.cos(angle) };
    this.frame.position = add(midpoint, scale(up, CENTRE_HEIGHT));
    this.frame.angle = angle;
    this.frame.velocity = { x: 0, y: 0 };
    this.frame.angularVelocity = 0;
    this.updateWheels();
  }

  private resolveContacts(
    matrix: Matrix,
    geometry: readonly [WheelGeometry, WheelGeometry],
    velocity: number[],
    margin: number,
  ): void {
    const normalImpulses: [number, number] = [0, 0];
    const wheels = [
      { index: 0 as const, geometry: geometry[0] },
      { index: 1 as const, geometry: geometry[1] },
    ];
    for (let iteration = 0; iteration < 8; iteration += 1) {
      for (const wheel of wheels) {
        const contact = findContact(wheel.geometry.position, WHEEL_RADIUS, this.track, margin);
        if (!contact) continue;
        const normal = contactJacobian(wheel.geometry, wheel.index, contact.normal, contact.normal);
        const normalResponse = solve(matrix, normal);
        const normalSpeed = dotProduct(normal, velocity);
        const gap = -contact.penetration;
        const targetSpeed = gap > 0 ? -gap / FIXED_STEP : Math.min(-gap / FIXED_STEP, 1);
        const normalMass = dotProduct(normal, normalResponse);
        if (normalSpeed < targetSpeed && normalMass > 0) {
          const impulse = (targetSpeed - normalSpeed) / normalMass;
          applyImpulse(velocity, normalResponse, impulse);
          normalImpulses[wheel.index] += impulse;
        }
        const tangent = { x: contact.normal.y, y: -contact.normal.x };
        const tangentJacobian = contactJacobian(wheel.geometry, wheel.index, contact.normal, tangent);
        const tangentResponse = solve(matrix, tangentJacobian);
        const tangentSpeed = dotProduct(tangentJacobian, velocity);
        const tangentMass = dotProduct(tangentJacobian, tangentResponse);
        if (gap <= CONTACT_TOLERANCE && tangentMass > 0) {
          const limit = FRICTION_COEFFICIENT * normalImpulses[wheel.index];
          const impulse = clamp(-tangentSpeed / tangentMass, -limit, limit);
          applyImpulse(velocity, tangentResponse, impulse);
        }
      }
    }
  }

  private writeVelocity(velocity: readonly number[]): void {
    this.frame.velocity.x = velocity[0] ?? 0;
    this.frame.velocity.y = velocity[1] ?? 0;
    this.frame.angularVelocity = velocity[2] ?? 0;
    this.wheels[0].travelRate = velocity[3] ?? 0;
    this.wheels[1].travelRate = velocity[4] ?? 0;
    this.wheels[0].spinRate = velocity[5] ?? 0;
    this.wheels[1].spinRate = velocity[6] ?? 0;
  }

  private integratePose(): void {
    this.frame.position.x += this.frame.velocity.x * FIXED_STEP;
    this.frame.position.y += this.frame.velocity.y * FIXED_STEP;
    this.frame.angle += this.frame.angularVelocity * FIXED_STEP;
    for (const wheel of this.wheels) {
      wheel.travel += wheel.travelRate * FIXED_STEP;
      wheel.spinAngle += wheel.spinRate * FIXED_STEP;
      clampTravel(wheel);
    }
  }

  private updateWheels(): void {
    const geometry = this.geometry();
    const wheels = [
      { state: this.wheels[0], geometry: geometry[0] },
      { state: this.wheels[1], geometry: geometry[1] },
    ];
    for (const wheel of wheels) {
      wheel.state.position = wheel.geometry.position;
      wheel.state.velocity = add(
        this.frame.velocity,
        add(
          scale(perpendicular(wheel.geometry.rho), this.frame.angularVelocity),
          scale(wheel.geometry.axis, -wheel.state.travelRate),
        ),
      );
      wheel.state.contact = findContact(wheel.state.position, WHEEL_RADIUS, this.track, CONTACT_TOLERANCE) !== null;
    }
  }
}
