// Physics layer of physics.yaml: one rigid frame, two wheels on springs and dampers, one fixed step.
// Units are metres, seconds, kilograms and radians. y points up. Positive angle turns counterclockwise.
import {
  BIKE_SPEC,
  type BikeSpec,
  type DerivedInputs,
  deriveInputs,
  GRAVITY_MS2,
  LEAGUES,
  type LeagueName,
  type LeagueValues,
} from './bike-inputs.ts';

export const STEP_SECONDS = 1 / 240;
const THROTTLE_RAMP_SECONDS = 0.2;

export interface TrackPoint {
  x: number;
  y: number;
}

export type AxisValue = -1 | 0 | 1;

export interface Controls {
  throttle: AxisValue;
  lean: AxisValue;
}

export interface WheelView {
  x: number;
  y: number;
  spinAngle: number;
  spinRate: number;
  onGround: boolean;
}

export interface BikeView {
  frame: { x: number; y: number; angle: number; vx: number; vy: number; omega: number };
  rear: WheelView;
  front: WheelView;
}

export interface WorldOptions {
  line: readonly TrackPoint[];
  league: LeagueName;
  gravityLevel?: number;
  dropHeightM?: number;
  startSpeedMs?: number;
}

export interface World {
  readonly stepSeconds: number;
  readonly league: LeagueValues;
  step(controls: Controls): void;
  getBike(): BikeView;
}

interface WheelState {
  side: -1 | 1;
  x: number;
  y: number;
  vx: number;
  vy: number;
  spinAngle: number;
  spinRate: number;
  onGround: boolean;
  normalLoadN: number;
}

const SPIN_REST_EPSILON = 0.02;

function validateLine(line: readonly TrackPoint[]): void {
  if (line.length < 2) throw new Error('track line needs at least two points');
  for (let i = 0; i < line.length; i++) {
    const point = line[i];
    if (!point) throw new Error('track line holds a missing point');
    if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) throw new Error('track line holds a non-finite point');
    const prev = i > 0 ? line[i - 1] : undefined;
    if (prev && !(point.x > prev.x)) throw new Error('track line x must increase strictly');
  }
}

function groundYAt(line: readonly TrackPoint[], x: number): number {
  let lo = 0;
  let hi = line.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    const point = line[mid];
    if (!point) break;
    if (point.x < x) lo = mid + 1;
    else hi = mid;
  }
  const left = line[Math.max(0, lo - 1)];
  const right = line[lo];
  if (!left || !right) throw new Error('track line does not cover the start point');
  if (x < left.x || x > right.x) throw new Error('track line does not cover the start point');
  if (right.x === left.x) return left.y;
  const t = (x - left.x) / (right.x - left.x);
  return left.y + t * (right.y - left.y);
}

interface Contact {
  nx: number;
  ny: number;
  depth: number;
}

function findContact(line: readonly TrackPoint[], cx: number, cy: number, radius: number): Contact | null {
  let best: Contact | null = null;
  let lo = 0;
  let hi = line.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    const point = line[mid];
    if (!point) break;
    if (point.x < cx - radius) lo = mid + 1;
    else hi = mid;
  }
  for (let i = Math.max(0, lo - 1); i + 1 < line.length; i++) {
    const p1 = line[i];
    const p2 = line[i + 1];
    if (!p1 || !p2) break;
    if (p1.x > cx + radius) break;
    const dx = p2.x - p1.x;
    const dy = p2.y - p1.y;
    const lenSq = dx * dx + dy * dy;
    let t = 0;
    if (lenSq > 0) t = ((cx - p1.x) * dx + (cy - p1.y) * dy) / lenSq;
    t = Math.min(1, Math.max(0, t));
    const qx = p1.x + t * dx;
    const qy = p1.y + t * dy;
    const ox = cx - qx;
    const oy = cy - qy;
    const dist = Math.hypot(ox, oy);
    if (dist >= radius) continue;
    let nx: number;
    let ny: number;
    if (dist > 1e-9) {
      nx = ox / dist;
      ny = oy / dist;
    } else {
      const inv = 1 / Math.sqrt(lenSq || 1);
      nx = -dy * inv;
      ny = dx * inv;
      if (ny < 0) {
        nx = -nx;
        ny = -ny;
      }
    }
    const depth = radius - dist;
    if (!best || depth > best.depth) best = { nx, ny, depth };
  }
  return best;
}

export function createWorld(options: WorldOptions): World {
  const spec: BikeSpec = BIKE_SPEC;
  const derived: DerivedInputs = deriveInputs(spec);
  if (!(options.league in LEAGUES)) throw new Error('unknown league name');
  const league: LeagueValues = LEAGUES[options.league];
  const line = [...options.line];
  validateLine(line);

  const gravity = GRAVITY_MS2 * (options.gravityLevel ?? 1);
  const radius = spec.wheelRadiusM;
  const halfBase = spec.wheelbaseM / 2;
  const travel = spec.suspensionTravelM;
  const restLen = travel * (1 - spec.staticSagFraction);
  const wheelMass = derived.wheelMassKg;
  const wheelInertia = derived.wheelInertiaKgM2;
  const springRate = derived.springRateNm;
  const damper = derived.damperNsPerM;
  const rrCoef = derived.rollingResistCoef;
  // One gear cuts engine above league top spin.
  const topSpin = league.topSpeedKmh / 3.6 / radius;
  // Brake torque matches the static grip limit; more torque only locks the wheel.
  const brakeTorqueNm = spec.tyreFriction * derived.supportedMassKg * gravity * radius;
  // Lean torque scales a whole-bike inertia: frame rod plus two wheels at rest offsets.
  const leanInertia = derived.frameInertiaKgM2 + 2 * derived.wheelMassKg * (halfBase * halfBase + restLen * restLen);
  // Throttle ramp state, held between steps.
  let engineRamp = 0;

  const drop = options.dropHeightM ?? 0;
  const speed = options.startSpeedMs ?? 0;
  const groundY = groundYAt(line, 0);

  const frame = {
    x: 0,
    y: groundY + radius + restLen + drop,
    angle: 0,
    vx: speed,
    vy: 0,
    omega: 0,
    mass: derived.frameMassKg,
    inertia: derived.frameInertiaKgM2,
  };

  function makeWheel(side: -1 | 1): WheelState {
    return {
      side,
      x: side * halfBase,
      y: groundY + radius + drop,
      vx: speed,
      vy: 0,
      spinAngle: 0,
      spinRate: speed / radius,
      onGround: false,
      normalLoadN: 0,
    };
  }

  const rear = makeWheel(-1);
  const front = makeWheel(1);
  const wheels = [rear, front];

  function step(controls: Controls): void {
    const dt = STEP_SECONDS;
    // Sum forces and torques, then update velocities, then positions. Semi-implicit Euler.
    let fx = 0;
    let fy = -frame.mass * gravity;
    let torque = 0;
    const cos = Math.cos(frame.angle);
    const sin = Math.sin(frame.angle);

    // Ramp moves toward the gas target at a fixed rate, up and down.
    const rampTarget = controls.throttle === 1 ? 1 : 0;
    const rampStep = dt / THROTTLE_RAMP_SECONDS;
    if (engineRamp < rampTarget) engineRamp = Math.min(rampTarget, engineRamp + rampStep);
    else engineRamp = Math.max(rampTarget, engineRamp - rampStep);

    // Engine torque: wheel torque capped by power, scaled by the ramp, none above the top spin.
    let engineTorque = 0;
    if (engineRamp > 0 && rear.spinRate < topSpin) {
      const spin = Math.abs(rear.spinRate);
      const powerCap = spin > 0 ? (league.peakPowerKw * 1000) / spin : Number.POSITIVE_INFINITY;
      engineTorque = Math.min(league.wheelTorqueNm, powerCap) * engineRamp;
    }
    // Engine reaction acts on frame and lifts nose.
    torque += engineTorque;

    for (const w of wheels) {
      const rx = w.side * halfBase * cos;
      const ry = w.side * halfBase * sin;
      const anchorX = frame.x + rx;
      const anchorY = frame.y + ry;
      // Fork and swingarm axes hang straight down in the frame plane.
      const ux = sin;
      const uy = -cos;
      const avx = frame.vx - frame.omega * ry;
      const avy = frame.vy + frame.omega * rx;
      const len = (w.x - anchorX) * ux + (w.y - anchorY) * uy;
      const relVel = (w.vx - avx) * ux + (w.vy - avy) * uy;
      const springForce = len < travel ? springRate * (travel - len) : 0;
      const force = springForce - damper * relVel;
      w.vx += ((force * ux) / wheelMass) * dt;
      w.vy += ((force * uy - wheelMass * gravity) / wheelMass) * dt;
      let spinTorque = -rrCoef * w.normalLoadN * radius * Math.sign(w.spinRate);
      if (w === rear) spinTorque += engineTorque;
      if (controls.throttle === -1 && w.spinRate !== 0) {
        // Brake pushes spin toward zero, leaving room for rolling resistance, so neither crosses it in one step.
        // Grip, not brake, holds a locked wheel.
        const stopRoom = (Math.abs(w.spinRate) * wheelInertia) / dt - rrCoef * w.normalLoadN * radius;
        const brakeTorque = Math.max(0, Math.min(brakeTorqueNm, stopRoom));
        spinTorque -= Math.sign(w.spinRate) * brakeTorque;
        // Brake reaction acts on frame and drops nose.
        torque -= Math.sign(w.spinRate) * brakeTorque;
      }
      let nextSpin = w.spinRate + (spinTorque / wheelInertia) * dt;
      // Rolling resistance never flips a near-still wheel. A wheel at exact rest starts free.
      if (w.spinRate !== 0 && Math.abs(w.spinRate) < SPIN_REST_EPSILON && Math.sign(nextSpin) !== Math.sign(w.spinRate))
        nextSpin = 0;
      w.spinRate = nextSpin;
      fx -= force * ux;
      fy -= force * uy;
      torque += rx * (-force * uy) - ry * (-force * ux);
    }
    // Arcade lean torque on the frame, falling linearly to zero at the lean spin limit.
    if (controls.lean !== 0) {
      const dir = -controls.lean;
      const spinRatio = (dir > 0 ? frame.omega : -frame.omega) / league.leanSpinLimitRadS;
      // Fade stays within one accel: spin against the lean direction takes full torque.
      const fade = Math.min(1, Math.max(0, 1 - spinRatio));
      torque += dir * league.leanAccelRadS2 * fade * leanInertia;
    }

    frame.vx += (fx / frame.mass) * dt;
    frame.vy += (fy / frame.mass) * dt;
    frame.omega += (torque / frame.inertia) * dt;

    frame.x += frame.vx * dt;
    frame.y += frame.vy * dt;
    frame.angle += frame.omega * dt;
    for (const w of wheels) {
      w.x += w.vx * dt;
      w.y += w.vy * dt;
      w.spinAngle += w.spinRate * dt;
    }

    const cosNow = Math.cos(frame.angle);
    const sinNow = Math.sin(frame.angle);
    const invMassSum = 1 / wheelMass + 1 / frame.mass;
    for (const w of wheels) {
      const rx = w.side * halfBase * cosNow;
      const ry = w.side * halfBase * sinNow;
      const anchorX = frame.x + rx;
      const anchorY = frame.y + ry;
      const ux = sinNow;
      const uy = -cosNow;

      const contact = findContact(line, w.x, w.y, radius);
      if (!contact) {
        w.onGround = false;
        w.normalLoadN = 0;
      } else {
        w.onGround = true;
        const normalVel = w.vx * contact.nx + w.vy * contact.ny;
        let normalImpulse = 0;
        if (normalVel < 0) {
          normalImpulse = -normalVel * wheelMass;
          w.vx += (normalImpulse / wheelMass) * contact.nx;
          w.vy += (normalImpulse / wheelMass) * contact.ny;
        }
        w.normalLoadN = normalImpulse / dt;
        w.x += contact.nx * contact.depth;
        w.y += contact.ny * contact.depth;
        // Grip acts on slip, under friction limit.
        const tx = contact.ny;
        const ty = -contact.nx;
        const slip = w.vx * tx + w.vy * ty - w.spinRate * radius;
        const tangentMass = 1 / (1 / wheelMass + (radius * radius) / wheelInertia);
        let tangentImpulse = -slip * tangentMass;
        const gripLimit = spec.tyreFriction * normalImpulse;
        if (tangentImpulse > gripLimit) tangentImpulse = gripLimit;
        if (tangentImpulse < -gripLimit) tangentImpulse = -gripLimit;
        w.vx += (tangentImpulse / wheelMass) * tx;
        w.vy += (tangentImpulse / wheelMass) * ty;
        w.spinRate += (-tangentImpulse * radius) / wheelInertia;
      }

      // Rail holds wheel on axis; reaction moves and turns frame.
      const perpX = -uy;
      const perpY = ux;
      const avx = frame.vx - frame.omega * ry;
      const avy = frame.vy + frame.omega * rx;
      const perpVel = (w.vx - avx) * perpX + (w.vy - avy) * perpY;
      const qPerp = rx * perpY - ry * perpX;
      const kPerp = 1 / (invMassSum + (qPerp * qPerp) / frame.inertia);
      const perpImpulse = -perpVel * kPerp;
      w.vx += (perpImpulse / wheelMass) * perpX;
      w.vy += (perpImpulse / wheelMass) * perpY;
      frame.vx -= perpImpulse / frame.mass;
      frame.vy -= perpImpulse / frame.mass;
      frame.omega -= (perpImpulse * qPerp) / frame.inertia;

      // Travel stops hold wheel inside suspension travel.
      const stopAx = frame.vx - frame.omega * ry;
      const stopAy = frame.vy + frame.omega * rx;
      let len = (w.x - anchorX) * ux + (w.y - anchorY) * uy;
      const relVel = (w.vx - stopAx) * ux + (w.vy - stopAy) * uy;
      const pastMax = len >= travel && relVel > 0;
      const pastMin = len <= 0 && relVel < 0;
      if (pastMax || pastMin) {
        const qAx = rx * uy - ry * ux;
        const kAx = 1 / (invMassSum + (qAx * qAx) / frame.inertia);
        const stopImpulse = -relVel * kAx;
        w.vx += (stopImpulse / wheelMass) * ux;
        w.vy += (stopImpulse / wheelMass) * uy;
        frame.vx -= stopImpulse / frame.mass;
        frame.vy -= stopImpulse / frame.mass;
        frame.omega -= (stopImpulse * qAx) / frame.inertia;
      }
      len = Math.min(travel, Math.max(0, len));
      w.x = anchorX + len * ux;
      w.y = anchorY + len * uy;
    }
  }

  function wheelView(w: WheelState): WheelView {
    return { x: w.x, y: w.y, spinAngle: w.spinAngle, spinRate: w.spinRate, onGround: w.onGround };
  }

  function getBike(): BikeView {
    return {
      frame: { x: frame.x, y: frame.y, angle: frame.angle, vx: frame.vx, vy: frame.vy, omega: frame.omega },
      rear: wheelView(rear),
      front: wheelView(front),
    };
  }

  return { stepSeconds: STEP_SECONDS, league, step, getBike };
}
