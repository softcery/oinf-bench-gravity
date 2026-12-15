// Render layer, render.yaml: one frame of the ride from the interpolated bike. Owns the camera, writes nothing back.
import { FRAME_POINTS, HEAD, type Vec } from './bike.ts';
import { type Bike, type Frame, groundHeight, type Wheel, type World } from './physics.ts';

export interface Ride {
  world: World;
  // whole m
  distance: number;
  best: number;
  message: string | null;
}

export interface Camera {
  x: number;
  y: number;
  vx: number;
  vy: number;
}

export interface View {
  camera: Camera;
  // s of frames drawn, waves the flag
  time: number;
  // world camera follows; new world snaps camera
  world: World | null;
}

// m: start point at track origin
export const START_X = 0;

// m of world in canvas height: bike alone, about 1.1 m, takes one eighth of it
const VIEW_HEIGHT = 9;
// m, look-ahead per m/s of frame speed, and its cap
const LOOK_AHEAD = 0.35;
const LOOK_CAP = 3;
// 1/s, critically damped camera spring
const CAMERA_RATE = 5;
// back line: each point moves this share of way toward point far above camera
const DEPTH = 0.012;
const FAR = 50;
// m, line width
const LINE = 0.03;

const FRONT_GREEN = '#22c822';
const BACK_GREEN = '#0a7a0a';
const FLAG_GREEN = '#1fb31f';
const BIKE_RED = '#d42020';
const GREY = '#8a8a8a';
const INK = '#000';

export function createView(): View {
  return { camera: { x: 0, y: 0, vx: 0, vy: 0 }, time: 0, world: null };
}

// dt: real s since last frame, moves camera and flag only
export function draw(
  ctx: CanvasRenderingContext2D,
  view: View,
  ride: Ride,
  before: Bike,
  fraction: number,
  dt: number,
): void {
  const { width, height } = ctx.canvas;
  const bike = blendBike(before, ride.world.bike, fraction);
  const target = cameraTarget(bike.frame);
  if (view.world !== ride.world) {
    view.world = ride.world;
    view.camera = { x: target.x, y: target.y, vx: 0, vy: 0 };
  } else {
    follow(view.camera, target, dt);
  }
  view.time += dt;

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, width, height);

  const scale = height / VIEW_HEIGHT;
  const { camera } = view;
  ctx.setTransform(scale, 0, 0, -scale, width / 2 - camera.x * scale, height / 2 + camera.y * scale);
  ctx.lineWidth = LINE;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  const half = width / 2 / scale + 1;
  drawTerrain(ctx, ride.world.track, camera, camera.x - half, camera.x + half);
  drawFlag(ctx, ride.world.track, view.time);
  drawBike(ctx, bike);

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  drawDisplay(ctx, ride, width, height);
}

const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

// short way round
export function blendAngle(a: number, b: number, t: number): number {
  const turn = 2 * Math.PI;
  const d = b - a - turn * Math.round((b - a) / turn);
  return a + d * t;
}

export function blendBike(a: Bike, b: Bike, t: number): Bike {
  const frame: Frame = {
    ...b.frame,
    x: lerp(a.frame.x, b.frame.x, t),
    y: lerp(a.frame.y, b.frame.y, t),
    angle: blendAngle(a.frame.angle, b.frame.angle, t),
    vx: lerp(a.frame.vx, b.frame.vx, t),
    vy: lerp(a.frame.vy, b.frame.vy, t),
  };
  const wheel = (p: Wheel, q: Wheel): Wheel => ({
    ...q,
    x: lerp(p.x, q.x, t),
    y: lerp(p.y, q.y, t),
    angle: blendAngle(p.angle, q.angle, t),
  });
  return { frame, rear: wheel(a.rear, b.rear), front: wheel(a.front, b.front) };
}

// frame centre plus look-ahead along velocity
export function cameraTarget(f: Frame): Vec {
  const speed = Math.hypot(f.vx, f.vy);
  const ahead = speed > 0 ? Math.min(LOOK_CAP, LOOK_AHEAD * speed) / speed : 0;
  return { x: f.x + f.vx * ahead, y: f.y + f.vy * ahead };
}

// exact critically damped spring per axis, target held over dt: stable at each frame time
export function follow(c: Camera, target: Vec, dt: number): void {
  const decay = Math.exp(-CAMERA_RATE * dt);
  const axis = (p: number, v: number, goal: number): [number, number] => {
    const e = p - goal;
    const k = v + CAMERA_RATE * e;
    return [goal + (e + k * dt) * decay, (v - CAMERA_RATE * k * dt) * decay];
  };
  [c.x, c.vx] = axis(c.x, c.vx, target.x);
  [c.y, c.vy] = axis(c.y, c.vy, target.y);
}

export function backPoint(p: Vec, camera: Vec): Vec {
  return { x: lerp(p.x, camera.x, DEPTH), y: lerp(p.y, camera.y + FAR, DEPTH) };
}

// last point at or left of x, as physics finds segments
function firstVisible(track: readonly Vec[], x: number): number {
  let lo = 0;
  let hi = track.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if ((track[mid] as Vec).x <= x) lo = mid;
    else hi = mid;
  }
  return lo;
}

function drawTerrain(
  ctx: CanvasRenderingContext2D,
  track: readonly Vec[],
  camera: Vec,
  left: number,
  right: number,
): void {
  const front: Vec[] = [];
  for (let i = firstVisible(track, left); i < track.length; i++) {
    const p = track[i] as Vec;
    front.push(p);
    if (p.x > right) break;
  }
  const back = front.map((p) => backPoint(p, camera));

  ctx.strokeStyle = BACK_GREEN;
  ctx.beginPath();
  for (const [i, p] of front.entries()) {
    const q = back[i] as Vec;
    ctx.moveTo(p.x, p.y);
    ctx.lineTo(q.x, q.y);
  }
  polyline(ctx, back);
  ctx.stroke();

  ctx.strokeStyle = FRONT_GREEN;
  ctx.beginPath();
  polyline(ctx, front);
  ctx.stroke();
}

function polyline(ctx: CanvasRenderingContext2D, points: readonly Vec[]): void {
  for (const [i, p] of points.entries()) {
    if (i === 0) ctx.moveTo(p.x, p.y);
    else ctx.lineTo(p.x, p.y);
  }
}

// m
const POLE = 1.6;
const PENNANT = 0.7;
const PENNANT_HEIGHT = 0.4;

function drawFlag(ctx: CanvasRenderingContext2D, track: readonly Vec[], time: number): void {
  const x = START_X;
  const ground = groundHeight(track, x);
  const top = ground + POLE;
  ctx.strokeStyle = INK;
  ctx.beginPath();
  ctx.moveTo(x, ground);
  ctx.lineTo(x, top);
  ctx.stroke();

  // wave grows toward free end
  const wave = (s: number): number => 0.08 * s * Math.sin(6 * time - 5 * s);
  const steps = 6;
  ctx.fillStyle = FLAG_GREEN;
  ctx.beginPath();
  ctx.moveTo(x, top);
  for (let i = 1; i <= steps; i++) {
    const s = i / steps;
    ctx.lineTo(x + PENNANT * s, top - (PENNANT_HEIGHT / 2) * s + wave(s));
  }
  for (let i = steps - 1; i >= 0; i--) {
    const s = i / steps;
    ctx.lineTo(x + PENNANT * s, top - PENNANT_HEIGHT + (PENNANT_HEIGHT / 2) * s + wave(s));
  }
  ctx.closePath();
  ctx.fill();
}

// frame coordinates from frame centre of mass, m; plain lines until bike art
const PIVOT: Vec = { x: -0.22, y: -0.36 };
const STEERING_HEAD: Vec = { x: 0.42, y: -0.06 };
const FRAME_LINE: readonly Vec[] = [
  PIVOT,
  { x: -0.62, y: -0.06 },
  { x: -0.05, y: -0.12 },
  STEERING_HEAD,
  { x: 0.52, y: -0.24 },
  { x: 0.12, y: -0.42 },
  PIVOT,
];
// collision points of physics: bottom of skid plate row
const PLATE: readonly Vec[] = FRAME_POINTS.filter((p) => p !== HEAD).map((p) => ({ x: p.at.x, y: p.at.y - p.radius }));
const TYRE = 0.07;
const HUB = 0.05;
const SPOKES = 5;

function drawBike(ctx: CanvasRenderingContext2D, bike: Bike): void {
  const f = bike.frame;
  const toWorld = (p: Vec): Vec => {
    const c = Math.cos(f.angle);
    const s = Math.sin(f.angle);
    return { x: f.x + c * p.x - s * p.y, y: f.y + s * p.x + c * p.y };
  };
  drawWheel(ctx, bike.rear);
  drawWheel(ctx, bike.front);

  ctx.strokeStyle = GREY;
  ctx.beginPath();
  const pivot = toWorld(PIVOT);
  ctx.moveTo(pivot.x, pivot.y);
  ctx.lineTo(bike.rear.x, bike.rear.y);
  const head = toWorld(STEERING_HEAD);
  ctx.moveTo(head.x, head.y);
  ctx.lineTo(bike.front.x, bike.front.y);
  ctx.stroke();

  ctx.save();
  ctx.translate(f.x, f.y);
  ctx.rotate(f.angle);
  ctx.strokeStyle = BIKE_RED;
  ctx.beginPath();
  polyline(ctx, FRAME_LINE);
  ctx.stroke();
  ctx.strokeStyle = INK;
  ctx.beginPath();
  polyline(ctx, PLATE);
  ctx.moveTo(HEAD.at.x + HEAD.radius, HEAD.at.y);
  ctx.arc(HEAD.at.x, HEAD.at.y, HEAD.radius, 0, 2 * Math.PI);
  ctx.stroke();
  ctx.restore();
}

function drawWheel(ctx: CanvasRenderingContext2D, w: Wheel): void {
  ctx.fillStyle = INK;
  ctx.beginPath();
  ctx.arc(w.x, w.y, w.radius, 0, 2 * Math.PI);
  ctx.fill();
  ctx.fillStyle = '#fff';
  ctx.beginPath();
  ctx.arc(w.x, w.y, w.radius - TYRE, 0, 2 * Math.PI);
  ctx.fill();

  ctx.strokeStyle = INK;
  ctx.lineWidth = LINE / 2;
  ctx.beginPath();
  for (let i = 0; i < SPOKES; i++) {
    const a = w.angle + (2 * Math.PI * i) / SPOKES;
    ctx.moveTo(w.x + HUB * Math.cos(a), w.y + HUB * Math.sin(a));
    ctx.lineTo(w.x + (w.radius - TYRE) * Math.cos(a), w.y + (w.radius - TYRE) * Math.sin(a));
  }
  ctx.stroke();
  ctx.lineWidth = LINE;
  ctx.fillStyle = GREY;
  ctx.beginPath();
  ctx.arc(w.x, w.y, HUB, 0, 2 * Math.PI);
  ctx.fill();
}

function drawDisplay(ctx: CanvasRenderingContext2D, ride: Ride, width: number, height: number): void {
  const size = Math.max(12, Math.round(height / 22));
  ctx.fillStyle = INK;
  ctx.font = `bold ${size}px sans-serif`;
  ctx.textBaseline = 'top';
  ctx.textAlign = 'left';
  ctx.fillText(`${ride.distance} m`, size * 0.6, size * 0.6);
  ctx.fillText(`Best ${ride.best} m`, size * 0.6, size * 1.8);
  if (ride.message) {
    ctx.font = `bold ${Math.round(size * 1.4)}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(ride.message, width / 2, height / 5);
  }
}
