// The render layer of architecture.yaml: one frame of the ride as thin line art.

import type { Bike, World } from './physics.ts';
import { FRONT_ANCHOR, REAR_ANCHOR, WHEEL_RADIUS } from './physics-inputs.ts';
import type { TrackPoint } from './tracks.ts';

// Ride of architecture.yaml: physics world, distance, best distance and message.
export interface Ride {
  world: World;
  distance: number;
  bestDistance: number;
  message: string | null;
}

// One fixed number of metres fits canvas height; bike takes about one eighth.
const VIEW_HEIGHT_M = 10;
const LOOKAHEAD_S = 0.35; // look-ahead in direction of motion
const LOOKAHEAD_MAX_M = 2.5;
const SPRING_OMEGA = 3; // camera spring, critically damped
const APEX_M = 30; // back line moves toward point far above camera
const BAND_SLIDE = 0.12; // fraction of way from front point to apex
const MAX_CAMERA_DT_S = 0.1;

const WHITE = '#ffffff';
const BLACK = '#000000';
const FRONT_GREEN = '#1fae46'; // bright green: front line and pennant
const BACK_GREEN = '#0d6e2e'; // darker green: back line and joins

// Line widths in metres; sharp at each device pixel ratio.
const TERRAIN_W = 0.05;
const JOIN_W = 0.018;
const WHEEL_W = 0.045;
const BIKE_W = 0.05;
const POLE_W = 0.04;

// World to screen, scale in pixels per metre.
interface View {
  toX: (x: number) => number;
  toY: (y: number) => number;
  scale: number;
}

interface Camera {
  x: number;
  y: number;
  vx: number;
  vy: number;
}

// Interpolated bike of one frame.
interface Pose {
  fx: number;
  fy: number;
  angle: number;
  frontX: number;
  frontY: number;
  rearX: number;
  rearY: number;
}

// Blend angle along short way.
function blendAngle(from: number, to: number, t: number): number {
  const turn = Math.atan2(Math.sin(to - from), Math.cos(to - from));
  return from + turn * t;
}

function poseOf(before: Bike, after: Bike, t: number): Pose {
  const bf = before.frame;
  const af = after.frame;
  return {
    fx: bf.x + (af.x - bf.x) * t,
    fy: bf.y + (af.y - bf.y) * t,
    angle: blendAngle(bf.angle, af.angle, t),
    frontX: before.front.x + (after.front.x - before.front.x) * t,
    frontY: before.front.y + (after.front.y - before.front.y) * t,
    rearX: before.rear.x + (after.rear.x - before.rear.x) * t,
    rearY: before.rear.y + (after.rear.y - before.rear.y) * t,
  };
}

// First index whose point x reaches x0.
function firstIndexAt(line: TrackPoint[], x0: number): number {
  let lo = 0;
  let hi = line.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    const p = line[mid];
    if (p !== undefined && p.x < x0) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

// Line height at x, by interpolation.
function heightAt(line: TrackPoint[], x: number): number {
  const first = line.at(0);
  if (first === undefined) return 0;
  if (x <= first.x) return first.y;
  const last = line.at(-1);
  if (last !== undefined && x >= last.x) return last.y;
  const i = firstIndexAt(line, x);
  const a = line[i - 1];
  const b = line[i];
  if (a === undefined || b === undefined) return 0;
  const t = (x - a.x) / (b.x - a.x);
  return a.y + t * (b.y - a.y);
}

function stroke(c: CanvasRenderingContext2D, color: string, width: number, path: () => void): void {
  c.strokeStyle = color;
  c.lineWidth = width;
  c.beginPath();
  path();
  c.stroke();
}

function fill(c: CanvasRenderingContext2D, color: string, path: () => void): void {
  c.fillStyle = color;
  c.beginPath();
  path();
  c.fill();
}

// Terrain band: front line bright green, back line darker green,
// short join from each front point to its back point. Band has no fill.
function drawTerrain(
  c: CanvasRenderingContext2D,
  line: TrackPoint[],
  view: View,
  camX: number,
  camY: number,
  halfW: number,
): void {
  if (line.length < 2) return;
  const lo = Math.max(0, firstIndexAt(line, camX - halfW) - 1);
  const hi = Math.min(line.length, firstIndexAt(line, camX + halfW) + 1);
  if (hi - lo < 2) return;
  const apexY = camY + APEX_M;
  const back: [number, number][] = [];
  for (let i = lo; i < hi; i += 1) {
    const p = line[i];
    if (p === undefined) continue;
    back.push([p.x + (camX - p.x) * BAND_SLIDE, p.y + (apexY - p.y) * BAND_SLIDE]);
  }
  const { toX, toY, scale } = view;
  stroke(c, BACK_GREEN, JOIN_W * scale, () => {
    for (let i = lo; i < hi; i += 1) {
      const p = line[i];
      const b = back[i - lo];
      if (p === undefined || b === undefined) continue;
      c.moveTo(toX(p.x), toY(p.y));
      c.lineTo(toX(b[0]), toY(b[1]));
    }
  });
  stroke(c, BACK_GREEN, TERRAIN_W * scale, () => {
    for (let j = 0; j < back.length; j += 1) {
      const b = back[j];
      if (b === undefined) continue;
      if (j === 0) c.moveTo(toX(b[0]), toY(b[1]));
      else c.lineTo(toX(b[0]), toY(b[1]));
    }
  });
  stroke(c, FRONT_GREEN, TERRAIN_W * scale, () => {
    for (let i = lo; i < hi; i += 1) {
      const p = line[i];
      if (p === undefined) continue;
      if (i === lo) c.moveTo(toX(p.x), toY(p.y));
      else c.lineTo(toX(p.x), toY(p.y));
    }
  });
}

// Green pennant on black pole at start point; waves with game time.
function drawFlag(c: CanvasRenderingContext2D, line: TrackPoint[], startX: number, view: View, time: number): void {
  const { toX, toY, scale } = view;
  const ground = heightAt(line, startX);
  const top = ground + 1.5;
  stroke(c, BLACK, POLE_W * scale, () => {
    c.moveTo(toX(startX), toY(ground));
    c.lineTo(toX(startX), toY(top));
  });
  const wave = Math.sin(time * 5) * 0.06;
  fill(c, FRONT_GREEN, () => {
    c.moveTo(toX(startX), toY(top));
    c.quadraticCurveTo(toX(startX + 0.45), toY(top - 0.1 + wave), toX(startX + 0.85), toY(top - 0.24 + wave));
    c.lineTo(toX(startX), toY(top - 0.42));
    c.closePath();
  });
}

// Plain bike of lines: wheel rings, chassis line, body in one frame-pose transform.
function drawBike(c: CanvasRenderingContext2D, pose: Pose, view: View): void {
  const { toX, toY, scale } = view;
  stroke(c, BLACK, WHEEL_W * scale, () => {
    c.arc(toX(pose.frontX), toY(pose.frontY), WHEEL_RADIUS * scale, 0, 2 * Math.PI);
  });
  stroke(c, BLACK, WHEEL_W * scale, () => {
    c.arc(toX(pose.rearX), toY(pose.rearY), WHEEL_RADIUS * scale, 0, 2 * Math.PI);
  });
  stroke(c, BLACK, BIKE_W * scale, () => {
    c.moveTo(toX(pose.rearX), toY(pose.rearY));
    c.lineTo(toX(pose.frontX), toY(pose.frontY));
  });
  c.save();
  c.translate(toX(pose.fx), toY(pose.fy));
  c.scale(scale, -scale);
  c.rotate(pose.angle);
  c.lineWidth = BIKE_W;
  c.beginPath();
  c.moveTo(REAR_ANCHOR.x, REAR_ANCHOR.y);
  c.lineTo(FRONT_ANCHOR.x, FRONT_ANCHOR.y); // spine
  c.moveTo(-0.55, 0.26);
  c.lineTo(0.15, 0.32); // seat and tank
  c.moveTo(0.5, 0.14);
  c.lineTo(0.68, 0.48); // fork and handlebar
  c.stroke();
  c.restore();
}

// Distance and best at top left, in metres; message centred at one fifth of height.
function drawHud(c: CanvasRenderingContext2D, ride: Ride, width: number, height: number): void {
  c.fillStyle = BLACK;
  c.textAlign = 'left';
  c.textBaseline = 'top';
  c.font = `${height * 0.045}px sans-serif`;
  const pad = height * 0.03;
  c.fillText(`${ride.distance} m`, pad, pad);
  c.fillText(`Best ${ride.bestDistance} m`, pad, pad + height * 0.06);
  if (ride.message !== null) {
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.font = `${height * 0.09}px sans-serif`;
    c.fillText(ride.message, width / 2, height * 0.2);
  }
}

export interface Renderer {
  // Draw one frame; bike pose blends two states by step fraction.
  draw(ride: Ride, startX: number, before: Bike, after: Bike, fraction: number): void;
  // Snap the camera for a new ride.
  reset(): void;
}

export function createRenderer(canvas: HTMLCanvasElement): Renderer {
  const context = canvas.getContext('2d');
  if (!context) throw new Error('canvas 2d context is unavailable');
  const ctx: CanvasRenderingContext2D = context;
  let cam: Camera = { x: 0, y: 0, vx: 0, vy: 0 };
  let camReady = false;
  let camTime = 0;

  function reset(): void {
    cam = { x: 0, y: 0, vx: 0, vy: 0 };
    camReady = false;
    camTime = 0;
  }

  function draw(ride: Ride, startX: number, before: Bike, after: Bike, fraction: number): void {
    const width = canvas.width;
    const height = canvas.height;
    if (width === 0 || height === 0) return;
    const line = ride.world.line;
    const scale = height / VIEW_HEIGHT_M;
    const t = Math.min(1, Math.max(0, fraction));
    const pose = poseOf(before, after, t);
    const frame = ride.world.bike.frame;

    // Camera target: frame centre with look-ahead in direction of motion.
    const speed = Math.hypot(frame.vx, frame.vy);
    const look = speed > 1e-6 ? Math.min(LOOKAHEAD_S, LOOKAHEAD_MAX_M / speed) : 0;
    const targetX = pose.fx + frame.vx * look;
    const targetY = pose.fy + frame.vy * look;
    const dt = Math.min(MAX_CAMERA_DT_S, Math.max(0, ride.world.time - camTime));
    camTime = ride.world.time;
    if (!camReady) {
      cam = { x: targetX, y: targetY, vx: 0, vy: 0 };
      camReady = true;
    } else {
      // Critically damped spring in world units, no rounding to pixels.
      const w2 = SPRING_OMEGA * SPRING_OMEGA;
      cam.vx += (w2 * (targetX - cam.x) - 2 * SPRING_OMEGA * cam.vx) * dt;
      cam.vy += (w2 * (targetY - cam.y) - 2 * SPRING_OMEGA * cam.vy) * dt;
      cam.x += cam.vx * dt;
      cam.y += cam.vy * dt;
    }

    const view: View = {
      toX: (wx: number): number => (wx - cam.x) * scale + width / 2,
      toY: (wy: number): number => height / 2 - (wy - cam.y) * scale,
      scale,
    };

    // Background: plain white.
    ctx.fillStyle = WHITE;
    ctx.fillRect(0, 0, width, height);

    drawTerrain(ctx, line, view, cam.x, cam.y, width / 2 / scale);
    if (view.toX(startX) > -100 && view.toX(startX) < width + 100) {
      drawFlag(ctx, line, startX, view, ride.world.time);
    }
    drawBike(ctx, pose, view);
    drawHud(ctx, ride, width, height);
  }

  return { draw, reset };
}
