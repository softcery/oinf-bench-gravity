// Render layer: draws one frame of the ride. See docs/spec/render.yaml.

import { type Axis, FIXED_STEP, groundHeight } from './physics.ts';
import { WHEEL_RADIUS, WHEELBASE } from './physics-inputs.ts';
import type { Point } from './tracks.ts';

// One bike state, as the shell snapshots it.
export interface BikeState {
  x: number;
  y: number;
  angle: number;
  frontLen: number;
  rearLen: number;
  frontX: number;
  frontY: number;
  rearX: number;
  rearY: number;
}

// Ride of game.yaml that render reads, with the flag start point.
export interface Ride {
  distance: number;
  best: number;
  message: string;
  startX: number;
}

// One frame of game, as shell sends it.
export interface Frame {
  before: BikeState;
  after: BikeState;
  fraction: number;
  lean: Axis;
  ride: Ride;
  track: Point[];
  width: number;
  height: number;
  dpr: number;
  dt: number;
}

type ToScreen = (v: number) => number;

// Metres that fit in the canvas height. The bike takes about one eighth of it.
const VIEW_HEIGHT_M = 16;
// Camera spring, critically damped, in world units.
const CAM_OMEGA = 4; // rad/s
// Look-ahead in direction of motion, share of second.
const LOOK_AHEAD_S = 0.4;
// Terrain band: back line moves toward point far above camera.
const BAND_DEPTH_M = 0.4;
const SKY_ABOVE_M = 100;
// Start flag: green pennant on black pole.
const POLE_HEIGHT_M = 1.5;
const PENNANT_LENGTH_M = 0.6;
const PENNANT_HEIGHT_M = 0.35;
// Rider pose eases toward the lean axis with this time constant, seconds.
const POSE_TAU_S = 0.18;
// Shadow: gap in metres where the grey line fades to light.
const SHADOW_RANGE_M = 2;
const SHADOW_ALPHA_GROUND = 0.5;
const SHADOW_ALPHA_AIR = 0.12;

const BRIGHT_GREEN = '#00c800';
const DARK_GREEN = '#006400';
const BLACK = '#000';
const WHITE = '#fff';
const BIKE_RED = '#cc1111';
const ENGINE_GREY = '#5a5a5a';
const SEAT_BLACK = '#111';
const SUIT_BLUE = '#1d4ed8';
const HELMET_YELLOW = '#f5c400';
const VISOR_DARK = '#141414';
const SHADOW_GREY = '#4a4a4a';

export class Render {
  private readonly ctx: CanvasRenderingContext2D;
  private camX = 0;
  private camY = 0;
  private camVX = 0;
  private camVY = 0;
  private time = 0;
  private snapCamera = true;
  private pose = 0;

  constructor(ctx: CanvasRenderingContext2D) {
    this.ctx = ctx;
  }

  // New ride snaps camera to bike.
  newRide(): void {
    this.snapCamera = true;
    this.pose = 0;
  }

  draw(frame: Frame): void {
    const w = frame.width;
    const h = frame.height;
    if (w <= 0 || h <= 0) return;
    this.time += frame.dt;
    const ease = 1 - Math.exp(-Math.max(0, frame.dt) / POSE_TAU_S);
    this.pose += (frame.lean - this.pose) * ease;
    const bike = blendStates(frame.before, frame.after, clamp01(frame.fraction));
    // Camera target: frame centre plus look-ahead in direction of motion.
    const velX = (frame.after.x - frame.before.x) / FIXED_STEP;
    const velY = (frame.after.y - frame.before.y) / FIXED_STEP;
    this.moveCamera(bike.x + velX * LOOK_AHEAD_S, bike.y + velY * LOOK_AHEAD_S, frame.dt);
    const scale = h / VIEW_HEIGHT_M;
    const sx = (x: number): number => (x - this.camX) * scale + w / 2;
    const sy = (y: number): number => h / 2 - (y - this.camY) * scale;
    const ctx = this.ctx;
    // Background: plain white.
    ctx.fillStyle = WHITE;
    ctx.fillRect(0, 0, w, h);
    const lw = Math.max(1, 2 * frame.dpr);
    this.drawTerrain(frame.track, w, scale, sx, sy, lw);
    this.drawFlag(frame.track, frame.ride.startX, w, sx, sy, lw);
    this.drawShadow(bike, frame.track, sx, sy, lw);
    this.drawBike(bike, this.pose, scale, sx, sy, lw);
    this.drawHud(frame.ride, w, h, frame.dpr);
  }

  // Moves camera by critically damped spring, world units.
  private moveCamera(tx: number, ty: number, dt: number): void {
    if (this.snapCamera) {
      this.camX = tx;
      this.camY = ty;
      this.camVX = 0;
      this.camVY = 0;
      this.snapCamera = false;
      return;
    }
    if (dt <= 0) return;
    const e = Math.exp(-CAM_OMEGA * dt);
    const ax = this.camX - tx;
    const bx = this.camVX + CAM_OMEGA * ax;
    this.camX = tx + (ax + bx * dt) * e;
    this.camVX = (bx - CAM_OMEGA * (ax + bx * dt)) * e;
    const ay = this.camY - ty;
    const by = this.camVY + CAM_OMEGA * ay;
    this.camY = ty + (ay + by * dt) * e;
    this.camVY = (by - CAM_OMEGA * (ay + by * dt)) * e;
  }

  // Terrain band: front line bright green, back line and rungs dark green, no fill.
  private drawTerrain(track: Point[], w: number, scale: number, sx: ToScreen, sy: ToScreen, lw: number): void {
    const n = track.length;
    if (n < 2) return;
    const ctx = this.ctx;
    const halfView = w / (2 * scale) + 2; // metres, margin of two
    const left = this.camX - halfView;
    const right = this.camX + halfView;
    // Last point at or before the left edge.
    let lo = 0;
    let hi = n - 1;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      const p = track[mid];
      if (!p) break;
      if (p.x <= left) lo = mid;
      else hi = mid;
    }
    const skyX = this.camX;
    const skyY = this.camY + SKY_ABOVE_M;
    ctx.lineWidth = lw;
    // Back line and a short rung at each front point.
    ctx.strokeStyle = DARK_GREEN;
    ctx.beginPath();
    let started = false;
    for (let i = Math.max(0, lo - 1); i < n; i++) {
      const p = track[i];
      if (!p || p.x > right) break;
      const dx = skyX - p.x;
      const dy = skyY - p.y;
      const len = Math.hypot(dx, dy);
      if (len <= 1e-9) continue;
      const bx = p.x + (dx / len) * BAND_DEPTH_M;
      const by = p.y + (dy / len) * BAND_DEPTH_M;
      if (!started) {
        ctx.moveTo(sx(bx), sy(by));
        started = true;
      } else {
        ctx.lineTo(sx(bx), sy(by));
      }
      ctx.moveTo(sx(p.x), sy(p.y));
      ctx.lineTo(sx(bx), sy(by));
    }
    ctx.stroke();
    // Front line, the track line.
    ctx.strokeStyle = BRIGHT_GREEN;
    ctx.beginPath();
    let frontStarted = false;
    for (let i = Math.max(0, lo - 1); i < n; i++) {
      const p = track[i];
      if (!p || p.x > right) break;
      if (!frontStarted) {
        ctx.moveTo(sx(p.x), sy(p.y));
        frontStarted = true;
      } else {
        ctx.lineTo(sx(p.x), sy(p.y));
      }
    }
    ctx.stroke();
  }

  // Start flag at the start point: black pole on the line, green pennant waves.
  private drawFlag(track: Point[], startX: number, w: number, sx: ToScreen, sy: ToScreen, lw: number): void {
    const ctx = this.ctx;
    const px = sx(startX);
    if (px < -4 || px > w + 4) return;
    const gy = groundHeight(track, startX);
    const top = gy + POLE_HEIGHT_M;
    ctx.strokeStyle = BLACK;
    ctx.lineWidth = lw;
    ctx.beginPath();
    ctx.moveTo(sx(startX), sy(gy));
    ctx.lineTo(sx(startX), sy(top));
    ctx.stroke();
    const wave = Math.sin(this.time * 5.5);
    const wave2 = Math.sin(this.time * 5.5 + 1.3);
    ctx.fillStyle = BRIGHT_GREEN;
    ctx.beginPath();
    ctx.moveTo(sx(startX), sy(top));
    ctx.lineTo(sx(startX + PENNANT_LENGTH_M + 0.08 * wave), sy(top - PENNANT_HEIGHT_M / 2 + 0.06 * wave2));
    ctx.lineTo(sx(startX), sy(top - PENNANT_HEIGHT_M));
    ctx.closePath();
    ctx.fill();
  }

  // Shadow on the track under the bike: dark at contact, light with height.
  private drawShadow(bike: BikeState, track: Point[], sx: ToScreen, sy: ToScreen, lw: number): void {
    const frontGap = bike.frontY - WHEEL_RADIUS - groundHeight(track, bike.frontX);
    const rearGap = bike.rearY - WHEEL_RADIUS - groundHeight(track, bike.rearX);
    const gap = Math.max(0, Math.min(frontGap, rearGap));
    const x0 = Math.min(bike.frontX, bike.rearX) - 0.15;
    const x1 = Math.max(bike.frontX, bike.rearX) + 0.15;
    if (x1 <= x0) return;
    const alpha = SHADOW_ALPHA_GROUND + (SHADOW_ALPHA_AIR - SHADOW_ALPHA_GROUND) * clamp01(gap / SHADOW_RANGE_M);
    const ctx = this.ctx;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = SHADOW_GREY;
    ctx.lineWidth = 2 * lw;
    ctx.beginPath();
    const step = 0.12;
    let first = true;
    for (let x = x0; x <= x1 + 1e-9; x += step) {
      const y = groundHeight(track, x) + 0.02;
      if (first) {
        ctx.moveTo(sx(x), sy(y));
        first = false;
      } else {
        ctx.lineTo(sx(x), sy(y));
      }
    }
    ctx.stroke();
    ctx.restore();
  }

  // Bike and rider in one transform, the frame pose. Local metres, y up.
  private drawBike(bike: BikeState, pose: number, scale: number, sx: ToScreen, sy: ToScreen, lw: number): void {
    const ctx = this.ctx;
    const s = scale;
    const halfBase = WHEELBASE / 2;
    ctx.save();
    ctx.translate(sx(bike.x), sy(bike.y));
    ctx.rotate(-bike.angle);
    const seg = (x1: number, y1: number, x2: number, y2: number): void => {
      ctx.beginPath();
      ctx.moveTo(x1 * s, -y1 * s);
      ctx.lineTo(x2 * s, -y2 * s);
      ctx.stroke();
    };
    const poly = (pts: number[], close: boolean): void => {
      ctx.beginPath();
      for (let i = 0; i + 1 < pts.length; i += 2) {
        const x = pts[i] ?? 0;
        const y = pts[i + 1] ?? 0;
        if (i === 0) ctx.moveTo(x * s, -y * s);
        else ctx.lineTo(x * s, -y * s);
      }
      if (close) ctx.closePath();
    };
    // Wheels: black rings at suspension ends.
    ctx.strokeStyle = BLACK;
    ctx.lineWidth = lw;
    ctx.beginPath();
    ctx.arc(halfBase * s, bike.frontLen * s, WHEEL_RADIUS * s, 0, 2 * Math.PI);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(-halfBase * s, bike.rearLen * s, WHEEL_RADIUS * s, 0, 2 * Math.PI);
    ctx.stroke();
    // Fork and swingarm lines join frame to wheels.
    ctx.lineWidth = Math.max(1, 0.03 * s);
    seg(0.44, 0.16, halfBase, -bike.frontLen);
    seg(-0.16, -0.06, -halfBase, -bike.rearLen);
    // Grey engine box under the frame centre.
    ctx.fillStyle = ENGINE_GREY;
    poly([-0.2, -0.3, 0.16, -0.3, 0.16, 0.04, -0.2, 0.04], true);
    ctx.fill();
    ctx.lineWidth = Math.max(1, 0.015 * s);
    ctx.stroke();
    // Red tank between seat and handlebar.
    ctx.fillStyle = BIKE_RED;
    poly([-0.14, 0.06, 0.3, 0.1, 0.34, 0.26, 0.1, 0.36, -0.14, 0.3], true);
    ctx.fill();
    ctx.stroke();
    // Seat with an upswept tail.
    ctx.strokeStyle = SEAT_BLACK;
    ctx.lineWidth = Math.max(1, 0.075 * s);
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(-0.1 * s, -0.3 * s);
    ctx.lineTo(-0.48 * s, -0.32 * s);
    ctx.lineTo(-0.64 * s, -0.48 * s);
    ctx.stroke();
    // Handlebar.
    ctx.strokeStyle = BLACK;
    ctx.lineWidth = Math.max(1, 0.035 * s);
    seg(0.42, 0.02, 0.54, 0.3);
    this.drawRider(pose, s);
    ctx.restore();
  }

  // Rider: blue suit, yellow helmet, dark visor. Inside the frame transform.
  private drawRider(pose: number, s: number): void {
    const ctx = this.ctx;
    const j = riderJoints(pose);
    ctx.strokeStyle = SUIT_BLUE;
    ctx.lineCap = 'round';
    ctx.lineWidth = Math.max(1.5, 0.06 * s);
    // Torso from the hip to the shoulder.
    ctx.beginPath();
    ctx.moveTo(j.hipX * s, -j.hipY * s);
    ctx.lineTo(j.shX * s, -j.shY * s);
    ctx.stroke();
    // Arm to grip, elbow bend follows pose.
    const adx = HAND_X - j.shX;
    const ady = HAND_Y - j.shY;
    const alen = Math.hypot(adx, ady) || 1;
    const ex = (j.shX + HAND_X) / 2 + (ady / alen) * j.arm;
    const ey = (j.shY + HAND_Y) / 2 - (adx / alen) * j.arm;
    ctx.beginPath();
    ctx.moveTo(j.shX * s, -j.shY * s);
    ctx.lineTo(ex * s, -ey * s);
    ctx.lineTo(HAND_X * s, -HAND_Y * s);
    ctx.stroke();
    // Leg to peg, knee bend follows pose.
    const kdx = FOOT_X - j.hipX;
    const kdy = FOOT_Y - j.hipY;
    const klen = Math.hypot(kdx, kdy) || 1;
    const kx = (j.hipX + FOOT_X) / 2 - (kdy / klen) * j.knee;
    const ky = (j.hipY + FOOT_Y) / 2 + (kdx / klen) * j.knee;
    ctx.beginPath();
    ctx.moveTo(j.hipX * s, -j.hipY * s);
    ctx.lineTo(kx * s, -ky * s);
    ctx.lineTo(FOOT_X * s, -FOOT_Y * s);
    ctx.stroke();
    // Helmet: yellow circle, dark visor band at the front.
    ctx.fillStyle = HELMET_YELLOW;
    ctx.beginPath();
    ctx.arc(j.headX * s, -j.headY * s, HELMET_R_M * s, 0, 2 * Math.PI);
    ctx.fill();
    ctx.fillStyle = VISOR_DARK;
    ctx.beginPath();
    const steps = 6;
    for (let i = 0; i <= steps; i++) {
      const a = -VISOR_SPREAD + (2 * VISOR_SPREAD * i) / steps;
      const vx = j.headX + Math.cos(a) * HELMET_R_M;
      const vy = j.headY + Math.sin(a) * HELMET_R_M;
      if (i === 0) ctx.moveTo(vx * s, -vy * s);
      else ctx.lineTo(vx * s, -vy * s);
    }
    for (let i = steps; i >= 0; i--) {
      const a = -VISOR_SPREAD + (2 * VISOR_SPREAD * i) / steps;
      ctx.lineTo((j.headX + Math.cos(a) * VISOR_INNER_M) * s, -(j.headY + Math.sin(a) * VISOR_INNER_M) * s);
    }
    ctx.closePath();
    ctx.fill();
  }

  // Heads-up display: distance and best at the top left, message at one fifth.
  private drawHud(ride: Ride, w: number, h: number, dpr: number): void {
    const ctx = this.ctx;
    ctx.fillStyle = BLACK;
    const hudPx = Math.max(12, Math.round(h * 0.033));
    ctx.font = `${hudPx}px sans-serif`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    const pad = Math.round(10 * dpr);
    ctx.fillText(`${ride.distance} m`, pad, pad);
    ctx.fillText(`best ${ride.best} m`, pad, pad + Math.round(hudPx * 1.3));
    if (ride.message !== '') {
      const msgPx = Math.max(20, Math.round(h * 0.06));
      ctx.font = `${msgPx}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(ride.message, w / 2, h / 5);
    }
  }
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

// Blends two bike states by the fraction.
function blendStates(a: BikeState, b: BikeState, t: number): BikeState {
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    angle: blendAngle(a.angle, b.angle, t),
    frontLen: a.frontLen + (b.frontLen - a.frontLen) * t,
    rearLen: a.rearLen + (b.rearLen - a.rearLen) * t,
    frontX: a.frontX + (b.frontX - a.frontX) * t,
    frontY: a.frontY + (b.frontY - a.frontY) * t,
    rearX: a.rearX + (b.rearX - a.rearX) * t,
    rearY: a.rearY + (b.rearY - a.rearY) * t,
  };
}

// Blends an angle along the short way.
function blendAngle(a: number, b: number, t: number): number {
  const twoPi = 2 * Math.PI;
  let d = (b - a) % twoPi;
  if (d > Math.PI) d -= twoPi;
  if (d < -Math.PI) d += twoPi;
  return a + d * t;
}

// Joints of one rider pose, in frame-local metres, y up.
interface RiderJoints {
  hipX: number;
  hipY: number;
  shX: number;
  shY: number;
  headX: number;
  headY: number;
  arm: number;
  knee: number;
}

// Joint sets of the three rider poses. Lean back keeps the arms straight.
const RIDER_NEUTRAL: RiderJoints = {
  hipX: -0.3,
  hipY: 0.36,
  shX: -0.1,
  shY: 0.76,
  headX: 0.02,
  headY: 0.94,
  arm: 0.1,
  knee: 0.12,
};
const RIDER_FORWARD: RiderJoints = {
  hipX: -0.12,
  hipY: 0.26,
  shX: 0.26,
  shY: 0.6,
  headX: 0.36,
  headY: 0.76,
  arm: 0.18,
  knee: 0.22,
};
const RIDER_BACK: RiderJoints = {
  hipX: -0.48,
  hipY: 0.44,
  shX: -0.38,
  shY: 0.82,
  headX: -0.3,
  headY: 0.98,
  arm: 0,
  knee: 0.06,
};

// Bar grip and foot peg, fixed in the frame pose.
const HAND_X = 0.5;
const HAND_Y = 0.28;
const FOOT_X = -0.02;
const FOOT_Y = -0.34;
const HELMET_R_M = 0.13;
const VISOR_INNER_M = 0.06;
const VISOR_SPREAD = 0.55;

// Joint set for one pose value: -1 lean back, 0 neutral, 1 lean forward.
function riderJoints(p: number): RiderJoints {
  const to = p >= 0 ? RIDER_FORWARD : RIDER_BACK;
  const t = Math.min(1, Math.abs(p));
  const mix = (a: number, b: number): number => a + (b - a) * t;
  return {
    hipX: mix(RIDER_NEUTRAL.hipX, to.hipX),
    hipY: mix(RIDER_NEUTRAL.hipY, to.hipY),
    shX: mix(RIDER_NEUTRAL.shX, to.shX),
    shY: mix(RIDER_NEUTRAL.shY, to.shY),
    headX: mix(RIDER_NEUTRAL.headX, to.headX),
    headY: mix(RIDER_NEUTRAL.headY, to.headY),
    arm: mix(RIDER_NEUTRAL.arm, to.arm),
    knee: mix(RIDER_NEUTRAL.knee, to.knee),
  };
}
