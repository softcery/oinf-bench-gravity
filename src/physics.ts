import { BIKE, type League } from './inputs.ts';

export const STEP_DT = 1 / 240; // fixed step; stable at the stiffest force with margin
const CONTACT_SKIN = 0.001;
const CONTACT_SEEK = 0.02;
const THROTTLE_RAMP_TIME = 0.2; // s, gas to full torque and back, of physics.yaml
// Brake torque of physics.yaml, derived: the grip force at full bike weight times the
// wheel radius. Held brakes lock loaded wheels, so grip limits the stop.
const BRAKE_TORQUE =
  BIKE.frictionCoefficient *
  (BIKE.frameMass + BIKE.frontWheelMass + BIKE.rearWheelMass) *
  BIKE.gravity *
  BIKE.wheelRadius;

export interface Vec {
  x: number;
  y: number;
}

export interface Controls {
  throttle: -1 | 0 | 1;
  lean: -1 | 0 | 1;
}

export interface Wheel {
  pos: Vec;
  vel: Vec;
  radius: number;
  spin: number;
  spinRate: number;
  mass: number;
  inertia: number;
  anchor: Vec;
  axleDamper: number;
  rollingTorque: number;
  rollingDrag: number;
  onGround: boolean;
  compression: number;
}

export interface Frame {
  pos: Vec;
  vel: Vec;
  angle: number;
  angularVelocity: number;
  mass: number;
  inertia: number;
}

export interface WorldOptions {
  league: League;
  gravityLevel?: number;
  x?: number;
  lift?: number;
}

interface Contact {
  nx: number;
  ny: number;
  pen: number;
}

function makeWheel(
  x: number,
  y: number,
  mass: number,
  inertia: number,
  axleDamper: number,
  rollingTorque: number,
  rollingDrag: number,
  anchor: Vec,
): Wheel {
  return {
    pos: { x, y },
    vel: { x: 0, y: 0 },
    radius: BIKE.wheelRadius,
    spin: 0,
    spinRate: 0,
    mass,
    inertia,
    anchor,
    axleDamper,
    rollingTorque,
    rollingDrag,
    onGround: true,
    compression: BIKE.staticSag,
  };
}

// World: one track line, one sprung bike at rest on the line.
export class World {
  readonly track: Vec[];
  readonly frame: Frame;
  readonly front: Wheel;
  readonly rear: Wheel;
  readonly league: League;
  readonly gravity: number;
  ramp = 0; // throttle ramp state, 0 to 1

  constructor(options: WorldOptions) {
    const { league, gravityLevel = 1, x = 0, lift = 0 } = options;
    this.league = league;
    this.gravity = BIKE.gravity * gravityLevel;
    this.track = [
      { x: x - 25, y: 0 },
      { x: x + 250, y: 0 },
    ];
    const half = BIKE.wheelbase / 2;
    const anchorY = BIKE.frameAnchorHeight - BIKE.frameCoMHeight;
    this.front = makeWheel(
      x + half,
      BIKE.wheelRadius + lift,
      BIKE.frontWheelMass,
      BIKE.frontWheelInertia,
      BIKE.axleDamperFront,
      BIKE.rollingTorqueFront,
      BIKE.rollingDragFront,
      {
        x: half,
        y: anchorY,
      },
    );
    this.rear = makeWheel(
      x - half,
      BIKE.wheelRadius + lift,
      BIKE.rearWheelMass,
      BIKE.rearWheelInertia,
      BIKE.axleDamperRear,
      BIKE.rollingTorqueRear,
      BIKE.rollingDragRear,
      {
        x: -half,
        y: anchorY,
      },
    );
    this.frame = {
      pos: { x, y: BIKE.frameCoMHeight + lift },
      vel: { x: 0, y: 0 },
      angle: 0,
      angularVelocity: 0,
      mass: BIKE.frameMass,
      inertia: BIKE.frameInertia,
    };
  }

  addTrackPoint(p: Vec): void {
    const last = this.track[this.track.length - 1];
    if (last !== undefined && p.x <= last.x) {
      throw new Error('track points must keep x strictly increasing');
    }
    this.track.push(p);
  }

  // One fixed step. Forces and torques, then velocities, then positions.
  step(controls: Controls): void {
    const dt = STEP_DT;
    const f = this.frame;
    if (controls.throttle > 0) {
      this.ramp = Math.min(1, this.ramp + dt / THROTTLE_RAMP_TIME);
    } else {
      this.ramp = Math.max(0, this.ramp - dt / THROTTLE_RAMP_TIME);
    }
    const preF = { x: this.front.vel.x, y: this.front.vel.y };
    const preR = { x: this.rear.vel.x, y: this.rear.vel.y };
    let fx = 0;
    let fy = -f.mass * this.gravity;
    let tq = 0;
    for (const w of [this.front, this.rear]) {
      const c = Math.cos(f.angle);
      const s = Math.sin(f.angle);
      const rx = w.anchor.x * c - w.anchor.y * s;
      const ry = w.anchor.x * s + w.anchor.y * c;
      const avx = f.vel.x - f.angularVelocity * ry;
      const avy = f.vel.y + f.angularVelocity * rx;
      const ux = s; // axis unit, anchor down to wheel
      const uy = -c;
      const dx = w.pos.x - (f.pos.x + rx);
      const dy = w.pos.y - (f.pos.y + ry);
      const d = dx * ux + dy * uy;
      const e = dx * c + dy * s; // across axis, forward
      const closing = -((w.vel.x - avx) * ux + (w.vel.y - avy) * uy);
      const slide = (w.vel.x - avx) * c + (w.vel.y - avy) * s;
      const z = BIKE.freeStrutLength - d;
      w.compression = z;
      let fs = BIKE.springRate * z + BIKE.damperRate * closing;
      if (z > BIKE.suspensionTravel) {
        fs += BIKE.bumpStopRate * (z - BIKE.suspensionTravel);
      }
      if (z < 0) {
        fs += BIKE.bumpStopRate * z;
      }
      const fa = -(BIKE.axleRate * e + w.axleDamper * slide);
      const wx = fs * ux + fa * c;
      const wy = fs * uy + fa * s;
      w.vel.x += (wx / w.mass) * dt;
      w.vel.y += (wy / w.mass - this.gravity) * dt;
      fx -= wx;
      fy -= wy;
      tq -= rx * wy - ry * wx;
      const drag = Math.min(w.rollingTorque, w.rollingDrag * Math.abs(w.spinRate));
      w.spinRate -= Math.sign(w.spinRate) * (drag / w.inertia) * dt;
    }
    const rear = this.rear;
    const rearSpin = Math.abs(rear.spinRate);
    const topSpin = this.league.topSpeed / BIKE.wheelRadius;
    if (this.ramp > 0 && rearSpin < topSpin) {
      let torque = this.league.wheelTorque * this.ramp;
      if (rearSpin > 0) {
        torque = Math.min(torque, this.league.peakPower / rearSpin); // the power cap
      }
      // the top spin only stops the push
      torque = Math.min(torque, ((topSpin - rearSpin) * rear.inertia) / dt);
      rear.spinRate -= (torque * dt) / rear.inertia;
      tq += torque; // the reaction lifts the nose
    }
    if (controls.throttle < 0) {
      for (const w of [this.front, this.rear]) {
        const spin = w.spinRate;
        if (spin === 0) {
          continue;
        }
        const sign = Math.sign(spin);
        // toward zero spin, never past it
        const torque = Math.min(BRAKE_TORQUE, (Math.abs(spin) * w.inertia) / dt);
        w.spinRate -= (sign * torque * dt) / w.inertia;
        tq += sign * torque; // the reaction drops the nose
      }
    }
    if (controls.lean !== 0) {
      const dir = -controls.lean; // plus one turns the nose down, minus one lifts it
      const inDir = dir * f.angularVelocity;
      const scale = Math.max(0, Math.min(1, 1 - inDir / this.league.leanSpinLimit));
      tq += dir * f.inertia * this.league.leanAcceleration * scale; // arcade torque, dead at the spin limit
    }
    f.vel.x += (fx / f.mass) * dt;
    f.vel.y += (fy / f.mass) * dt;
    f.angularVelocity += (tq / f.inertia) * dt;
    this.resolve(this.front, preF);
    this.resolve(this.rear, preR);
    f.pos.x += f.vel.x * dt;
    f.pos.y += f.vel.y * dt;
    f.angle += f.angularVelocity * dt;
    for (const w of [this.front, this.rear]) {
      w.pos.x += w.vel.x * dt;
      w.pos.y += w.vel.y * dt;
      w.spin += w.spinRate * dt;
      this.project(w);
    }
  }

  private nearIndex(x: number): number {
    const t = this.track;
    let lo = 0;
    let hi = t.length - 2;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      const xm = t[mid]?.x ?? Number.POSITIVE_INFINITY;
      if (xm <= x) {
        lo = mid;
      } else {
        hi = mid - 1;
      }
    }
    return lo;
  }

  private contact(w: Wheel): Contact {
    const i = this.nearIndex(w.pos.x);
    const a = this.track[i] ?? { x: 0, y: 0 };
    const b = this.track[i + 1] ?? { x: 0, y: 0 };
    const ex = b.x - a.x;
    const ey = b.y - a.y;
    const len2 = ex * ex + ey * ey;
    let t = len2 > 0 ? ((w.pos.x - a.x) * ex + (w.pos.y - a.y) * ey) / len2 : 0;
    t = Math.max(0, Math.min(1, t));
    const qx = a.x + t * ex;
    const qy = a.y + t * ey;
    const dx = w.pos.x - qx;
    const dy = w.pos.y - qy;
    const dist = Math.hypot(dx, dy);
    let nx: number;
    let ny: number;
    if (dist > 1e-9 && dy > 0) {
      nx = dx / dist;
      ny = dy / dist;
    } else {
      const nl = Math.hypot(ex, ey) || 1;
      nx = -ey / nl;
      ny = ex / nl;
      if (ny < 0) {
        nx = -nx;
        ny = -ny;
      }
    }
    return { nx, ny, pen: w.radius - dist };
  }

  // A wheel rests on the line while its speed does not point away from it.
  private resting(w: Wheel, cp: Contact): boolean {
    const vn = w.vel.x * cp.nx + w.vel.y * cp.ny;
    return cp.pen > -CONTACT_SKIN && vn < CONTACT_SEEK;
  }

  // Pushes the wheel out along the contact normal, removing most speed into ground,
  // then limits friction on slip by friction coefficient times normal impulse.
  private resolve(w: Wheel, pre: Vec): void {
    const cp = this.contact(w);
    if (!this.resting(w, cp)) {
      w.onGround = false;
      return;
    }
    w.onGround = true;
    const vn = w.vel.x * cp.nx + w.vel.y * cp.ny;
    const vnPre = pre.x * cp.nx + pre.y * cp.ny;
    const target = vnPre < -BIKE.contactBounceMin ? -BIKE.contactRestitution * vnPre : 0;
    const jn = Math.max(0, (target - vn) * w.mass);
    w.vel.x += (jn / w.mass) * cp.nx;
    w.vel.y += (jn / w.mass) * cp.ny;
    const tx = cp.ny;
    const ty = -cp.nx;
    const slip = w.vel.x * tx + w.vel.y * ty + w.radius * w.spinRate;
    const eff = 1 / (1 / w.mass + (w.radius * w.radius) / w.inertia);
    let jt = -slip * eff;
    const limit = BIKE.frictionCoefficient * jn;
    if (jt > limit) {
      jt = limit;
    }
    if (jt < -limit) {
      jt = -limit;
    }
    w.vel.x += (jt / w.mass) * tx;
    w.vel.y += (jt / w.mass) * ty;
    w.spinRate += (w.radius * jt) / w.inertia;
  }

  private project(w: Wheel): void {
    const cp = this.contact(w);
    if (cp.pen > 0) {
      w.pos.x += cp.nx * cp.pen;
      w.pos.y += cp.ny * cp.pen;
    }
    w.onGround = this.resting(w, cp);
  }
}
