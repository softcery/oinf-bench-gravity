import type { LeagueValues } from './physics-inputs.ts';
import {
  ANCHOR_X_M,
  ANCHOR_Y_M,
  BUMP_STOP_RATE_N_M,
  CO_M_HEIGHT_M,
  DAMPER_N_S_M,
  FIXED_STEP_S,
  FRAME_INERTIA_KG_M2,
  GRAVITY_MS2,
  ROLLING_RESISTANCE,
  SPRING_RATE_N_M,
  SUSPENSION_AXIS_X,
  SUSPENSION_AXIS_Y,
  SUSPENSION_FREE_LENGTH_M,
  SUSPENSION_MAX_M,
  SUSPENSION_MIN_M,
  TOTAL_MASS_KG,
  TYRE_FRICTION,
  WHEEL_INERTIA_FRONT_KG_M2,
  WHEEL_INERTIA_REAR_KG_M2,
  WHEEL_MASS_FRONT_KG,
  WHEEL_MASS_REAR_KG,
  WHEEL_RADIUS_M,
} from './physics-inputs.ts';

export type TrackPoint = { x: number; y: number };

// Two axes, each -1, 0 or +1.
export type Controls = { throttle: number; lean: number };

export type FrameState = { x: number; y: number; vx: number; vy: number; angle: number; omega: number };

export type WheelState = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  spin: number;
  spinAngle: number;
  onGround: boolean;
};

export type BikeState = { frame: FrameState; front: WheelState; rear: WheelState };

// Frame points, fixed to the frame shape, in frame coordinates, metres.
export type FramePointName = 'head' | 'engineRear' | 'engineFront' | 'tail' | 'front';

export const FRAME_POINT_RADIUS_M = 0.05;

export const FRAME_POINTS: readonly { name: FramePointName; x: number; y: number }[] = [
  { name: 'head', x: 0.1, y: 0.75 },
  { name: 'engineRear', x: -0.12, y: -0.42 },
  { name: 'engineFront', x: 0.28, y: -0.42 },
  { name: 'tail', x: -0.62, y: 0.12 },
  { name: 'front', x: 0.72, y: 0.02 },
];

export type World = {
  line: TrackPoint[];
  league: LeagueValues;
  gravityMs2: number;
  // Ramp state of the two throttle directions, each 0 to 1.
  engineRamp: number;
  brakeRamp: number;
  bike: BikeState;
  // Head touch ends the ride; null before any crash.
  crashCause: 'head' | null;
  // Frame point contacts of the last step, one flag per point.
  frameTouches: Record<FramePointName, boolean>;
};

export type StartOptions = { dropHeightM?: number; startSpeedMs?: number };

// Contact band: float noise alone would skip a resting contact.
const TOUCH_EPS_M = 0.0005;

// Contact and the suspension axis solve together, pass over pass (catto2005).
const SOLVER_PASSES = 4;

// Longest travel of one body per substep, small against wheel radius and track parts.
const SUBSTEP_MAX_M = 0.005;
const SUBSTEP_MAX_COUNT = 64;
// Reach of frame points from the frame centre, for the spin share of substep speed.
const ROTATION_REACH_M = 0.8;

const NO_CONTROLS: Controls = { throttle: 0, lean: 0 };

// Throttle ramp time, up and down (gd2004).
const RAMP_S = 0.2;

// Whole-bike pitch inertia: frame rod plus wheel point masses at rest.
const PITCH_INERTIA_KG_M2 =
  FRAME_INERTIA_KG_M2 +
  (WHEEL_MASS_FRONT_KG + WHEEL_MASS_REAR_KG) * (ANCHOR_X_M ** 2 + (CO_M_HEIGHT_M - WHEEL_RADIUS_M) ** 2);

function moveToward(value: number, target: number, maxDelta: number): number {
  if (value < target) return Math.min(target, value + maxDelta);
  if (value > target) return Math.max(target, value - maxDelta);
  return value;
}

type ContactGeom = { nx: number; ny: number; jn: number };

export function createWorld(
  line: TrackPoint[],
  league: LeagueValues,
  gravityLevel: number,
  start: StartOptions = {},
): World {
  const drop = start.dropHeightM ?? 0;
  const speed = start.startSpeedMs ?? 0;
  const wheel = (x: number): WheelState => ({
    x,
    y: WHEEL_RADIUS_M + drop,
    vx: speed,
    vy: 0,
    spin: speed / WHEEL_RADIUS_M,
    spinAngle: 0,
    onGround: false,
  });
  const frameTouches = Object.fromEntries(FRAME_POINTS.map((p) => [p.name, false])) as Record<FramePointName, boolean>;
  return {
    line,
    league,
    gravityMs2: GRAVITY_MS2 * gravityLevel,
    engineRamp: 0,
    brakeRamp: 0,
    crashCause: null,
    frameTouches,
    bike: {
      frame: { x: 0, y: CO_M_HEIGHT_M + drop, vx: speed, vy: 0, angle: 0, omega: 0 },
      front: wheel(ANCHOR_X_M),
      rear: wheel(-ANCHOR_X_M),
    },
  };
}

// One fixed step, split into substeps short enough that no body passes a thin part.
export function stepWorld(world: World, controls: Controls): void {
  const input = world.crashCause === null ? controls : NO_CONTROLS;
  const count = substepCount(world);
  const dt = FIXED_STEP_S / count;
  for (let i = 0; i < count; i += 1) stepOnce(world, dt, input);
}

function substepCount(world: World): number {
  const { frame, front, rear } = world.bike;
  const speed = Math.max(
    Math.hypot(frame.vx, frame.vy),
    Math.hypot(front.vx, front.vy),
    Math.hypot(rear.vx, rear.vy),
    Math.abs(frame.omega) * ROTATION_REACH_M,
  );
  const count = Math.ceil((speed * FIXED_STEP_S) / SUBSTEP_MAX_M);
  return Math.min(SUBSTEP_MAX_COUNT, Math.max(1, count));
}

// One substep of semi-implicit Euler: forces, then velocities, then positions.
function stepOnce(world: World, dt: number, controls: Controls): void {
  const g = world.gravityMs2;
  const { frame, front, rear } = world.bike;
  const league = world.league;

  // Ramps follow the two throttle directions over 0.2 s each (gd2004).
  const rampStep = dt / RAMP_S;
  world.engineRamp = moveToward(world.engineRamp, controls.throttle > 0 ? 1 : 0, rampStep);
  world.brakeRamp = moveToward(world.brakeRamp, controls.throttle < 0 ? 1 : 0, rampStep);

  let fx = 0;
  let fy = -TOTAL_MASS_KG * g;
  let torque = 0;

  // Engine: one gear. Wheel torque, capped by power, cut above top spin.
  const topSpin = league.topSpeedMs / WHEEL_RADIUS_M;
  if (world.engineRamp > 0 && rear.spin <= topSpin) {
    const powerCap = rear.spin > 1e-9 ? league.peakPowerW / rear.spin : Number.POSITIVE_INFINITY;
    const drive = Math.min(league.wheelTorqueNm, powerCap) * world.engineRamp;
    rear.spin += (drive / WHEEL_INERTIA_REAR_KG_M2) * dt;
    // Reaction lifts the nose on ground and in air.
    torque += drive;
  }

  // Brake: torque on each wheel toward zero spin. Grip can lock a wheel.
  const brake = league.wheelTorqueNm * world.brakeRamp;
  if (brake > 0) {
    if (rear.spin > 0) {
      rear.spin = Math.max(0, rear.spin - (brake / WHEEL_INERTIA_REAR_KG_M2) * dt);
      // Reaction drops the nose on ground and in air.
      torque -= brake;
    }
    if (front.spin > 0) {
      front.spin = Math.max(0, front.spin - (brake / WHEEL_INERTIA_FRONT_KG_M2) * dt);
      torque -= brake;
    }
  }

  // Lean: arcade torque, falling to zero at the lean spin limit.
  const leanSign = controls.lean < 0 ? 1 : controls.lean > 0 ? -1 : 0;
  if (leanSign !== 0) {
    const along = leanSign * frame.omega;
    const falloff = Math.max(0, Math.min(1, 1 - along / league.leanSpinLimitRadS));
    torque += league.leanAccelRadS2 * PITCH_INERTIA_KG_M2 * leanSign * falloff;
  }

  const applyWheel = (wheel: WheelState, mass: number, inertia: number, side: 1 | -1): void => {
    const { ax, ay, dx, dy } = suspensionAxis(frame, side);
    const u = (wheel.x - ax) * dx + (wheel.y - ay) * dy;
    const avx = frame.vx - frame.omega * (ay - frame.y);
    const avy = frame.vy + frame.omega * (ax - frame.x);
    const uDot = (wheel.vx - avx) * dx + (wheel.vy - avy) * dy;
    let along = SPRING_RATE_N_M * (SUSPENSION_FREE_LENGTH_M - u) - DAMPER_N_S_M * uDot;
    if (u < SUSPENSION_MIN_M) along += BUMP_STOP_RATE_N_M * (SUSPENSION_MIN_M - u);
    if (u > SUSPENSION_MAX_M) along -= BUMP_STOP_RATE_N_M * (u - SUSPENSION_MAX_M);
    const sx = along * dx;
    const sy = along * dy;
    if (wheel.onGround && wheel.spin !== 0) {
      const load = Math.max(0, mass * g - sy);
      // Impulse never exceeds spin momentum, so spin cannot reverse.
      const impulse = Math.min(ROLLING_RESISTANCE * load * WHEEL_RADIUS_M * dt, Math.abs(wheel.spin) * inertia);
      wheel.spin -= Math.sign(wheel.spin) * (impulse / inertia);
    }
    wheel.vx += (sx / mass) * dt;
    wheel.vy += ((sy - mass * g) / mass) * dt;
    fx -= sx;
    fy -= sy;
    torque += (ay - frame.y) * sx - (ax - frame.x) * sy;
  };

  applyWheel(front, WHEEL_MASS_FRONT_KG, WHEEL_INERTIA_FRONT_KG_M2, 1);
  applyWheel(rear, WHEEL_MASS_REAR_KG, WHEEL_INERTIA_REAR_KG_M2, -1);

  frame.vx += (fx / TOTAL_MASS_KG) * dt;
  frame.vy += (fy / TOTAL_MASS_KG) * dt;
  frame.omega += (torque / FRAME_INERTIA_KG_M2) * dt;

  const frontGeom = contactGeometry(world, front);
  const rearGeom = contactGeometry(world, rear);
  front.onGround = frontGeom !== undefined;
  rear.onGround = rearGeom !== undefined;
  const frameGeom = frameContacts(world);
  for (let pass = 0; pass < SOLVER_PASSES; pass += 1) {
    if (frontGeom) solveContact(front, WHEEL_MASS_FRONT_KG, WHEEL_INERTIA_FRONT_KG_M2, frontGeom);
    if (rearGeom) solveContact(rear, WHEEL_MASS_REAR_KG, WHEEL_INERTIA_REAR_KG_M2, rearGeom);
    for (const contact of frameGeom) solveFrameContact(world.bike.frame, contact);
    constrainToAxis(world, front, WHEEL_MASS_FRONT_KG, 1);
    constrainToAxis(world, rear, WHEEL_MASS_REAR_KG, -1);
  }

  frame.x += frame.vx * dt;
  frame.y += frame.vy * dt;
  frame.angle += frame.omega * dt;
  front.x += front.vx * dt;
  front.y += front.vy * dt;
  front.spinAngle += front.spin * dt;
  rear.x += rear.vx * dt;
  rear.y += rear.vy * dt;
  rear.spinAngle += rear.spin * dt;

  projectAxis(world, front, 1);
  projectContact(world, front);
  projectAxis(world, rear, -1);
  projectContact(world, rear);
  projectFramePoints(world);
}

// Wheel circle against the near segments of the line; solid side below.
function contactGeometry(world: World, wheel: WheelState): ContactGeom | undefined {
  const near = circleContact(world.line, wheel.x, wheel.y, WHEEL_RADIUS_M);
  return near ? { nx: near.nx, ny: near.ny, jn: 0 } : undefined;
}

// Circle against every segment near x, so corners and spikes read at once.
// Closest point clamps to a segment end, covering end points; centres on the solid side get the up normal.
function circleContact(
  line: TrackPoint[],
  x: number,
  y: number,
  radius: number,
): { nx: number; ny: number; pen: number } | undefined {
  const count = line.length;
  const first = line[0];
  const last = line[count - 1];
  if (count < 2 || !first || !last || x < first.x - radius || x > last.x + radius) return undefined;
  const xlo = x - radius - TOUCH_EPS_M;
  const xhi = x + radius + TOUCH_EPS_M;
  let lo = 0;
  let hi = count - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    const p = line[mid];
    if (p !== undefined && p.x < xlo) lo = mid + 1;
    else hi = mid;
  }
  let bestDist = Number.POSITIVE_INFINITY;
  let bestNx = 0;
  let bestNy = 1;
  for (let i = Math.max(0, lo - 1); i < count - 1; i += 1) {
    const a = line[i];
    const b = line[i + 1];
    if (!a || !b || a.x > xhi) break;
    const ex = b.x - a.x;
    const ey = b.y - a.y;
    const len2 = ex * ex + ey * ey;
    let t = len2 > 0 ? ((x - a.x) * ex + (y - a.y) * ey) / len2 : 0;
    t = Math.max(0, Math.min(1, t));
    const ox = x - (a.x + t * ex);
    const oy = y - (a.y + t * ey);
    const dist = Math.hypot(ox, oy);
    if (dist >= bestDist) continue;
    bestDist = dist;
    if (dist > 1e-9 && ex * oy - ey * ox > 0) {
      bestNx = ox / dist;
      bestNy = oy / dist;
    } else {
      // Centre on the line or below it: normal points up along the segment.
      const len = Math.sqrt(len2) || 1;
      bestNx = -ey / len;
      bestNy = ex / len;
    }
  }
  if (bestDist > radius + TOUCH_EPS_M) return undefined;
  return { nx: bestNx, ny: bestNy, pen: radius - bestDist };
}

type FrameContact = { nx: number; ny: number; rx: number; ry: number; jn: number };

// Frame point contacts of this substep, with the head touch as the head crash.
// Frame points turn and slow the bike but do not end the ride.
function frameContacts(world: World): FrameContact[] {
  const { frame } = world.bike;
  const c = Math.cos(frame.angle);
  const s = Math.sin(frame.angle);
  const out: FrameContact[] = [];
  for (const p of FRAME_POINTS) {
    const rx = p.x * c - p.y * s;
    const ry = p.x * s + p.y * c;
    const near = circleContact(world.line, frame.x + rx, frame.y + ry, FRAME_POINT_RADIUS_M);
    world.frameTouches[p.name] = near !== undefined;
    if (p.name === 'head' && near) world.crashCause = 'head';
    if (near) out.push({ nx: near.nx, ny: near.ny, rx, ry, jn: 0 });
  }
  return out;
}

// Normal impulse stops speed into ground; friction on the tangential slip,
// with no spin term, limited by friction times impulse (catto2005).
function solveFrameContact(frame: FrameState, contact: FrameContact): void {
  const { nx, ny, rx, ry } = contact;
  const vn = (frame.vx - frame.omega * ry) * nx + (frame.vy + frame.omega * rx) * ny;
  if (vn < 0) {
    const crossN = rx * ny - ry * nx;
    const invEff = 1 / TOTAL_MASS_KG + (crossN * crossN) / FRAME_INERTIA_KG_M2;
    const jn = -vn / invEff;
    contact.jn = Math.max(contact.jn, jn);
    frame.vx += (jn * nx) / TOTAL_MASS_KG;
    frame.vy += (jn * ny) / TOTAL_MASS_KG;
    frame.omega += (jn * crossN) / FRAME_INERTIA_KG_M2;
  }
  const tx = ny;
  const ty = -nx;
  const vt = (frame.vx - frame.omega * ry) * tx + (frame.vy + frame.omega * rx) * ty;
  const crossT = rx * ty - ry * tx;
  const invEffT = 1 / TOTAL_MASS_KG + (crossT * crossT) / FRAME_INERTIA_KG_M2;
  const limit = TYRE_FRICTION * contact.jn;
  const jt = Math.max(-limit, Math.min(limit, -vt / invEffT));
  frame.vx += (jt * tx) / TOTAL_MASS_KG;
  frame.vy += (jt * ty) / TOTAL_MASS_KG;
  frame.omega += (jt * crossT) / FRAME_INERTIA_KG_M2;
}

// Push each frame point out of the line by moving the frame body.
function projectFramePoints(world: World): void {
  const { frame } = world.bike;
  for (const p of FRAME_POINTS) {
    const c = Math.cos(frame.angle);
    const s = Math.sin(frame.angle);
    const rx = p.x * c - p.y * s;
    const ry = p.x * s + p.y * c;
    const near = circleContact(world.line, frame.x + rx, frame.y + ry, FRAME_POINT_RADIUS_M);
    if (!near || near.pen <= 0) continue;
    const crossN = rx * near.ny - ry * near.nx;
    const invEff = 1 / TOTAL_MASS_KG + (crossN * crossN) / FRAME_INERTIA_KG_M2;
    const lambda = near.pen / invEff;
    frame.x += (lambda * near.nx) / TOTAL_MASS_KG;
    frame.y += (lambda * near.ny) / TOTAL_MASS_KG;
    frame.angle += (lambda * crossN) / FRAME_INERTIA_KG_M2;
  }
}

// Normal impulse stops speed into ground; grip acts on slip, limited by
// friction times impulse (catto2005).
function solveContact(wheel: WheelState, mass: number, inertia: number, geom: ContactGeom): void {
  const { nx, ny } = geom;
  const vn = wheel.vx * nx + wheel.vy * ny;
  if (vn < 0) {
    geom.jn = Math.max(geom.jn, mass * -vn);
    wheel.vx -= nx * vn;
    wheel.vy -= ny * vn;
  }
  const tx = ny;
  const ty = -nx;
  const slip = wheel.vx * tx + wheel.vy * ty - wheel.spin * WHEEL_RADIUS_M;
  const effMass = 1 / (1 / mass + (WHEEL_RADIUS_M * WHEEL_RADIUS_M) / inertia);
  const limit = TYRE_FRICTION * geom.jn;
  const jt = Math.max(-limit, Math.min(limit, -slip * effMass));
  wheel.vx += (jt * tx) / mass;
  wheel.vy += (jt * ty) / mass;
  wheel.spin -= (WHEEL_RADIUS_M * jt) / inertia;
}

// Wheel slides along suspension axis; axis carries side load.
function constrainToAxis(world: World, wheel: WheelState, mass: number, side: 1 | -1): void {
  const { frame } = world.bike;
  const { ax, ay, dx, dy } = suspensionAxis(frame, side);
  const rx = ax - frame.x;
  const ry = ay - frame.y;
  const avx = frame.vx - frame.omega * ry;
  const avy = frame.vy + frame.omega * rx;
  const vPar = (wheel.vx - avx) * dx + (wheel.vy - avy) * dy;
  const px = wheel.vx - avx - vPar * dx;
  const py = wheel.vy - avy - vPar * dy;
  const pLen = Math.hypot(px, py);
  if (pLen > 1e-12) {
    const nx = px / pLen;
    const ny = py / pLen;
    const cross = rx * ny - ry * nx;
    const invEff = 1 / mass + 1 / TOTAL_MASS_KG + (cross * cross) / FRAME_INERTIA_KG_M2;
    const lambda = -pLen / invEff;
    wheel.vx += (lambda * nx) / mass;
    wheel.vy += (lambda * ny) / mass;
    frame.vx -= (lambda * nx) / TOTAL_MASS_KG;
    frame.vy -= (lambda * ny) / TOTAL_MASS_KG;
    frame.omega -= (lambda * cross) / FRAME_INERTIA_KG_M2;
  }
}

function projectAxis(world: World, wheel: WheelState, side: 1 | -1): void {
  const { ax, ay, dx, dy } = suspensionAxis(world.bike.frame, side);
  const u = (wheel.x - ax) * dx + (wheel.y - ay) * dy;
  wheel.x = ax + u * dx;
  wheel.y = ay + u * dy;
}

function projectContact(world: World, wheel: WheelState): void {
  const near = circleContact(world.line, wheel.x, wheel.y, WHEEL_RADIUS_M);
  if (!near || near.pen <= 0) return;
  wheel.x += near.nx * near.pen;
  wheel.y += near.ny * near.pen;
}

// Anchor point and suspension axis of one wheel, in world coordinates.
function suspensionAxis(frame: FrameState, side: 1 | -1): { ax: number; ay: number; dx: number; dy: number } {
  const c = Math.cos(frame.angle);
  const s = Math.sin(frame.angle);
  const lx = side * ANCHOR_X_M;
  return {
    ax: frame.x + lx * c - ANCHOR_Y_M * s,
    ay: frame.y + lx * s + ANCHOR_Y_M * c,
    dx: SUSPENSION_AXIS_X * c - SUSPENSION_AXIS_Y * s,
    dy: SUSPENSION_AXIS_X * s + SUSPENSION_AXIS_Y * c,
  };
}

// Deepest depth any wheel centre or frame point sits below the line, in metres.
// Zero when every body stays outside; the line has no overhangs, so one vertical probe crosses it once.
export function insideDepthM(world: World): number {
  const line = world.line;
  const count = line.length;
  const first = line[0];
  const last = line[count - 1];
  if (count < 2 || !first || !last) return 0;
  const depthAt = (x: number, y: number): number => {
    if (x < first.x || x > last.x) return 0;
    let lo = 0;
    let hi = count - 2;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      const p = line[mid];
      if (p !== undefined && p.x <= x) lo = mid;
      else hi = mid - 1;
    }
    const a = line[lo];
    const b = line[lo + 1];
    if (!a || !b || b.x <= a.x) return 0;
    return a.y + ((b.y - a.y) * (x - a.x)) / (b.x - a.x) - y;
  };
  let depth = 0;
  for (const wheel of [world.bike.front, world.bike.rear]) {
    depth = Math.max(depth, depthAt(wheel.x, wheel.y));
  }
  const c = Math.cos(world.bike.frame.angle);
  const s = Math.sin(world.bike.frame.angle);
  for (const p of FRAME_POINTS) {
    depth = Math.max(depth, depthAt(world.bike.frame.x + p.x * c - p.y * s, world.bike.frame.y + p.x * s + p.y * c));
  }
  return depth;
}

export function suspensionCompressionM(world: World, side: 'front' | 'rear'): number {
  const { ax, ay, dx, dy } = suspensionAxis(world.bike.frame, side === 'front' ? 1 : -1);
  const wheel = side === 'front' ? world.bike.front : world.bike.rear;
  return SUSPENSION_FREE_LENGTH_M - ((wheel.x - ax) * dx + (wheel.y - ay) * dy);
}
