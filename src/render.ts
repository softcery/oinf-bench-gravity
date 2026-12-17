// Render layer of render.yaml: one frame from the interpolated bike, own camera, plain white line art.
// Metres and radians as in physics. y points up in world, down on screen; the transform flips it.
import { BIKE_SPEC } from './bike-inputs.ts';
import type { BikeView } from './physics.ts';
import type { TrackPoint } from './tracks.ts';

// Fixed metres across the canvas height. The bike takes about one eighth.
export const VIEW_HEIGHT_M = 9;

const COLOR_BACKGROUND = '#ffffff';
const COLOR_TERRAIN_FRONT = '#00a744';
const COLOR_TERRAIN_BACK = '#00712d';
const COLOR_FLAG = '#00c853';
// One ink for pole, bike and display.
const COLOR_INK = '#1a1a1a';

// Back line moves toward this point far above the camera, by this share.
const VANISH_ABOVE_M = 26;
const BAND_PULL = 0.025;
// Camera spring: rate per second, look-ahead share of speed, lead cap, centre lift.
const CAMERA_OMEGA = 8;
// Guard rail: camera stays this close to the pose, so the bike stays on screen.
const CAMERA_MAX_OFF_M = 3.5;
const LEAD_SECONDS = 0.5;
const LEAD_MAX_M = 8;
const CAMERA_UP_M = 0.6;
const CLOCK_CLAMP_S = 0.1;
// Start flag: pole height, wave speed and amplitude.
const FLAG_HEIGHT_M = 1.6;
const WAVE_SPEED = 3.2;
const WAVE_AMPLITUDE_M = 0.12;
// Line widths in metres, at the fixed zoom.
const WIDTH_TERRAIN_M = 0.06;
const WIDTH_BAND_M = 0.035;
const WIDTH_BIKE_M = 0.05;

export function wrapAngle(angle: number): number {
  const turn = 2 * Math.PI;
  let wrapped = (angle + Math.PI) % turn;
  if (wrapped < 0) wrapped += turn;
  return wrapped - Math.PI;
}

// Blend along the short way between two angles.
export function lerpAngle(from: number, to: number, fraction: number): number {
  return from + wrapAngle(to - from) * fraction;
}

export interface DrawPose {
  frameX: number;
  frameY: number;
  frameAngle: number;
  frameVx: number;
  rearX: number;
  rearY: number;
  frontX: number;
  frontY: number;
}

// Blend positions and angles of the two states by the step fraction.
export function interpolateBike(prev: BikeView, next: BikeView, fraction: number): DrawPose {
  const f = Math.min(1, Math.max(0, fraction));
  return {
    frameX: prev.frame.x + (next.frame.x - prev.frame.x) * f,
    frameY: prev.frame.y + (next.frame.y - prev.frame.y) * f,
    frameAngle: lerpAngle(prev.frame.angle, next.frame.angle, f),
    frameVx: next.frame.vx,
    rearX: prev.rear.x + (next.rear.x - prev.rear.x) * f,
    rearY: prev.rear.y + (next.rear.y - prev.rear.y) * f,
    frontX: prev.front.x + (next.front.x - prev.front.x) * f,
    frontY: prev.front.y + (next.front.y - prev.front.y) * f,
  };
}

export interface SpringState {
  x: number;
  y: number;
  vx: number;
  vy: number;
}

// One exact step of a critically damped spring toward a target, in world units.
export function springStep(state: SpringState, targetX: number, targetY: number, omega: number, dt: number): void {
  const decay = Math.exp(-omega * dt);
  const ax = state.x - targetX;
  const bx = state.vx + omega * ax;
  state.x = targetX + (ax + bx * dt) * decay;
  state.vx = (bx * (1 - omega * dt) - omega * ax) * decay;
  const ay = state.y - targetY;
  const by = state.vy + omega * ay;
  state.y = targetY + (ay + by * dt) * decay;
  state.vy = (by * (1 - omega * dt) - omega * ay) * decay;
}

// Point index span drawing each segment overlapping [xLo, xHi]; long segments enter
// through their end points. Null when no segment of the line overlaps.
export function lineRange(line: readonly TrackPoint[], xLo: number, xHi: number): { lo: number; hi: number } | null {
  const count = line.length;
  if (count === 0 || !(xLo <= xHi)) return null;
  let lo = 0;
  let hi = count;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    const point = line[mid];
    if (point && point.x < xLo) lo = mid + 1;
    else hi = mid;
  }
  const left = lo;
  if (left >= count) return null;
  // First point past xHi: its left neighbour may straddle out of the range.
  lo = left;
  hi = count;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    const point = line[mid];
    if (point && point.x <= xHi) lo = mid + 1;
    else hi = mid;
  }
  const right = lo;
  if (right === 0) return null;
  return { lo: Math.max(0, left - 1), hi: Math.min(count - 1, right) };
}

// Ground y under x, on the segment that holds x. Clamps at both ends.
function groundYAt(line: readonly TrackPoint[], x: number): number {
  const first = line[0];
  const last = line[line.length - 1];
  if (!first || !last) return 0;
  if (x <= first.x) return first.y;
  if (x >= last.x) return last.y;
  let lo = 0;
  let hi = line.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    const point = line[mid];
    if (!point) break;
    if (point.x < x) lo = mid + 1;
    else hi = mid;
  }
  const left = line[Math.max(0, lo - 1)];
  const right = line[lo];
  if (!left || !right) return first.y;
  if (right.x === left.x) return left.y;
  const t = (x - left.x) / (right.x - left.x);
  return left.y + t * (right.y - left.y);
}

export interface FrameInput {
  prev: BikeView;
  next: BikeView;
  // Remaining accumulator as a fraction of one step.
  fraction: number;
  dtSeconds: number;
  line: readonly TrackPoint[];
  startXm: number;
  distanceM: number;
  bestDistanceM: number;
  message: string | null;
}

export interface Renderer {
  resize(cssWidth: number, cssHeight: number, devicePixelRatio: number): void;
  resetCamera(x: number, y: number): void;
  draw(input: FrameInput): void;
}

export function createRenderer(canvas: HTMLCanvasElement): Renderer {
  const context = canvas.getContext('2d');
  if (!context) throw new Error('canvas 2d context is unavailable');
  const ctx: CanvasRenderingContext2D = context;
  let devWidth = 0;
  let devHeight = 0;
  let clock = 0;
  const camera: SpringState = { x: 0, y: 0, vx: 0, vy: 0 };

  function resize(cssWidth: number, cssHeight: number, devicePixelRatio: number): void {
    const ratio = devicePixelRatio > 0 ? devicePixelRatio : 1;
    devWidth = Math.max(1, Math.round(cssWidth * ratio));
    devHeight = Math.max(1, Math.round(cssHeight * ratio));
    canvas.width = devWidth;
    canvas.height = devHeight;
  }

  function resetCamera(x: number, y: number): void {
    camera.x = x;
    camera.y = y + CAMERA_UP_M;
    camera.vx = 0;
    camera.vy = 0;
  }

  function strokePath(points: readonly { x: number; y: number }[]): void {
    if (!points.length) return;
    ctx.beginPath();
    const head = points[0];
    if (head) {
      ctx.moveTo(head.x, head.y);
      for (let i = 1; i < points.length; i++) {
        const point = points[i];
        if (point) ctx.lineTo(point.x, point.y);
      }
    }
    ctx.stroke();
  }

  function drawTerrainBand(line: readonly TrackPoint[]): void {
    const halfWidthM = devWidth / 2 / (devHeight / VIEW_HEIGHT_M);
    const span = lineRange(line, camera.x - halfWidthM - 2, camera.x + halfWidthM + 2);
    if (!span) return;
    const front: { x: number; y: number }[] = [];
    const back: { x: number; y: number }[] = [];
    const vanishY = camera.y + VANISH_ABOVE_M;
    for (let i = span.lo; i <= span.hi; i++) {
      const point = line[i];
      if (!point) continue;
      front.push(point);
      back.push({
        x: point.x + BAND_PULL * (camera.x - point.x),
        y: point.y + BAND_PULL * (vanishY - point.y),
      });
    }
    ctx.lineJoin = 'round';
    ctx.lineWidth = WIDTH_BAND_M;
    ctx.strokeStyle = COLOR_TERRAIN_BACK;
    // Short darker links join each front point to its back point.
    ctx.beginPath();
    for (let i = 0; i < front.length; i++) {
      const a = front[i];
      const b = back[i];
      if (!a || !b) continue;
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
    }
    ctx.stroke();
    strokePath(back);
    ctx.lineWidth = WIDTH_TERRAIN_M;
    ctx.strokeStyle = COLOR_TERRAIN_FRONT;
    strokePath(front);
  }

  function drawStartFlag(line: readonly TrackPoint[], startXm: number): void {
    const groundY = groundYAt(line, startXm);
    ctx.strokeStyle = COLOR_INK;
    ctx.lineWidth = WIDTH_BIKE_M;
    ctx.beginPath();
    ctx.moveTo(startXm, groundY);
    ctx.lineTo(startXm, groundY + FLAG_HEIGHT_M);
    ctx.stroke();
    const wave = Math.sin(clock * WAVE_SPEED) * WAVE_AMPLITUDE_M;
    const drift = Math.sin(clock * WAVE_SPEED + 1.3) * WAVE_AMPLITUDE_M * 0.6;
    ctx.fillStyle = COLOR_FLAG;
    ctx.beginPath();
    ctx.moveTo(startXm, groundY + FLAG_HEIGHT_M);
    ctx.lineTo(startXm + 0.72, groundY + FLAG_HEIGHT_M - 0.17 + wave);
    ctx.lineTo(startXm + 0.06 + drift, groundY + FLAG_HEIGHT_M - 0.4);
    ctx.closePath();
    ctx.fill();
  }

  // Plain bike: two wheel rings, swingarm and fork lines, frame body of lines.
  function drawPlainBike(pose: DrawPose): void {
    const radius = BIKE_SPEC.wheelRadiusM;
    const halfBase = BIKE_SPEC.wheelbaseM / 2;
    const cos = Math.cos(pose.frameAngle);
    const sin = Math.sin(pose.frameAngle);
    ctx.strokeStyle = COLOR_INK;
    ctx.lineWidth = WIDTH_BIKE_M;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(pose.rearX, pose.rearY, radius, 0, 2 * Math.PI);
    ctx.moveTo(pose.frontX + radius, pose.frontY);
    ctx.arc(pose.frontX, pose.frontY, radius, 0, 2 * Math.PI);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(pose.frameX - halfBase * cos, pose.frameY - halfBase * sin);
    ctx.lineTo(pose.rearX, pose.rearY);
    ctx.moveTo(pose.frameX + halfBase * cos, pose.frameY + halfBase * sin);
    ctx.lineTo(pose.frontX, pose.frontY);
    ctx.stroke();
    // Frame body sits in one transform, the frame pose.
    ctx.save();
    ctx.translate(pose.frameX, pose.frameY);
    ctx.rotate(pose.frameAngle);
    ctx.beginPath();
    ctx.moveTo(-halfBase, 0);
    ctx.lineTo(-0.35, 0.32);
    ctx.lineTo(0.1, 0.4);
    ctx.lineTo(0.45, 0.28);
    ctx.lineTo(halfBase, 0);
    ctx.stroke();
    ctx.restore();
  }

  function drawHud(distanceM: number, bestDistanceM: number, message: string | null): void {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = COLOR_INK;
    const font = Math.max(12, Math.round(devHeight * 0.03));
    const pad = Math.round(font * 0.7);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.font = `${font}px sans-serif`;
    ctx.fillText(`${distanceM} m`, pad, pad);
    ctx.fillText(`best ${bestDistanceM} m`, pad, pad + Math.round(font * 1.4));
    if (message) {
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `bold ${Math.round(font * 1.7)}px sans-serif`;
      ctx.fillText(message, devWidth / 2, devHeight * 0.2);
    }
  }

  // Pose and camera hold during the crash message; run-on cannot drag view off crash.
  // Both clear with the message.
  let heldPose: DrawPose | null = null;

  function draw(input: FrameInput): void {
    if (devWidth < 1 || devHeight < 1) return;
    const dt = Math.min(Math.max(0, input.dtSeconds), CLOCK_CLAMP_S);
    clock += dt;
    const live = interpolateBike(input.prev, input.next, input.fraction);
    if (input.message === null) {
      heldPose = null;
    } else if (heldPose === null) {
      heldPose = live;
    }
    const pose = heldPose ?? live;
    if (heldPose === null) {
      const lead = Math.min(LEAD_MAX_M, Math.max(-LEAD_MAX_M, pose.frameVx * LEAD_SECONDS));
      springStep(camera, pose.frameX + lead, pose.frameY + CAMERA_UP_M, CAMERA_OMEGA, dt);
      const offX = camera.x - pose.frameX;
      const offY = camera.y - pose.frameY;
      const offLen = Math.hypot(offX, offY);
      if (offLen > CAMERA_MAX_OFF_M) {
        const shrink = CAMERA_MAX_OFF_M / offLen;
        camera.x = pose.frameX + offX * shrink;
        camera.y = pose.frameY + offY * shrink;
      }
    }

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = COLOR_BACKGROUND;
    ctx.fillRect(0, 0, devWidth, devHeight);

    const scale = devHeight / VIEW_HEIGHT_M;
    ctx.setTransform(scale, 0, 0, -scale, devWidth / 2 - camera.x * scale, devHeight / 2 + camera.y * scale);
    drawTerrainBand(input.line);
    drawStartFlag(input.line, input.startXm);
    drawPlainBike(pose);
    drawHud(input.distanceM, input.bestDistanceM, input.message);
  }

  return Object.freeze({ resize, resetCamera, draw });
}
