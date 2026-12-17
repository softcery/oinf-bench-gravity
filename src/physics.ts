// Physics layer: trials bike on the track line. See docs/spec/physics.yaml.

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

// Only crash cause of physics.yaml: rider head touches the track.
export type CrashCause = 'head';

export interface WorldOptions {
  league?: LeagueName;
  gravityLevel?: number;
}

export const FIXED_STEP = 1 / 120;

// Substeps keep each body move short, so no body passes through a thin part
// of the line. Count grows with ride speed.
const MIN_SUBSTEPS = 8;
const MAX_SUBSTEPS = 64;
const MAX_SUBSTEP_TRAVEL = 0.005; // m, travel of one body per substep

// Ground contact is a stiff damped penalty; the suspension sees smooth wheel speed.
const GROUND_STIFFNESS = 1000000; // N/m, tyre and ground stiffer than the suspension
const GROUND_DAMP_RATIO = 0.8; // damping ratio of the ground contact
// A frame point has no tyre and whole frame mass can act on it, so its contact
// is stiffer. Sink at top crash speed stays small.
const FRAME_STIFFNESS = 10000000; // N/m
const FRAME_DAMP_RATIO = 0.8; // damping ratio of the frame contact

const NO_CONTROL: Controls = { throttle: 0, lean: 0 };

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
  grounded = false;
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

// Point fixed to the frame shape, as physics.yaml states. Head point ends a
// ride on contact.
export interface FramePoint {
  local: Vec2;
  head: boolean;
}

export class Bike {
  pos: Vec2 = { x: 0, y: 0 };
  vel: Vec2 = { x: 0, y: 0 };
  angle = 0;
  angularVel = 0;
  front: Wheel;
  rear: Wheel;
  framePoints: FramePoint[];

  constructor() {
    const len = SPRING_LENGTH - SAG;
    this.front = new Wheel({ x: WHEELBASE / 2, y: 0 }, WHEEL_RADIUS, WHEEL_MASS_FRONT, WHEEL_INERTIA_FRONT, len);
    this.rear = new Wheel({ x: -WHEELBASE / 2, y: 0 }, WHEEL_RADIUS, WHEEL_MASS_REAR, WHEEL_INERTIA_REAR, len);
    // Frame points of physics.yaml. No source gives their place; values derive
    // from bike size and rider mass.
    this.framePoints = [
      // Head: seated head near 1.5 m over ground, frame centre rests 0.57 m up,
      // so point sits 0.95 m above centre.
      { local: { x: 0, y: 0.95 }, head: true },
      // Engine box under centre: points 0.4 m below, 0.15 m aside, meeting the
      // line as suspension nears full compression.
      { local: { x: -0.15, y: -0.4 }, head: false },
      { local: { x: 0.15, y: -0.4 }, head: false },
    ];
  }

  // Suspension axis in world space: frame-local down, rotated by frame angle.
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

interface TrackContact {
  pen: number;
  nx: number;
  ny: number;
  px: number;
  py: number;
}

export class World {
  track: Point[];
  bike: Bike;
  gravity: number;
  league: LeagueValues;
  controls: Controls = { throttle: 0, lean: 0 };
  throttleLevel = 0;
  crash: CrashCause | null = null;
  frameGrounded = false;
  onGround = false;
  private readonly k: number;
  private readonly c: number;
  private readonly tauRoll: number;
  private readonly tauBrake: number;
  private readonly tauLean: number;
  private readonly tauWeight: number;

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
    // Weight moment about rear contact, which nose-up lean carries on ground.
    this.tauWeight = (TOTAL_MASS * this.gravity * WHEELBASE) / 2;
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
    bike.pos = { x, y: groundHeight(this.track, x) + WHEEL_RADIUS + len };
    bike.vel = { x: 0, y: 0 };
    bike.angle = 0;
    bike.angularVel = 0;
    for (const w of [bike.front, bike.rear]) {
      const ground = groundHeight(this.track, x + w.anchorLocal.x);
      w.len = clamp(bike.pos.y - ground - WHEEL_RADIUS, SPRING_LENGTH - TRAVEL, SPRING_LENGTH);
      w.lenRate = 0;
      w.spin = 0;
      w.spinRate = 0;
    }
    this.throttleLevel = 0;
    this.crash = null;
    this.syncWheelStates();
  }

  step(controls: Controls): void {
    // Crashed ride steps on; controls no longer act.
    const substeps = this.substepCount();
    const dt = FIXED_STEP / substeps;
    // Lean weight term reads contact state of step before.
    this.onGround = this.bike.front.grounded || this.bike.rear.grounded || this.frameGrounded;
    this.bike.front.grounded = false;
    this.bike.rear.grounded = false;
    this.frameGrounded = false;
    for (let i = 0; i < substeps; i++) {
      this.controls = this.crash === null ? controls : NO_CONTROL;
      this.substep(dt);
    }
  }

  private substepCount(): number {
    const bike = this.bike;
    // Farthest body part from frame centre bounds speed of each point.
    const arm = WHEELBASE / 2 + WHEEL_RADIUS + SPRING_LENGTH;
    const suspension = Math.max(Math.abs(bike.front.lenRate), Math.abs(bike.rear.lenRate));
    const speed = Math.hypot(bike.vel.x, bike.vel.y) + Math.abs(bike.angularVel) * arm + suspension;
    const travel = speed * FIXED_STEP;
    return clamp(Math.ceil(travel / MAX_SUBSTEP_TRAVEL), MIN_SUBSTEPS, MAX_SUBSTEPS);
  }

  private substep(dt: number): void {
    const bike = this.bike;
    const g = this.gravity;
    const cos = Math.cos(bike.angle);
    const sin = Math.sin(bike.angle);
    const s = bike.axis();

    // Frame force from gravity and suspension reactions at the anchors.
    let fx = 0;
    let fy = -FRAME_MASS * g;
    let torque = 0;
    // Friction on whole bike, from wheel contacts.
    let frictionX = 0;
    let frictionY = 0;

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

    // Lean: arcade torque on frame, in air and on ground.
    const leanDir = -this.controls.lean;
    if (leanDir !== 0) {
      const decay = clamp(1 - (bike.angularVel * leanDir) / this.league.leanSpinLimit, 0, 1);
      torque += leanDir * this.tauLean * decay;
      // On ground, nose-up lean also carries weight moment about rear contact,
      // so ground pitch keeps league lean acceleration.
      if (leanDir > 0 && this.onGround) torque += this.tauWeight;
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

      // Contacts of wheel circle with line, several at a corner.
      const center = bike.wheelWorld(w, cos, sin);
      const vw = bike.wheelVelocity(w, cos, sin);
      const contacts = bodyContacts(this.track, center.x, center.y, w.radius);
      const mEff = 1 / (1 / TOTAL_MASS + (w.radius * w.radius) / w.inertia);
      const cg = 2 * GROUND_DAMP_RATIO * Math.sqrt(GROUND_STIFFNESS * w.mass);
      let axisContact = 0;
      let frictionJ = 0;
      for (const c of contacts) {
        const along = s.x * c.nx + s.y * c.ny;
        const vn = vw.x * c.nx + vw.y * c.ny;
        // Penalty force pushes wheel out, removes speed into ground.
        const normalForce = Math.max(0, GROUND_STIFFNESS * c.pen - cg * vn);
        axisContact += normalForce * along;
        if (normalForce > 0) w.grounded = true;
        // Friction acts on slip along contact tangent, limited by grip.
        const tx = c.ny;
        const ty = -c.nx;
        const slip = (vw.x - w.spinRate * w.radius) * tx + vw.y * ty;
        const jMax = TYRE_FRICTION * normalForce * dt;
        const j = clamp(-slip * mEff, -jMax, jMax);
        frictionX += j * tx;
        frictionY += j * ty;
        frictionJ += j;
      }

      // Wheel motion along axis, relative to frame.
      const gravAxis = -w.mass * g * s.y;
      const frameAccS = (fx / FRAME_MASS) * s.x + (fy / FRAME_MASS) * s.y;
      const axisLoad = axisF + gravAxis + axisContact;
      w.lenRate += (axisLoad / w.mass - frameAccS) * dt;

      // Rolling resistance torque opposes the spin.
      const spinTorque = -this.tauRoll * clamp(w.spinRate / SPIN_EPS, -1, 1);
      // Engine drives the rear wheel; brake acts toward zero spin on each wheel.
      let driveTorque = 0;
      if (w === bike.rear) driveTorque += engineTorque;
      // Brake cannot reverse the wheel spin within one substep.
      const brakeCap = (Math.abs(w.spinRate) * w.inertia) / dt;
      driveTorque += -Math.sign(w.spinRate) * Math.min(this.tauBrake, brakeCap) * brakeInput;
      // Engine and brake reaction acts on frame, on ground and in air.
      torque += driveTorque;
      w.spinRate += ((spinTorque + driveTorque) * dt - frictionJ * w.radius) / w.inertia;
      w.len += w.lenRate * dt;
      w.spin += w.spinRate * dt;
    }

    // Frame points collide with track like wheels, with no spin.
    for (const p of bike.framePoints) {
      const rx = p.local.x * cos - p.local.y * sin;
      const ry = p.local.x * sin + p.local.y * cos;
      const vpx = bike.vel.x - bike.angularVel * ry;
      const vpy = bike.vel.y + bike.angularVel * rx;
      const contacts = bodyContacts(this.track, bike.pos.x + rx, bike.pos.y + ry, 0);
      for (const c of contacts) {
        const vn = vpx * c.nx + vpy * c.ny;
        const crossN = rx * c.ny - ry * c.nx;
        const mEff = 1 / (1 / FRAME_MASS + (crossN * crossN) / FRAME_INERTIA);
        const cg = 2 * FRAME_DAMP_RATIO * Math.sqrt(FRAME_STIFFNESS * mEff);
        const normalForce = Math.max(0, FRAME_STIFFNESS * c.pen - cg * vn);
        fx += normalForce * c.nx;
        fy += normalForce * c.ny;
        torque += rx * (normalForce * c.ny) - ry * (normalForce * c.nx);
        // Head contact sets crash cause; other frame contacts do not end ride.
        if (p.head) this.crash = 'head';
        this.frameGrounded = true;
        // Friction slows frame at point, with no spin to drive.
        const tx = c.ny;
        const ty = -c.nx;
        const crossT = rx * ty - ry * tx;
        const mEffT = 1 / (1 / FRAME_MASS + (crossT * crossT) / FRAME_INERTIA);
        const slip = vpx * tx + vpy * ty;
        const jMax = TYRE_FRICTION * normalForce * dt;
        const j = clamp(-slip * mEffT, -jMax, jMax);
        fx += j * tx;
        fy += j * ty;
        torque += rx * (j * ty) - ry * (j * tx);
      }
    }

    // Semi-implicit Euler: velocities from the forces, then positions from the new velocities.
    bike.vel.x += (fx / FRAME_MASS) * dt + frictionX / TOTAL_MASS;
    bike.vel.y += (fy / FRAME_MASS) * dt + frictionY / TOTAL_MASS;
    bike.angularVel += (torque / FRAME_INERTIA) * dt;
    bike.pos.x += bike.vel.x * dt;
    bike.pos.y += bike.vel.y * dt;
    bike.angle += bike.angularVel * dt;
    this.syncWheelStates();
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

// Ground height of line at x. Solid side lies below line.
export function groundHeight(track: Point[], x: number): number {
  const first = track[0];
  const last = track[track.length - 1];
  if (!first || !last) return 0;
  if (x <= first.x) return first.y;
  if (x >= last.x) return last.y;
  let lo = 0;
  let hi = track.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    const p = track[mid];
    if (!p) break;
    if (p.x <= x) lo = mid;
    else hi = mid;
  }
  const a = track[lo];
  const b = track[lo + 1];
  if (!a || !b) return first.y;
  return a.y + ((x - a.x) / (b.x - a.x)) * (b.y - a.y);
}

// True when line bends at track point i, so point works as corner. A straight
// point gives no corner contact; track ends work as corners.
function bendsAt(track: Point[], i: number): boolean {
  const n = track.length;
  if (i <= 0 || i >= n - 1) return true;
  const a = track[i - 1];
  const b = track[i];
  const c = track[i + 1];
  if (!a || !b || !c) return true;
  const dx1 = b.x - a.x;
  const dy1 = b.y - a.y;
  const dx2 = c.x - b.x;
  const dy2 = c.y - b.y;
  const len1 = Math.hypot(dx1, dy1);
  const len2 = Math.hypot(dx2, dy2);
  if (len1 <= 1e-9 || len2 <= 1e-9) return true;
  // Line bends when direction turns by over 5 degrees.
  const cross = Math.abs(dx1 * dy2 - dy1 * dx2) / (len1 * len2);
  const dot = (dx1 * dx2 + dy1 * dy2) / (len1 * len2);
  return cross > 0.087 || dot < 0.996;
}

// Contacts of body circle with line near centre. Centre inside solid gets one
// push-out; outside, nearby segments and corner points each give a contact.
function bodyContacts(track: Point[], cx: number, cy: number, radius: number): TrackContact[] {
  const contacts: TrackContact[] = [];
  const first = track[0];
  if (!first) return contacts;
  const n = track.length;
  let lo = 0;
  let hi = n - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    const p = track[mid];
    if (!p) break;
    if (p.x <= cx) lo = mid;
    else hi = mid;
  }
  const groundY = groundHeight(track, cx);
  if (cy < groundY) {
    // Centre sits in solid; one push-out along up normal of segment over it.
    const a = track[lo];
    const b = track[lo + 1];
    let nx = 0;
    let ny = 1;
    if (a && b) {
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy);
      if (len > 1e-9) {
        nx = -dy / len;
        ny = dx / len;
        if (ny < 0) {
          nx = -nx;
          ny = -ny;
        }
      }
    }
    contacts.push({ pen: groundY - cy, nx, ny, px: cx, py: cy });
    return contacts;
  }
  const consider = (a: Point, b: Point, i: number): void => {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lenSq = dx * dx + dy * dy;
    if (lenSq <= 1e-12) return;
    const t = clamp(((cx - a.x) * dx + (cy - a.y) * dy) / lenSq, 0, 1);
    // Clamp to a straight point is not a corner, so it gives no contact.
    if ((t <= 0 && !bendsAt(track, i)) || (t >= 1 && !bendsAt(track, i + 1))) return;
    const qx = a.x + t * dx;
    const qy = a.y + t * dy;
    const distSq = (cx - qx) ** 2 + (cy - qy) ** 2;
    if (distSq >= radius * radius) return;
    const dist = Math.sqrt(distSq);
    let nx: number;
    let ny: number;
    if (dist > 1e-9) {
      nx = (cx - qx) / dist;
      ny = (cy - qy) / dist;
    } else {
      const len = Math.sqrt(lenSq);
      nx = -dy / len;
      ny = dx / len;
      if (ny < 0) {
        nx = -nx;
        ny = -ny;
      }
    }
    // Two segments at one corner give one contact, not two.
    for (const c of contacts) {
      if (Math.abs(c.px - qx) < 1e-9 && Math.abs(c.py - qy) < 1e-9) return;
    }
    contacts.push({ pen: radius - dist, nx, ny, px: qx, py: qy });
  };
  for (let i = lo; i < n - 1; i++) {
    const a = track[i];
    const b = track[i + 1];
    if (!a || !b) break;
    if (a.x > cx + radius) break;
    consider(a, b, i);
  }
  for (let i = lo - 1; i >= 0; i--) {
    const a = track[i];
    const b = track[i + 1];
    if (!a || !b) break;
    if (b.x < cx - radius) break;
    consider(a, b, i);
  }
  return contacts;
}
