// Render layer. Thin line art per frame. Owns camera state. Writes canvas pixels only.

import type { Axis, BikeState, TrackPoint, Vec, World } from './physics.ts';

// Draw reads ride only: world, bike states round last step, ride numbers, the lean command.
export interface RideView {
  world: World;
  prevBike: BikeState;
  // Step fraction, clamped 0..1.
  fraction: number;
  distance: number;
  bestDistance: number;
  message: string;
  // Lean command of the axis, as physics receives it. The rider pose follows it.
  lean: Axis;
}

export interface Renderer {
  draw(view: RideView): void;
}

// Fixed metres fill canvas height; each screen shows same world slice. Bike near 1.3 m takes near one eighth.
const VIEW_METERS = 10;
// Camera spring: critically damped, omega rad per second, world units.
const CAMERA_OMEGA = 6;
// Look-ahead: seconds of velocity, capped in metres.
const LOOKAHEAD_S = 0.4;
const LOOKAHEAD_MAX_M = 3;
// Camera snaps when target lies farther than this, new ride far away.
const SNAP_M = 50;
// Band: back points pull toward zenith above camera; pull gives short joins.
const BAND_ZENITH_M = 60;
const BAND_PULL = 0.012;
// Flag sizes, metres.
const FLAG_HEIGHT_M = 1.6;
const PENNANT_DROP_M = 0.45;
const PENNANT_REACH_M = 0.8;
// Widths: world strokes metres, screen strokes pixels.
const FRONT_LINE_W_M = 0.045;
const BACK_LINE_W_M = 0.022;
const BIKE_LINE_W_M = 0.05;
const FORK_W_M = 0.04;
const SWINGARM_W_M = 0.05;
const BODY_LINE_W_M = 0.028;
const SPOKE_W_M = 0.016;
const HUB_R_M = 0.05;
const HELMET_R_M = 0.105;
const ARM_W_M = 0.045;
const TORSO_W_M = 0.075;
const LEG_W_M = 0.055;
const SHADOW_W_M = 0.045;
const SHADOW_REACH_M = 0.95;
// Shadow: dark at touch, gone past the fade height.
const SHADOW_ALPHA_MAX = 0.5;
const SHADOW_FADE_M = 2.2;
// Rider pose eases toward the lean command with this time constant, seconds.
const RIDER_EASE_TAU_S = 0.22;
const POLE_W_PX = 3;
const COLORS = {
  front: '#00a844',
  back: '#00703c',
  pennant: '#009a38',
  ink: '#000',
  white: '#fff',
  red: '#c92a2a',
  engine: '#8d939c',
  seat: '#23262b',
  suit: '#1f57c4',
  helmet: '#f2c400',
  visor: '#20242c',
  hub: '#7d838c',
  shadow: '70, 74, 80',
};

// Screen map of world points, fixed per draw.
interface Map2D {
  sx(x: number): number;
  sy(y: number): number;
  ppm: number;
}

// Interpolated pose: positions blend straight, angles short, radii from after, spins blend.
interface Pose {
  frameX: number;
  frameY: number;
  frameAngle: number;
  frontX: number;
  frontY: number;
  frontR: number;
  frontSpin: number;
  rearX: number;
  rearY: number;
  rearR: number;
  rearSpin: number;
}

interface CamState {
  x: number;
  y: number;
  vx: number;
  vy: number;
  primed: boolean;
  lastTime: number;
}

function clamp01(t: number): number {
  return Math.max(0, Math.min(1, t));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

// Blend angles short way round circle.
function lerpAngle(a: number, b: number, t: number): number {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

function mixPose(a: BikeState, b: BikeState, t: number): Pose {
  return {
    frameX: lerp(a.frame.pos.x, b.frame.pos.x, t),
    frameY: lerp(a.frame.pos.y, b.frame.pos.y, t),
    frameAngle: lerpAngle(a.frame.angle, b.frame.angle, t),
    frontX: lerp(a.front.pos.x, b.front.pos.x, t),
    frontY: lerp(a.front.pos.y, b.front.pos.y, t),
    frontR: b.front.radius,
    frontSpin: lerp(a.front.spin, b.front.spin, t),
    rearX: lerp(a.rear.pos.x, b.rear.pos.x, t),
    rearY: lerp(a.rear.pos.y, b.rear.pos.y, t),
    rearR: b.rear.radius,
    rearSpin: lerp(a.rear.spin, b.rear.spin, t),
  };
}

// Exact critical damping move per axis over dt; returns position, velocity.
export function dampAxis(pos: number, vel: number, target: number, dt: number): [number, number] {
  const w = CAMERA_OMEGA;
  const e = Math.exp(-w * dt);
  const off = pos - target;
  const b = vel + w * off;
  const nextOff = (off + b * dt) * e;
  const nextVel = b * e - w * nextOff;
  return [target + nextOff, nextVel];
}

// Rider joints in frame-local metres, y up, origin at the COM.
export interface RiderJoints {
  hip: Vec;
  shoulder: Vec;
  head: Vec;
  elbow: Vec;
  hand: Vec;
  knee: Vec;
  foot: Vec;
}

// Pose keyframes in lean order: back, neutral, forward. Hand rests on the grip, foot on the peg.
type Triple = readonly [Vec, Vec, Vec];

const POSE_HIP: Triple = [
  { x: -0.3, y: 0.26 },
  { x: -0.18, y: 0.28 },
  { x: -0.02, y: 0.2 },
];
const POSE_SHOULDER: Triple = [
  { x: -0.4, y: 0.62 },
  { x: -0.16, y: 0.58 },
  { x: 0.06, y: 0.44 },
];
const POSE_HEAD: Triple = [
  { x: -0.44, y: 0.76 },
  { x: -0.16, y: 0.76 },
  { x: 0.1, y: 0.6 },
];
const GRIP: Vec = { x: 0.3, y: 0.44 };
const PEG: Vec = { x: -0.1, y: -0.16 };
// Arm and knee sag off the chord, metres: back leans keep the arms straight.
const ARM_BEND: readonly [number, number, number] = [0.005, 0.06, 0.1];
const KNEE_BEND: readonly [number, number, number] = [0.03, 0.09, 0.13];

function blendTriple(triple: Triple, t: number): Vec {
  const c = Math.max(-1, Math.min(1, t));
  const [back, neutral, forward] = triple;
  return c < 0 ? lerpVec(neutral, back, -c) : lerpVec(neutral, forward, c);
}

function blendNumber(three: readonly [number, number, number], t: number): number {
  const c = Math.max(-1, Math.min(1, t));
  const [back, neutral, forward] = three;
  return c < 0 ? lerp(neutral, back, -c) : lerp(neutral, forward, c);
}

function lerpVec(a: Vec, b: Vec, t: number): Vec {
  return { x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t) };
}

// Joint at chord midpoint, sag pushed along normal aimed at one quarter.
function chordJoint(a: Vec, b: Vec, sag: number, nx: number, ny: number): Vec {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy) || 1;
  let px = dy / len;
  let py = -dx / len;
  if (px * nx + py * ny < 0) {
    px = -px;
    py = -py;
  }
  return { x: (a.x + b.x) / 2 + px * sag, y: (a.y + b.y) / 2 + py * sag };
}

// Rider pose at a lean value: -1 back, 0 neutral, +1 forward, eased along the axis.
export function riderJoints(lean: number): RiderJoints {
  const t = Math.max(-1, Math.min(1, lean));
  const hip = blendTriple(POSE_HIP, t);
  const shoulder = blendTriple(POSE_SHOULDER, t);
  const head = blendTriple(POSE_HEAD, t);
  // Elbow sags below arm chord; knee bulges forward of leg chord.
  const elbow = chordJoint(shoulder, GRIP, blendNumber(ARM_BEND, t), 0, -1);
  const knee = chordJoint(hip, PEG, blendNumber(KNEE_BEND, t), 1, 0);
  return { hip, shoulder, head, elbow, hand: GRIP, knee, foot: PEG };
}

// Exponential ease of rider lean toward target; no overshoot.
export function easeLean(current: number, target: number, dt: number): number {
  if (!(dt > 0)) return current;
  const k = 1 - Math.exp(-dt / RIDER_EASE_TAU_S);
  return current + (target - current) * k;
}

// Shadow tone: dark while a wheel touches, fading to none over the fade height.
export function shadowAlpha(gapM: number): number {
  const t = clamp01(gapM / SHADOW_FADE_M);
  return SHADOW_ALPHA_MAX * (1 - t);
}

// First point index at or past x, line increasing.
function firstIndexAtLeast(track: readonly TrackPoint[], x: number): number {
  let lo = 0;
  let hi = track.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    const p = track[mid];
    if (p && p.x >= x) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}

// Ground height under x, linear between bracketing points.
function groundY(track: readonly TrackPoint[], x: number): number {
  const n = track.length;
  if (n === 0) return 0;
  const first = track[0];
  const last = track[n - 1];
  if (!first || !last) return 0;
  if (x <= first.x) return first.y;
  if (x >= last.x) return last.y;
  const i = firstIndexAtLeast(track, x);
  const p = track[i - 1];
  const q = track[i];
  if (!p || !q) return first.y;
  const t = (x - p.x) / (q.x - p.x);
  return p.y + t * (q.y - p.y);
}

function context2D(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas 2d context is unavailable');
  return ctx;
}

export function createRenderer(canvas: HTMLCanvasElement, dpr: number): Renderer {
  const ctx = context2D(canvas);
  const cam: CamState = { x: 0, y: 0, vx: 0, vy: 0, primed: false, lastTime: 0 };
  // Rider lean eases on the physics clock; primes to the command on first draw.
  let riderLean = 0;
  let leanPrimed = false;
  let leanTime = 0;

  // Camera follows frame centre, look-ahead on physics clock. Jump snaps it.
  function updateCam(pose: Pose, world: World): void {
    const v = world.bike.frame.vel;
    const speed = Math.hypot(v.x, v.y);
    let tx = pose.frameX;
    let ty = pose.frameY;
    if (speed > 0.1) {
      const look = Math.min(speed * LOOKAHEAD_S, LOOKAHEAD_MAX_M);
      tx += (v.x / speed) * look;
      ty += (v.y / speed) * look;
    }
    let dt = world.time - cam.lastTime;
    cam.lastTime = world.time;
    if (!(dt > 0)) dt = 0;
    if (dt > 0.25) dt = 0.25;
    const far = Math.hypot(tx - cam.x, ty - cam.y) > SNAP_M;
    if (!cam.primed || far) {
      cam.x = tx;
      cam.y = ty;
      cam.vx = 0;
      cam.vy = 0;
      cam.primed = true;
      return;
    }
    [cam.x, cam.vx] = dampAxis(cam.x, cam.vx, tx, dt);
    [cam.y, cam.vy] = dampAxis(cam.y, cam.vy, ty, dt);
  }

  // Visible slice, one point past each edge.
  function visibleRange(world: World, ppm: number): [number, number] | null {
    const halfW = canvas.width / dpr / 2 / ppm;
    const lo = Math.max(0, firstIndexAtLeast(world.track, cam.x - halfW - 3) - 1);
    const hi = Math.min(world.track.length - 1, firstIndexAtLeast(world.track, cam.x + halfW + 3) + 1);
    return hi > lo ? [lo, hi] : null;
  }

  // Band: dark back line toward zenith, short joins, bright front line. No fill.
  function drawTerrain(world: World, map: Map2D): void {
    const range = visibleRange(world, map.ppm);
    if (!range) return;
    const [lo, hi] = range;
    const zx = cam.x;
    const zy = cam.y + BAND_ZENITH_M;
    ctx.beginPath();
    for (let i = lo; i <= hi; i++) {
      const p = world.track[i];
      if (!p) continue;
      ctx.moveTo(map.sx(p.x), map.sy(p.y));
      ctx.lineTo(map.sx(p.x + (zx - p.x) * BAND_PULL), map.sy(p.y + (zy - p.y) * BAND_PULL));
    }
    ctx.strokeStyle = COLORS.back;
    ctx.lineWidth = BACK_LINE_W_M * map.ppm;
    ctx.stroke();
    ctx.beginPath();
    for (let i = lo; i <= hi; i++) {
      const p = world.track[i];
      if (!p) continue;
      const px = map.sx(p.x + (zx - p.x) * BAND_PULL);
      const py = map.sy(p.y + (zy - p.y) * BAND_PULL);
      if (i === lo) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.lineWidth = BACK_LINE_W_M * 1.5 * map.ppm;
    ctx.stroke();
    ctx.beginPath();
    for (let i = lo; i <= hi; i++) {
      const p = world.track[i];
      if (!p) continue;
      const px = map.sx(p.x);
      const py = map.sy(p.y);
      if (i === lo) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.strokeStyle = COLORS.front;
    ctx.lineWidth = FRONT_LINE_W_M * map.ppm;
    ctx.stroke();
  }

  // Pennant waves on black pole at start point.
  function drawFlag(world: World, map: Map2D): void {
    const gy = groundY(world.track, 0);
    const topY = gy + FLAG_HEIGHT_M;
    ctx.beginPath();
    ctx.moveTo(map.sx(0), map.sy(gy));
    ctx.lineTo(map.sx(0), map.sy(topY));
    ctx.strokeStyle = COLORS.ink;
    ctx.lineWidth = POLE_W_PX;
    ctx.stroke();
    const t = world.time;
    const tipX = PENNANT_REACH_M + 0.06 * Math.sin(t * 9 + 2);
    const tipY = topY - 0.26 + 0.1 * Math.sin(t * 7);
    ctx.beginPath();
    ctx.moveTo(map.sx(0), map.sy(topY));
    ctx.lineTo(map.sx(0), map.sy(topY - PENNANT_DROP_M));
    ctx.lineTo(map.sx(tipX), map.sy(tipY));
    ctx.closePath();
    ctx.fillStyle = COLORS.pennant;
    ctx.fill();
  }

  // Grey line on track under bike; tone follows wheel gap.
  function drawShadow(world: World, pose: Pose, map: Map2D): void {
    const gapFront = pose.frontY - pose.frontR - groundY(world.track, pose.frontX);
    const gapRear = pose.rearY - pose.rearR - groundY(world.track, pose.rearX);
    const alpha = shadowAlpha(Math.min(gapFront, gapRear));
    if (alpha <= 0.004) return;
    ctx.beginPath();
    const steps = 6;
    for (let i = 0; i <= steps; i++) {
      const x = pose.frameX - SHADOW_REACH_M + (2 * SHADOW_REACH_M * i) / steps;
      const y = groundY(world.track, x) + 0.02;
      if (i === 0) ctx.moveTo(map.sx(x), map.sy(y));
      else ctx.lineTo(map.sx(x), map.sy(y));
    }
    ctx.strokeStyle = `rgba(${COLORS.shadow}, ${alpha.toFixed(3)})`;
    ctx.lineWidth = SHADOW_W_M * map.ppm;
    ctx.stroke();
  }

  // One wheel: white inside masks terrain, black ring, five spokes, grey hub.
  function drawWheel(cx: number, cy: number, r: number, spin: number): void {
    ctx.beginPath();
    ctx.arc(cx, cy, r - 0.02, 0, Math.PI * 2);
    ctx.fillStyle = COLORS.white;
    ctx.fill();
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.strokeStyle = COLORS.ink;
    ctx.lineWidth = BIKE_LINE_W_M;
    ctx.stroke();
    ctx.beginPath();
    for (let k = 0; k < 5; k++) {
      const a = spin + (k * Math.PI * 2) / 5;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      ctx.moveTo(cx + ca * HUB_R_M, cy + sa * HUB_R_M);
      ctx.lineTo(cx + ca * (r - 0.03), cy + sa * (r - 0.03));
    }
    ctx.strokeStyle = COLORS.ink;
    ctx.lineWidth = SPOKE_W_M;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx, cy, HUB_R_M, 0, Math.PI * 2);
    ctx.fillStyle = COLORS.hub;
    ctx.fill();
  }

  function fillPoly(points: readonly Vec[], fill: string): void {
    ctx.beginPath();
    for (let i = 0; i < points.length; i++) {
      const p = points[i];
      if (!p) continue;
      if (i === 0) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    }
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.strokeStyle = COLORS.ink;
    ctx.lineWidth = BODY_LINE_W_M;
    ctx.stroke();
  }

  function strokeSeg(a: Vec, b: Vec, width: number, color: string): void {
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.stroke();
  }

  // Rider of blue suit: leg, torso, neck, arm, then the yellow helmet with a dark visor.
  function drawRider(j: RiderJoints): void {
    strokeSeg(j.hip, j.knee, LEG_W_M, COLORS.suit);
    strokeSeg(j.knee, j.foot, LEG_W_M, COLORS.suit);
    strokeSeg(j.shoulder, j.hip, TORSO_W_M, COLORS.suit);
    strokeSeg(j.shoulder, j.head, 0.05, COLORS.suit);
    strokeSeg(j.shoulder, j.elbow, ARM_W_M, COLORS.suit);
    strokeSeg(j.elbow, j.hand, ARM_W_M, COLORS.suit);
    ctx.beginPath();
    ctx.arc(j.head.x, j.head.y, HELMET_R_M, 0, Math.PI * 2);
    ctx.fillStyle = COLORS.helmet;
    ctx.fill();
    ctx.strokeStyle = COLORS.ink;
    ctx.lineWidth = 0.02;
    ctx.stroke();
    // Visor faces grip; head looks where body leans.
    const a = Math.atan2(j.hand.y - j.head.y, j.hand.x - j.head.x);
    ctx.beginPath();
    ctx.moveTo(j.head.x, j.head.y);
    ctx.arc(j.head.x, j.head.y, HELMET_R_M * 0.96, a - 0.85, a + 0.85);
    ctx.closePath();
    ctx.fillStyle = COLORS.visor;
    ctx.fill();
  }

  // Bike and rider in one transform, the frame pose. Never move a part alone.
  function drawBike(pose: Pose, lean: number, map: Map2D): void {
    ctx.save();
    ctx.translate(map.sx(pose.frameX), map.sy(pose.frameY));
    ctx.scale(map.ppm, -map.ppm);
    ctx.rotate(-pose.frameAngle);
    // Wheel offsets inverse-rotated into frame-local space.
    const c = Math.cos(pose.frameAngle);
    const s = Math.sin(pose.frameAngle);
    const lx = (wx: number, wy: number): number => c * (wx - pose.frameX) + s * (wy - pose.frameY);
    const ly = (wx: number, wy: number): number => -s * (wx - pose.frameX) + c * (wy - pose.frameY);
    const fx = lx(pose.frontX, pose.frontY);
    const fy = ly(pose.frontX, pose.frontY);
    const rx = lx(pose.rearX, pose.rearY);
    const ry = ly(pose.rearX, pose.rearY);
    drawWheel(fx, fy, pose.frontR, pose.frontSpin);
    drawWheel(rx, ry, pose.rearR, pose.rearSpin);
    // Fork and swingarm join frame to wheels.
    const steer: Vec = { x: 0.44, y: 0.16 };
    strokeSeg(steer, { x: fx, y: fy }, FORK_W_M, COLORS.ink);
    strokeSeg({ x: -0.26, y: -0.18 }, { x: rx, y: ry }, SWINGARM_W_M, COLORS.ink);
    // Grey engine marks the physics skid line; red tank and upswept seat sit on it.
    fillPoly(
      [
        { x: -0.3, y: -0.34 },
        { x: 0.3, y: -0.34 },
        { x: 0.32, y: -0.04 },
        { x: -0.24, y: 0.02 },
      ],
      COLORS.engine,
    );
    fillPoly(
      [
        { x: 0.46, y: 0.06 },
        { x: 0.44, y: 0.22 },
        { x: 0.18, y: 0.3 },
        { x: 0.0, y: 0.26 },
        { x: 0.02, y: 0.08 },
      ],
      COLORS.red,
    );
    fillPoly(
      [
        { x: 0.02, y: 0.24 },
        { x: 0.0, y: 0.3 },
        { x: -0.3, y: 0.3 },
        { x: -0.6, y: 0.44 },
        { x: -0.66, y: 0.38 },
        { x: -0.32, y: 0.22 },
      ],
      COLORS.seat,
    );
    // Handlebar rises from steering point to grip.
    strokeSeg(steer, GRIP, FORK_W_M, COLORS.ink);
    drawRider(riderJoints(lean));
    ctx.restore();
  }

  // HUD: distance, best top left; message centred fifth height.
  function drawHud(view: RideView): void {
    const cw = canvas.width / dpr;
    const ch = canvas.height / dpr;
    const hudPx = Math.max(13, Math.round(ch * 0.03));
    ctx.fillStyle = COLORS.ink;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.font = `600 ${hudPx}px system-ui, sans-serif`;
    ctx.fillText(`${view.distance} m`, 12, 10);
    ctx.fillText(`best ${view.bestDistance} m`, 12, 10 + Math.round(hudPx * 1.4));
    if (view.message !== '') {
      const msgPx = Math.max(22, Math.round(ch * 0.055));
      ctx.font = `700 ${msgPx}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(view.message, cw / 2, ch * 0.2);
    }
  }

  function draw(view: RideView): void {
    const pw = canvas.width;
    const ph = canvas.height;
    if (pw === 0 || ph === 0) return;
    // Pixels = window times device pixel ratio; work in CSS pixels.
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, pw, ph);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const ppm = ph / dpr / VIEW_METERS;
    const pose = mixPose(view.prevBike, view.world.bike, clamp01(view.fraction));
    updateCam(pose, view.world);
    // Ease rider pose toward lean command on physics clock.
    let leanDt = view.world.time - leanTime;
    leanTime = view.world.time;
    if (!(leanDt > 0)) leanDt = 0;
    if (leanDt > 0.25) leanDt = 0.25;
    if (!leanPrimed) {
      riderLean = view.lean;
      leanPrimed = true;
    } else {
      riderLean = easeLean(riderLean, view.lean, leanDt);
    }
    const cw = pw / dpr;
    const ch = ph / dpr;
    const map: Map2D = {
      sx: (x: number) => cw / 2 + (x - cam.x) * ppm,
      sy: (y: number) => ch / 2 - (y - cam.y) * ppm,
      ppm,
    };
    drawTerrain(view.world, map);
    drawFlag(view.world, map);
    drawShadow(view.world, pose, map);
    drawBike(pose, riderLean, map);
    drawHud(view);
  }

  return { draw };
}
