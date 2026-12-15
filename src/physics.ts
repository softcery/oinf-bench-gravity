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

// Crash cause of the ride.
export type Crash = 'head';

// Line feature of a body: point on line, push normal, distance.
interface Feature {
  px: number;
  py: number;
  nx: number;
  ny: number;
  d: number;
}

// One contact of a substep: wheel feature or frame point on line.
interface Contact {
  wheel: number; // -1 frame, 0 front, 1 rear
  nx: number;
  ny: number;
  rx: number;
  ry: number;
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

// Point fixed to frame shape. Local coordinates; frame center at rest is
// 0.33 m above line. Head point ends ride.
export interface FramePoint {
  x: number;
  y: number;
  head: boolean;
}

export const FRAME_POINTS: FramePoint[] = [
  { x: -0.26, y: -0.14, head: false },
  { x: 0, y: -0.18, head: false },
  { x: 0.26, y: -0.14, head: false },
  { x: 0.45, y: 0.8, head: true },
];

const IDLE: Controls = { throttle: 0, lean: 0 };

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

  // First point index with x at or past x minus reach.
  private lo(x: number, reach: number): number {
    const pts = this.points;
    let lo = 0;
    let hi = pts.length;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      const p = pts[mid];
      if (p !== undefined && p.x < x - reach) lo = mid;
      else hi = mid;
    }
    return lo;
  }

  // Closest point of segment i to a body, with the segment free normal.
  private seg(x: number, y: number, i: number): { qx: number; qy: number; gx: number; gy: number; d: number } | null {
    const a = this.points[i];
    const b = this.points[i + 1];
    if (a === undefined || b === undefined) return null;
    const abx = b.x - a.x;
    const aby = b.y - a.y;
    const len = Math.hypot(abx, aby);
    if (len < 1e-9) return null;
    const t = Math.max(0, Math.min(1, ((x - a.x) * abx + (y - a.y) * aby) / (len * len)));
    const qx = a.x + abx * t;
    const qy = a.y + aby * t;
    return { qx, qy, gx: -aby / len, gy: abx / len, d: Math.hypot(x - qx, y - qy) };
  }

  // Every line feature within radius r plus slop of a body, several at once.
  // Body below line uses segment free normal.
  features(x: number, y: number, r: number): Feature[] {
    const out: Feature[] = [];
    let found = false;
    for (let i = Math.max(0, this.lo(x, r + SLOP) - 1); i < this.points.length - 1; i++) {
      const a = this.points[i];
      if (a === undefined) break;
      if (found && a.x > x + r + SLOP) break;
      const s = this.seg(x, y, i);
      if (s === null || s.d > r + SLOP) continue;
      // One contact per line point: a shared end point is one feature.
      let dup = false;
      for (const o of out) {
        if (Math.abs(o.px - s.qx) < 1e-3 && Math.abs(o.py - s.qy) < 1e-3) {
          dup = true;
          break;
        }
      }
      if (dup) continue;
      const dx = x - s.qx;
      const dy = y - s.qy;
      const n = s.d < 1e-9 || dx * s.gx + dy * s.gy < 0 ? { nx: s.gx, ny: s.gy } : { nx: dx / s.d, ny: dy / s.d };
      out.push({ px: s.qx, py: s.qy, nx: n.nx, ny: n.ny, d: s.d });
      found = true;
    }
    return out;
  }

  // Line feature a frame point touches: zero-size point is on line only
  // near it, so a segment counts within FRAME_EPS and not above it.
  point(x: number, y: number): Feature | null {
    let out: Feature | null = null;
    let best = Infinity;
    let i = this.lo(x, FRAME_EPS);
    while (i < this.points.length - 1) {
      const a = this.points[i];
      if (a === undefined || a.x > x + FRAME_EPS) break;
      const s = this.seg(x, y, i);
      if (s !== null && s.d <= FRAME_EPS) {
        if ((x - s.qx) * s.gx + (y - s.qy) * s.gy <= SLOP && s.d < best) {
          best = s.d;
          out = { px: s.qx, py: s.qy, nx: s.gx, ny: s.gy, d: s.d };
        }
      }
      i++;
    }
    return out;
  }

  // Nearest line feature of body, for substep count.
  nearest(x: number, y: number, reach: number): Feature | null {
    let out: Feature | null = null;
    let best = Infinity;
    let found = false;
    for (let i = Math.max(0, this.lo(x, reach) - 1); i < this.points.length - 1; i++) {
      const a = this.points[i];
      if (a === undefined) break;
      if (found && a.x > x + reach) break;
      const s = this.seg(x, y, i);
      if (s === null || s.d > reach) continue;
      if (s.d < best) {
        best = s.d;
        const dx = x - s.qx;
        const dy = y - s.qy;
        const n = s.d < 1e-9 || dx * s.gx + dy * s.gy < 0 ? { nx: s.gx, ny: s.gy } : { nx: dx / s.d, ny: dy / s.d };
        out = { px: s.qx, py: s.qy, nx: n.nx, ny: n.ny, d: s.d };
      }
      found = true;
    }
    return out;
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
  // Any frame point on the line.
  frameContact = false;
}

// Solve small square system a x = v in place.
// A zero column is a free variable, set to zero and left out.
function solve(a: number[][], v: number[]): number[] {
  const n = v.length;
  for (let p = 0; p < n; p++) {
    let piv = -1;
    let best = 1e-12;
    for (let r = p; r < n; r++) {
      const row = a[r];
      if (row !== undefined && Math.abs(row[p] ?? 0) > best) {
        best = Math.abs(row[p] ?? 0);
        piv = r;
      }
    }
    if (piv === -1) {
      // Free variable, set to zero, no elimination needed.
      v[p] = 0;
      continue;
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
    if (d !== 0 && v[r] !== 0) v[r] = (v[r] ?? 0) / d;
  }
  return v;
}

const WB = BIKE.wheelbase;
const AH = BIKE.anchorHeight;
const NAT = AH + BIKE.sag;
const S_MIN = AH - (2 / 3) * BIKE.travel;
const S_MAX = AH + BIKE.sag;
// Contact detection slop: body stays in contact this far past line.
// Push-out keeps body out of line, so slop is clear side only.
const SLOP = 1e-4;
// A frame point is zero size, so it touches the line only near it. This
// must cover the max per-substep crossing (subTravel up to subMax).
const FRAME_EPS = 0.01;

export class World {
  readonly league: League;
  readonly gravity: number;
  readonly track: TrackLine;
  readonly bike: Bike;
  // Engine ramp, zero to full torque.
  ramp = 0;
  // Crash cause, set when head touches line.
  crash: Crash | null = null;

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
    // After crash world steps on and controls do not act.
    const c = this.crash === null ? controls : IDLE;
    // Substeps keep body travel low, so no body passes through line.
    const dt = BIKE.step;
    const n = Math.min(BIKE.subMax, Math.max(1, Math.ceil((this.approach() * dt) / BIKE.subTravel)));
    const h = dt / n;
    for (let k = 0; k < n; k++) this.substep(c, h);
  }

  // Max speed of wheels and frame points toward the line, m/s.
  private approach(): number {
    const b = this.bike;
    let v = 0;
    for (const w of [b.front, b.rear]) {
      const c = this.track.nearest(w.x, w.y, 2);
      if (c !== null) v = Math.max(v, -(w.vx * c.nx + w.vy * c.ny));
    }
    const cos = Math.cos(b.angle);
    const sin = Math.sin(b.angle);
    for (const fp of FRAME_POINTS) {
      const wx = b.x + fp.x * cos - fp.y * sin;
      const wy = b.y + fp.x * sin + fp.y * cos;
      const vpx = b.vx - b.spin * (wy - b.y);
      const vpy = b.vy + b.spin * (wx - b.x);
      const c = this.track.nearest(wx, wy, 2);
      if (c !== null) v = Math.max(v, -(vpx * c.nx + vpy * c.ny));
    }
    return v;
  }

  // Contact target: keep bounce small, kill small impact.
  private target(vn: number): number {
    const out = vn < 0 ? -BIKE.restitution * vn : 0;
    return out < BIKE.bounceSlop ? 0 : out;
  }

  private substep(controls: Controls, dt: number): void {
    const b = this.bike;
    const cos = Math.cos(b.angle);
    const sin = Math.sin(b.angle);
    const a1 = this.axis(1, cos, sin);
    const a2 = this.axis(-1, cos, sin);
    const s1 = this.spring(b.front, a1);
    const s2 = this.spring(b.rear, a2);
    // Contacts: every wheel feature and frame point on line.
    const contacts: Contact[] = [];
    for (const f of this.track.features(b.front.x, b.front.y, b.front.radius)) {
      const vn = b.front.vx * f.nx + b.front.vy * f.ny;
      contacts.push({ wheel: 0, nx: f.nx, ny: f.ny, rx: 0, ry: 0, target: this.target(vn) });
    }
    for (const f of this.track.features(b.rear.x, b.rear.y, b.rear.radius)) {
      const vn = b.rear.vx * f.nx + b.rear.vy * f.ny;
      contacts.push({ wheel: 1, nx: f.nx, ny: f.ny, rx: 0, ry: 0, target: this.target(vn) });
    }
    for (const fp of FRAME_POINTS) {
      const wx = b.x + fp.x * cos - fp.y * sin;
      const wy = b.y + fp.x * sin + fp.y * cos;
      const f = this.track.point(wx, wy);
      if (f === null) continue;
      const vpx = b.vx - b.spin * (wy - b.y);
      const vpy = b.vy + b.spin * (wx - b.x);
      contacts.push({
        wheel: -1,
        nx: f.nx,
        ny: f.ny,
        rx: wx - b.x,
        ry: wy - b.y,
        target: this.target(vpx * f.nx + vpy * f.ny),
      });
    }
    // Sum forces and torques from positions: springs and gravity.
    const fx = -s1.fx - s2.fx;
    const fy = -s1.fy - s2.fy;
    const d = this.drive(controls, dt);
    const ft = a1.rpY * s1.fx - a1.rpX * s1.fy + a2.rpY * s2.fx - a2.rpX * s2.fy + d.ft;
    // Update velocities, contact normal forces of step.
    const solved = this.velocities(s1, s2, a1, a2, contacts, fx, fy, ft, dt);
    b.rear.spinRate += d.rear;
    b.front.spinRate += d.front;
    // Rolling torque against wheel spin, from the normal impulse.
    // Removes spin to zero, never reverses.
    for (let i = 0; i < 2; i++) {
      const w = i === 0 ? b.front : b.rear;
      let j = 0;
      for (let k = 0; k < contacts.length; k++) {
        const c = contacts[k];
        if (c !== undefined && c.wheel === i) j += solved.j[k] ?? 0;
      }
      if (j > 0 && w.spinRate !== 0) {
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
    // Push frame points out of line; head contact crashes.
    this.frameOut();
    // Keep each wheel on its axis within travel, then out of line.
    const b1 = this.axis(1, Math.cos(b.angle), Math.sin(b.angle));
    const b2 = this.axis(-1, Math.cos(b.angle), Math.sin(b.angle));
    this.travel(b.front, b1);
    this.travel(b.rear, b2);
    this.wheelOut(b.front);
    this.wheelOut(b.rear);
    // Grip on the slip of each wheel contact, under the friction limit.
    for (let k = 0; k < contacts.length; k++) {
      const c = contacts[k];
      if (c === undefined || c.wheel < 0) continue;
      const j = solved.j[k] ?? 0;
      if (j > 0) this.grip(c.wheel === 0 ? b.front : b.rear, c, j);
    }
    // Friction on the slip of each frame point, under the friction limit.
    for (let k = 0; k < contacts.length; k++) {
      const c = contacts[k];
      if (c === undefined || c.wheel !== -1) continue;
      const j = solved.j[k] ?? 0;
      if (j > 0) this.frameGrip(c, j);
    }
    b.contactFront = this.track.features(b.front.x, b.front.y, b.front.radius).length > 0;
    b.contactRear = this.track.features(b.rear.x, b.rear.y, b.rear.radius).length > 0;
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
    // Engine: league wheel torque on rear spin, capped by power over spin, cut above top spin; reaction on frame.
    const topSpin = lg.topSpeed / BIKE.wheelRadius;
    if (this.ramp > 0 && Math.abs(b.rear.spinRate) < topSpin) {
      let cap = lg.torque;
      if (b.rear.spinRate < 0) cap = Math.min(cap, lg.power / -b.rear.spinRate);
      const tau = Math.min(lg.torque * this.ramp, cap);
      rear -= (tau * dt) / BIKE.wheelInertia; // forward spin is negative
      ft += tau;
    }
    // Brake: league wheel torque on each wheel toward zero spin, can lock,
    // so grip limits the stop.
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
    // Lean: arcade frame torque. Torque falls linearly to zero at lean spin limit.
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

  // Compression spring on the wheel axis: pushes away from anchor, slack past natural length, never pulls.
  private spring(w: Wheel, ax: Axis): Spring {
    const s = (w.x - ax.px) * ax.ax + (w.y - ax.py) * ax.ay;
    const comp = NAT - s;
    const f = BIKE.springRate * Math.max(comp, 0);
    return { fx: f * ax.ax, fy: f * ax.ay };
  }

  // Velocity update as one linear system: springs, dampers, axes, contacts.
  // Multipliers are step impulses.
  private velocities(
    s1: Spring,
    s2: Spring,
    a1: Axis,
    a2: Axis,
    contacts: Contact[],
    fx: number,
    fy: number,
    ft: number,
    dt: number,
  ): { j: number[] } {
    const b = this.bike;
    const g = this.gravity;
    const axes: [Axis, Axis] = [a1, a2];
    let act: number[] = contacts.map((_, i) => i);
    for (let iter = 0; iter <= contacts.length; iter++) {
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
      // Wheels stay on their axis; a moving axis sweeps them off anchor into the constraint. Reaction at wheel.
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
      // Contact normal forces. Multiplier is the step impulse.
      act.forEach((ci, k) => {
        const c = contacts[ci];
        if (c === undefined) return;
        const col = 9 + k;
        if (c.wheel === 0 || c.wheel === 1) {
          const rw = a[3 + 2 * c.wheel];
          if (rw !== undefined) rw[col] = (rw[col] ?? 0) - c.nx / BIKE.wheelMass;
          const rw2 = a[4 + 2 * c.wheel];
          if (rw2 !== undefined) rw2[col] = (rw2[col] ?? 0) - c.ny / BIKE.wheelMass;
          const rc = a[9 + k];
          if (rc !== undefined) {
            rc[3 + 2 * c.wheel] = c.nx;
            rc[4 + 2 * c.wheel] = c.ny;
          }
        } else {
          const cr = c.rx * c.ny - c.ry * c.nx;
          const rf = a[0];
          if (rf !== undefined) rf[col] = (rf[col] ?? 0) - c.nx / BIKE.frameMass;
          const rf2 = a[1];
          if (rf2 !== undefined) rf2[col] = (rf2[col] ?? 0) - c.ny / BIKE.frameMass;
          const rf3 = a[2];
          if (rf3 !== undefined) rf3[col] = (rf3[col] ?? 0) - cr / BIKE.frameInertia;
          const rc = a[9 + k];
          if (rc !== undefined) {
            rc[0] = c.nx;
            rc[1] = c.ny;
            rc[2] = cr;
          }
        }
        v[9 + k] = c.target;
      });
      const x = solve(a, v);
      const j: number[] = contacts.map(() => 0);
      const bad = act.filter((k) => (x[9 + k] ?? 0) < -1e-9);
      if (bad.length === 0) {
        for (const k of act) j[k] = x[9 + k] ?? 0;
        b.vx = x[0] ?? 0;
        b.vy = x[1] ?? 0;
        b.spin = x[2] ?? 0;
        b.front.vx = x[3] ?? 0;
        b.front.vy = x[4] ?? 0;
        b.rear.vx = x[5] ?? 0;
        b.rear.vy = x[6] ?? 0;
        return { j };
      }
      act = act.filter((k) => !bad.includes(k));
    }
    return { j: contacts.map(() => 0) };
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

  // Push each frame point out of line. Head contact sets crash.
  private frameOut(): void {
    const b = this.bike;
    b.frameContact = false;
    for (let pass = 0; pass < 2; pass++) {
      let moved = false;
      const cos = Math.cos(b.angle);
      const sin = Math.sin(b.angle);
      for (const fp of FRAME_POINTS) {
        const wx = b.x + fp.x * cos - fp.y * sin;
        const wy = b.y + fp.x * sin + fp.y * cos;
        const f = this.track.point(wx, wy);
        if (f === null) continue;
        b.frameContact = true;
        if (fp.head) this.crash = 'head';
        const sgn = (wx - f.px) * f.nx + (wy - f.py) * f.ny;
        if (sgn < 0) {
          b.x -= f.nx * sgn;
          b.y -= f.ny * sgn;
          moved = true;
        }
      }
      if (!moved) break;
    }
  }

  // Push a wheel out of every line feature it overlaps.
  private wheelOut(w: Wheel): void {
    for (let pass = 0; pass < 3; pass++) {
      let worst = 0;
      let wf: Feature | null = null;
      for (const f of this.track.features(w.x, w.y, w.radius)) {
        const pen = w.radius - f.d;
        if (pen > worst) {
          worst = pen;
          wf = f;
        }
      }
      if (wf === null || worst <= 1e-9) return;
      w.x += wf.nx * worst;
      w.y += wf.ny * worst;
    }
  }

  // Grip on slip of wheel contact, under friction limit.
  private grip(w: Wheel, c: Contact, j: number): void {
    const m = BIKE.wheelMass;
    const i = BIKE.wheelInertia;
    const cpx = -c.nx * w.radius;
    const cpy = -c.ny * w.radius;
    const vcpX = w.vx - w.spinRate * cpy;
    const vcpY = w.vy + w.spinRate * cpx;
    const vncp = vcpX * c.nx + vcpY * c.ny;
    const sx = vcpX - vncp * c.nx;
    const sy = vcpY - vncp * c.ny;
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
  }

  // Friction on slip of frame point, under friction limit.
  private frameGrip(c: Contact, j: number): void {
    const b = this.bike;
    const tx = -c.ny;
    const ty = c.nx;
    const vpx = b.vx - b.spin * c.ry;
    const vpy = b.vy + b.spin * c.rx;
    const s = vpx * tx + vpy * ty;
    const ct = c.rx * ty - c.ry * tx;
    const eff = 1 / (1 / BIKE.frameMass + (ct * ct) / BIKE.frameInertia);
    let jt = -s * eff;
    const cap = BIKE.friction * j;
    if (jt > cap) jt = cap;
    if (jt < -cap) jt = -cap;
    b.vx += (jt * tx) / BIKE.frameMass;
    b.vy += (jt * ty) / BIKE.frameMass;
    b.spin += (jt * ct) / BIKE.frameInertia;
  }
}
