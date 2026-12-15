import {
  CENTRE_HEIGHT,
  ENGINE_POINTS,
  FIXED_STEP,
  FRAME_INERTIA,
  FRAME_MASS,
  FRICTION_COEFFICIENT,
  GRAVITY,
  HEAD_POINT,
  type PhysicsSettings,
  REST_SAG,
  ROLLING_RESISTANCE,
  SUBSTEPS,
  SUSPENSION_TRAVEL,
  SUSPENSIONS,
  WHEEL_INERTIA,
  WHEEL_MASS,
  WHEEL_RADIUS,
  WHEELBASE,
} from './inputs.ts';
import { assertTrackLine, clamp, lineHeightAt, lineIndexAt, type TrackLine } from './line.ts';

export type Vec2 = { x: number; y: number };

export type Controls = {
  readonly throttle: -1 | 0 | 1;
  readonly lean: -1 | 0 | 1;
};

export type CrashCause = 'none' | 'head';

const THROTTLE_RAMP = 0.2;
const CONTACT_TOLERANCE = 1e-6;
const CONTACT_ITERATIONS = 8;
const PENETRATION_ITERATIONS = 64;
const SUBSTEP_SECONDS = FIXED_STEP / SUBSTEPS;
const WHEELS = [0, 1] as const;
const NEUTRAL: Controls = { throttle: 0, lean: 0 };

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

type Surface = {
  readonly point: Vec2;
  readonly normal: Vec2;
  readonly penetration: number;
};

type ContactBody =
  | { readonly wheel: 0 | 1; readonly rho: Vec2; readonly axis: Vec2 }
  | { readonly wheel: null; readonly rho: Vec2; readonly head: boolean };

type Contact = {
  readonly body: ContactBody;
  readonly penetration: number;
  readonly normalJacobian: readonly number[];
  readonly tangentJacobian: readonly number[];
  readonly normalResponse: readonly number[];
  readonly tangentResponse: readonly number[];
  readonly normalMass: number;
  readonly tangentMass: number;
  normalImpulse: number;
  tangentImpulse: number;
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

function resistTorque(rate: number, limit: number, dt: number): number {
  if (rate === 0) return 0;
  const stop = (WHEEL_INERTIA * Math.abs(rate)) / dt;
  return -Math.sign(rate) * Math.min(limit, stop);
}

function engineTorque(settings: PhysicsSettings, rate: number, throttle: number, dt: number): number {
  const topSpin = settings.league.topSpeed / WHEEL_RADIUS;
  if (-rate >= topSpin) return 0;
  const spin = Math.abs(rate);
  const powerCap = spin > 0 ? settings.league.power / spin : Number.POSITIVE_INFINITY;
  const torqueToTop = (WHEEL_INERTIA * (topSpin + rate)) / dt;
  return -Math.min(settings.league.torque, powerCap, torqueToTop) * throttle;
}

function effectiveInertia(matrix: Matrix): number {
  const response = solve(matrix, [0, 0, 1, 0, 0, 0, 0]);
  const acceleration = response[2] ?? 0;
  return acceleration > 0 ? 1 / acceleration : FRAME_INERTIA;
}

function leanTorque(settings: PhysicsSettings, controls: Controls, frameSpin: number, matrix: Matrix): number {
  const direction = -controls.lean;
  if (direction === 0) return 0;
  const limit = settings.league.leanSpinLimit;
  const fade = clamp(1 - Math.max(0, direction * frameSpin) / limit, 0, 1);
  if (fade === 0) return 0;
  return direction * effectiveInertia(matrix) * settings.league.leanAcceleration * fade;
}

function forceVector(
  settings: PhysicsSettings,
  wheels: readonly [WheelState, WheelState],
  geometry: readonly [WheelGeometry, WheelGeometry],
  drive: Drive,
  dt: number,
): number[] {
  const load = (FRAME_MASS / 2 + WHEEL_MASS) * settings.gravity;
  const rollingTorque = ROLLING_RESISTANCE * load * WHEEL_RADIUS;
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
  force[5] = resistTorque(wheels[0].spinRate, rollingTorque, dt) + drive.frontSpin;
  force[6] = resistTorque(wheels[1].spinRate, rollingTorque, dt) + drive.rearSpin;
  return force;
}

export function findContacts(position: Vec2, radius: number, track: TrackLine, margin: number): Surface[] {
  const contacts: Surface[] = [];
  const reach = radius + margin;
  const low = position.x - reach;
  const high = position.x + reach;
  const lastSegment = track.length - 2;
  const firstSegment = Math.min(lastSegment, Math.max(0, lineIndexAt(track, low) - 1));
  for (let index = firstSegment; index < track.length - 1; index += 1) {
    const start = track[index];
    const end = track[index + 1];
    if (!start || !end) continue;
    const extended = index === 0 || index === lastSegment;
    if (!extended && end.x < low) continue;
    if (!extended && start.x > high) break;
    const delta = { x: end.x - start.x, y: end.y - start.y };
    const lengthSquared = dot(delta, delta);
    if (lengthSquared === 0) continue;
    const length = Math.sqrt(lengthSquared);
    const outward = { x: -delta.y / length, y: delta.x / length };
    const offset = { x: position.x - start.x, y: position.y - start.y };
    const open = index === 0 ? -Number.POSITIVE_INFINITY : 0;
    const close = index === lastSegment ? Number.POSITIVE_INFINITY : 1;
    const raw = dot(offset, delta) / lengthSquared;
    const projection = clamp(raw, open, close);
    const point = { x: start.x + delta.x * projection, y: start.y + delta.y * projection };
    const away = { x: position.x - point.x, y: position.y - point.y };
    const distance = Math.sqrt(dot(away, away));
    const signed = dot(offset, outward);
    const inside = raw >= open && raw <= close && signed < 0;
    if (!inside && distance > reach) continue;
    if (
      contacts.some((other) => Math.abs(other.point.x - point.x) < 1e-9 && Math.abs(other.point.y - point.y) < 1e-9)
    ) {
      continue;
    }
    const normal = inside || distance === 0 ? outward : scale(away, 1 / distance);
    const penetration = radius - (inside ? signed : distance);
    contacts.push({ point, normal, penetration });
  }
  return contacts;
}

function contactJacobian(body: ContactBody, normal: Vec2, along: Vec2): number[] {
  const jacobian = [along.x, along.y, cross(body.rho, along), 0, 0, 0, 0];
  if (body.wheel !== null) {
    jacobian[3 + body.wheel] = -dot(along, body.axis);
    jacobian[5 + body.wheel] = cross(scale(normal, -WHEEL_RADIUS), along);
  }
  return jacobian;
}

function buildContact(matrix: Matrix, body: ContactBody, surface: Surface): Contact {
  const tangent = { x: surface.normal.y, y: -surface.normal.x };
  const normalJacobian = contactJacobian(body, surface.normal, surface.normal);
  const tangentJacobian = contactJacobian(body, surface.normal, tangent);
  const normalResponse = solve(matrix, normalJacobian);
  const tangentResponse = solve(matrix, tangentJacobian);
  return {
    body,
    penetration: surface.penetration,
    normalJacobian,
    tangentJacobian,
    normalResponse,
    tangentResponse,
    normalMass: dotProduct(normalJacobian, normalResponse),
    tangentMass: dotProduct(tangentJacobian, tangentResponse),
    normalImpulse: 0,
    tangentImpulse: 0,
  };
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

function createWheel(settings: PhysicsSettings): WheelState {
  return {
    position: { x: 0, y: 0 },
    velocity: { x: 0, y: 0 },
    radius: WHEEL_RADIUS,
    spinAngle: 0,
    spinRate: 0,
    travel: REST_SAG * (settings.gravity / GRAVITY),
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
  frameContact = false;
  solverFailed = false;
  penetrationExhausted = false;
  private throttle = 0;

  constructor(track: TrackLine, settings: PhysicsSettings) {
    assertTrackLine(track);
    this.track = track;
    this.settings = settings;
    this.frame = {
      position: { x: 0, y: 0 },
      angle: 0,
      velocity: { x: 0, y: 0 },
      angularVelocity: 0,
    };
    this.wheels = [createWheel(settings), createWheel(settings)];
    this.placeOnLine();
  }

  step(controls: Controls): void {
    this.frameContact = false;
    this.penetrationExhausted = false;
    try {
      for (let substep = 0; substep < SUBSTEPS; substep += 1) {
        const active = this.crash === 'none' ? controls : NEUTRAL;
        this.throttle = this.rampThrottle(active.throttle === 1);
        this.substep(active, SUBSTEP_SECONDS);
        if (this.crash === 'head') break;
      }
    } catch {
      this.solverFailed = true;
      this.crash = 'head';
      this.throttle = 0;
      this.frame.velocity = { x: 0, y: 0 };
      this.frame.angularVelocity = 0;
      for (const wheel of this.wheels) {
        wheel.velocity = { x: 0, y: 0 };
        wheel.spinRate = 0;
        wheel.travelRate = 0;
      }
    }
    this.updateWheels();
  }

  private substep(controls: Controls, dt: number): void {
    const geometry = this.geometry();
    const matrix = massMatrix(geometry);
    const drive = this.drive(controls, matrix, dt);
    const acceleration = solve(matrix, forceVector(this.settings, this.wheels, geometry, drive, dt));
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
      velocity[index] = (velocity[index] ?? 0) + (acceleration[index] ?? 0) * dt;
    }
    const contacts = this.contacts(matrix, geometry);
    for (const contact of contacts) {
      if (contact.body.wheel !== null) continue;
      this.frameContact = true;
      if (contact.body.head) {
        this.crash = 'head';
        this.throttle = 0;
      }
    }
    this.resolveContacts(contacts, velocity, dt);
    this.writeVelocity(velocity);
    this.integratePose(dt);
    this.correctPenetration();
  }

  private correctPenetration(): void {
    for (let iteration = 0; iteration < PENETRATION_ITERATIONS; iteration += 1) {
      let deepest: Surface | null = null;
      for (const surface of this.surfaces()) {
        if (surface.penetration <= CONTACT_TOLERANCE) continue;
        if (!deepest || surface.penetration > deepest.penetration) deepest = surface;
      }
      if (!deepest) return;
      this.frame.position = add(this.frame.position, scale(deepest.normal, deepest.penetration));
    }
    this.penetrationExhausted = this.surfaces().some((surface) => surface.penetration > CONTACT_TOLERANCE);
  }

  private surfaces(): Surface[] {
    const surfaces: Surface[] = [];
    const geometry = this.geometry();
    for (const index of WHEELS) {
      surfaces.push(...findContacts(geometry[index].position, WHEEL_RADIUS, this.track, 0));
    }
    const headRho = rotate(HEAD_POINT, this.frame.angle);
    surfaces.push(...findContacts(add(this.frame.position, headRho), 0, this.track, 0));
    for (const point of ENGINE_POINTS) {
      const position = add(this.frame.position, rotate(point, this.frame.angle));
      surfaces.push(...findContacts(position, 0, this.track, 0));
    }
    return surfaces;
  }

  private rampThrottle(on: boolean): number {
    const change = FIXED_STEP / THROTTLE_RAMP;
    return on ? Math.min(1, this.throttle + change) : Math.max(0, this.throttle - change);
  }

  private drive(controls: Controls, matrix: Matrix, dt: number): Drive {
    const load = (FRAME_MASS / 2 + WHEEL_MASS) * this.settings.gravity;
    const brakeLimit = FRICTION_COEFFICIENT * load * WHEEL_RADIUS;
    const frontSpin = controls.throttle === -1 ? resistTorque(this.wheels[0].spinRate, brakeLimit, dt) : 0;
    const rearBrake = controls.throttle === -1 ? resistTorque(this.wheels[1].spinRate, brakeLimit, dt) : 0;
    const rearSpin = rearBrake + engineTorque(this.settings, this.wheels[1].spinRate, this.throttle, dt);
    const frame = -frontSpin - rearSpin + leanTorque(this.settings, controls, this.frame.angularVelocity, matrix);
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

  private contacts(matrix: Matrix, geometry: readonly [WheelGeometry, WheelGeometry]): Contact[] {
    const contacts: Contact[] = [];
    for (const index of WHEELS) {
      const wheel = geometry[index];
      const body: ContactBody = { wheel: index, rho: wheel.rho, axis: wheel.axis };
      for (const surface of findContacts(wheel.position, WHEEL_RADIUS, this.track, CONTACT_TOLERANCE)) {
        contacts.push(buildContact(matrix, body, surface));
      }
    }
    const headRho = rotate(HEAD_POINT, this.frame.angle);
    const headBody: ContactBody = { wheel: null, head: true, rho: headRho };
    for (const surface of findContacts(add(this.frame.position, headRho), 0, this.track, CONTACT_TOLERANCE)) {
      contacts.push(buildContact(matrix, headBody, surface));
    }
    for (const point of ENGINE_POINTS) {
      const rho = rotate(point, this.frame.angle);
      const body: ContactBody = { wheel: null, head: false, rho };
      const position = add(this.frame.position, rho);
      for (const surface of findContacts(position, 0, this.track, CONTACT_TOLERANCE)) {
        contacts.push(buildContact(matrix, body, surface));
      }
    }
    return contacts;
  }

  private resolveContacts(contacts: readonly Contact[], velocity: number[], dt: number): void {
    for (let iteration = 0; iteration < CONTACT_ITERATIONS; iteration += 1) {
      for (const contact of contacts) {
        if (contact.normalMass <= 0) continue;
        const gap = -contact.penetration;
        const target = gap > 0 ? -gap / dt : Math.min(contact.penetration / dt, 1);
        const speed = dotProduct(contact.normalJacobian, velocity);
        const normalChange = (target - speed) / contact.normalMass;
        const normalPrevious = contact.normalImpulse;
        contact.normalImpulse = Math.max(0, normalPrevious + normalChange);
        applyImpulse(velocity, contact.normalResponse, contact.normalImpulse - normalPrevious);
        if (gap > CONTACT_TOLERANCE || contact.tangentMass <= 0) continue;
        const limit = FRICTION_COEFFICIENT * contact.normalImpulse;
        const slip = dotProduct(contact.tangentJacobian, velocity);
        const tangentPrevious = contact.tangentImpulse;
        contact.tangentImpulse = clamp(tangentPrevious - slip / contact.tangentMass, -limit, limit);
        applyImpulse(velocity, contact.tangentResponse, contact.tangentImpulse - tangentPrevious);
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

  private integratePose(dt: number): void {
    this.frame.position.x += this.frame.velocity.x * dt;
    this.frame.position.y += this.frame.velocity.y * dt;
    this.frame.angle += this.frame.angularVelocity * dt;
    for (const wheel of this.wheels) {
      wheel.travel += wheel.travelRate * dt;
      wheel.spinAngle += wheel.spinRate * dt;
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
      wheel.state.contact = findContacts(wheel.state.position, WHEEL_RADIUS, this.track, CONTACT_TOLERANCE).length > 0;
    }
  }
}
