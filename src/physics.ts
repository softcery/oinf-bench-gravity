// Physics layer: the trials bike on the track line. See docs/spec/physics.yaml.

import {
  damperRate,
  FRAME_INERTIA,
  FRAME_MASS,
  GRAVITY,
  LEAGUES,
  type LeagueName,
  type LeagueValues,
  PITCH_INERTIA,
  rollingTorque,
  SAG,
  SPIN_EPS,
  SPRING_LENGTH,
  springRate,
  THROTTLE_RAMP_TIME,
  TOTAL_MASS,
  TRAVEL,
  TYRE_FRICTION,
  WHEEL_INERTIA_FRONT,
  WHEEL_INERTIA_REAR,
  WHEEL_MASS_FRONT,
  WHEEL_MASS_REAR,
  WHEEL_RADIUS,
  WHEELBASE,
} from './physics-inputs.ts';

export interface Vec2 {
  x: number;
  y: number;
}

export type Point = Vec2;

export type Axis = -1 | 0 | 1;

export interface Controls {
  throttle: Axis;
  lean: Axis;
}

export interface WorldOptions {
  league?: LeagueName;
  gravityLevel?: number;
}

export const FIXED_STEP = 1 / 120;

const SUBSTEPS = 8;
// Ground contact is a stiff damped penalty; suspension sees smooth wheel speed.
const GROUND_STIFFNESS = 1000000; // N/m, tyre and ground stiffer than the suspension
const GROUND_DAMP_RATIO = 0.8; // damping ratio of the ground contact

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(v, hi));
}

export class Wheel {
  readonly anchorLocal: Vec2;
  readonly radius: number;
  readonly mass: number;
  readonly inertia: number;
  len: number;
  lenRate = 0;
  spin = 0;
  spinRate = 0;
  pos: Vec2 = { x: 0, y: 0 };
  vel: Vec2 = { x: 0, y: 0 };

  constructor(anchorLocal: Vec2, radius: number, mass: number, inertia: number, len: number) {
    this.anchorLocal = anchorLocal;
    this.radius = radius;
    this.mass = mass;
    this.inertia = inertia;
    this.len = len;
  }
}

export class Bike {
  pos: Vec2 = { x: 0, y: 0 };
  vel: Vec2 = { x: 0, y: 0 };
  angle = 0;
  angularVel = 0;
  front: Wheel;
  rear: Wheel;

  constructor() {
    const len = SPRING_LENGTH - SAG;
    this.front = new Wheel({ x: WHEELBASE / 2, y: 0 }, WHEEL_RADIUS, WHEEL_MASS_FRONT, WHEEL_INERTIA_FRONT, len);
    this.rear = new Wheel({ x: -WHEELBASE / 2, y: 0 }, WHEEL_RADIUS, WHEEL_MASS_REAR, WHEEL_INERTIA_REAR, len);
  }

  // Suspension axis in world space: frame-local down, rotated by the frame angle.
  axis(): Vec2 {
    return { x: Math.sin(this.angle), y: -Math.cos(this.angle) };
  }

  anchorWorld(w: Wheel, cos: number, sin: number): Vec2 {
    return { x: this.pos.x + w.anchorLocal.x * cos, y: this.pos.y + w.anchorLocal.x * sin };
  }

  wheelWorld(w: Wheel, cos: number, sin: number): Vec2 {
    const a = this.anchorWorld(w, cos, sin);
    const s = this.axis();
    return { x: a.x + s.x * w.len, y: a.y + s.y * w.len };
  }

  wheelVelocity(w: Wheel, cos: number, sin: number): Vec2 {
    const s = this.axis();
    const armX = w.anchorLocal.x * cos + s.x * w.len;
    const armY = w.anchorLocal.x * sin + s.y * w.len;
    return {
      x: this.vel.x - this.angularVel * armY + s.x * w.lenRate,
      y: this.vel.y + this.angularVel * armX + s.y * w.lenRate,
    };
  }
}

interface ContactResult {
  normalForce: number;
  slip: number;
  along: number;
}

export class World {
  track: Point[];
  bike: Bike;
  gravity: number;
  league: LeagueValues;
  controls: Controls = { throttle: 0, lean: 0 };
  throttleLevel = 0;
  private readonly k: number;
  private readonly c: number;
  private readonly tauRoll: number;
  private readonly tauBrake: number;
  private readonly tauLean: number;

  constructor(track: Point[], options: WorldOptions = {}) {
    if (track.length < 2) throw new Error('track needs at least two points');
    for (let i = 1; i < track.length; i++) {
      const prev = track[i - 1];
      const cur = track[i];
      if (!prev || !cur || cur.x <= prev.x) throw new Error('track x must strictly increase');
    }
    this.track = track.slice();
    this.bike = new Bike();
    this.gravity = GRAVITY * (options.gravityLevel ?? 1);
    this.league = LEAGUES[options.league ?? '175cc'];
    this.k = springRate(this.gravity);
    this.c = damperRate(this.gravity);
    this.tauRoll = rollingTorque(this.gravity);
    // Brake torque per wheel, sized to lock a wheel at its static load share.
    this.tauBrake = (TYRE_FRICTION * TOTAL_MASS * this.gravity * WHEEL_RADIUS) / 2;
    // Lean torque sizes league lean acceleration to pitch inertia.
    this.tauLean = this.league.leanAccel * PITCH_INERTIA;
    this.placeAtRest(0);
  }

  appendTrack(points: Point[]): void {
    const last = this.track[this.track.length - 1];
    if (!last) throw new Error('track is empty');
    let lastX = last.x;
    for (const p of points) {
      if (p.x <= lastX) throw new Error('track x must strictly increase');
      this.track.push({ x: p.x, y: p.y });
      lastX = p.x;
    }
  }

  // Place bike at rest on line at x, springs at static sag.
  placeAtRest(x: number): void {
    const bike = this.bike;
    const len = SPRING_LENGTH - SAG;
    bike.pos = { x, y: this.groundHeightAt(x) + WHEEL_RADIUS + len };
    bike.vel = { x: 0, y: 0 };
    bike.angle = 0;
    bike.angularVel = 0;
    for (const w of [bike.front, bike.rear]) {
      const ground = this.groundHeightAt(x + w.anchorLocal.x);
      w.len = clamp(bike.pos.y - ground - WHEEL_RADIUS, SPRING_LENGTH - TRAVEL, SPRING_LENGTH);
      w.lenRate = 0;
      w.spin = 0;
      w.spinRate = 0;
    }
    this.throttleLevel = 0;
    this.syncWheelStates();
  }

  step(controls: Controls): void {
    this.controls = controls;
    const dt = FIXED_STEP / SUBSTEPS;
    for (let i = 0; i < SUBSTEPS; i++) this.substep(dt);
  }

  private groundHeightAt(x: number): number {
    const t = this.track;
    const first = t[0];
    const last = t[t.length - 1];
    if (!first || !last) return 0;
    if (x <= first.x) return first.y;
    if (x >= last.x) return last.y;
    let lo = 0;
    let hi = t.length - 1;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      const p = t[mid];
      if (!p) break;
      if (p.x <= x) lo = mid;
      else hi = mid;
    }
    const a = t[lo];
    const b = t[lo + 1];
    if (!a || !b) return first.y;
    return a.y + ((x - a.x) / (b.x - a.x)) * (b.y - a.y);
  }

  private substep(dt: number): void {
    const bike = this.bike;
    const g = this.gravity;
    const cos = Math.cos(bike.angle);
    const sin = Math.sin(bike.angle);
    const s = bike.axis();

    // Frame force from gravity and suspension reactions at anchors.
    let fx = 0;
    let fy = -FRAME_MASS * g;
    let torque = 0;
    // Horizontal friction on whole bike, from wheel contacts.
    let frictionX = 0;

    // Throttle ramp: engine torque rises to full and falls to zero over the ramp time.
    const rampStep = dt / THROTTLE_RAMP_TIME;
    const throttleTarget = Math.max(0, this.controls.throttle);
    this.throttleLevel += clamp(throttleTarget - this.throttleLevel, -rampStep, rampStep);

    // Engine: one gear on the rear wheel, capped by peak power, cut above the top spin.
    const topSpin = this.league.topSpeed / WHEEL_RADIUS;
    let engineTorque = 0;
    if (this.throttleLevel > 0 && bike.rear.spinRate < topSpin) {
      const powerCap = bike.rear.spinRate > 0 ? this.league.peakPower / bike.rear.spinRate : Number.POSITIVE_INFINITY;
      engineTorque = Math.min(this.league.wheelTorque, powerCap) * this.throttleLevel;
    }
    // Brake input, from throttle minus one.
    const brakeInput = Math.max(0, -this.controls.throttle);

    // Lean: arcade torque on frame, in air and on the ground.
    const leanDir = -this.controls.lean;
    if (leanDir !== 0) {
      const decay = clamp(1 - (bike.angularVel * leanDir) / this.league.leanSpinLimit, 0, 1);
      torque += leanDir * this.tauLean * decay;
    }

    for (const w of [bike.rear, bike.front]) {
      // Spring and damper along suspension axis, on wheel.
      const axisF = this.k * (SPRING_LENGTH - w.len) - this.c * w.lenRate;
      // Reaction on the frame at the anchor.
      const recoilX = -axisF * s.x;
      const recoilY = -axisF * s.y;
      const armX = w.anchorLocal.x * cos;
      const armY = w.anchorLocal.x * sin;
      fx += recoilX;
      fy += recoilY;
      torque += armX * recoilY - armY * recoilX;

      // Contact normal force and slip at the wheel.
      const contact = this.resolveContact(w, cos, sin, s);

      // Wheel motion along axis, relative to frame.
      const gravAxis = -w.mass * g * s.y;
      const frameAccS = (fx / FRAME_MASS) * s.x + (fy / FRAME_MASS) * s.y;
      const axisLoad = axisF + gravAxis + contact.normalForce * contact.along;
      w.lenRate += (axisLoad / w.mass - frameAccS) * dt;

      // Friction impulse acts on slip, limited by friction coefficient times normal impulse.
      const mEff = 1 / (1 / TOTAL_MASS + (w.radius * w.radius) / w.inertia);
      const jMax = TYRE_FRICTION * contact.normalForce * dt;
      const j = clamp(-contact.slip * mEff, -jMax, jMax);
      frictionX += j;
      // Rolling resistance torque opposes spin.
      const spinTorque = -this.tauRoll * clamp(w.spinRate / SPIN_EPS, -1, 1);
      // Engine drives the rear wheel; brake acts toward zero spin on each wheel.
      let driveTorque = 0;
      if (w === bike.rear) driveTorque += engineTorque;
      // Brake cannot reverse wheel spin within one substep.
      const brakeCap = (Math.abs(w.spinRate) * w.inertia) / dt;
      driveTorque += -Math.sign(w.spinRate) * Math.min(this.tauBrake, brakeCap) * brakeInput;
      // Engine and brake reaction acts on frame, on ground and in air.
      torque += driveTorque;
      w.spinRate += ((spinTorque + driveTorque) * dt - j * w.radius) / w.inertia;
      w.len += w.lenRate * dt;
      w.spin += w.spinRate * dt;
    }

    // Semi-implicit Euler: velocities from the forces, then positions from the new velocities.
    bike.vel.x += (fx / FRAME_MASS) * dt + frictionX / TOTAL_MASS;
    bike.vel.y += (fy / FRAME_MASS) * dt;
    bike.angularVel += (torque / FRAME_INERTIA) * dt;
    bike.pos.x += bike.vel.x * dt;
    bike.pos.y += bike.vel.y * dt;
    bike.angle += bike.angularVel * dt;
    this.syncWheelStates();
  }

  private resolveContact(w: Wheel, cos: number, sin: number, s: Vec2): ContactResult {
    const bike = this.bike;
    const center = bike.wheelWorld(w, cos, sin);
    const near = nearestOnTrack(this.track, center.x, center.y, w.radius);
    const vw = bike.wheelVelocity(w, cos, sin);
    const slip = vw.x - w.spinRate * w.radius;
    if (!near || near.dist >= w.radius) return { normalForce: 0, slip, along: 0 };
    const pen = w.radius - near.dist;
    const along = s.x * near.nx + s.y * near.ny;
    const vn = vw.x * near.nx + vw.y * near.ny;
    // Penalty force pushes the wheel out (stiffness) and removes speed into the ground (damping).
    const cg = 2 * GROUND_DAMP_RATIO * Math.sqrt(GROUND_STIFFNESS * w.mass);
    const normalForce = Math.max(0, GROUND_STIFFNESS * pen - cg * vn);
    return { normalForce, slip, along };
  }

  private syncWheelStates(): void {
    const bike = this.bike;
    const cos = Math.cos(bike.angle);
    const sin = Math.sin(bike.angle);
    for (const w of [bike.front, bike.rear]) {
      w.pos = bike.wheelWorld(w, cos, sin);
      w.vel = bike.wheelVelocity(w, cos, sin);
    }
  }
}

function nearestOnTrack(
  track: Point[],
  x: number,
  y: number,
  radius: number,
): { dist: number; nx: number; ny: number } | null {
  const n = track.length;
  const first = track[0];
  if (!first) return null;
  let bestDistSq = (x - first.x) ** 2 + (y - first.y) ** 2;
  let bestNx = 0;
  let bestNy = 1;
  let lo = 0;
  let hi = n - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    const p = track[mid];
    if (!p) break;
    if (p.x <= x) lo = mid;
    else hi = mid;
  }
  const consider = (a: Point, b: Point): void => {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lenSq = dx * dx + dy * dy;
    let t = 0;
    if (lenSq > 1e-12) t = clamp(((x - a.x) * dx + (y - a.y) * dy) / lenSq, 0, 1);
    const distSq = (x - (a.x + t * dx)) ** 2 + (y - (a.y + t * dy)) ** 2;
    if (distSq < bestDistSq) {
      bestDistSq = distSq;
      const segLen = Math.sqrt(lenSq);
      if (segLen > 1e-9) {
        let ux = -dy / segLen;
        let uy = dx / segLen;
        if (uy < 0) {
          ux = -ux;
          uy = -uy;
        }
        bestNx = ux;
        bestNy = uy;
      }
    }
  };
  for (let i = lo; i < n - 1; i++) {
    const a = track[i];
    const b = track[i + 1];
    if (!a || !b) continue;
    if (a.x > x + radius) break;
    consider(a, b);
  }
  for (let i = lo - 1; i >= 0; i--) {
    const a = track[i];
    const b = track[i + 1];
    if (!a || !b) continue;
    if (b.x < x - radius) break;
    consider(a, b);
  }
  return { dist: Math.sqrt(bestDistSq), nx: bestNx, ny: bestNy };
}
