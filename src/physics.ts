// Physics layer. Units m, s, kg, rad; y up; CCW positive; no clock, no DOM.

import type { LeagueValues } from './bike-inputs.ts';
import {
  COM_HEIGHT_M,
  FRAME_INERTIA_KG_M2,
  FRAME_MASS_KG,
  FRONT_SPRING_RATE_N_M,
  LEAGUES,
  REAR_SPRING_RATE_N_M,
  REST_SAG_M,
  ROLLING_RESISTANCE_TORQUE_NM,
  SPIN_RAMP_EPS_RAD_S,
  SPRING_FREE_LENGTH_M,
  STANDARD_GRAVITY_MS2,
  STATIC_AXLE_LOAD_N,
  TRAVEL_M,
  TYRE_FRICTION,
  WHEEL_INERTIA_KG_M2,
  WHEEL_MASS_KG,
  WHEEL_RADIUS_M,
  WHEELBASE_M,
} from './bike-inputs.ts';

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

export interface FrameState {
  pos: Vec;
  vel: Vec;
  angle: number;
  angVel: number;
}

export interface WheelState {
  pos: Vec;
  vel: Vec;
  radius: number;
  spin: number;
  spinRate: number;
  // Anchor to wheel distance along the suspension axis, in metres.
  slide: number;
}

export interface BikeState {
  frame: FrameState;
  front: WheelState;
  rear: WheelState;
}

export interface WorldOptions {
  league: LeagueValues;
  gravityLevel: number;
  track: readonly TrackPoint[];
}

export interface World {
  bike: BikeState;
  track: TrackPoint[];
  time: number;
  league: LeagueValues;
  gravityLevel: number;
  addTrackPoints(points: readonly TrackPoint[]): void;
  step(controls: Controls): void;
}

// One fixed step, in seconds. Semi-implicit Euler integration.
export const STEP_DT = 1 / 240;

// Throttle ramp time: engine torque ramps zero to full over this time.
const THROTTLE_RAMP_S = 0.2;

const SLIDE_MIN_M = SPRING_FREE_LENGTH_M - TRAVEL_M;
const SLIDE_MAX_M = SPRING_FREE_LENGTH_M;
const REST_SLIDE_M = SPRING_FREE_LENGTH_M - REST_SAG_M;
const STOP_EPS_M = 1e-4;
// Contact band: resting wheel answers contact every step; projection keeps it out.
const TOUCH_BAND_M = 0.002;
// Zero restitution: contact removes all inward speed.
const RESTITUTION = 0;
const REST_SNAP_V_MS = 0.03;

interface SuspensionCfg {
  anchor: Vec;
  axis: Vec;
  springRate: number;
  damperRate: number;
}

interface WheelRuntime {
  wheel: WheelState;
  cfg: SuspensionCfg;
  fx: number;
  fy: number;
  spinTorque: number;
}

// Two wheel runtimes of one bike.
interface WheelPair {
  front: WheelRuntime;
  rear: WheelRuntime;
}

// Drive state between steps: throttle ramp fraction.
interface DriveState {
  throttleFraction: number;
}

function rot(v: Vec, angle: number): Vec {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return { x: v.x * c - v.y * s, y: v.x * s + v.y * c };
}

function add(a: Vec, b: Vec): Vec {
  return { x: a.x + b.x, y: a.y + b.y };
}

function sub(a: Vec, b: Vec): Vec {
  return { x: a.x - b.x, y: a.y - b.y };
}

function scale(a: Vec, k: number): Vec {
  return { x: a.x * k, y: a.y * k };
}

function dot(a: Vec, b: Vec): number {
  return a.x * b.x + a.y * b.y;
}

function crossZ(a: Vec, b: Vec): number {
  return a.x * b.y - a.y * b.x;
}

// Side view: suspension axes run vertical. Tilted axes preload tyres past friction limit;
// solver then kicks light wheels apart.
const AXIS_DOWN: Vec = { x: 0, y: -1 };

// Anchors: wheel at axle, spring at one third sag, relative to COM mid wheelbase.
const FRONT_ANCHOR: Vec = { x: WHEELBASE_M / 2, y: WHEEL_RADIUS_M + REST_SLIDE_M - COM_HEIGHT_M };
const REAR_ANCHOR: Vec = { x: -WHEELBASE_M / 2, y: WHEEL_RADIUS_M + REST_SLIDE_M - COM_HEIGHT_M };

interface SpringRates {
  front: number;
  rear: number;
}

// Derived: damping ratio 1.5 of wheel mode; damper carries whole landing, no tyre compliance.
const DAMPING_RATIO = 1.5;

function makeSuspension(anchor: Vec, axis: Vec, springRate: number): SuspensionCfg {
  return { anchor, axis, springRate, damperRate: 2 * DAMPING_RATIO * Math.sqrt(springRate * WHEEL_MASS_KG) };
}

// Nearest track point to circle centre, via x window search.
function nearestOnTrack(track: readonly TrackPoint[], cx: number, cy: number, reach: number): Vec | null {
  const n = track.length;
  if (n < 2) return null;
  // First segment whose end reaches window from left.
  let lo = 0;
  let hi = n - 2;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    const end = track[mid + 1];
    if (!end || end.x < cx - reach) lo = mid + 1;
    else hi = mid;
  }
  const first = lo;
  // Last segment whose start stays inside window from right.
  hi = n - 2;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    const start = track[mid];
    if (!start || start.x > cx + reach) hi = mid - 1;
    else lo = mid;
  }
  const last = lo;
  if (first > last) return null;
  let bestDistSq = Infinity;
  let best: Vec | null = null;
  for (let j = first; j <= last; j++) {
    const p = track[j];
    const q = track[j + 1];
    if (!p || !q) continue;
    const dx = q.x - p.x;
    const dy = q.y - p.y;
    const lenSq = dx * dx + dy * dy;
    if (lenSq === 0) continue;
    const t = Math.max(0, Math.min(1, ((cx - p.x) * dx + (cy - p.y) * dy) / lenSq));
    const px = p.x + t * dx;
    const py = p.y + t * dy;
    const distSq = (cx - px) * (cx - px) + (cy - py) * (cy - py);
    if (distSq < bestDistSq) {
      bestDistSq = distSq;
      best = { x: px, y: py };
    }
  }
  return best;
}

function anchorWorld(frame: FrameState, cfg: SuspensionCfg): Vec {
  return add(frame.pos, rot(cfg.anchor, frame.angle));
}

function axisWorld(frame: FrameState, cfg: SuspensionCfg): Vec {
  return rot(cfg.axis, frame.angle);
}

function anchorVelocity(frame: FrameState, anchor: Vec): Vec {
  const arm = sub(anchor, frame.pos);
  return { x: frame.vel.x - frame.angVel * arm.y, y: frame.vel.y + frame.angVel * arm.x };
}

// Inverse effective mass of constraint impulse along dir, wheel to frame.
function constraintDenominator(arm: Vec, dir: Vec): number {
  return 1 / WHEEL_MASS_KG + crossZ(arm, dir) ** 2 / FRAME_INERTIA_KG_M2;
}

function applyImpulse(frame: FrameState, wheel: WheelState, arm: Vec, dir: Vec, lambda: number): void {
  wheel.vel = add(wheel.vel, scale(dir, lambda / WHEEL_MASS_KG));
  frame.vel = sub(frame.vel, scale(dir, lambda / FRAME_MASS_KG));
  frame.angVel -= (lambda * crossZ(arm, dir)) / FRAME_INERTIA_KG_M2;
}

// Pitch inertia of whole bike about frame centre of mass.
// Wheels act as point masses at their offsets; spin stays free on bearing.
function assembledPitchInertia(frame: FrameState, pair: WheelPair): number {
  let inertia = FRAME_INERTIA_KG_M2;
  for (const rt of [pair.front, pair.rear]) {
    const dx = rt.wheel.pos.x - frame.pos.x;
    const dy = rt.wheel.pos.y - frame.pos.y;
    inertia += WHEEL_MASS_KG * (dx * dx + dy * dy);
  }
  return inertia;
}

// Lean falloff: full torque against a counter spin, zero at the lean spin limit.
function leanScale(spin: number, dir: number, limitRadS: number): number {
  const withDir = dir * spin;
  if (withDir <= 0) return 1;
  return Math.max(0, 1 - withDir / limitRadS);
}

// Travel stops and the sliding joint keep each wheel on its axis line.
function solveSlide(frame: FrameState, rt: WheelRuntime): void {
  const { wheel, cfg } = rt;
  const anchor = anchorWorld(frame, cfg);
  const axis = axisWorld(frame, cfg);
  const perp = { x: -axis.y, y: axis.x };
  const arm = sub(anchor, frame.pos);
  let relVel = sub(wheel.vel, anchorVelocity(frame, anchor));
  const slide = dot(sub(wheel.pos, anchor), axis);
  const slideRate = dot(relVel, axis);
  // Stops cancel speed pushing slide past travel ends.
  if ((slide >= SLIDE_MAX_M - STOP_EPS_M && slideRate > 0) || (slide <= SLIDE_MIN_M + STOP_EPS_M && slideRate < 0)) {
    applyImpulse(frame, wheel, arm, axis, -slideRate / constraintDenominator(arm, axis));
    relVel = sub(wheel.vel, anchorVelocity(frame, anchor));
  }
  // Joint cancels cross-axis speed; along-axis speed stays free.
  const jointRate = dot(relVel, perp);
  applyImpulse(frame, wheel, arm, perp, -jointRate / constraintDenominator(arm, perp));
}

// Contact: push speed out of ground, then grip on slip.
function solveContact(world: World, rt: WheelRuntime, h: number): void {
  const { wheel } = rt;
  const near = nearestOnTrack(world.track, wheel.pos.x, wheel.pos.y, wheel.radius + TOUCH_BAND_M);
  if (!near) return;
  const delta = sub(wheel.pos, near);
  const dist = Math.hypot(delta.x, delta.y);
  if (dist >= wheel.radius + TOUCH_BAND_M) return;
  const normal = dist > 1e-9 ? scale(delta, 1 / dist) : { x: 0, y: 1 };
  const tangent = { x: normal.y, y: -normal.x };
  const normalSpeed = dot(wheel.vel, normal);
  // Sustained normal impulse carries static axle load, keeping grip limit true; impact adds.
  const normalImpulse = WHEEL_MASS_KG * Math.max(-normalSpeed, 0) + STATIC_AXLE_LOAD_N * h;
  if (normalSpeed < 0) {
    wheel.vel = sub(wheel.vel, scale(normal, normalSpeed * (1 + RESTITUTION)));
  }
  // Slip = wheel surface speed minus ground speed (zero here).
  const slip = dot(wheel.vel, tangent) + wheel.spinRate * wheel.radius;
  const effectiveMass = 1 / (1 / WHEEL_MASS_KG + wheel.radius ** 2 / WHEEL_INERTIA_KG_M2);
  const gripCap = TYRE_FRICTION * normalImpulse;
  const gripImpulse = Math.max(-gripCap, Math.min(gripCap, -slip * effectiveMass));
  wheel.vel = add(wheel.vel, scale(tangent, gripImpulse / WHEEL_MASS_KG));
  wheel.spinRate += (gripImpulse * wheel.radius) / WHEEL_INERTIA_KG_M2;
}

// Projection: slide onto axis and range, wheel out of track, near-rest snap.
function projectPositions(world: World, rt: WheelRuntime): void {
  const { wheel, cfg } = rt;
  const frame = world.bike.frame;
  const anchor = anchorWorld(frame, cfg);
  const axis = axisWorld(frame, cfg);
  const perp = { x: -axis.y, y: axis.x };
  const rel = sub(wheel.pos, anchor);
  const off = dot(rel, perp);
  wheel.pos = sub(wheel.pos, scale(perp, off));
  const slide = dot(sub(wheel.pos, anchor), axis);
  const clamped = Math.max(SLIDE_MIN_M, Math.min(SLIDE_MAX_M, slide));
  wheel.pos = sub(wheel.pos, scale(axis, slide - clamped));
  wheel.slide = clamped;
  const near = nearestOnTrack(world.track, wheel.pos.x, wheel.pos.y, wheel.radius + TOUCH_BAND_M);
  if (!near) return;
  const delta = sub(wheel.pos, near);
  const dist = Math.hypot(delta.x, delta.y);
  if (dist >= wheel.radius) return;
  const normal = dist > 1e-9 ? scale(delta, 1 / dist) : { x: 0, y: 1 };
  wheel.pos = add(wheel.pos, scale(normal, wheel.radius - dist));
  // Static friction holds barely-moving wheel in contact.
  const tangent = { x: normal.y, y: -normal.x };
  const along = dot(wheel.vel, tangent);
  if (Math.abs(along) < REST_SNAP_V_MS && Math.abs(wheel.spinRate) < REST_SNAP_V_MS / wheel.radius) {
    wheel.vel = sub(wheel.vel, scale(tangent, along));
    wheel.spinRate = 0;
  }
}

function buildWheel(x: number): WheelState {
  return {
    pos: { x, y: WHEEL_RADIUS_M },
    vel: { x: 0, y: 0 },
    radius: WHEEL_RADIUS_M,
    spin: 0,
    spinRate: 0,
    slide: REST_SLIDE_M,
  };
}

function assertTrackShape(track: readonly TrackPoint[], where: string): void {
  if (track.length < 2) throw new Error(`${where}: track needs at least two points`);
  for (let i = 1; i < track.length; i++) {
    const prev = track[i - 1];
    const point = track[i];
    if (!prev || !point) break;
    if (!(point.x > prev.x)) throw new Error(`${where}: track x must strictly increase`);
  }
}

export function createWorld(options: WorldOptions): World {
  return createWorldInternal(options, CALIBRATED_RATES);
}

function createWorldInternal(options: WorldOptions, rates: SpringRates): World {
  const { league, gravityLevel } = options;
  if (!Number.isFinite(gravityLevel) || gravityLevel <= 0) throw new Error('gravityLevel must be positive');
  const track: TrackPoint[] = options.track.map((p) => ({ x: p.x, y: p.y }));
  assertTrackShape(track, 'createWorld');
  const spawnLeft = -WHEELBASE_M / 2 - WHEEL_RADIUS_M;
  const spawnRight = WHEELBASE_M / 2 + WHEEL_RADIUS_M;
  const first = track[0];
  const last = track[track.length - 1];
  if (!first || !last || first.x > spawnLeft || last.x < spawnRight) {
    throw new Error('createWorld: track must span the bike at spawn');
  }

  const bike: BikeState = {
    frame: { pos: { x: 0, y: COM_HEIGHT_M }, vel: { x: 0, y: 0 }, angle: 0, angVel: 0 },
    front: buildWheel(WHEELBASE_M / 2),
    rear: buildWheel(-WHEELBASE_M / 2),
  };
  const wheels: WheelPair = {
    front: {
      wheel: bike.front,
      cfg: makeSuspension(FRONT_ANCHOR, AXIS_DOWN, rates.front),
      fx: 0,
      fy: 0,
      spinTorque: 0,
    },
    rear: {
      wheel: bike.rear,
      cfg: makeSuspension(REAR_ANCHOR, AXIS_DOWN, rates.rear),
      fx: 0,
      fy: 0,
      spinTorque: 0,
    },
  };
  const drive: DriveState = { throttleFraction: 0 };

  const world: World = {
    bike,
    track,
    time: 0,
    league,
    gravityLevel,
    addTrackPoints(points: readonly TrackPoint[]): void {
      assertTrackShape([...world.track, ...points], 'addTrackPoints');
      let x = world.track[world.track.length - 1]?.x ?? -Infinity;
      for (const p of points) {
        if (!(p.x > x)) throw new Error(`addTrackPoints: x must strictly increase past ${x}`);
        world.track.push({ x: p.x, y: p.y });
        x = p.x;
      }
    },
    step(controls: Controls): void {
      advance(world, wheels, STEP_DT, controls, drive);
    },
  };
  return world;
}

// Derived: final rates from assembled model at rest: probe settles, rate scales by sag ratio.
const BASE_RATES: SpringRates = { front: FRONT_SPRING_RATE_N_M, rear: REAR_SPRING_RATE_N_M };
const PROBE_TRACK: TrackPoint[] = [];
for (let x = -10; x <= 10; x += 1) PROBE_TRACK.push({ x, y: 0 });

function calibrateRates(): SpringRates {
  let rates = BASE_RATES;
  for (let pass = 0; pass < 4; pass++) {
    // Probe holds neutral controls, so no drive or lean torque acts here.
    const world = createWorldInternal({ league: LEAGUES['175cc'], gravityLevel: 1, track: PROBE_TRACK }, rates);
    for (let i = 0; i < 480; i++) world.step({ throttle: 0, lean: 0 });
    const sagFront = SPRING_FREE_LENGTH_M - world.bike.front.slide;
    const sagRear = SPRING_FREE_LENGTH_M - world.bike.rear.slide;
    if (sagFront <= 0 || sagRear <= 0) break;
    const settled = Math.abs(sagFront / REST_SAG_M - 1) < 0.01 && Math.abs(sagRear / REST_SAG_M - 1) < 0.01;
    rates = { front: rates.front * (sagFront / REST_SAG_M), rear: rates.rear * (sagRear / REST_SAG_M) };
    if (settled) break;
  }
  return rates;
}
const CALIBRATED_RATES = calibrateRates();

function advance(world: World, wheels: WheelPair, h: number, controls: Controls, drive: DriveState): void {
  const g = STANDARD_GRAVITY_MS2 * world.gravityLevel;
  const frame = world.bike.frame;
  const pairList = [wheels.front, wheels.rear];

  // 1. Forces and torques; gravity on every body.
  let frameFx = 0;
  let frameFy = -FRAME_MASS_KG * g;
  let frameTorque = 0;
  for (const rt of pairList) {
    const anchor = anchorWorld(frame, rt.cfg);
    const axis = axisWorld(frame, rt.cfg);
    const arm = sub(anchor, frame.pos);
    const slide = dot(sub(rt.wheel.pos, anchor), axis);
    const slideRate = dot(sub(rt.wheel.vel, anchorVelocity(frame, anchor)), axis);
    // Spring pushes only compressed; damper works on both strokes.
    const compression = SPRING_FREE_LENGTH_M - slide;
    let axial = 0;
    if (compression > 0) axial += rt.cfg.springRate * compression;
    axial -= rt.cfg.damperRate * slideRate;
    // Rolling torque opposes spin, linear near zero.
    const ramp = Math.max(-1, Math.min(1, rt.wheel.spinRate / SPIN_RAMP_EPS_RAD_S));
    rt.spinTorque = -ROLLING_RESISTANCE_TORQUE_NM * ramp;
    rt.fx = axial * axis.x;
    rt.fy = axial * axis.y - WHEEL_MASS_KG * g;
    frameFx -= axial * axis.x;
    frameFy -= axial * axis.y;
    frameTorque -= axial * crossZ(arm, axis);
  }

  // Engine: one gear. Gas ramps torque over the ramp time; power cap and top
  // spin bound it. Equal reaction acts on frame.
  drive.throttleFraction =
    controls.throttle > 0
      ? Math.min(1, drive.throttleFraction + h / THROTTLE_RAMP_S)
      : Math.max(0, drive.throttleFraction - h / THROTTLE_RAMP_S);
  const rearSpin = Math.abs(wheels.rear.wheel.spinRate);
  const topSpin = world.league.topSpeedMs / wheels.rear.wheel.radius;
  if (drive.throttleFraction > 0 && rearSpin < topSpin) {
    const capped = Math.min(world.league.wheelTorqueNm, world.league.peakPowerW / rearSpin);
    const engine = drive.throttleFraction * capped;
    // Engine turns rear wheel forward; reaction lifts nose.
    wheels.rear.spinTorque -= engine;
    frameTorque += engine;
  }
  // Brake: each wheel takes torque toward zero spin; grip limits stop.
  if (controls.throttle < 0) {
    for (const rt of pairList) {
      const spin = rt.wheel.spinRate;
      if (spin === 0) continue;
      const direction = Math.sign(spin);
      // Guard keeps one step of brake from reversing spin.
      const guard = (Math.abs(spin) * WHEEL_INERTIA_KG_M2) / h;
      const brake = Math.min(world.league.wheelTorqueNm, guard);
      rt.spinTorque -= direction * brake;
      // Reaction presses nose down.
      frameTorque += direction * brake;
    }
  }
  // Lean: arcade torque on frame, on ground and in air.
  if (controls.lean !== 0) {
    const dir = -controls.lean;
    const scale = leanScale(frame.angVel, dir, world.league.leanSpinLimitRadS);
    frameTorque += dir * world.league.leanAccelRadS2 * assembledPitchInertia(frame, wheels) * scale;
  }

  // 2. Velocities from summed forces, semi-implicit Euler.
  frame.vel.x += (frameFx / FRAME_MASS_KG) * h;
  frame.vel.y += (frameFy / FRAME_MASS_KG) * h;
  frame.angVel += (frameTorque / FRAME_INERTIA_KG_M2) * h;
  for (const rt of pairList) {
    rt.wheel.vel.x += (rt.fx / WHEEL_MASS_KG) * h;
    rt.wheel.vel.y += (rt.fy / WHEEL_MASS_KG) * h;
    rt.wheel.spinRate += (rt.spinTorque / WHEEL_INERTIA_KG_M2) * h;
  }

  // 3. Velocity constraints: slides, then contacts.
  for (const rt of pairList) solveSlide(frame, rt);
  for (const rt of pairList) solveContact(world, rt, h);

  // 4. Update positions with the new velocities.
  frame.pos.x += frame.vel.x * h;
  frame.pos.y += frame.vel.y * h;
  frame.angle += frame.angVel * h;
  for (const rt of pairList) {
    rt.wheel.pos.x += rt.wheel.vel.x * h;
    rt.wheel.pos.y += rt.wheel.vel.y * h;
    rt.wheel.spin += rt.wheel.spinRate * h;
  }

  // 5. Position constraints after the move.
  for (const rt of pairList) projectPositions(world, rt);

  world.time += h;
}
