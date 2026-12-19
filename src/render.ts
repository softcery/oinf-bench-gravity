// One frame of the ride: the interpolated pose, the camera, plain line drawing on the canvas.
// Render reads the ride and writes pixels. It changes nothing.

import { BIKE } from './inputs.ts';
import type { Vec, World } from './physics.ts';

// The whole of what render draws. Shell owns the fields; render only reads them.
export interface Ride {
  world: World;
  distance: number;
  best: number;
  message: string;
}

export interface WheelPose {
  x: number;
  y: number;
  spin: number;
}

// The bike parts render draws, at one instant.
export interface Pose {
  x: number;
  y: number;
  angle: number;
  front: WheelPose;
  rear: WheelPose;
}

const TAU = Math.PI * 2;
const VIEW_METRES = 10; // metres in the canvas height; the bike takes about one eighth
const BAND_RISE = 1.4; // m, front-to-back shift of the terrain band at camera height
const BAND_DEPTH = 20; // m, the far point above the camera that the back line leans to
const CAM_OMEGA = 4.2; // rad/s, the critically damped camera spring
const LOOK_METRES = 2.8; // look-ahead at LOOK_SPEED metres per second and above
const LOOK_SPEED = 6; // m/s
const GREEN_FRONT = '#00b400';
const GREEN_BACK = '#005a00';
const INK = '#111';

export function capturePose(world: World): Pose {
  const f = world.frame;
  return {
    x: f.pos.x,
    y: f.pos.y,
    angle: f.angle,
    front: { x: world.front.pos.x, y: world.front.pos.y, spin: world.front.spin },
    rear: { x: world.rear.pos.x, y: world.rear.pos.y, spin: world.rear.spin },
  };
}

function lerp(a: number, b: number, f: number): number {
  return a + (b - a) * f;
}

// Angle blend along the short way.
function lerpAngle(a: number, b: number, f: number): number {
  return a + (b - a - TAU * Math.round((b - a) / TAU)) * f;
}

export function blendPose(from: Pose, to: Pose, f: number): Pose {
  return {
    x: lerp(from.x, to.x, f),
    y: lerp(from.y, to.y, f),
    angle: lerpAngle(from.angle, to.angle, f),
    front: {
      x: lerp(from.front.x, to.front.x, f),
      y: lerp(from.front.y, to.front.y, f),
      spin: lerpAngle(from.front.spin, to.front.spin, f),
    },
    rear: {
      x: lerp(from.rear.x, to.rear.x, f),
      y: lerp(from.rear.y, to.rear.y, f),
      spin: lerpAngle(from.rear.spin, to.rear.spin, f),
    },
  };
}

// First track index with x at or after the given x.
function firstAtOrAfter(track: readonly Vec[], x: number): number {
  let lo = 0;
  let hi = track.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((track[mid]?.x ?? Number.POSITIVE_INFINITY) < x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

// Line height at one x, flat beyond the two line ends, as physics sees it.
function trackYAt(track: readonly Vec[], x: number): number {
  const i = firstAtOrAfter(track, x);
  const a = track[Math.max(0, i - 1)];
  const b = track[Math.min(i, Math.max(track.length - 1, 0))];
  if (a === undefined || b === undefined) return 0;
  const run = b.x - a.x;
  if (run <= 0) return b.y;
  const t = Math.max(0, Math.min(1, (x - a.x) / run));
  return a.y + (b.y - a.y) * t;
}

class Camera {
  x = 0;
  y = 0;
  private vx = 0;
  private vy = 0;
  private settled = false;
  private lastTime = 0;

  reset(): void {
    this.settled = false;
  }

  // Critically damped spring toward the frame centre plus a look-ahead, in world units.
  step(vel: Vec, x: number, y: number, time: number): void {
    const dt = Math.max(0, Math.min(0.25, time - this.lastTime));
    this.lastTime = time;
    const speed = Math.hypot(vel.x, vel.y);
    let tx = x;
    let ty = y;
    if (speed > 0.1) {
      const look = LOOK_METRES * Math.min(1, speed / LOOK_SPEED);
      tx += (vel.x / speed) * look;
      ty += (vel.y / speed) * look;
    }
    if (!this.settled) {
      this.x = tx;
      this.y = ty;
      this.vx = 0;
      this.vy = 0;
      this.settled = true;
      return;
    }
    const w2 = CAM_OMEGA * CAM_OMEGA;
    this.vx += (w2 * (tx - this.x) - 2 * CAM_OMEGA * this.vx) * dt;
    this.vy += (w2 * (ty - this.y) - 2 * CAM_OMEGA * this.vy) * dt;
    this.x += this.vx * dt;
    this.y += this.vy * dt;
  }
}

export class Renderer {
  private camera = new Camera();

  // Camera state resets when a new ride starts; the loop is not render's.
  recenter(): void {
    this.camera.reset();
  }

  // Draw one frame: from is the pose before the last step, f the rest of the accumulator
  // as a fraction of one step, time the game seconds. Canvas sizes are device pixels.
  draw(ctx: CanvasRenderingContext2D, ride: Ride, from: Pose, f: number, time: number): void {
    const w = ctx.canvas.width;
    const h = ctx.canvas.height;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, w, h);
    const pose = blendPose(from, capturePose(ride.world), f);
    this.camera.step(ride.world.frame.vel, pose.x, pose.y, time);
    const s = h / VIEW_METRES;
    ctx.setTransform(s, 0, 0, -s, w / 2 - this.camera.x * s, h / 2 + this.camera.y * s);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    drawBand(ctx, ride.world.track, this.camera, s, w);
    drawFlag(ctx, ride.world.track, time, s);
    drawBike(ctx, pose, s);
    drawHud(ctx, ride, w, h);
  }
}

// Front line bright green, back line a copy leaning to a point far above the camera,
// one short darker line joining each pair. The band has no fill.
function drawBand(ctx: CanvasRenderingContext2D, track: readonly Vec[], camera: Camera, s: number, w: number): void {
  if (track.length < 2) return;
  const half = w / (2 * s) + 2;
  const k = BAND_RISE / BAND_DEPTH;
  const vx = camera.x;
  const vy = camera.y + BAND_DEPTH;
  const pts: { x: number; y: number; bx: number; by: number }[] = [];
  for (let i = Math.max(0, firstAtOrAfter(track, camera.x - half) - 1); i < track.length; i += 1) {
    const p = track[i];
    if (p === undefined) break;
    pts.push({ x: p.x, y: p.y, bx: p.x + k * (vx - p.x), by: p.y + k * (vy - p.y) });
    if (p.x > camera.x + half) break;
  }
  if (pts.length < 2) return;
  ctx.strokeStyle = GREEN_BACK;
  ctx.lineWidth = 1.6 / s;
  ctx.beginPath();
  let first = true;
  for (const p of pts) {
    if (first) {
      ctx.moveTo(p.bx, p.by);
      first = false;
    } else ctx.lineTo(p.bx, p.by);
  }
  ctx.stroke();
  ctx.beginPath();
  for (const p of pts) {
    ctx.moveTo(p.x, p.y);
    ctx.lineTo(p.bx, p.by);
  }
  ctx.stroke();
  ctx.strokeStyle = GREEN_FRONT;
  ctx.lineWidth = 2.6 / s;
  ctx.beginPath();
  first = true;
  for (const p of pts) {
    if (first) {
      ctx.moveTo(p.x, p.y);
      first = false;
    } else ctx.lineTo(p.x, p.y);
  }
  ctx.stroke();
}

// Green pennant on a black pole at the start point. The wave follows game time.
function drawFlag(ctx: CanvasRenderingContext2D, track: readonly Vec[], time: number, s: number): void {
  if (track.length < 2) return;
  const base = trackYAt(track, 0);
  const top = base + 2.2;
  ctx.strokeStyle = INK;
  ctx.lineWidth = 2.4 / s;
  ctx.beginPath();
  ctx.moveTo(0, base);
  ctx.lineTo(0, top);
  ctx.stroke();
  const wave = Math.sin(time * 7);
  ctx.fillStyle = '#009a00';
  ctx.beginPath();
  ctx.moveTo(0, top);
  ctx.lineTo(0.9 + 0.12 * wave, top - 0.26 + 0.07 * wave);
  ctx.lineTo(0, top - 0.55);
  ctx.closePath();
  ctx.fill();
}

function line(ctx: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number): void {
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.lineTo(x1, y1);
  ctx.stroke();
}

// The plain bike of lines until render-02: wheels, fork, swingarm, frame, seat and bar stubs.
function drawBike(ctx: CanvasRenderingContext2D, pose: Pose, s: number): void {
  const half = BIKE.wheelbase / 2;
  const anchorY = BIKE.frameAnchorHeight - BIKE.frameCoMHeight;
  const c = Math.cos(pose.angle);
  const sn = Math.sin(pose.angle);
  const fx = pose.x + half * c - anchorY * sn;
  const fy = pose.y + half * sn + anchorY * c;
  const rx = pose.x - half * c - anchorY * sn;
  const ry = pose.y - half * sn + anchorY * c;
  ctx.strokeStyle = INK;
  ctx.lineWidth = 3.2 / s;
  line(ctx, rx, ry, pose.rear.x, pose.rear.y);
  line(ctx, fx, fy, pose.front.x, pose.front.y);
  line(ctx, rx, ry, fx, fy);
  // Seat, tail and handlebar, in the frame transform with the body.
  ctx.save();
  ctx.translate(pose.x, pose.y);
  ctx.rotate(pose.angle);
  line(ctx, 0.1, anchorY, -0.72, anchorY + 0.3);
  line(ctx, -0.72, anchorY + 0.3, -0.62, anchorY - 0.02);
  line(ctx, half, anchorY, half - 0.22, anchorY + 0.45);
  ctx.restore();
  drawWheel(ctx, pose.front, s);
  drawWheel(ctx, pose.rear, s);
  const ex = 0.06;
  const ey = BIKE.engineLocalY;
  ctx.fillStyle = '#8a8a8a';
  ctx.beginPath();
  ctx.arc(pose.x + ex * c - ey * sn, pose.y + ex * sn + ey * c, 0.1, 0, TAU);
  ctx.fill();
}

function drawWheel(ctx: CanvasRenderingContext2D, wheel: WheelPose, s: number): void {
  const r = BIKE.wheelRadius;
  ctx.fillStyle = '#fff';
  ctx.beginPath();
  ctx.arc(wheel.x, wheel.y, r, 0, TAU);
  ctx.fill();
  ctx.strokeStyle = '#000';
  ctx.lineWidth = 3.2 / s;
  ctx.stroke();
  ctx.lineWidth = 1.2 / s;
  ctx.beginPath();
  for (let i = 0; i < 5; i += 1) {
    const a = wheel.spin + (i * TAU) / 5;
    ctx.moveTo(wheel.x + 0.06 * Math.cos(a), wheel.y + 0.06 * Math.sin(a));
    ctx.lineTo(wheel.x + (r - 0.035) * Math.cos(a), wheel.y + (r - 0.035) * Math.sin(a));
  }
  ctx.stroke();
  ctx.fillStyle = '#7a7a7a';
  ctx.beginPath();
  ctx.arc(wheel.x, wheel.y, 0.055, 0, TAU);
  ctx.fill();
}

function drawHud(ctx: CanvasRenderingContext2D, ride: Ride, w: number, h: number): void {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = INK;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.font = `${Math.round(0.042 * h)}px sans-serif`;
  ctx.fillText(`Distance ${ride.distance} m`, 0.022 * w, 0.062 * h);
  ctx.fillText(`Best ${ride.best} m`, 0.022 * w, 0.108 * h);
  if (ride.message !== '') {
    ctx.font = `bold ${Math.round(0.075 * h)}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(ride.message, w / 2, h / 5);
  }
}
