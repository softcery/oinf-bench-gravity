import { BIKE, type League } from './inputs.ts';

export const STEP_DT = 1 / 240; // fixed step; stable at the stiffest force with margin
const CONTACT_SKIN = 0.001;
const CONTACT_SEEK = 0.02;
const THROTTLE_RAMP_TIME = 0.2; // s, gas to full torque and back, of physics.yaml
// Substeps cap body travel at quarter wheel radius, so no body crosses thin line parts.
const SUBSTEP_ADVANCE = BIKE.wheelRadius / 4;
const SUBSTEP_MAX = 64;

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

export type CrashCause = 'head';

export interface WorldOptions {
  league: League;
  gravityLevel?: number;
  x?: number;
  lift?: number;
  track?: Vec[];
}

interface Contact {
  nx: number;
  ny: number;
  pen: number;
}

// Collision-shape frame points of physics.yaml, frame local, origin at its centre of mass, frame level.
// Rider head point comes first: only it ends a ride.
export const FRAME_POINTS: readonly Vec[] = [
  { x: 0, y: BIKE.boundingHeight - BIKE.frameCoMHeight },
  { x: -BIKE.engineHalfWidth, y: BIKE.engineLocalY },
  { x: 0, y: BIKE.engineLocalY },
  { x: BIKE.engineHalfWidth, y: BIKE.engineLocalY },
];
export const HEAD_POINT = 0;
const POINT_REACH = Math.max(...FRAME_POINTS.map((p) => Math.hypot(p.x, p.y)));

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
  readonly brakeTorque: number; // physics.yaml: grip force at the full bike weight on one wheel radius
  ramp = 0; // throttle ramp state, 0 to 1
  crashCause: CrashCause | null = null;

  constructor(options: WorldOptions) {
    const { league, gravityLevel = 1, x = 0, lift = 0, track } = options;
    this.league = league;
    this.gravity = BIKE.gravity * gravityLevel;
    // The brake takes this.gravity, so held brakes lock loaded wheels and grip limits the stop.
    this.brakeTorque =
      BIKE.frictionCoefficient *
      (BIKE.frameMass + BIKE.frontWheelMass + BIKE.rearWheelMass) *
      this.gravity *
      BIKE.wheelRadius;
    this.track = [];
    if (track) {
      for (const p of track) this.addTrackPoint(p);
    } else {
      this.addTrackPoint({ x: x - 25, y: 0 });
      this.addTrackPoint({ x: x + 250, y: 0 });
    }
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

  // One fixed step: substeps short enough to catch thin line parts, each with forces, then
  // velocities, then positions, as the integration of physics.yaml. After a crash controls do not act.
  step(controls: Controls): void {
    const f = this.frame;
    const drive: Controls = this.crashCause === null ? controls : { throttle: 0, lean: 0 };
    if (drive.throttle > 0) {
      this.ramp = Math.min(1, this.ramp + STEP_DT / THROTTLE_RAMP_TIME);
    } else {
      this.ramp = Math.max(0, this.ramp - STEP_DT / THROTTLE_RAMP_TIME);
    }
    let v = Math.hypot(f.vel.x, f.vel.y) + Math.abs(f.angularVelocity) * POINT_REACH;
    for (const w of [this.front, this.rear]) {
      v = Math.max(v, Math.hypot(w.vel.x, w.vel.y));
    }
    const n = Math.max(1, Math.min(SUBSTEP_MAX, Math.ceil((v * STEP_DT) / SUBSTEP_ADVANCE)));
    for (let k = 0; k < n; k += 1) {
      this.substep(STEP_DT / n, drive);
    }
  }

  private substep(dt: number, controls: Controls): void {
    const f = this.frame;
    const preF = { x: this.front.vel.x, y: this.front.vel.y };
    const preR = { x: this.rear.vel.x, y: this.rear.vel.y };
    const preFrame = { vx: f.vel.x, vy: f.vel.y, spin: f.angularVelocity };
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
        const torque = Math.min(this.brakeTorque, (Math.abs(spin) * w.inertia) / dt);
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
    this.resolvePoints(preFrame);
    f.pos.x += f.vel.x * dt;
    f.pos.y += f.vel.y * dt;
    f.angle += f.angularVelocity * dt;
    for (const w of [this.front, this.rear]) {
      w.pos.x += w.vel.x * dt;
      w.pos.y += w.vel.y * dt;
      w.spin += w.spinRate * dt;
      this.project(w);
    }
    this.projectPoints();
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

  // Line height and upward face normal at one x, flat beyond the two line ends.
  private terrainAt(x: number): { y: number; nx: number; ny: number } {
    const i = this.nearIndex(x);
    const a = this.track[i] ?? { x: 0, y: 0 };
    const b = this.track[i + 1] ?? a;
    const ex = b.x - a.x;
    const ey = b.y - a.y;
    const len = Math.hypot(ex, ey) || 1;
    const t = Math.max(0, Math.min(1, len > 0 ? (x - a.x) / ex : 0));
    let nx = -ey / len;
    let ny = ex / len;
    if (ny < 0) {
      nx = -nx;
      ny = -ny;
    }
    return { y: a.y + t * ey, nx, ny };
  }

  // All contacts of one circle with near segment faces and end points, so one body meets
  // several faces of a corner or spike at once.
  private circleContacts(pos: Vec, radius: number): Contact[] {
    const out: Contact[] = [];
    // Terrain face and segment face can repeat one normal; keep the deeper pen.
    const add = (nx: number, ny: number, pen: number): void => {
      if (pen <= -CONTACT_SKIN) return;
      const seen = out.find((c) => Math.abs(c.nx - nx) < 1e-9 && Math.abs(c.ny - ny) < 1e-9);
      if (seen) {
        seen.pen = Math.max(seen.pen, pen);
      } else {
        out.push({ nx, ny, pen });
      }
    };
    const terrain = this.terrainAt(pos.x);
    add(terrain.nx, terrain.ny, radius - (pos.y - terrain.y) * terrain.ny);
    const i = this.nearIndex(pos.x);
    const t = this.track;
    for (let s = Math.max(0, i - 2); s <= Math.min(t.length - 2, i + 2); s += 1) {
      const a = t[s];
      const b = t[s + 1];
      if (!a || !b) continue;
      const ex = b.x - a.x;
      const ey = b.y - a.y;
      const len = Math.hypot(ex, ey) || 1;
      const raw = ((pos.x - a.x) * ex + (pos.y - a.y) * ey) / (len * len);
      if (raw >= 0 && raw <= 1) {
        let nx = -ey / len;
        let ny = ex / len;
        if (ny < 0) {
          nx = -nx;
          ny = -ny;
        }
        add(nx, ny, radius - ((pos.x - a.x) * nx + (pos.y - a.y) * ny));
      }
      for (const v of [a, b]) {
        const dx = pos.x - v.x;
        const dy = pos.y - v.y;
        const dist = Math.hypot(dx, dy);
        if (dy > 0 && dist > 1e-9) {
          add(dx / dist, dy / dist, radius - dist);
        }
      }
    }
    return out;
  }

  // Frame point against line: point under line height at its x is inside.
  private pointContacts(): (Contact & { index: number })[] {
    const out: (Contact & { index: number })[] = [];
    for (let i = 0; i < FRAME_POINTS.length; i += 1) {
      const p = this.pointWorld(i);
      const terrain = this.terrainAt(p.x);
      const pen = (terrain.y - p.y) * terrain.ny;
      if (pen > -CONTACT_SKIN) {
        out.push({ index: i, nx: terrain.nx, ny: terrain.ny, pen });
      }
    }
    return out;
  }

  pointWorld(index: number): Vec {
    const f = this.frame;
    const p = FRAME_POINTS[index] ?? { x: 0, y: 0 };
    const c = Math.cos(f.angle);
    const s = Math.sin(f.angle);
    return { x: f.pos.x + p.x * c - p.y * s, y: f.pos.y + p.x * s + p.y * c };
  }

  // A wheel rests on the line while its speed does not point away from it.
  private resting(vel: Vec, cp: Contact): boolean {
    const vn = vel.x * cp.nx + vel.y * cp.ny;
    return cp.pen > -CONTACT_SKIN && vn < CONTACT_SEEK;
  }

  // Pushes each wheel contact out along its normal, removing most speed into ground,
  // then limits friction on slip by friction coefficient times normal impulse.
  private resolve(w: Wheel, pre: Vec): void {
    w.onGround = false;
    for (const cp of this.circleContacts(w.pos, w.radius)) {
      if (!this.resting(w.vel, cp)) {
        continue;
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
  }

  // Point contact acts like wheel contact without spin: the impulse turns and slows the frame;
  // head point alone ends the ride.
  private resolvePoints(pre: { vx: number; vy: number; spin: number }): void {
    const f = this.frame;
    for (const cp of this.pointContacts()) {
      const p = this.pointWorld(cp.index);
      const rx = p.x - f.pos.x;
      const ry = p.y - f.pos.y;
      const cr = rx * cp.ny - ry * cp.nx;
      const vn = f.vel.x * cp.nx + f.vel.y * cp.ny + f.angularVelocity * cr;
      if (!this.resting({ x: f.vel.x - f.angularVelocity * ry, y: f.vel.y + f.angularVelocity * rx }, cp)) {
        continue;
      }
      if (cp.index === HEAD_POINT) {
        this.crashCause ??= 'head';
      }
      const vpre = pre.vx * cp.nx + pre.vy * cp.ny + pre.spin * cr;
      const target = vpre < -BIKE.contactBounceMin ? -BIKE.contactRestitution * vpre : 0;
      const inv = 1 / (1 / f.mass + (cr * cr) / f.inertia);
      const jn = Math.max(0, (target - vn) * inv);
      f.vel.x += (jn / f.mass) * cp.nx;
      f.vel.y += (jn / f.mass) * cp.ny;
      f.angularVelocity += (jn * cr) / f.inertia;
      const tx = cp.ny;
      const ty = -cp.nx;
      const vt = (f.vel.x - f.angularVelocity * ry) * tx + (f.vel.y + f.angularVelocity * rx) * ty;
      const crt = rx * ty - ry * tx;
      const invt = 1 / (1 / f.mass + (crt * crt) / f.inertia);
      let jt = -vt * invt;
      const limit = BIKE.frictionCoefficient * jn;
      if (jt > limit) {
        jt = limit;
      }
      if (jt < -limit) {
        jt = -limit;
      }
      f.vel.x += (jt / f.mass) * tx;
      f.vel.y += (jt / f.mass) * ty;
      f.angularVelocity += (jt * crt) / f.inertia;
    }
  }

  private project(w: Wheel): void {
    for (let iter = 0; iter < 4; iter += 1) {
      const cps = this.circleContacts(w.pos, w.radius);
      let deep = false;
      for (const cp of cps) {
        if (cp.pen > 0) {
          deep = true;
          w.pos.x += cp.nx * cp.pen;
          w.pos.y += cp.ny * cp.pen;
        }
      }
      if (!deep) {
        break;
      }
    }
    const cps = this.circleContacts(w.pos, w.radius);
    w.onGround = cps.some((cp) => this.resting(w.vel, cp));
  }

  // Move the frame so no point stays inside the line: each push shares frame slide and frame
  // turn, then one final lift clears any point a corner still holds.
  private projectPoints(): void {
    const f = this.frame;
    for (let iter = 0; iter < 4; iter += 1) {
      const cps = this.pointContacts();
      let deep = false;
      for (const cp of cps) {
        if (cp.pen <= 0) {
          continue;
        }
        if (cp.index === HEAD_POINT) {
          this.crashCause ??= 'head';
        }
        deep = true;
        const p = this.pointWorld(cp.index);
        const rx = p.x - f.pos.x;
        const ry = p.y - f.pos.y;
        const cr = rx * cp.ny - ry * cp.nx;
        const inv = 1 / (1 / f.mass + (cr * cr) / f.inertia);
        const s = cp.pen * inv;
        f.pos.x += (s * cp.nx) / f.mass;
        f.pos.y += (s * cp.ny) / f.mass;
        f.angle += (s * cr) / f.inertia;
      }
      if (!deep) {
        break;
      }
    }
    let lift = 0;
    for (const cp of this.pointContacts()) {
      const p = this.pointWorld(cp.index);
      lift = Math.max(lift, this.terrainAt(p.x).y - p.y);
    }
    f.pos.y += Math.max(0, lift);
  }
}
