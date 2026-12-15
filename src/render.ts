// Render layer: one frame of a ride as thin line art. The renderer owns the camera state.

import type { BikeState, TrackPoint, Vec, WheelBody, World } from './physics.ts';

// What the render reads of a ride. Render writes nothing back.
export interface Ride {
  world: World;
  distanceM: number;
  bestDistanceM: number;
  message: string | null;
}

// Canvas size in device pixels, so lines stay sharp at each device pixel ratio.
export interface ViewSize {
  widthPx: number;
  heightPx: number;
  dpr: number;
}

// A fixed zoom: ten metres fit the canvas height. The bike takes about one eighth.
const VIEW_HEIGHT_M = 10;
const LOOKAHEAD_S = 0.35; // the camera target leads the frame centre by this time of motion
const LOOKAHEAD_MAX_M = 3;
const CAMERA_OMEGA = 5; // spring frequency in rad/s, the damping stays critical
const FAR_ABOVE_M = 80; // the back line moves toward this point far above the camera
const BACK_FRACTION = 0.04; // share of the way each front point moves toward the far point
const FRONT_GREEN = '#00c800';
const BACK_GREEN = '#006400';
const FLAG_GREEN = '#00c800';
const POLE_HEIGHT_M = 1.8;
const PENNANT_LEN_M = 0.8;
const PENNANT_HEIGHT_M = 0.45;
const WAVE_RATE = 5; // rad/s of the flag wave
const JUMP_M = 2; // a pose jump this large means a new ride, so the camera snaps
const HUD_FONT_RATIO = 0.03; // HUD font size as a share of the canvas height
const MESSAGE_FONT_RATIO = 0.06;

function blendPos(a: Vec, b: Vec, t: number): Vec {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

// Blend an angle along the short way, through the smallest turn.
function blendAngle(a: number, b: number, t: number): number {
  return a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * t;
}

function blendWheel(a: WheelBody, b: WheelBody, t: number): WheelBody {
  return {
    pos: blendPos(a.pos, b.pos, t),
    vel: blendPos(a.vel, b.vel, t),
    radius: b.radius,
    spin: a.spin + (b.spin - a.spin) * t,
    spinRate: a.spinRate + (b.spinRate - a.spinRate) * t,
    grounded: a.grounded || b.grounded,
  };
}

// The interpolated pose: the draw state between the two physics states.
function blendBike(a: BikeState, b: BikeState, t: number): BikeState {
  return {
    frame: {
      pos: blendPos(a.frame.pos, b.frame.pos, t),
      vel: blendPos(a.frame.vel, b.frame.vel, t),
      angle: blendAngle(a.frame.angle, b.frame.angle, t),
      angVel: a.frame.angVel + (b.frame.angVel - a.frame.angVel) * t,
    },
    front: blendWheel(a.front, b.front, t),
    rear: blendWheel(a.rear, b.rear, t),
  };
}

interface Camera {
  x: number;
  y: number;
  vx: number;
  vy: number;
  ready: boolean;
}

// One step of a critically damped spring, the exact solution of the motion.
function springStep(pos: number, vel: number, target: number, omega: number, dt: number): [number, number] {
  const decay = Math.exp(-omega * dt);
  const from = pos - target;
  const nextPos = target + (from + (vel + omega * from) * dt) * decay;
  const nextVel = (vel - omega * (vel + omega * from) * dt) * decay;
  return [nextPos, nextVel];
}

// First index of a point at or after x, by binary search on the sorted line.
function firstIndexAtLeast(points: readonly TrackPoint[], x: number): number {
  let lo = 0;
  let hi = points.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    const p = points[mid];
    if (p !== undefined && p.x >= x) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}

// Line height at x from the track points, or null when x lies outside the line.
function trackYAt(points: readonly TrackPoint[], x: number): number | null {
  const at = firstIndexAtLeast(points, x);
  const a = points[at - 1];
  const b = points[at];
  if (!a || !b) return null;
  const t = (x - a.x) / (b.x - a.x);
  return a.y + t * (b.y - a.y);
}

function strokePolyline(ctx: CanvasRenderingContext2D, pts: readonly Vec[]): void {
  ctx.beginPath();
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    if (!p) continue;
    if (i === 0) ctx.moveTo(p.x, p.y);
    else ctx.lineTo(p.x, p.y);
  }
  ctx.stroke();
}

export class Renderer {
  private readonly ctx: CanvasRenderingContext2D;
  private camera: Camera = { x: 0, y: 0, vx: 0, vy: 0, ready: false };
  private waveS = 0;
  private lastPosePos: Vec | null = null;

  constructor(ctx: CanvasRenderingContext2D) {
    this.ctx = ctx;
  }

  draw(ride: Ride, prev: BikeState, bike: BikeState, fraction: number, dtS: number, size: ViewSize): void {
    const t = Math.min(1, Math.max(0, fraction));
    const pose = blendBike(prev, bike, t);
    const dt = Math.max(0, dtS);
    this.waveS += dt;
    // A new ride teleports the bike; the camera snaps instead of sweeping empty ground.
    const last = this.lastPosePos;
    const jump = last !== null && Math.hypot(pose.frame.pos.x - last.x, pose.frame.pos.y - last.y) > JUMP_M;
    this.lastPosePos = pose.frame.pos;
    this.moveCamera(pose, dt, jump);
    const ctx = this.ctx;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, size.widthPx, size.heightPx);
    const scale = size.heightPx / VIEW_HEIGHT_M;
    const cam = this.camera;
    const toScreen = (p: Vec): Vec => ({
      x: (p.x - cam.x) * scale + size.widthPx / 2,
      y: size.heightPx / 2 - (p.y - cam.y) * scale,
    });
    const marginM = size.widthPx / 2 / scale + 2;
    const xMin = cam.x - marginM;
    const xMax = cam.x + marginM;
    this.drawTerrain(ride.world.points, xMin, xMax, toScreen, size.dpr);
    this.drawStartFlag(ride.world.points, xMin, xMax, toScreen, size.dpr);
    this.drawBike(pose, toScreen, scale, size.dpr);
    this.drawHud(ride, size);
  }

  // The camera follows the frame centre with a look-ahead in the direction of motion.
  private moveCamera(pose: BikeState, dt: number, jump: boolean): void {
    let leadX = pose.frame.vel.x * LOOKAHEAD_S;
    let leadY = pose.frame.vel.y * LOOKAHEAD_S;
    const lead = Math.hypot(leadX, leadY);
    if (lead > LOOKAHEAD_MAX_M) {
      leadX *= LOOKAHEAD_MAX_M / lead;
      leadY *= LOOKAHEAD_MAX_M / lead;
    }
    const targetX = pose.frame.pos.x + leadX;
    const targetY = pose.frame.pos.y + leadY;
    if (!this.camera.ready || jump) {
      this.camera = { x: targetX, y: targetY, vx: 0, vy: 0, ready: true };
      return;
    }
    const [x, vx] = springStep(this.camera.x, this.camera.vx, targetX, CAMERA_OMEGA, dt);
    const [y, vy] = springStep(this.camera.y, this.camera.vy, targetY, CAMERA_OMEGA, dt);
    this.camera = { x, y, vx, vy, ready: true };
  }

  // The terrain band: the front line is the track line, the back line moves toward a point
  // far above the camera, and a short line joins each front point to its back point.
  private drawTerrain(
    points: readonly TrackPoint[],
    xMin: number,
    xMax: number,
    toScreen: (p: Vec) => Vec,
    dpr: number,
  ): void {
    const farX = this.camera.x;
    const farY = this.camera.y + FAR_ABOVE_M;
    const front: Vec[] = [];
    const back: Vec[] = [];
    // Include the vertex before xMin and the one after xMax, so segments that straddle
    // the view borders draw across them.
    const start = Math.max(0, firstIndexAtLeast(points, xMin) - 1);
    const end = Math.min(points.length - 1, firstIndexAtLeast(points, xMax) + 1);
    for (let i = start; i <= end; i++) {
      const p = points[i];
      if (!p) break;
      front.push(toScreen(p));
      back.push(toScreen({ x: p.x + (farX - p.x) * BACK_FRACTION, y: p.y + (farY - p.y) * BACK_FRACTION }));
    }
    if (front.length < 2) return;
    const ctx = this.ctx;
    ctx.lineWidth = 2 * dpr;
    ctx.strokeStyle = FRONT_GREEN;
    strokePolyline(ctx, front);
    ctx.strokeStyle = BACK_GREEN;
    strokePolyline(ctx, back);
    ctx.beginPath();
    for (let i = 0; i < front.length; i++) {
      const f = front[i];
      const b = back[i];
      if (!f || !b) continue;
      ctx.moveTo(f.x, f.y);
      ctx.lineTo(b.x, b.y);
    }
    ctx.stroke();
  }

  // A green pennant on a black pole marks the start point. It waves.
  private drawStartFlag(
    points: readonly TrackPoint[],
    xMin: number,
    xMax: number,
    toScreen: (p: Vec) => Vec,
    dpr: number,
  ): void {
    if (0 < xMin || 0 > xMax) return;
    const baseY = trackYAt(points, 0);
    if (baseY === null) return;
    const topY = baseY + POLE_HEIGHT_M;
    const ctx = this.ctx;
    const base = toScreen({ x: 0, y: baseY });
    const top = toScreen({ x: 0, y: topY });
    ctx.strokeStyle = '#000';
    ctx.lineWidth = 2 * dpr;
    ctx.beginPath();
    ctx.moveTo(base.x, base.y);
    ctx.lineTo(top.x, top.y);
    ctx.stroke();
    // The pennant waves: the bend and the tip move with the wave time.
    const wave = Math.sin(this.waveS * WAVE_RATE);
    const bend = Math.sin(this.waveS * WAVE_RATE + 1.6);
    const mid = toScreen({ x: PENNANT_LEN_M / 2, y: topY - PENNANT_HEIGHT_M * 0.75 + bend * 0.1 });
    const tip = toScreen({ x: PENNANT_LEN_M, y: topY - PENNANT_HEIGHT_M / 2 + wave * 0.12 });
    const low = toScreen({ x: 0, y: topY - PENNANT_HEIGHT_M });
    ctx.fillStyle = FLAG_GREEN;
    ctx.beginPath();
    ctx.moveTo(top.x, top.y);
    ctx.lineTo(mid.x, mid.y);
    ctx.lineTo(tip.x, tip.y);
    ctx.lineTo(low.x, low.y);
    ctx.closePath();
    ctx.fill();
  }

  // The plain bike: lines join the wheel centres and the frame centre, and the wheels are rings.
  private drawBike(pose: BikeState, toScreen: (p: Vec) => Vec, scale: number, dpr: number): void {
    const ctx = this.ctx;
    const rear = toScreen(pose.rear.pos);
    const frame = toScreen(pose.frame.pos);
    const front = toScreen(pose.front.pos);
    ctx.strokeStyle = '#000';
    ctx.lineWidth = 2.5 * dpr;
    ctx.beginPath();
    ctx.moveTo(rear.x, rear.y);
    ctx.lineTo(frame.x, frame.y);
    ctx.lineTo(front.x, front.y);
    ctx.closePath();
    ctx.stroke();
    ctx.lineWidth = 2 * dpr;
    for (const wheel of [pose.rear, pose.front]) {
      const c = toScreen(wheel.pos);
      ctx.beginPath();
      ctx.arc(c.x, c.y, wheel.radius * scale, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  // The distance and the best distance at the top left; the message centred at one fifth.
  private drawHud(ride: Ride, size: ViewSize): void {
    const ctx = this.ctx;
    ctx.fillStyle = '#000';
    ctx.textBaseline = 'top';
    ctx.textAlign = 'left';
    const fontPx = Math.max(12, Math.round(size.heightPx * HUD_FONT_RATIO));
    ctx.font = `${fontPx}px sans-serif`;
    const pad = Math.round(fontPx * 0.6);
    ctx.fillText(`${ride.distanceM} m`, pad, pad);
    ctx.fillText(`best ${ride.bestDistanceM} m`, pad, pad * 2 + fontPx);
    if (ride.message !== null) {
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `${Math.round(size.heightPx * MESSAGE_FONT_RATIO)}px sans-serif`;
      ctx.fillText(ride.message, size.widthPx / 2, size.heightPx / 5);
    }
  }
}
