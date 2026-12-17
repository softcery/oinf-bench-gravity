// Physics layer: one trials bike on one track line. Semi-implicit Euler, fixed step.
// Units m, s, kg, rad. Y up. Positive angle counterclockwise.

import { BIKE_INPUTS, type BikeInputs, EARTH_GRAVITY_MS2, LEAGUES, type League } from './bike-inputs.ts';

// Derived: step keeps real spring rates stable in semi-implicit Euler.
export const FIXED_STEP_S = 1 / 240;

export type Axis = -1 | 0 | 1;

// Control axes of architecture.yaml Controls. Each axis minus one, zero or plus one.
export interface Controls {
  throttle: Axis;
  lean: Axis;
}

export const NO_CONTROLS: Controls = { throttle: 0, lean: 0 };

export interface TrackPoint {
  x: number;
  y: number;
}

// Track line: polyline, x strictly increasing, solid side below.
export class Track {
  readonly points: TrackPoint[] = [];

  append(x: number, y: number): void {
    const last = this.points[this.points.length - 1];
    if (last !== undefined && x <= last.x) {
      throw new Error(`track x must strictly increase: ${x} after ${last.x}`);
    }
    this.points.push({ x, y });
  }

  // Line height at x, linear between points, clamped at ends.
  yAt(x: number): number {
    const pts = this.points;
    if (pts.length === 0) throw new Error('track is empty');
    if (x <= at(pts, 0).x) return at(pts, 0).y;
    if (x >= at(pts, pts.length - 1).x) return at(pts, pts.length - 1).y;
    let lo = 0;
    let hi = pts.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (at(pts, mid).x <= x) lo = mid;
      else hi = mid;
    }
    const a = at(pts, lo);
    const b = at(pts, hi);
    const t = (x - a.x) / (b.x - a.x);
    return a.y + t * (b.y - a.y);
  }

  // Inclusive segment index bounds reaching into x range, for contact queries near a body.
  // Segment i spans points i and i + 1; two binary searches name both ends.
  segmentRange(x0: number, x1: number): [number, number] {
    const pts = this.points;
    const n = pts.length;
    if (n < 2 || x1 < at(pts, 0).x || x0 > at(pts, n - 1).x) return [1, 0];
    let lo = 0;
    let hi = n;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (at(pts, mid).x < x0) lo = mid + 1;
      else hi = mid;
    }
    const segLo = Math.max(0, lo - 1);
    let hiIdx = 0;
    let hiEnd = n - 1;
    while (hiIdx < hiEnd) {
      const mid = (hiIdx + hiEnd) >> 1;
      if (at(pts, mid).x <= x1) hiIdx = mid + 1;
      else hiEnd = mid;
    }
    const segHi = Math.max(segLo, Math.min(n - 2, hiIdx - 1));
    return [segLo, segHi];
  }

  // Segment index holding x in its range, clamped at the ends.
  segmentAt(x: number): number {
    const pts = this.points;
    const n = pts.length;
    if (n < 2) throw new Error('track needs two points');
    if (x <= at(pts, 0).x) return 0;
    if (x >= at(pts, n - 1).x) return n - 2;
    let lo = 0;
    let hi = n - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (at(pts, mid).x <= x) lo = mid;
      else hi = mid;
    }
    return lo;
  }
}

// Derived geometry: frame origin at center of mass, 0.55 m above ground at rest. Axes stand vertical;
// a frictionless slide on an inclined axis carries no static load in this reduction.
const REST_FRAME_Y = 0.55;
const FRONT_HOME_LEN = 0.35;
const REAR_HOME_LEN = 0.45;

const WB = BIKE_INPUTS.wheelbaseM;
const RAD = BIKE_INPUTS.wheelRadiusM;
const TRAVEL = BIKE_INPUTS.travelM;
const WHEEL_MASS = BIKE_INPUTS.wheelMassKg;
const FRAME_MASS = BIKE_INPUTS.frameMassKg;
const MU = BIKE_INPUTS.frictionMu;
const WHEEL_INERTIA = BIKE_INPUTS.wheelInertiaKgM2;
const FRAME_INERTIA = BIKE_INPUTS.frameInertiaKgM2;

// Axis unit vectors, anchor to wheel, frame coordinates, pointing down.
const U_FRONT: readonly [number, number] = [0, -1];
const U_REAR: readonly [number, number] = [0, -1];
// Static wheel centers, frame coordinates, one radius above ground.
const AXLE_FRONT: readonly [number, number] = [WB / 2, RAD - REST_FRAME_Y];
const AXLE_REAR: readonly [number, number] = [-WB / 2, RAD - REST_FRAME_Y];
const HOME_LEN: readonly [number, number] = [FRONT_HOME_LEN, REAR_HOME_LEN];
// Anchors on frame; rest pose puts wheel centers on axle homes.
const ANCHOR_FRONT: readonly [number, number] = [
  AXLE_FRONT[0] - HOME_LEN[0] * U_FRONT[0],
  AXLE_FRONT[1] - HOME_LEN[0] * U_FRONT[1],
];
const ANCHOR_REAR: readonly [number, number] = [
  AXLE_REAR[0] - HOME_LEN[1] * U_REAR[0],
  AXLE_REAR[1] - HOME_LEN[1] * U_REAR[1],
];
const ANCHORS: readonly [readonly [number, number], readonly [number, number]] = [ANCHOR_FRONT, ANCHOR_REAR];
const AXES: readonly [readonly [number, number], readonly [number, number]] = [U_FRONT, U_REAR];
// Free length sets static sag at one third of travel.
export const FREE_LENGTHS: readonly [number, number] = [HOME_LEN[0] + TRAVEL / 3, HOME_LEN[1] + TRAVEL / 3];
export const HOME_LENGTHS: readonly [number, number] = [HOME_LEN[0], HOME_LEN[1]];

// Frame points: shape offsets from center of mass, frame coordinates, m. Rest clearance:
// engine 0.10, tail 0.27, front 0.13, helmet 1.40. Helmet sets crash.
export const POINT_ENGINE = 0;
export const POINT_TAIL = 1;
export const POINT_FRONT = 2;
export const POINT_HEAD = 3;
export const FRAME_POINTS: readonly (readonly [number, number])[] = [
  [0.0, -0.45],
  [-0.5, -0.28],
  [0.45, -0.42],
  [0.1, 0.85],
];

// Derived contact numbers. Contact removes all speed into ground; damper owns rebound.
const SLOP = 0.002;
// Derived: Baumgarte rate clearing shallow overlap at velocity level.
const BIAS_RATE = 0.2;
// Derived: deeper overlaps count as tunneling and take a direct position push.
const DEEP_PEN = 0.02;
// Derived: watch band ahead of tyre; caps overlap at speed.
const CONTACT_BAND = 0.05;
const VELOCITY_ITERATIONS = 16;
// Derived: projection passes per step; early exit when deep overlaps cease.
const POSITION_ITERATIONS = 12;
// Derived: rolling torque regularisation width, rad/s; tanh holds torque finite near zero spin.
const ROLL_EPS = 0.05;
// physics.yaml Throttle ramp: engine torque moves from zero to full over this time, s.
const RAMP_S = 0.2;
// Derived: spin floor for the power cap, rad/s; it keeps the cap finite at rest.
const ENGINE_SPIN_EPS = 0.01;
// Derived: slow zero crossings count as resting spin, rad/s.
const SPIN_REST = 0.3;
// Derived: substep advance cap, m; under half the watch band.
const MAX_ADVANCE_M = 0.02;
// Derived: substep ceiling per step.
const MAX_SUBSTEPS = 12;
// Derived: spin arm of the speed estimate, m.
const SPEED_ARM_M = 1.2;

type Vec7 = [number, number, number, number, number, number, number];

function at<T>(a: readonly T[], i: number): T {
  const v = a[i];
  if (v === undefined) throw new RangeError(`index ${i} out of range`);
  return v;
}

function numAt(a: readonly number[], i: number): number {
  return at(a, i);
}

function rowAt(a: readonly (readonly number[])[], i: number): readonly number[] {
  const v = a[i];
  if (v === undefined) throw new RangeError(`row ${i} out of range`);
  return v;
}

function rot(v: readonly [number, number], angle: number): [number, number] {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return [v[0] * c - v[1] * s, v[0] * s + v[1] * c];
}

function dot7(a: readonly number[], b: readonly number[]): number {
  let sum = 0;
  for (let i = 0; i < 7; i++) sum += numAt(a, i) * numAt(b, i);
  return sum;
}

// Invert a symmetric positive definite matrix by Gauss elimination with partial pivoting.
function invertLinear(m: readonly (readonly number[])[]): number[][] {
  const n = m.length;
  const a: number[][] = m.map((row, i) => [...row, ...Array.from({ length: n }, (_, j) => (i === j ? 1 : 0))]);
  for (let col = 0; col < n; col++) {
    let piv = col;
    for (let row = col + 1; row < n; row++) {
      if (Math.abs(numAt(at(a, row), col)) > Math.abs(numAt(at(a, piv), col))) piv = row;
    }
    if (piv !== col) {
      const rowCol = at(a, col);
      const rowPiv = at(a, piv);
      a[col] = rowPiv;
      a[piv] = rowCol;
    }
    const pivotRow = at(a, col);
    const pv = numAt(pivotRow, col);
    for (let k = col; k < 2 * n; k++) pivotRow[k] = numAt(pivotRow, k) / pv;
    for (let row = 0; row < n; row++) {
      if (row === col) continue;
      const target = at(a, row);
      const f = numAt(target, col);
      if (f === 0) continue;
      for (let k = col; k < 2 * n; k++) target[k] = numAt(target, k) - f * numAt(pivotRow, k);
    }
  }
  return a.map((row) => row.slice(n));
}

function matVec(m: readonly (readonly number[])[], v: readonly number[]): number[] {
  const out: number[] = new Array<number>(v.length).fill(0);
  for (let i = 0; i < m.length; i++) {
    const row = rowAt(m, i);
    let sum = 0;
    for (let k = 0; k < v.length; k++) sum += numAt(row, k) * numAt(v, k);
    out[i] = sum;
  }
  return out;
}

// Desired separation speed at one contact. Shallow overlap leaves at bias rate; a gap inside
// the band closes no faster than this step; deep overlap halts here, the projection ejects it.
function overlapTarget(pen: number, stepS: number): number {
  if (pen >= DEEP_PEN) return 0;
  if (pen >= 0) return (BIAS_RATE * Math.max(0, pen - SLOP)) / stepS;
  return pen / stepS;
}

interface Contact {
  // Wheel index 0 or 1, or -1 when the contact sits on a frame point.
  wheel: 0 | 1 | -1;
  // Frame point index, valid only when wheel is -1.
  point: number;
  nx: number;
  ny: number;
  pen: number;
}

// One trials bike: rigid frame with rider, two wheels on springs and dampers sliding on axes.
// Coordinates: frameX, frameY, frameAngle, frontLen, rearLen, frontSpin, rearSpin.
export class Bike {
  readonly inputs: BikeInputs;

  frameX = 0;
  frameY = 0;
  frameAngle = 0;
  frameVX = 0;
  frameVY = 0;
  frameOmega = 0;
  // Spring length and length rate of each wheel, anchor to wheel center, m and m/s.
  wheelLen: [number, number] = [HOME_LEN[0], HOME_LEN[1]];
  wheelLenRate: [number, number] = [0, 0];
  // Spin angle and spin rate of each wheel, rad and rad/s. Positive spin rolls bike forward.
  wheelSpin: [number, number] = [0, 0];
  wheelSpinRate: [number, number] = [0, 0];
  // Contact flags of the last step.
  grounded: [boolean, boolean] = [false, false];

  constructor(inputs: BikeInputs) {
    this.inputs = inputs;
  }

  // Wheel center in world coordinates, m.
  wheelCenter(wheel: 0 | 1): { x: number; y: number } {
    const d = this.wheelOffset(wheel);
    return { x: this.frameX + d[0], y: this.frameY + d[1] };
  }

  // Vector from center of mass to wheel center, world coordinates.
  wheelOffset(wheel: 0 | 1): [number, number] {
    const anchor = ANCHORS[wheel];
    const axis = AXES[wheel];
    const local: [number, number] = [
      anchor[0] + this.wheelLen[wheel] * axis[0],
      anchor[1] + this.wheelLen[wheel] * axis[1],
    ];
    return rot(local, this.frameAngle);
  }

  // Wheel center velocity in world coordinates, m/s.
  wheelVelocity(wheel: 0 | 1): { x: number; y: number } {
    const rd = this.wheelOffset(wheel);
    const ru = rot(AXES[wheel], this.frameAngle);
    const rate = this.wheelLenRate[wheel];
    return {
      x: this.frameVX - this.frameOmega * rd[1] + rate * ru[0],
      y: this.frameVY + this.frameOmega * rd[0] + rate * ru[1],
    };
  }

  // World position of a frame point, m.
  framePoint(index: number): { x: number; y: number } {
    const off = rot(at(FRAME_POINTS, index), this.frameAngle);
    return { x: this.frameX + off[0], y: this.frameY + off[1] };
  }

  state(): Vec7 {
    return [
      this.frameX,
      this.frameY,
      this.frameAngle,
      this.wheelLen[0],
      this.wheelLen[1],
      this.wheelSpin[0],
      this.wheelSpin[1],
    ];
  }

  writeState(q: readonly number[]): void {
    this.frameX = q[0] ?? 0;
    this.frameY = q[1] ?? 0;
    this.frameAngle = q[2] ?? 0;
    this.wheelLen = [q[3] ?? 0, q[4] ?? 0];
    this.wheelSpin = [q[5] ?? 0, q[6] ?? 0];
  }

  rates(): Vec7 {
    return [
      this.frameVX,
      this.frameVY,
      this.frameOmega,
      this.wheelLenRate[0],
      this.wheelLenRate[1],
      this.wheelSpinRate[0],
      this.wheelSpinRate[1],
    ];
  }

  writeRates(qd: readonly number[]): void {
    this.frameVX = qd[0] ?? 0;
    this.frameVY = qd[1] ?? 0;
    this.frameOmega = qd[2] ?? 0;
    this.wheelLenRate = [qd[3] ?? 0, qd[4] ?? 0];
    this.wheelSpinRate = [qd[5] ?? 0, qd[6] ?? 0];
  }
}

// World holds track line and bike, starting with bike at rest on line. Inputs: league values, gravity.
export class World {
  readonly track: Track;
  readonly bike: Bike;
  // League values: power, torque, top speed, lean acceleration and lean spin limit.
  readonly league: League;
  // Gravity m/s2, 9.81 times gravity level.
  readonly gravity: number;
  readonly stepS = FIXED_STEP_S;
  // Throttle ramp position, 0 to 1. It moves toward the gas target at the ramp rate each step.
  throttleRamp = 0;
  // Crash state: the head point contact sets it, and no control acts after it.
  crashed = false;
  crashCause: 'head' | null = null;

  constructor(track: Track, league: League = LEAGUES.cc175, gravityLevel = 1, bikeInputs: BikeInputs = BIKE_INPUTS) {
    this.track = track;
    this.league = league;
    this.bike = new Bike(bikeInputs);
    this.gravity = EARTH_GRAVITY_MS2 * gravityLevel;
    this.placeAtRest();
  }

  // Rest on line: wheels under axle homes, springs at home lengths, speeds zero.
  placeAtRest(frameX = 0): void {
    const bike = this.bike;
    const frontAxleX = frameX + AXLE_FRONT[0] + HOME_LEN[0] * U_FRONT[0];
    bike.frameX = frameX;
    bike.frameAngle = 0;
    bike.frameY = this.track.yAt(frontAxleX) + RAD - (ANCHOR_FRONT[1] + HOME_LEN[0] * U_FRONT[1]);
    bike.wheelLen = [HOME_LEN[0], HOME_LEN[1]];
    bike.wheelLenRate = [0, 0];
    bike.wheelSpin = [0, 0];
    bike.wheelSpinRate = [0, 0];
    bike.frameVX = 0;
    bike.frameVY = 0;
    bike.frameOmega = 0;
    bike.grounded = [false, false];
    this.throttleRamp = 0;
    this.crashed = false;
    this.crashCause = null;
  }

  // Advance one fixed step with the controls; substeps guard thin parts of the line.
  step(controls: Controls = NO_CONTROLS): void {
    const n = this.substepCount();
    const dt = this.stepS / n;
    for (let s = 0; s < n; s++) {
      this.subStep(dt, this.crashed ? NO_CONTROLS : controls);
    }
  }

  // Derived: substep count so no body advances past MAX_ADVANCE_M per substep.
  private substepCount(): number {
    const b = this.bike;
    let speed = Math.hypot(b.frameVX, b.frameVY);
    for (const wheel of [0, 1] as const) {
      const v = b.wheelVelocity(wheel);
      speed = Math.max(speed, Math.hypot(v.x, v.y));
    }
    speed += Math.abs(b.frameOmega) * SPEED_ARM_M;
    return Math.max(1, Math.min(MAX_SUBSTEPS, Math.ceil((speed * this.stepS) / MAX_ADVANCE_M)));
  }

  private subStep(dt: number, controls: Controls): void {
    // Throttle ramp: gas drives it to one, any other input drains it to zero.
    const target = controls.throttle === 1 ? 1 : 0;
    const rate = dt / RAMP_S;
    this.throttleRamp = this.throttleRamp + Math.max(-rate, Math.min(rate, target - this.throttleRamp));
    const bike = this.bike;
    const q = bike.state();
    const qd = bike.rates();
    const mass = this.massMatrix(q);
    const inv = invertLinear(mass);
    const forces = this.externalForces(q, qd, controls, mass);
    const accel = matVec(inv, forces);
    for (let i = 0; i < 7; i++) qd[i] = (qd[i] ?? 0) + (accel[i] ?? 0) * dt;

    const contacts = this.findContacts(q);
    for (const contact of contacts) {
      // Head counts as touching within slop of the line.
      if (contact.wheel === -1 && contact.point === POINT_HEAD && contact.pen > -SLOP) {
        this.crashed = true;
        this.crashCause = 'head';
      }
    }
    this.solveContactVelocities(inv, contacts, qd, q);

    for (let i = 0; i < 7; i++) q[i] = (q[i] ?? 0) + (qd[i] ?? 0) * dt;
    this.projectPositions(q);
    this.clampSuspension(q, qd);
    bike.writeState(q);

    bike.grounded = [false, false];
    for (const contact of contacts) {
      if (contact.wheel !== -1 && contact.pen >= 0) bike.grounded[contact.wheel] = true;
    }

    const oldSpin: [number, number] = [qd[5] ?? 0, qd[6] ?? 0];
    bike.writeRates(qd);
    // Rest spin crossing zero slowly; Coulomb torque there jitters.
    for (const wheel of [0, 1] as const) {
      const next = bike.wheelSpinRate[wheel];
      if (oldSpin[wheel] * next < 0 && Math.abs(oldSpin[wheel]) < SPIN_REST) {
        bike.wheelSpinRate[wheel] = 0;
      }
    }
  }

  // Mass matrix: frame plus rider, two wheels on axes.
  private massMatrix(q: readonly number[]): number[][] {
    const m: number[][] = Array.from({ length: 7 }, () => new Array<number>(7).fill(0));
    at(m, 0)[0] = FRAME_MASS;
    at(m, 1)[1] = FRAME_MASS;
    at(m, 2)[2] = FRAME_INERTIA;
    at(m, 5)[5] = WHEEL_INERTIA;
    at(m, 6)[6] = WHEEL_INERTIA;
    for (const wheel of [0, 1] as const) {
      const anchor = ANCHORS[wheel];
      const len = numAt(q, 3 + wheel);
      const rd = rot([anchor[0] + len * AXES[wheel][0], anchor[1] + len * AXES[wheel][1]], numAt(q, 2));
      const ru = rot(AXES[wheel], numAt(q, 2));
      // Jacobian columns of wheel velocity: translate, rotate, slide.
      const cols: readonly [
        readonly [number, number],
        readonly [number, number],
        readonly [number, number],
        readonly [number, number],
      ] = [[1, 0], [0, 1], [-rd[1], rd[0]], ru];
      const colIndex = [0, 1, 2, 3 + wheel];
      for (let a = 0; a < 4; a++) {
        for (let b = 0; b < 4; b++) {
          const ia = numAt(colIndex, a);
          const ib = numAt(colIndex, b);
          const ca = at(cols, a);
          const cb = at(cols, b);
          const cell = at(m, ia);
          cell[ib] = (cell[ib] ?? 0) + WHEEL_MASS * (ca[0] * cb[0] + ca[1] * cb[1]);
        }
      }
    }
    return m;
  }

  // Generalised forces: gravity, spring and damper on stroke coordinate, rolling torques,
  // engine, brake, lean. Each wheel torque acts on frame with equal reaction.
  private externalForces(
    q: readonly number[],
    qd: readonly number[],
    controls: Controls,
    mass: readonly (readonly number[])[],
  ): number[] {
    const g = this.gravity;
    const f: number[] = new Array<number>(7).fill(0);
    f[1] = -FRAME_MASS * g;
    for (const wheel of [0, 1] as const) {
      const anchor = ANCHORS[wheel];
      const len = numAt(q, 3 + wheel);
      const rd = rot([anchor[0] + len * AXES[wheel][0], anchor[1] + len * AXES[wheel][1]], numAt(q, 2));
      const ru = rot(AXES[wheel], numAt(q, 2));
      f[1] = (f[1] ?? 0) - WHEEL_MASS * g;
      f[2] = (f[2] ?? 0) + rd[0] * -WHEEL_MASS * g;
      f[3 + wheel] = (f[3 + wheel] ?? 0) - WHEEL_MASS * g * ru[1];
      // Spring and damper live on the stroke coordinate; mass matrix carries reaction to frame.
      const k = this.bike.inputs.springRateNPerM[wheel];
      const c = this.bike.inputs.damperNsPerM[wheel];
      const s = k * (FREE_LENGTHS[wheel] - numAt(q, 3 + wheel)) - c * numAt(qd, 3 + wheel);
      f[3 + wheel] = (f[3 + wheel] ?? 0) + s;
      const tau = -this.bike.inputs.rollingTorqueNm * Math.tanh(numAt(qd, 5 + wheel) / ROLL_EPS);
      f[5 + wheel] = (f[5 + wheel] ?? 0) + tau;
      if (controls.throttle === -1) {
        // Brake pushes each wheel spin toward zero; grip at the contact caps the stop.
        const brake = this.brakeTorque(numAt(qd, 5 + wheel));
        f[5 + wheel] = (f[5 + wheel] ?? 0) + brake;
        f[2] = (f[2] ?? 0) + brake;
      }
    }
    // Engine: one gear on the rear wheel, ramped, capped by power, cut above the top spin.
    if (this.throttleRamp > 0 && numAt(qd, 6) < this.league.topSpeedMs / RAD) {
      const cap = this.league.peakPowerW / Math.max(Math.abs(numAt(qd, 6)), ENGINE_SPIN_EPS);
      const drive = Math.min(this.league.wheelTorqueNm, cap) * this.throttleRamp;
      f[6] = (f[6] ?? 0) + drive;
      // Wheel convention turns forward while frame convention turns nose up; reaction on
      // frame therefore carries same sign as wheel torque.
      f[2] = (f[2] ?? 0) + drive;
    }
    // Lean: arcade torque on the frame. It fades linearly to zero at the lean spin limit.
    if (controls.lean !== 0) {
      const dir = -controls.lean;
      const spin = numAt(qd, 2);
      const fade = Math.max(0, Math.min(1, 1 - (dir * spin) / this.league.leanSpinLimitRadS));
      // Rotation column of mass matrix gives inertia whole bike turns with.
      const inertia = numAt(rowAt(mass, 2), 2);
      f[2] = (f[2] ?? 0) + dir * this.league.leanAccelRadS2 * inertia * fade;
    }
    return f;
  }

  // Brake torque opposes spin, tapering over one step near zero spin so no step flips
  // spin sign. Beyond taper, holds full derived brake value.
  private brakeTorque(spinRate: number): number {
    const full = this.bike.inputs.brakeTorqueNm;
    const taper = (Math.abs(spinRate) * WHEEL_INERTIA) / this.stepS;
    return -Math.sign(spinRate) * Math.min(full, taper);
  }

  // Wheel circle and frame point contacts near the body. pen > 0 overlaps; band joins too.
  // A circle meets end points at once, so it rolls corners.
  private findContacts(q: readonly number[]): Contact[] {
    const contacts: Contact[] = [];
    for (const wheel of [0, 1] as const) {
      const anchor = ANCHORS[wheel];
      const len = numAt(q, 3 + wheel);
      const rd = rot([anchor[0] + len * AXES[wheel][0], anchor[1] + len * AXES[wheel][1]], numAt(q, 2));
      const cx = numAt(q, 0) + rd[0];
      const cy = numAt(q, 1) + rd[1];
      const [segLo, segHi] = this.track.segmentRange(cx - RAD - 0.05, cx + RAD + 0.05);
      const pts = this.track.points;
      // The scan cap bounds work per wheel on very dense tracks.
      for (let i = segLo; i <= segHi && i < segLo + 64; i++) {
        const a = pts[i];
        const b = pts[i + 1];
        if (!a || !b) continue;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const len2 = dx * dx + dy * dy;
        if (len2 === 0) continue;
        const tRaw = ((cx - a.x) * dx + (cy - a.y) * dy) / len2;
        const t = Math.max(0, Math.min(1, tRaw));
        const qx = a.x + t * dx;
        const qy = a.y + t * dy;
        const len = Math.sqrt(len2);
        const ux = -dy / len;
        const uy = dx / len;
        const ex = cx - qx;
        const ey = cy - qy;
        const dist = Math.hypot(ex, ey);
        let nx: number;
        let ny: number;
        let pen: number;
        if (dist > 1e-9) {
          nx = ex / dist;
          ny = ey / dist;
          // Under-line test inside a segment only; at an end point separation stays radial.
          const inside = tRaw > 0 && tRaw < 1;
          const side = nx * ux + ny * uy;
          if (inside && side < 0) {
            // Center below line; push out along upward normal.
            nx = ux;
            ny = uy;
            pen = RAD - (ex * ux + ey * uy);
          } else {
            pen = RAD - dist;
          }
        } else {
          nx = ux;
          ny = uy;
          pen = RAD;
        }
        if (pen > -CONTACT_BAND) contacts.push({ wheel, point: -1, nx, ny, pen });
      }
    }
    for (let i = 0; i < FRAME_POINTS.length; i++) {
      const off = rot(at(FRAME_POINTS, i), numAt(q, 2));
      const px = numAt(q, 0) + off[0];
      const py = numAt(q, 1) + off[1];
      const seg = this.track.segmentAt(px);
      const pts = this.track.points;
      const a = at(pts, seg);
      const b = at(pts, seg + 1);
      const dx = b.x - a.x;
      if (dx <= 0) continue;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy);
      // Vertical depth below the line at the point x.
      const pen = a.y + ((px - a.x) / dx) * dy - py;
      if (pen > -CONTACT_BAND) contacts.push({ wheel: -1, point: i, nx: -dy / len, ny: dx / len, pen });
    }
    return contacts;
  }

  // Normal and friction impulses at contacts. Friction cap: mu times normal impulse.
  private solveContactVelocities(inv: number[][], contacts: Contact[], qd: number[], q: readonly number[]): void {
    const rows = contacts.map((contact) => this.contactRows(contact, q));
    const knInv = rows.map(([kn]) => matVec(inv, kn));
    const ktInv = rows.map(([, kt]) => matVec(inv, kt));
    const an = rows.map(([kn], ci) => dot7(kn, at(knInv, ci)));
    const anT = rows.map(([, kt], ci) => dot7(kt, at(ktInv, ci)));
    const pn = new Array<number>(contacts.length).fill(0);
    const pt = new Array<number>(contacts.length).fill(0);
    for (let iter = 0; iter < VELOCITY_ITERATIONS; iter++) {
      for (let ci = 0; ci < contacts.length; ci++) {
        const contact = at(contacts, ci);
        const [kn, kt] = at(rows, ci);
        const target = overlapTarget(contact.pen, this.stepS);
        const vn = dot7(kn, qd);
        let lambda = (target - vn) / (an[ci] ?? 0);
        if (lambda < 0) lambda = 0;
        pn[ci] = (pn[ci] ?? 0) + lambda;
        this.addImpulse(qd, inv, kn, lambda);
        // Grip acts on slip, surface speed against ground speed.
        const anTc = anT[ci] ?? 0;
        if (anTc === 0) continue;
        const slip = dot7(kt, qd);
        const cap = MU * (pn[ci] ?? 0);
        const wanted = -(slip / anTc);
        const old = pt[ci] ?? 0;
        const next = Math.max(-cap, Math.min(cap, old + wanted));
        const applied = next - old;
        pt[ci] = next;
        if (applied !== 0) this.addImpulse(qd, inv, kt, applied);
      }
      this.solveSuspensionLimits(inv, q, qd);
    }
  }

  // Travel stops as one sided velocity constraints; impulses carry frame load through mass matrix.
  private solveSuspensionLimits(inv: number[][], q: readonly number[], qd: number[]): void {
    for (const wheel of [0, 1] as const) {
      const slot = 3 + wheel;
      const low = FREE_LENGTHS[wheel] - TRAVEL;
      const high = FREE_LENGTHS[wheel];
      const aInv = numAt(rowAt(inv, slot), slot);
      if (aInv <= 1e-12) continue;
      const len = numAt(q, slot);
      const rate = numAt(qd, slot);
      if ((len <= low && rate < 0) || (len >= high && rate > 0)) {
        this.addBasisImpulse(qd, inv, slot, -rate / aInv);
      }
    }
  }

  // Rows of contact normal and tangent. A wheel row gains spin coupling; a frame point none.
  private contactRows(contact: Contact, q: readonly number[]): [number[], number[]] {
    const nx = contact.nx;
    const ny = contact.ny;
    const tx = ny;
    const ty = -nx;
    const kn: number[] = new Array<number>(7).fill(0);
    const kt: number[] = new Array<number>(7).fill(0);
    kn[0] = nx;
    kn[1] = ny;
    kt[0] = tx;
    kt[1] = ty;
    if (contact.wheel === -1) {
      const off = rot(at(FRAME_POINTS, contact.point), numAt(q, 2));
      kn[2] = nx * -off[1] + ny * off[0];
      kt[2] = tx * -off[1] + ty * off[0];
      return [kn, kt];
    }
    const wheel = contact.wheel;
    const anchor = ANCHORS[wheel];
    const len = numAt(q, 3 + wheel);
    const rd = rot([anchor[0] + len * AXES[wheel][0], anchor[1] + len * AXES[wheel][1]], numAt(q, 2));
    const ru = rot(AXES[wheel], numAt(q, 2));
    kn[2] = nx * -rd[1] + ny * rd[0];
    kn[3 + wheel] = nx * ru[0] + ny * ru[1];
    kt[2] = tx * -rd[1] + ty * rd[0] + RAD;
    kt[3 + wheel] = tx * ru[0] + ty * ru[1];
    kt[5 + wheel] = -RAD;
    return [kn, kt];
  }

  private addImpulse(qd: number[], inv: number[][], row: readonly number[], lambda: number): void {
    if (lambda === 0) return;
    const scaled = row.map((value) => value * lambda);
    const delta = matVec(inv, scaled);
    for (let i = 0; i < 7; i++) qd[i] = (qd[i] ?? 0) + (delta[i] ?? 0);
  }

  // Impulse along the stroke basis; delta reads one inverse column.
  private addBasisImpulse(qd: number[], inv: number[][], slot: number, lambda: number): void {
    if (lambda === 0) return;
    for (let i = 0; i < 7; i++) qd[i] = (qd[i] ?? 0) + lambda * numAt(rowAt(inv, i), slot);
  }

  // Deep overlaps mean tunneling; direct push recovers them. Velocity solver owns shallow overlap.
  private projectPositions(q: number[]): void {
    for (let iter = 0; iter < POSITION_ITERATIONS; iter++) {
      const contacts = this.findContacts(q).filter((contact) => contact.pen > DEEP_PEN);
      if (contacts.length === 0) break;
      const inv = invertLinear(this.massMatrix(q));
      for (const contact of contacts) {
        const [kn] = this.contactRows(contact, q);
        const knInv = matVec(inv, kn);
        const an = dot7(kn, knInv);
        if (an <= 0) continue;
        const lambda = (contact.pen - SLOP) / an;
        if (lambda <= 0) continue;
        const delta = matVec(
          inv,
          kn.map((value) => value * lambda),
        );
        for (let i = 0; i < 7; i++) q[i] = (q[i] ?? 0) + (delta[i] ?? 0);
      }
    }
  }

  // Hard ceiling on stroke position and inward rate, safety net after projection.
  private clampSuspension(q: number[], qd: number[]): void {
    for (const wheel of [0, 1] as const) {
      const low = FREE_LENGTHS[wheel] - TRAVEL;
      const high = FREE_LENGTHS[wheel];
      const len = q[3 + wheel] ?? 0;
      if (len < low) {
        q[3 + wheel] = low;
        if ((qd[3 + wheel] ?? 0) < 0) qd[3 + wheel] = 0;
      } else if (len > high) {
        q[3 + wheel] = high;
        if ((qd[3 + wheel] ?? 0) > 0) qd[3 + wheel] = 0;
      }
    }
  }
}
