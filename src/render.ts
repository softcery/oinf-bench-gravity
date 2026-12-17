// Render layer: draws one frame of the ride. See docs/spec/render.yaml.

import { FIXED_STEP, groundHeight } from './physics.ts';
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

const BRIGHT_GREEN = '#00c800';
const DARK_GREEN = '#006400';
const BLACK = '#000';
const WHITE = '#fff';

export class Render {
  private readonly ctx: CanvasRenderingContext2D;
  private camX = 0;
  private camY = 0;
  private camVX = 0;
  private camVY = 0;
  private time = 0;
  private snapCamera = true;

  constructor(ctx: CanvasRenderingContext2D) {
    this.ctx = ctx;
  }

  // New ride snaps camera to bike.
  newRide(): void {
    this.snapCamera = true;
  }

  draw(frame: Frame): void {
    const w = frame.width;
    const h = frame.height;
    if (w <= 0 || h <= 0) return;
    this.time += frame.dt;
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
    this.drawBike(bike, scale, sx, sy, lw);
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

  // Plain bike: wheel circles and frame lines.
  private drawBike(bike: BikeState, scale: number, sx: ToScreen, sy: ToScreen, lw: number): void {
    const ctx = this.ctx;
    ctx.strokeStyle = BLACK;
    ctx.lineWidth = lw;
    const r = WHEEL_RADIUS * scale;
    ctx.beginPath();
    ctx.arc(sx(bike.frontX), sy(bike.frontY), r, 0, 2 * Math.PI);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(sx(bike.rearX), sy(bike.rearY), r, 0, 2 * Math.PI);
    ctx.stroke();
    // Frame lines in one transform, the frame pose. Local metres, y up.
    ctx.save();
    ctx.translate(sx(bike.x), sy(bike.y));
    ctx.rotate(-bike.angle);
    const s = scale;
    const line = (x1: number, y1: number, x2: number, y2: number): void => {
      ctx.beginPath();
      ctx.moveTo(x1 * s, -y1 * s);
      ctx.lineTo(x2 * s, -y2 * s);
      ctx.stroke();
    };
    const halfBase = WHEELBASE / 2;
    line(-0.5, 0, 0.5, 0); // rail
    line(0.5, 0, halfBase, -bike.frontLen); // fork to the front axle
    line(-0.5, 0, -halfBase, -bike.rearLen); // swingarm to the rear axle
    line(-0.1, 0, -0.24, 0.38); // seat post
    line(0.42, 0, 0.54, 0.3); // handlebar
    ctx.restore();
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
