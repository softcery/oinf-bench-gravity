// Render layer. Thin line art per frame. Owns camera state. Writes canvas pixels only.

import type { BikeState, TrackPoint, World } from './physics.ts';

// Draw reads ride only: world, bike states round last step, ride numbers.
export interface RideView {
  world: World;
  prevBike: BikeState;
  // Step fraction, clamped 0..1.
  fraction: number;
  distance: number;
  bestDistance: number;
  message: string;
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
const POLE_W_PX = 3;
const COLORS = {
  front: '#00a844',
  back: '#00703c',
  pennant: '#009a38',
  ink: '#000',
};

// Screen map of world points, fixed per draw.
interface Map2D {
  sx(x: number): number;
  sy(y: number): number;
  ppm: number;
}

// Interpolated pose: positions blend straight, angles short, radii from after state.
interface Pose {
  frameX: number;
  frameY: number;
  frameAngle: number;
  frontX: number;
  frontY: number;
  frontR: number;
  rearX: number;
  rearY: number;
  rearR: number;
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
    rearX: lerp(a.rear.pos.x, b.rear.pos.x, t),
    rearY: lerp(a.rear.pos.y, b.rear.pos.y, t),
    rearR: b.rear.radius,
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

  // Plain bike: wheel rings, axle line, rigid in frame transform. render-02 brings art.
  function drawBike(pose: Pose, map: Map2D): void {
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
    ctx.strokeStyle = COLORS.ink;
    ctx.lineWidth = BIKE_LINE_W_M;
    ctx.beginPath();
    ctx.moveTo(rx, ry);
    ctx.lineTo(fx, fy);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(fx, fy, pose.frontR, 0, Math.PI * 2);
    ctx.moveTo(rx + pose.rearR, ry);
    ctx.arc(rx, ry, pose.rearR, 0, Math.PI * 2);
    ctx.stroke();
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
    const cw = pw / dpr;
    const ch = ph / dpr;
    const map: Map2D = {
      sx: (x: number) => cw / 2 + (x - cam.x) * ppm,
      sy: (y: number) => ch / 2 - (y - cam.y) * ppm,
      ppm,
    };
    drawTerrain(view.world, map);
    drawFlag(view.world, map);
    drawBike(pose, map);
    drawHud(view);
  }

  return { draw };
}
