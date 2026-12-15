// Physics layer. World holds track line and bike.
// One step call advances one fixed step with controls.
import { BIKE, GRAVITY, type League } from './inputs.ts';

export interface Vec2 {
  x: number;
  y: number;
}

// Controls: throttle and lean axes, each -1, 0 or 1.
// Lean plus one turns nose down.
export interface Controls {
  throttle: number;
  lean: number;
}

// Nearest line point and normal from solid to body.
interface Contact {
  px: number;
  py: number;
  nx: number;
  ny: number;
}

// Wheel contact state: normal and target normal velocity.
interface ContactState {
  nx: number;
  ny: number;
  target: number;
}

// Wheel axis: point on frame, direction, frame vector.
interface Axis {
  px: number;
  py: number;
  ax: number;
  ay: number;
  cx: number;
  cy: number;
  rpX: number;
  rpY: number;
  cross: number;
  crossC: number;
}

// Spring force on wheel along its axis.
interface Spring {
  fx: number;
  fy: number;
}

export class TrackLine {
  points: Vec2[];

  constructor(points: Vec2[]) {
    this.points = points;
  }

  // Append a point, x greater than last x.
  addPoint(x: number, y: number): void {
    const last = this.points[this.points.length - 1];
    if (last !== undefined && x <= last.x) throw new Error('track x must increase');
    this.points.push({ x, y });
  }

  // Nearest line point to a body, from near segments of its x.
  nearest(x: number, y: number, reach: number): Contact {
    const pts = this.points;
    let lo = 0;
    let hi = pts.length;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      const p = pts[mid];
      if (p !== undefined && p.x < x - reach) lo = mid;
      else hi = mid;
    }
    let best = Infinity;
    let bx = 0;
    let by = 0;
    let gx = 0;
    let gy = 1;
    for (let i = Math.max(0, lo - 1); i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      if (a === undefined || b === undefined) break;
      // Keep one segment past the line, no zero normal.
      if (best !== Infinity && a.x > x + reach) break;
      const abx = b.x - a.x;
      const aby = b.y - a.y;
      const t = Math.max(0, Math.min(1, ((x - a.x) * abx + (y - a.y) * aby) / (abx * abx + aby * aby)));
      const qx = a.x + abx * t;
      const qy = a.y + aby * t;
      const d2 = (x - qx) ** 2 + (y - qy) ** 2;
      if (d2 < best) {
        best = d2;
        bx = qx;
        by = qy;
        const inv = 1 / Math.hypot(abx, aby);
        gx = -aby * inv;
        gy = abx * inv;
      }
    }
    const d = Math.sqrt(best);
    if (d < 1e-9) return { px: bx, py: by, nx: gx, ny: gy };
    const dx = x - bx;
    const dy = y - by;
    // Below-line bodies use the segment free normal.
    if (dx * gx + dy * gy < 0) return { px: bx, py: by, nx: gx, ny: gy };
    return { px: bx, py: by, nx: dx / d, ny: dy / d };
  }
}

export class Wheel {
  x = 0;
  y = 0;
  vx = 0;
  vy = 0;
  radius = BIKE.wheelRadius;
  spinAngle = 0;
  spinRate = 0;
}

export class Bike {
  x = 0;
  y = 0;
  angle = 0;
  vx = 0;
  vy = 0;
  spin = 0;
  front: Wheel = new Wheel();
  rear: Wheel = new Wheel();
  contactFront = false;
  contactRear = false;
}

// Solve small square system a x = v in place.
function solve(a: number[][], v: number[]): number[] {
  const n = v.length;
  for (let p = 0; p < n; p++) {
    let piv = p;
    for (let r = p + 1; r < n; r++) {
      const row = a[r];
      const cur = a[piv];
      if (row !== undefined && cur !== undefined && Math.abs(row[p] ?? 0) > Math.abs(cur[p] ?? 0)) piv = r;
    }
    if (piv !== p) {
      const other = a[piv];
      const tmp = a[p];
      if (other !== undefined) a[p] = other;
      if (tmp !== undefined) a[piv] = tmp;
      const vb = v[p] ?? 0;
      v[p] = v[piv] ?? 0;
      v[piv] = vb;
    }
    const row = a[p];
    if (row === undefined) return v;
    const d = row[p] ?? 0;
    if (d === 0) return v;
    for (let r = 0; r < n; r++) {
      if (r === p) continue;
      const other = a[r];
      if (other === undefined) continue;
      const f = (other[p] ?? 0) / d;
      if (f === 0) continue;
      for (let c = p; c < n; c++) other[c] = (other[c] ?? 0) - f * (row[c] ?? 0);
      v[r] = (v[r] ?? 0) - f * (v[p] ?? 0);
    }
  }
  for (let r = 0; r < n; r++) {
    const row = a[r];
    const d = row === undefined ? 1 : (row[r] ?? 1);
    v[r] = (v[r] ?? 0) / d;
  }
  return v;
}

const WB = BIKE.wheelbase;
const AH = BIKE.anchorHeight;
const NAT = AH + BIKE.sag;
const S_MIN = AH - (2 / 3) * BIKE.travel;
const S_MAX = AH + BIKE.sag;

export class World {
  readonly league: League;
  readonly gravity: number;
  readonly track: TrackLine;
  readonly bike: Bike;
  // Engine ramp, zero to full torque.
  ramp = 0;

  constructor(league: League, gravityLevel: number) {
    this.league = league;
    this.gravity = GRAVITY * gravityLevel;
    this.track = new TrackLine(World.runIn());
    this.bike = new Bike();
    this.restBike();
  }

  // Flat run-in the world starts on.
  private static runIn(): Vec2[] {
    const pts: Vec2[] = [];
    for (let x = -10; x <= 190; x++) pts.push({ x, y: 0 });
    return pts;
  }

  // Bike at rest on line, wheels on line, springs at sag.
  private restBike(): void {
    const b = this.bike;
    b.x = 0;
    b.y = BIKE.wheelRadius;
    b.angle = 0;
    b.vx = 0;
    b.vy = 0;
    b.spin = 0;
    b.rear.x = -WB / 2;
    b.rear.y = BIKE.wheelRadius;
    b.front.x = WB / 2;
    b.front.y = BIKE.wheelRadius;
    b.contactFront = true;
    b.contactRear = true;
  }

  step(controls: Controls): void {
    if (Math.abs(controls.throttle) > 1 || Math.abs(controls.lean) > 1) {
      throw new Error('controls are -1, 0 or 1');
    }
    // Substeps keep wheel travel low, so no wheel passes through line.
    const dt = BIKE.step;
    const n = Math.min(BIKE.subMax, Math.max(1, Math.ceil((this.approach() * dt) / BIKE.subTravel)));
    const h = dt / n;
    for (let k = 0; k < n; k++) this.substep(controls, h);
  }

  // Max speed of wheels toward line, m/s.
  private approach(): number {
    const b = this.bike;
    let v = 0;
    for (const w of [b.front, b.rear]) {
      const c = this.track.nearest(w.x, w.y, w.radius);
      v = Math.max(v, -(w.vx * c.nx + w.vy * c.ny));
    }
    return v;
  }

  private substep(controls: Controls, dt: number): void {
    const b = this.bike;
    const cos = Math.cos(b.angle);
    const sin = Math.sin(b.angle);
    const a1 = this.axis(1, cos, sin);
    const a2 = this.axis(-1, cos, sin);
    const s1 = this.spring(b.front, a1);
    const s2 = this.spring(b.rear, a2);
    // Contact geometry from near segments of each wheel.
    const cf = this.track.nearest(b.front.x, b.front.y, b.front.radius);
    const cr = this.track.nearest(b.rear.x, b.rear.y, b.rear.radius);
    const c1 = this.contactState(b.front, cf);
    const c2 = this.contactState(b.rear, cr);
    // Sum forces and torques from positions: springs and gravity.
    const fx = -s1.fx - s2.fx;
    const fy = -s1.fy - s2.fy;
    const d = this.drive(controls, dt);
    const ft = a1.rpY * s1.fx - a1.rpX * s1.fy + a2.rpY * s2.fx - a2.rpX * s2.fy + d.ft;
    // Update velocities, contact normal forces of step.
    const solved = this.velocities(s1, s2, a1, a2, c1, c2, fx, fy, ft, dt);
    b.rear.spinRate += d.rear;
    b.front.spinRate += d.front;
    // Rolling torque against wheel spin, from the normal impulse.
    // Removes spin to zero, never reverses.
    for (let i = 0; i < 2; i++) {
      const w = i === 0 ? b.front : b.rear;
      const j = i === 0 ? solved.j[0] : solved.j[1];
      if (j !== undefined && j > 0 && w.spinRate !== 0) {
        const kick = (BIKE.rolling * j * w.radius) / BIKE.wheelInertia;
        w.spinRate -= Math.min(kick, Math.abs(w.spinRate)) * Math.sign(w.spinRate);
      }
    }
    // Update positions with new velocities.
    b.x += b.vx * dt;
    b.y += b.vy * dt;
    b.angle += b.spin * dt;
    b.front.x += b.front.vx * dt;
    b.front.y += b.front.vy * dt;
    b.front.spinAngle += b.front.spinRate * dt;
    b.rear.x += b.rear.vx * dt;
    b.rear.y += b.rear.vy * dt;
    b.rear.spinAngle += b.rear.spinRate * dt;
    // Keep each wheel on its axis within travel, then out of line.
    const b1 = this.axis(1, Math.cos(b.angle), Math.sin(b.angle));
    const b2 = this.axis(-1, Math.cos(b.angle), Math.sin(b.angle));
    this.travel(b.front, b1);
    this.travel(b.rear, b2);
    b.contactFront = this.contact(b.front, this.track.nearest(b.front.x, b.front.y, b.front.radius), solved.j[0] ?? 0);
    b.contactRear = this.contact(b.rear, this.track.nearest(b.rear.x, b.rear.y, b.rear.radius), solved.j[1] ?? 0);
  }

  // Engine, brake, lean: frame torque plus wheel spin changes.
  private drive(controls: Controls, dt: number): { ft: number; rear: number; front: number } {
    const b = this.bike;
    const lg = this.league;
    // Throttle ramp, 0.2 s each way.
    if (controls.throttle > 0) this.ramp = Math.min(1, this.ramp + dt / BIKE.ramp);
    else this.ramp = Math.max(0, this.ramp - dt / BIKE.ramp);
    let ft = 0;
    let rear = 0;
    let front = 0;
    // Engine: league wheel torque on rear spin, capped by power over spin,
    // cut above top spin; reaction on the frame.
    const topSpin = lg.topSpeed / BIKE.wheelRadius;
    if (this.ramp > 0 && Math.abs(b.rear.spinRate) < topSpin) {
      let cap = lg.torque;
      if (b.rear.spinRate < 0) cap = Math.min(cap, lg.power / -b.rear.spinRate);
      const tau = Math.min(lg.torque * this.ramp, cap);
      rear -= (tau * dt) / BIKE.wheelInertia; // forward spin is negative
      ft += tau;
    }
    // Brake: league wheel torque on each wheel, toward zero spin, can lock,
    // so grip limits the stop; reaction acts on frame.
    const brake = controls.throttle < 0 ? -controls.throttle * lg.torque : 0;
    if (brake > 0) {
      const kb = (brake * dt) / BIKE.wheelInertia;
      if (b.rear.spinRate !== 0) {
        const dir = Math.sign(b.rear.spinRate);
        rear -= dir * Math.min(kb, Math.abs(b.rear.spinRate));
        ft += dir * brake;
      }
      if (b.front.spinRate !== 0) {
        const dir = Math.sign(b.front.spinRate);
        front -= dir * Math.min(kb, Math.abs(b.front.spinRate));
        ft += dir * brake;
      }
    }
    // Lean: arcade frame torque. Lean plus one turns nose down, torque falls
    // linearly to zero at lean spin limit.
    if (controls.lean !== 0) {
      const dir = -controls.lean;
      const inDir = b.spin * dir;
      const off = inDir > 0 ? Math.max(0, 1 - inDir / lg.leanSpinLimit) : 1;
      ft += lg.leanAccel * off * dir * BIKE.frameInertia;
    }
    return { ft, rear, front };
  }

  // Wheel axis from frame: anchor point and direction.
  private axis(side: number, cos: number, sin: number): Axis {
    const b = this.bike;
    const lpx = side * (WB / 2);
    const px = b.x + lpx * cos - AH * sin;
    const py = b.y + lpx * sin + AH * cos;
    const ax = sin;
    const ay = -cos;
    const rpX = px - b.x;
    const rpY = py - b.y;
    return {
      px,
      py,
      ax,
      ay,
      cx: -ay,
      cy: ax,
      rpX,
      rpY,
      cross: rpX * ay - rpY * ax,
      crossC: rpX * ax + rpY * ay,
    };
  }

  // Compression spring on the wheel axis: pushes away from anchor,
  // slack past natural length, never pulls.
  private spring(w: Wheel, ax: Axis): Spring {
    const s = (w.x - ax.px) * ax.ax + (w.y - ax.py) * ax.ay;
    const comp = NAT - s;
    const f = BIKE.springRate * Math.max(comp, 0);
    return { fx: f * ax.ax, fy: f * ax.ay };
  }

  // Wheel contact state from geometry and velocity.
  private contactState(w: Wheel, c: Contact): ContactState | null {
    // Signed distance: negative below the line.
    const sgn = (w.x - c.px) * c.nx + (w.y - c.py) * c.ny;
    if (sgn > w.radius) return null;
    // Remove most of speed into ground.
    const vn = w.vx * c.nx + w.vy * c.ny;
    const out = vn < 0 ? -BIKE.restitution * vn : 0;
    const target = out < BIKE.bounceSlop ? 0 : out;
    return { nx: c.nx, ny: c.ny, target };
  }

  // Velocity update as one linear system: springs, dampers, axes, contacts.
  // Multipliers are step impulses.
  private velocities(
    s1: Spring,
    s2: Spring,
    a1: Axis,
    a2: Axis,
    c1: ContactState | null,
    c2: ContactState | null,
    fx: number,
    fy: number,
    ft: number,
    dt: number,
  ): { j: [number, number] } {
    const b = this.bike;
    const g = this.gravity;
    const axes: [Axis, Axis] = [a1, a2];
    // Begin with both wheels in contact, drop rejected ones.
    let act: number[] = [];
    if (c1 !== null && c1 !== undefined) act.push(0);
    if (c2 !== null && c2 !== undefined) act.push(1);
    for (let iter = 0; iter < 3; iter++) {
      const m = 9 + act.length;
      const a: number[][] = [];
      const v: number[] = [];
      for (let i = 0; i < m; i++) {
        const row: number[] = [];
        for (let j = 0; j < m; j++) row.push(0);
        a.push(row);
        v.push(0);
      }
      for (let i = 0; i < 7; i++) {
        const row = a[i];
        if (row !== undefined) row[i] = 1;
      }
      const rhs = [
        b.vx + (dt / BIKE.frameMass) * fx,
        b.vy + (dt / BIKE.frameMass) * (fy - BIKE.frameMass * g),
        b.spin + (dt / BIKE.frameInertia) * ft,
        b.front.vx + (dt / BIKE.wheelMass) * s1.fx,
        b.front.vy + (dt / BIKE.wheelMass) * (s1.fy - BIKE.wheelMass * g),
        b.rear.vx + (dt / BIKE.wheelMass) * s2.fx,
        b.rear.vy + (dt / BIKE.wheelMass) * (s2.fy - BIKE.wheelMass * g),
      ];
      for (let i = 0; i < 7; i++) v[i] = rhs[i] ?? 0;
      // Damper on new relative velocity along each axis.
      axes.forEach((ax, i) => {
        const cdt = dt * BIKE.damping;
        const rows = [0, 1, 2, 3 + 2 * i, 4 + 2 * i];
        const cols = [0, 1, 2, 3 + 2 * i, 4 + 2 * i];
        const drel = [-ax.ax, -ax.ay, -ax.cross, ax.ax, ax.ay];
        const rowC = [
          (-cdt / BIKE.frameMass) * ax.ax,
          (-cdt / BIKE.frameMass) * ax.ay,
          (-cdt / BIKE.frameInertia) * ax.cross,
          (cdt / BIKE.wheelMass) * ax.ax,
          (cdt / BIKE.wheelMass) * ax.ay,
        ];
        rows.forEach((r, ri) => {
          cols.forEach((c, ci) => {
            const ar = a[r];
            if (ar === undefined) return;
            ar[c] = (ar[c] ?? 0) + (rowC[ri] ?? 0) * (drel[ci] ?? 0);
          });
        });
      });
      // Wheels stay on their axis; a moving axis sweeps them off anchor,
      // into the constraint. Reaction at wheel. Multiplier: step impulse along axis normal.
      axes.forEach((ax, i) => {
        const w = i === 0 ? b.front : b.rear;
        const s = (w.x - ax.px) * ax.ax + (w.y - ax.py) * ax.ay;
        const row = a[7 + i];
        if (row === undefined) return;
        row[0] = (row[0] ?? 0) - ax.cx;
        row[1] = (row[1] ?? 0) - ax.cy;
        row[2] = (row[2] ?? 0) - (ax.crossC + s);
        row[3 + 2 * i] = (row[3 + 2 * i] ?? 0) + ax.cx;
        row[4 + 2 * i] = (row[4 + 2 * i] ?? 0) + ax.cy;
        const col = 7 + i;
        const fw = a[3 + 2 * i];
        if (fw !== undefined) fw[col] = (fw[col] ?? 0) - ax.cx / BIKE.wheelMass;
        const fw2 = a[4 + 2 * i];
        if (fw2 !== undefined) fw2[col] = (fw2[col] ?? 0) - ax.cy / BIKE.wheelMass;
        const frx = a[0];
        if (frx !== undefined) frx[col] = (frx[col] ?? 0) + ax.cx / BIKE.frameMass;
        const fry = a[1];
        if (fry !== undefined) fry[col] = (fry[col] ?? 0) + ax.cy / BIKE.frameMass;
        const frs = a[2];
        if (frs !== undefined) frs[col] = (frs[col] ?? 0) + (ax.crossC + s) / BIKE.frameInertia;
      });
      // Contact normal forces, from both wheels to none. Multiplier is the
      // step impulse.
      act.forEach((wheel, k) => {
        const c = wheel === 0 ? c1 : c2;
        if (c === null || c === undefined) return;
        const col = 9 + k;
        const rw = a[3 + 2 * wheel];
        if (rw !== undefined) rw[col] = (rw[col] ?? 0) - c.nx / BIKE.wheelMass;
        const rw2 = a[4 + 2 * wheel];
        if (rw2 !== undefined) rw2[col] = (rw2[col] ?? 0) - c.ny / BIKE.wheelMass;
        const rc = a[9 + k];
        if (rc !== undefined) {
          rc[3 + 2 * wheel] = c.nx;
          rc[4 + 2 * wheel] = c.ny;
        }
        v[9 + k] = c.target;
      });
      const x = solve(a, v);
      const j: [number, number] = [0, 0];
      const bad = act.filter((_, k) => (x[9 + k] ?? 0) < -1e-9);
      if (bad.length === 0) {
        for (let k = 0; k < act.length; k++) {
          const wheel = act[k];
          if (wheel !== undefined) j[wheel] = x[9 + k] ?? 0;
        }
        b.vx = x[0] ?? 0;
        b.vy = x[1] ?? 0;
        b.spin = x[2] ?? 0;
        b.front.vx = x[3] ?? 0;
        b.front.vy = x[4] ?? 0;
        b.rear.vx = x[5] ?? 0;
        b.rear.vy = x[6] ?? 0;
        return { j };
      }
      act = act.filter((wheel) => !bad.includes(wheel));
    }
    return { j: [0, 0] };
  }

  // Keep wheel on its axis within travel of suspension.
  private travel(w: Wheel, ax: Axis): void {
    const b = this.bike;
    // Step constraint leaves a small lateral offset; project it out,
    // wheel stays on axis.
    const lat = (w.x - ax.px) * ax.cx + (w.y - ax.py) * ax.cy;
    if (Math.abs(lat) > 1e-9) {
      w.x -= lat * ax.cx;
      w.y -= lat * ax.cy;
    }
    const s = (w.x - ax.px) * ax.ax + (w.y - ax.py) * ax.ay;
    const vpx = b.vx - b.spin * ax.rpY;
    const vpy = b.vy + b.spin * ax.rpX;
    const vrel = (w.vx - vpx) * ax.ax + (w.vy - vpy) * ax.ay;
    if (s > S_MAX) {
      w.x -= (s - S_MAX) * ax.ax;
      w.y -= (s - S_MAX) * ax.ay;
      if (vrel > 0) this.stop(w, ax, vrel);
    } else if (s < S_MIN) {
      w.x -= (s - S_MIN) * ax.ax;
      w.y -= (s - S_MIN) * ax.ay;
      if (vrel < 0) this.stop(w, ax, vrel);
    }
  }

  // Stop at end of travel kills outward velocity along axis.
  private stop(w: Wheel, ax: Axis, vrel: number): void {
    const b = this.bike;
    const k = 1 / BIKE.wheelMass + 1 / BIKE.frameMass + (ax.cross * ax.cross) / BIKE.frameInertia;
    const j = vrel / k;
    w.vx -= (j / BIKE.wheelMass) * ax.ax;
    w.vy -= (j / BIKE.wheelMass) * ax.ay;
    b.vx += (j / BIKE.frameMass) * ax.ax;
    b.vy += (j / BIKE.frameMass) * ax.ay;
    b.spin += (j * ax.cross) / BIKE.frameInertia;
  }

  // Push wheel out along contact normal and grip the slip.
  // Normal impulse of the step limits grip.
  private contact(w: Wheel, c: Contact, j: number): boolean {
    // Signed distance: negative below the line.
    const sgn = (w.x - c.px) * c.nx + (w.y - c.py) * c.ny;
    if (sgn > w.radius) return false;
    const nx = c.nx;
    const ny = c.ny;
    if (sgn < w.radius) {
      w.x += nx * (w.radius - sgn);
      w.y += ny * (w.radius - sgn);
    }
    // Grip on slip of wheel surface against ground.
    const m = BIKE.wheelMass;
    const i = BIKE.wheelInertia;
    const cpx = -nx * w.radius;
    const cpy = -ny * w.radius;
    const vcpX = w.vx - w.spinRate * cpy;
    const vcpY = w.vy + w.spinRate * cpx;
    const vncp = vcpX * nx + vcpY * ny;
    const sx = vcpX - vncp * nx;
    const sy = vcpY - vncp * ny;
    const mt = (m * i) / (i + m * w.radius * w.radius);
    let jx = -sx * mt;
    let jy = -sy * mt;
    // Grip is limited by friction coefficient times normal impulse.
    const cap = BIKE.friction * j;
    const mag = Math.hypot(jx, jy);
    if (mag > cap) {
      const s = cap / mag;
      jx *= s;
      jy *= s;
    }
    w.vx += jx / m;
    w.vy += jy / m;
    w.spinRate += (cpx * jy - cpy * jx) / i;
    return true;
  }
}
