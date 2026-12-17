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
// Controls after a crash. Frozen, so one object serves every gated call.
const NO_CONTROLS: Controls = Object.freeze({ throttle: 0, lean: 0 });
// Substeps keep body motion under one centimetre, so no body crosses a thin part.
const SUBSTEP_MOVE_LIMIT_M = 0.01;
const SUBSTEP_MAX = 64;
// Farthest body part from frame centre, for spin share of reach.
const BODY_REACH_M = 1.2;
// Frame point acts as small circle: wheel test at small radius.
export const FRAME_POINT_RADIUS_M = 0.02;

export interface TrackPoint {
  x: number;
  y: number;
}

export type AxisValue = -1 | 0 | 1;

// Only one cause ends a ride by contact.
export type CrashCause = 'head';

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

export interface PointView {
  x: number;
  y: number;
  // True while the point overlaps the track, as at a wheel.
  touching: boolean;
}

export interface BikeView {
  frame: { x: number; y: number; angle: number; vx: number; vy: number; omega: number };
  rear: WheelView;
  front: WheelView;
  points: readonly PointView[];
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
  getCrashCause(): CrashCause | null;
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
  qx: number;
  qy: number;
}

// Every segment and end point overlapping one circle, so corners and spikes
// push body out from all sides. Two segments sharing one end point count once.
function collectContacts(line: readonly TrackPoint[], cx: number, cy: number, radius: number): Contact[] {
  const contacts: Contact[] = [];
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
    let depth: number;
    if (dist > 1e-9) {
      nx = ox / dist;
      ny = oy / dist;
      depth = radius - dist;
      // An inner projection across the line would flip the radial normal into
      // the solid side. Push back to the open side, out by the radius.
      if (t > 0 && t < 1) {
        const invLen = 1 / Math.sqrt(lenSq);
        const side = (ox * -dy + oy * dx) * invLen;
        if (side < 0) {
          nx = -dy * invLen;
          ny = dx * invLen;
          depth = radius - side;
        }
      }
    } else {
      const inv = 1 / Math.sqrt(lenSq || 1);
      nx = -dy * inv;
      ny = dx * inv;
      if (ny < 0) {
        nx = -nx;
        ny = -ny;
      }
      depth = radius;
    }
    // Two segments that meet at one end point clamp to that point. Count it once.
    const seen = contacts.some((c) => Math.abs(c.qx - qx) < 1e-9 && Math.abs(c.qy - qy) < 1e-9);
    if (seen) continue;
    contacts.push({ nx, ny, depth, qx, qy });
  }
  return contacts;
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
  const framePoints = derived.framePoints;
  // A head contact sets this once. The world steps on after it.
  let crashCause: CrashCause | null = null;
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
  // Touching state of each frame point, from the latest substep.
  const pointTouching = framePoints.map(() => false);

  function step(given: Controls): void {
    // Split step into substeps short enough that no body crosses a thin part.
    const linear = Math.max(
      Math.hypot(frame.vx, frame.vy),
      Math.hypot(rear.vx, rear.vy),
      Math.hypot(front.vx, front.vy),
    );
    // Linear travel plus spin sweep of farthest point, per step.
    const reach = (linear + Math.abs(frame.omega) * BODY_REACH_M) * STEP_SECONDS;
    const count = Math.min(SUBSTEP_MAX, Math.max(1, Math.ceil(reach / SUBSTEP_MOVE_LIMIT_M)));
    const dt = STEP_SECONDS / count;
    // Head touch gates controls from its substep onward.
    for (let i = 0; i < count; i++) subStep(dt, crashCause === null ? given : NO_CONTROLS);
  }

  function subStep(dt: number, controls: Controls): void {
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
      // Two passes settle a wheel that touches several segments at once.
      // The load sums over passes, so a resting wheel keeps its share.
      let grounded = false;
      let normalImpulse = 0;
      let tx = 0;
      let ty = 0;
      for (let pass = 0; pass < 2; pass++) {
        const contacts = collectContacts(line, w.x, w.y, radius);
        if (!contacts.length) break;
        grounded = true;
        for (const c of contacts) {
          const normalVel = w.vx * c.nx + w.vy * c.ny;
          if (normalVel < 0) {
            const impulse = -normalVel * wheelMass;
            w.vx += (impulse / wheelMass) * c.nx;
            w.vy += (impulse / wheelMass) * c.ny;
            normalImpulse += impulse;
          }
          w.x += c.nx * c.depth;
          w.y += c.ny * c.depth;
        }
        const first = contacts[0];
        if (first) {
          tx = first.ny;
          ty = -first.nx;
        }
      }
      w.onGround = grounded;
      w.normalLoadN = grounded ? normalImpulse / dt : 0;
      if (grounded) {
        // Grip acts on slip, under friction limit of normal impulse. Substep takes
        // its share of matching impulse, so grip per step holds at any count.
        const slip = w.vx * tx + w.vy * ty - w.spinRate * radius;
        const tangentMass = 1 / (1 / wheelMass + (radius * radius) / wheelInertia);
        let tangentImpulse = -slip * tangentMass * (dt / STEP_SECONDS);
        const gripLimit = spec.tyreFriction * normalImpulse;
        if (tangentImpulse > gripLimit) tangentImpulse = gripLimit;
        if (tangentImpulse < -gripLimit) tangentImpulse = -gripLimit;
        w.vx += (tangentImpulse / wheelMass) * tx;
        w.vy += (tangentImpulse / wheelMass) * ty;
        w.spinRate += (-tangentImpulse * radius) / wheelInertia;
      }
    }

    // Frame points collide like wheels, with no spin. Touch turns and slows frame;
    // only head touch ends ride.
    const cosP = Math.cos(frame.angle);
    const sinP = Math.sin(frame.angle);
    for (let pi = 0; pi < framePoints.length; pi++) {
      const fp = framePoints[pi];
      if (!fp) continue;
      const rx = fp.x * cosP - fp.y * sinP;
      const ry = fp.x * sinP + fp.y * cosP;
      let touched = false;
      let impulseSum = 0;
      let lastNx = 0;
      let lastNy = 0;
      for (let pass = 0; pass < 2; pass++) {
        const contacts = collectContacts(line, frame.x + rx, frame.y + ry, FRAME_POINT_RADIUS_M);
        if (!contacts.length) break;
        touched = true;
        for (const c of contacts) {
          const pointVx = frame.vx - frame.omega * ry;
          const pointVy = frame.vy + frame.omega * rx;
          const normalVel = pointVx * c.nx + pointVy * c.ny;
          if (normalVel < 0) {
            const cross = rx * c.ny - ry * c.nx;
            const kNorm = 1 / (1 / frame.mass + (cross * cross) / frame.inertia);
            const impulse = -normalVel * kNorm;
            frame.vx += (impulse / frame.mass) * c.nx;
            frame.vy += (impulse / frame.mass) * c.ny;
            frame.omega += (impulse * cross) / frame.inertia;
            impulseSum += impulse;
          }
          frame.x += c.nx * c.depth;
          frame.y += c.ny * c.depth;
          lastNx = c.nx;
          lastNy = c.ny;
        }
      }
      pointTouching[pi] = touched;
      if (!touched) continue;
      if (fp.role === 'head') crashCause = 'head';
      // Point friction slows and turns frame.
      const pointVx = frame.vx - frame.omega * ry;
      const pointVy = frame.vy + frame.omega * rx;
      const tx = lastNy;
      const ty = -lastNx;
      const slip = pointVx * tx + pointVy * ty;
      const crossT = rx * ty - ry * tx;
      const kTan = 1 / (1 / frame.mass + (crossT * crossT) / frame.inertia);
      // As at wheels, substep takes share of matching impulse.
      let tangentImpulse = -slip * kTan * (dt / STEP_SECONDS);
      const gripLimit = spec.tyreFriction * impulseSum;
      if (tangentImpulse > gripLimit) tangentImpulse = gripLimit;
      if (tangentImpulse < -gripLimit) tangentImpulse = -gripLimit;
      frame.vx += (tangentImpulse / frame.mass) * tx;
      frame.vy += (tangentImpulse / frame.mass) * ty;
      frame.omega += (tangentImpulse * crossT) / frame.inertia;
    }
  }

  function wheelView(w: WheelState): WheelView {
    return { x: w.x, y: w.y, spinAngle: w.spinAngle, spinRate: w.spinRate, onGround: w.onGround };
  }

  function getBike(): BikeView {
    const cos = Math.cos(frame.angle);
    const sin = Math.sin(frame.angle);
    return {
      frame: { x: frame.x, y: frame.y, angle: frame.angle, vx: frame.vx, vy: frame.vy, omega: frame.omega },
      rear: wheelView(rear),
      front: wheelView(front),
      points: framePoints.map((fp, i) => ({
        x: frame.x + fp.x * cos - fp.y * sin,
        y: frame.y + fp.x * sin + fp.y * cos,
        touching: pointTouching[i] === true,
      })),
    };
  }

  return { stepSeconds: STEP_SECONDS, league, step, getBike, getCrashCause: () => crashCause };
}
