// Physics layer: one trials bike and one rider on one track line.
// Semi-implicit Euler at a fixed step, with contact, grip, engine, brake and lean impulses.

import { derived, type League, sourced } from './inputs.ts';

export interface Vec {
  x: number;
  y: number;
}

export interface TrackPoint {
  x: number;
  y: number;
}

export type Axis = -1 | 0 | 1;

export interface Controls {
  throttle: Axis;
  lean: Axis;
}

export interface FrameBody {
  pos: Vec;
  vel: Vec;
  angle: number;
  angVel: number;
}

export interface WheelBody {
  pos: Vec;
  vel: Vec;
  radius: number;
  spin: number;
  spinRate: number;
  grounded: boolean;
}

export interface BikeState {
  frame: FrameBody;
  front: WheelBody;
  rear: WheelBody;
}

const AXIS: Vec = { x: 0, y: -1 }; // suspension axis points down, from anchor to wheel
const PERP: Vec = { x: 1, y: 0 }; // perpendicular to the axis, toward the nose
const ANCHOR_X = sourced.wheelbaseM / 2; // anchors sit at the wheelbase ends
const TOUCH_SKIN = 0.001; // 1 mm skin keeps a resting contact across steps
const ITERATIONS = 4; // velocity solve passes per step

interface Overlap {
  normal: Vec;
  penetration: number;
}

interface GroundContact {
  normal: Vec;
  tangent: Vec;
  load: number; // normal load for the friction budget, in newtons
  approach: number; // normal speed before the solve, in metres per second
}

interface Suspension {
  axis: Vec;
  perp: Vec;
  anchor: Vec;
  rAnchor: Vec; // anchor offset from the frame centre
  vAnchor: Vec;
  gap: number;
  gapRate: number;
}

function rot(v: Vec, angle: number): Vec {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return { x: v.x * c - v.y * s, y: v.x * s + v.y * c };
}

function cross(ax: number, ay: number, bx: number, by: number): number {
  return ax * by - ay * bx;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

function firstSegmentIndex(points: TrackPoint[], x: number): number {
  let lo = 0;
  let hi = points.length - 2;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    const next = points[mid + 1];
    if (next !== undefined && next.x >= x) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}

function lineHeightAt(points: TrackPoint[], x: number): number {
  const first = points[0];
  const last = points[points.length - 1];
  if (!first || !last || x < first.x || x > last.x) throw new RangeError('the track line must cover the start');
  const index = firstSegmentIndex(points, x);
  const a = points[index];
  const b = points[index + 1];
  if (!a || !b) throw new RangeError('the track line must cover the start');
  const t = (x - a.x) / (b.x - a.x);
  return a.y + t * (b.y - a.y);
}

function restBike(lineY: number): BikeState {
  const wheelY = lineY + sourced.wheelRadiusM;
  const frameY = wheelY + derived.gapRestM;
  const wheel = (x: number): WheelBody => ({
    pos: { x, y: wheelY },
    vel: { x: 0, y: 0 },
    radius: sourced.wheelRadiusM,
    spin: 0,
    spinRate: 0,
    grounded: true, // the bike starts on the line
  });
  return {
    frame: { pos: { x: 0, y: frameY }, vel: { x: 0, y: 0 }, angle: 0, angVel: 0 },
    front: wheel(ANCHOR_X),
    rear: wheel(-ANCHOR_X),
  };
}

export function suspensionGap(bike: BikeState, wheel: 'front' | 'rear'): number {
  const frame = bike.frame;
  const c = Math.cos(frame.angle);
  const s = Math.sin(frame.angle);
  const anchorX = wheel === 'front' ? ANCHOR_X : -ANCHOR_X;
  const dx = bike[wheel].pos.x - (frame.pos.x + anchorX * c);
  const dy = bike[wheel].pos.y - (frame.pos.y + anchorX * s);
  return dx * s - dy * c;
}

export class World {
  readonly bike: BikeState;
  readonly points: TrackPoint[];
  readonly league: League;
  readonly gravityLevel: number;
  readonly stepS: number;

  private readonly gravity: number;
  private readonly invFrameMass: number;
  private readonly invFrameInertia: number;
  private readonly invWheelMass: number;
  private readonly invWheelInertia: number;
  private readonly topSpin: number;
  private throttleRamp = 0; // 0..1 state of the throttle ramp

  constructor(points: readonly TrackPoint[], league: League, gravityLevel: number) {
    if (points.length < 2) throw new RangeError('the track line needs two points');
    const first = points[0];
    const last = points[points.length - 1];
    if (!first || !last || first.x > -ANCHOR_X || last.x < ANCHOR_X) {
      throw new RangeError('the track line must cover the bike at the start');
    }
    for (let i = 1; i < points.length; i++) {
      const prev = points[i - 1];
      const cur = points[i];
      if (!prev || !cur || cur.x <= prev.x) throw new RangeError('track x must strictly increase');
    }
    this.points = points.map((p) => ({ x: p.x, y: p.y }));
    this.league = league;
    this.gravityLevel = gravityLevel;
    this.gravity = sourced.gravityBaseMps2 * gravityLevel;
    this.invFrameMass = 1 / derived.frameMassKg;
    this.invFrameInertia = 1 / derived.frameInertiaKgM2;
    this.invWheelMass = 1 / derived.wheelMassKg;
    this.invWheelInertia = 1 / derived.wheelInertiaKgM2;
    this.topSpin = league.topSpeedKmh / 3.6 / sourced.wheelRadiusM;
    this.stepS = derived.stepS;
    this.bike = restBike(lineHeightAt(this.points, 0));
  }

  addPoints(newPoints: readonly TrackPoint[]): void {
    let last = this.points[this.points.length - 1];
    for (const p of newPoints) {
      if (!last || p.x <= last.x) throw new RangeError('track x must strictly increase');
      this.points.push({ x: p.x, y: p.y });
      last = p;
    }
  }

  step(controls: Controls): void {
    // a step sums forces and torques, moves bodies, then solves contacts
    const h = this.stepS;
    this.integrate(controls, h);
    this.solve(h);
  }

  private integrate(controls: Controls, h: number): void {
    const frame = this.bike.frame;
    const wheels = [this.bike.front, this.bike.rear];
    frame.vel.y -= this.gravity * h;
    let fx = 0;
    let fy = 0;
    let torque = 0;
    for (const wheel of wheels) {
      wheel.vel.y -= this.gravity * h;
      const s = this.suspension(wheel);
      const force = this.suspensionForce(s);
      const wx = force * s.axis.x;
      const wy = force * s.axis.y;
      wheel.vel.x += wx * this.invWheelMass * h;
      wheel.vel.y += wy * this.invWheelMass * h;
      fx -= wx;
      fy -= wy;
      torque += cross(s.rAnchor.x, s.rAnchor.y, -wx, -wy);
      this.rollingDrag(wheel, s, force, h);
    }
    torque += this.drive(controls, h);
    frame.vel.x += fx * this.invFrameMass * h;
    frame.vel.y += fy * this.invFrameMass * h;
    frame.angVel += torque * this.invFrameInertia * h;
    frame.pos.x += frame.vel.x * h;
    frame.pos.y += frame.vel.y * h;
    frame.angle += frame.angVel * h;
    for (const wheel of wheels) {
      wheel.pos.x += wheel.vel.x * h;
      wheel.pos.y += wheel.vel.y * h;
      wheel.spin += wheel.spinRate * h;
    }
  }

  private suspension(wheel: WheelBody): Suspension {
    const frame = this.bike.frame;
    const anchorX = wheel === this.bike.front ? ANCHOR_X : -ANCHOR_X;
    const axis = rot(AXIS, frame.angle);
    const perp = rot(PERP, frame.angle);
    const c = Math.cos(frame.angle);
    const s = Math.sin(frame.angle);
    const rAnchor = { x: anchorX * c, y: anchorX * s };
    const anchor = { x: frame.pos.x + rAnchor.x, y: frame.pos.y + rAnchor.y };
    const vAnchor = { x: frame.vel.x - frame.angVel * rAnchor.y, y: frame.vel.y + frame.angVel * rAnchor.x };
    const dx = wheel.pos.x - anchor.x;
    const dy = wheel.pos.y - anchor.y;
    return {
      axis,
      perp,
      anchor,
      rAnchor,
      vAnchor,
      gap: dx * axis.x + dy * axis.y,
      gapRate: (wheel.vel.x - vAnchor.x) * axis.x + (wheel.vel.y - vAnchor.y) * axis.y,
    };
  }

  private suspensionForce(s: Suspension): number {
    const compression = clamp(derived.gapMaxM - s.gap, 0, sourced.suspensionTravelM);
    return derived.springRateNPerM * compression - derived.damperRateNsPerM * s.gapRate;
  }

  // Engine, brake and lean act on wheel spins and the frame; the method returns the frame torque.
  private drive(controls: Controls, h: number): number {
    const frame = this.bike.frame;
    const rear = this.bike.rear;
    let torque = 0;
    // Throttle ramp rises to full with gas held, and falls to zero on release.
    const target = controls.throttle > 0 ? 1 : 0;
    const rampStep = derived.throttleRampRatePerS * h;
    this.throttleRamp = clamp(this.throttleRamp + clamp(target - this.throttleRamp, -rampStep, rampStep), 0, 1);
    if (this.throttleRamp > 0 && rear.spinRate < this.topSpin) {
      const spin = rear.spinRate;
      const cap = spin > 0 ? this.league.peakPowerW / spin : Infinity;
      // Cut at the top spin stops the torque before spin passes it.
      const stopTau = (this.topSpin - spin) / (this.invWheelInertia * h);
      const tau = Math.min(this.league.wheelTorqueNm * this.throttleRamp, cap, stopTau);
      rear.spinRate += tau * this.invWheelInertia * h;
      torque += tau; // the reaction lifts the nose
    }
    if (controls.throttle < 0) {
      for (const wheel of [this.bike.front, rear]) {
        const spin = wheel.spinRate;
        if (spin === 0) continue;
        const dir = Math.sign(spin);
        // The brake torque stops at zero spin, so it never reverses a wheel.
        const tau = Math.min(this.league.wheelTorqueNm, Math.abs(spin) / (this.invWheelInertia * h));
        wheel.spinRate -= dir * tau * this.invWheelInertia * h;
        torque -= dir * tau; // forward spin takes a nose-down reaction
      }
    }
    if (controls.lean !== 0) {
      const dir = controls.lean < 0 ? 1 : -1; // lean minus one lifts the nose
      const spin = frame.angVel * dir;
      // Torque falls linearly to zero as frame spin reaches the lean spin limit.
      const scale = clamp(1 - Math.max(0, spin) / this.league.leanSpinLimitRadS, 0, 1);
      torque += dir * this.league.leanAccRadS2 * derived.leanInertiaKgM2 * scale;
    }
    return torque;
  }

  private rollingDrag(wheel: WheelBody, s: Suspension, force: number, h: number): void {
    if (!wheel.grounded || wheel.spinRate === 0) return;
    const load = Math.max(0, force * -s.axis.y + derived.wheelMassKg * this.gravity);
    const tau = -Math.sign(wheel.spinRate) * derived.rollingDrag * load * wheel.radius;
    const spin = wheel.spinRate + tau * this.invWheelInertia * h;
    wheel.spinRate = spin * wheel.spinRate < 0 ? 0 : spin; // drag locks a wheel, it does not reverse it
  }

  private solve(h: number): void {
    const front = this.bike.front;
    const rear = this.bike.rear;
    const frontContacts = this.groundContacts(front);
    const rearContacts = this.groundContacts(rear);
    for (let i = 0; i < ITERATIONS; i++) {
      this.solveContact(front, frontContacts, i === 0, h);
      this.solveSlot(front);
      this.solveTravel(front);
      this.solveContact(rear, rearContacts, i === 0, h);
      this.solveSlot(rear);
      this.solveTravel(rear);
    }
    this.solvePositions();
  }

  private groundContacts(wheel: WheelBody): GroundContact[] {
    const s = this.suspension(wheel);
    const force = this.suspensionForce(s);
    const out: GroundContact[] = [];
    for (const hit of this.surfaceHits(wheel, 0)) {
      const n = hit.normal;
      out.push({
        normal: n,
        tangent: { x: n.y, y: -n.x },
        load: Math.max(0, -force * (s.axis.x * n.x + s.axis.y * n.y) + derived.wheelMassKg * this.gravity),
        approach: wheel.vel.x * n.x + wheel.vel.y * n.y,
      });
    }
    return out;
  }

  private surfaceHits(wheel: WheelBody, skin: number): Overlap[] {
    const out: Overlap[] = [];
    const reach = wheel.radius + skin;
    const points = this.points;
    const start = firstSegmentIndex(points, wheel.pos.x - reach);
    for (let i = start; i + 1 < points.length; i++) {
      const a = points[i];
      const b = points[i + 1];
      if (!a || !b || a.x > wheel.pos.x + reach) break;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len2 = dx * dx + dy * dy;
      let t = 0;
      if (len2 > 0) t = clamp(((wheel.pos.x - a.x) * dx + (wheel.pos.y - a.y) * dy) / len2, 0, 1);
      const ox = wheel.pos.x - (a.x + t * dx);
      const oy = wheel.pos.y - (a.y + t * dy);
      const dist = Math.hypot(ox, oy);
      if (dist >= reach) continue;
      let nx: number;
      let ny: number;
      if (dist > 1e-9) {
        nx = ox / dist;
        ny = oy / dist;
      } else {
        const len = Math.sqrt(len2);
        nx = len > 0 ? -dy / len : 0;
        ny = len > 0 ? dx / len : 1;
      }
      out.push({ normal: { x: nx, y: ny }, penetration: wheel.radius - dist });
    }
    return out;
  }

  private solveContact(wheel: WheelBody, contacts: readonly GroundContact[], first: boolean, h: number): void {
    for (const c of contacts) {
      const vn = wheel.vel.x * c.normal.x + wheel.vel.y * c.normal.y;
      if (vn < 0) {
        // restitution acts on a new impact only; a resting contact stops dead
        const bounce = first && !wheel.grounded && c.approach < -derived.restSpeedMps;
        const target = bounce ? -derived.restitution * c.approach : 0;
        const dv = target - vn;
        wheel.vel.x += dv * c.normal.x;
        wheel.vel.y += dv * c.normal.y;
      }
      const slip = wheel.vel.x * c.tangent.x + wheel.vel.y * c.tangent.y - wheel.spinRate * wheel.radius;
      const invMass = this.invWheelMass + wheel.radius * wheel.radius * this.invWheelInertia;
      const budget = sourced.tyreFriction * (c.load * h + derived.wheelMassKg * Math.max(0, -c.approach));
      const j = clamp(-slip / invMass, -budget, budget);
      wheel.vel.x += j * c.tangent.x * this.invWheelMass;
      wheel.vel.y += j * c.tangent.y * this.invWheelMass;
      wheel.spinRate -= j * wheel.radius * this.invWheelInertia;
    }
  }

  private solveSlot(wheel: WheelBody): void {
    const s = this.suspension(wheel);
    const frame = this.bike.frame;
    const vRel = (wheel.vel.x - s.vAnchor.x) * s.perp.x + (wheel.vel.y - s.vAnchor.y) * s.perp.y;
    const lever = cross(s.rAnchor.x, s.rAnchor.y, s.perp.x, s.perp.y);
    const invMass = this.invWheelMass + this.invFrameMass + lever * lever * this.invFrameInertia;
    const lambda = -vRel / invMass;
    wheel.vel.x += lambda * s.perp.x * this.invWheelMass;
    wheel.vel.y += lambda * s.perp.y * this.invWheelMass;
    frame.vel.x -= lambda * s.perp.x * this.invFrameMass;
    frame.vel.y -= lambda * s.perp.y * this.invFrameMass;
    frame.angVel -= lambda * lever * this.invFrameInertia;
  }

  private solveTravel(wheel: WheelBody): void {
    const s = this.suspension(wheel);
    const frame = this.bike.frame;
    const blocked = (s.gap <= derived.gapMinM && s.gapRate < 0) || (s.gap >= derived.gapMaxM && s.gapRate > 0);
    if (!blocked) return;
    const lever = cross(s.rAnchor.x, s.rAnchor.y, s.axis.x, s.axis.y);
    const invMass = this.invWheelMass + this.invFrameMass + lever * lever * this.invFrameInertia;
    const lambda = -s.gapRate / invMass;
    wheel.vel.x += lambda * s.axis.x * this.invWheelMass;
    wheel.vel.y += lambda * s.axis.y * this.invWheelMass;
    frame.vel.x -= lambda * s.axis.x * this.invFrameMass;
    frame.vel.y -= lambda * s.axis.y * this.invFrameMass;
    frame.angVel -= lambda * lever * this.invFrameInertia;
  }

  private solvePositions(): void {
    for (const wheel of [this.bike.front, this.bike.rear]) {
      const onAxis = this.suspension(wheel);
      const off = (wheel.pos.x - onAxis.anchor.x) * onAxis.perp.x + (wheel.pos.y - onAxis.anchor.y) * onAxis.perp.y;
      wheel.pos.x -= off * onAxis.perp.x;
      wheel.pos.y -= off * onAxis.perp.y;
      const gapped = this.suspension(wheel);
      if (gapped.gap < derived.gapMinM) {
        const push = derived.gapMinM - gapped.gap;
        wheel.pos.x += push * gapped.axis.x;
        wheel.pos.y += push * gapped.axis.y;
      } else if (gapped.gap > derived.gapMaxM) {
        const pull = gapped.gap - derived.gapMaxM;
        wheel.pos.x -= pull * gapped.axis.x;
        wheel.pos.y -= pull * gapped.axis.y;
      }
      for (const hit of this.surfaceHits(wheel, 0)) {
        if (hit.penetration <= 0) continue;
        wheel.pos.x += hit.penetration * hit.normal.x;
        wheel.pos.y += hit.penetration * hit.normal.y;
      }
      wheel.grounded = this.surfaceHits(wheel, TOUCH_SKIN).length > 0;
    }
  }
}
