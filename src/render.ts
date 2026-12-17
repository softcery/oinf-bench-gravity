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
const BIKE_RED = '#c93a2e'; // tank and frame of the dirt bike
const ENGINE_GREY = '#8a8a8a'; // engine block and wheel hubs
const SPOKE_DARK = '#3c3c3c'; // wheel spokes
const SUIT_BLUE = '#2b5fd9'; // rider suit
const HELMET_YELLOW = '#f4c600'; // rider helmet
const VISOR_DARK = '#1c1c24'; // helmet visor and boots
const SHADOW_GREY = '#5a5a5a'; // shadow line on the track

// Line widths in metres; sharp at each device pixel ratio.
const TERRAIN_W = 0.05;
const JOIN_W = 0.018;
const WHEEL_W = 0.045;
const BIKE_W = 0.05;
const POLE_W = 0.04;
const RIDER_TORSO_W = 0.09;
const RIDER_LIMB_W = 0.06;
const RIDER_LEG_W = 0.07;
const SHADOW_W = 0.06;
const SHADOW_FADE_M = 1.2; // shadow lightens across this height above the track
const RIDER_LEAN_TAU_S = 0.12; // rider pose ease time constant
const MAX_EASE_DT_S = 0.1; // ease step clamp, as the camera dt clamp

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
  frontSpin: number;
  rearSpin: number;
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
    frontSpin: before.front.spinAngle + (after.front.spinAngle - before.front.spinAngle) * t,
    rearSpin: before.rear.spinAngle + (after.rear.spinAngle - before.rear.spinAngle) * t,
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

// Grey line on the track under the bike; dark on contact, lighter with height.
function drawShadow(c: CanvasRenderingContext2D, line: TrackPoint[], pose: Pose, view: View): void {
  const { toX, toY, scale } = view;
  const gapFront = pose.frontY - WHEEL_RADIUS - heightAt(line, pose.frontX);
  const gapRear = pose.rearY - WHEEL_RADIUS - heightAt(line, pose.rearX);
  const height = Math.max(0, (gapFront + gapRear) / 2);
  const alpha = Math.max(0.12, Math.min(1, 1 - height / SHADOW_FADE_M));
  c.save();
  c.globalAlpha = alpha;
  stroke(c, SHADOW_GREY, SHADOW_W * scale, () => {
    const n = 8;
    for (let i = 0; i <= n; i += 1) {
      const x = pose.rearX + ((pose.frontX - pose.rearX) * i) / n;
      const y = heightAt(line, x);
      if (i === 0) c.moveTo(toX(x), toY(y));
      else c.lineTo(toX(x), toY(y));
    }
  });
  c.restore();
}

// Wheel: black ring, white inside, five spokes that turn with the spin, grey hub.
function drawWheel(c: CanvasRenderingContext2D, x: number, y: number, spin: number, view: View): void {
  const { toX, toY, scale } = view;
  const cx = toX(x);
  const cy = toY(y);
  const r = WHEEL_RADIUS * scale;
  fill(c, WHITE, () => {
    c.arc(cx, cy, r, 0, 2 * Math.PI);
  });
  stroke(c, BLACK, WHEEL_W * scale, () => {
    c.arc(cx, cy, r, 0, 2 * Math.PI);
  });
  stroke(c, SPOKE_DARK, 0.02 * scale, () => {
    for (let k = 0; k < 5; k += 1) {
      const a = spin + (k * 2 * Math.PI) / 5;
      c.moveTo(cx, cy);
      c.lineTo(cx + Math.cos(a) * r * 0.85, cy - Math.sin(a) * r * 0.85);
    }
  });
  fill(c, ENGINE_GREY, () => {
    c.arc(cx, cy, 0.055 * scale, 0, 2 * Math.PI);
  });
}

// Rider joints in frame metres.
interface Joint {
  x: number;
  y: number;
}
interface RiderShape {
  hip: Joint;
  knee: Joint;
  foot: Joint;
  shoulder: Joint;
  elbow: Joint;
  hand: Joint;
  head: Joint;
}

const RIDER_NEUTRAL: RiderShape = {
  hip: { x: -0.3, y: 0.4 },
  knee: { x: -0.02, y: 0.18 },
  foot: { x: 0.02, y: -0.12 },
  shoulder: { x: -0.14, y: 0.86 },
  elbow: { x: 0.16, y: 0.62 },
  hand: { x: 0.66, y: 0.52 },
  head: { x: -0.04, y: 1.02 },
};
// Lean forward: body moves forward and low, arms bent.
const RIDER_FORWARD: RiderShape = {
  hip: { x: -0.12, y: 0.36 },
  knee: { x: 0.1, y: 0.14 },
  foot: { x: 0.06, y: -0.12 },
  shoulder: { x: 0.14, y: 0.7 },
  elbow: { x: 0.42, y: 0.56 },
  hand: { x: 0.7, y: 0.52 },
  head: { x: 0.3, y: 0.84 },
};
// Lean back: body moves back, arms straight.
const RIDER_BACK: RiderShape = {
  hip: { x: -0.42, y: 0.44 },
  knee: { x: -0.14, y: 0.22 },
  foot: { x: 0, y: -0.12 },
  shoulder: { x: -0.4, y: 0.98 },
  elbow: { x: 0.13, y: 0.75 },
  hand: { x: 0.66, y: 0.52 },
  head: { x: -0.34, y: 1.14 },
};

function lerpJoint(a: Joint, b: Joint, t: number): Joint {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

function riderShapeOf(lean: number): RiderShape {
  const target = lean >= 0 ? RIDER_FORWARD : RIDER_BACK;
  const t = Math.min(1, Math.abs(lean));
  return {
    hip: lerpJoint(RIDER_NEUTRAL.hip, target.hip, t),
    knee: lerpJoint(RIDER_NEUTRAL.knee, target.knee, t),
    foot: lerpJoint(RIDER_NEUTRAL.foot, target.foot, t),
    shoulder: lerpJoint(RIDER_NEUTRAL.shoulder, target.shoulder, t),
    elbow: lerpJoint(RIDER_NEUTRAL.elbow, target.elbow, t),
    hand: lerpJoint(RIDER_NEUTRAL.hand, target.hand, t),
    head: lerpJoint(RIDER_NEUTRAL.head, target.head, t),
  };
}

// Rider of the bike: blue suit, yellow helmet with dark visor, one pose blend.
function drawRider(c: CanvasRenderingContext2D, lean: number): void {
  const s = riderShapeOf(lean);
  const { hip, knee, foot, shoulder, elbow, hand, head } = s;
  stroke(c, SUIT_BLUE, RIDER_LEG_W, () => {
    c.moveTo(hip.x, hip.y);
    c.lineTo(knee.x, knee.y);
    c.lineTo(foot.x, foot.y);
  });
  stroke(c, SUIT_BLUE, RIDER_TORSO_W, () => {
    c.moveTo(hip.x, hip.y);
    c.lineTo(shoulder.x, shoulder.y);
  });
  stroke(c, SUIT_BLUE, RIDER_LIMB_W, () => {
    c.moveTo(shoulder.x, shoulder.y);
    c.lineTo(elbow.x, elbow.y);
    c.lineTo(hand.x, hand.y);
  });
  fill(c, VISOR_DARK, () => {
    c.arc(foot.x + 0.03, foot.y - 0.02, 0.06, 0, 2 * Math.PI);
  });
  fill(c, VISOR_DARK, () => {
    c.arc(hand.x + 0.02, hand.y, 0.045, 0, 2 * Math.PI);
  });
  fill(c, HELMET_YELLOW, () => {
    c.arc(head.x, head.y, 0.14, 0, 2 * Math.PI);
  });
  stroke(c, VISOR_DARK, 0.05, () => {
    c.moveTo(head.x + 0.04, head.y + 0.07);
    c.lineTo(head.x + 0.14, head.y - 0.02);
  });
}

// Bike of render.yaml: one shape in the frame pose. Fork and swingarm lines
// join the frame to the wheels at their interpolated positions.
function drawBike(c: CanvasRenderingContext2D, pose: Pose, view: View, lean: number): void {
  const { toX, toY, scale } = view;
  drawWheel(c, pose.frontX, pose.frontY, pose.frontSpin, view);
  drawWheel(c, pose.rearX, pose.rearY, pose.rearSpin, view);
  c.save();
  c.translate(toX(pose.fx), toY(pose.fy));
  c.scale(scale, -scale);
  c.rotate(pose.angle);
  const cos = Math.cos(pose.angle);
  const sin = Math.sin(pose.angle);
  // Wheel centres in frame space, from world positions.
  const dfx = pose.frontX - pose.fx;
  const dfy = pose.frontY - pose.fy;
  const frontLX = dfx * cos + dfy * sin;
  const frontLY = -dfx * sin + dfy * cos;
  const drx = pose.rearX - pose.fx;
  const dry = pose.rearY - pose.fy;
  const rearLX = drx * cos + dry * sin;
  const rearLY = -drx * sin + dry * cos;
  stroke(c, BLACK, 0.045, () => {
    // swingarm
    c.moveTo(REAR_ANCHOR.x, REAR_ANCHOR.y);
    c.lineTo(rearLX, rearLY);
  });
  stroke(c, BLACK, 0.05, () => {
    // fork
    c.moveTo(FRONT_ANCHOR.x, FRONT_ANCHOR.y);
    c.lineTo(frontLX, frontLY);
  });
  stroke(c, BIKE_RED, BIKE_W, () => {
    // frame spine
    c.moveTo(REAR_ANCHOR.x, REAR_ANCHOR.y);
    c.lineTo(FRONT_ANCHOR.x, FRONT_ANCHOR.y);
  });
  fill(c, ENGINE_GREY, () => {
    c.moveTo(-0.28, -0.02);
    c.lineTo(0.18, -0.02);
    c.lineTo(0.18, 0.3);
    c.lineTo(-0.28, 0.3);
    c.closePath();
  });
  fill(c, BIKE_RED, () => {
    // tank
    c.moveTo(-0.08, 0.3);
    c.lineTo(0.04, 0.52);
    c.lineTo(0.38, 0.55);
    c.lineTo(0.54, 0.38);
    c.lineTo(0.3, 0.3);
    c.closePath();
  });
  fill(c, BLACK, () => {
    // seat with upswept tail
    c.moveTo(-0.82, 0.56);
    c.lineTo(-0.58, 0.34);
    c.lineTo(0.0, 0.3);
    c.lineTo(0.0, 0.24);
    c.lineTo(-0.64, 0.28);
    c.closePath();
  });
  stroke(c, BLACK, 0.04, () => {
    // handlebar
    c.moveTo(0.56, 0.3);
    c.lineTo(0.66, 0.54);
    c.lineTo(0.8, 0.48);
  });
  drawRider(c, lean);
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
  let riderLean = 0;
  let leanTime = 0;

  function reset(): void {
    cam = { x: 0, y: 0, vx: 0, vy: 0 };
    camReady = false;
    camTime = 0;
    riderLean = 0;
    leanTime = 0;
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

    // Rider pose eases toward the lean axis of the physics.
    const leanDt = Math.min(MAX_EASE_DT_S, Math.max(0, ride.world.time - leanTime));
    leanTime = ride.world.time;
    riderLean += (ride.world.controls.lean - riderLean) * (1 - Math.exp(-leanDt / RIDER_LEAN_TAU_S));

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
    drawShadow(ctx, line, pose, view);
    drawBike(ctx, pose, view, riderLean);
    drawHud(ctx, ride, width, height);
  }

  return { draw, reset };
}
