// Render layer, render.yaml: one frame of the ride from the interpolated bike. Owns the camera, writes nothing back.
import { CASTER, FRAME_POINTS, HEAD, type Vec } from './bike.ts';
import { type Axis, type Bike, type Frame, groundHeight, type Wheel, type World } from './physics.ts';

export interface Ride {
  world: World;
  // lean axis of last step, rider pose follows it
  lean: Axis;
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
  // rider pose, -1 lean back to +1 lean forward, eases toward lean axis
  pose: number;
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
// 1/s, rider pose eases to lean axis: 0.1 s gives 63 percent
const POSE_RATE = 10;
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
  return { camera: { x: 0, y: 0, vx: 0, vy: 0 }, time: 0, pose: 0, world: null };
}

// dt: real s since last frame, moves camera, flag and rider pose only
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
    view.pose = ride.lean;
  } else {
    follow(view.camera, target, dt);
    view.pose = ease(view.pose, ride.lean, dt);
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
  drawShadow(ctx, ride.world.track, bike);
  drawBike(ctx, bike, riderPose(view.pose));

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

// exact exponential approach over dt: same path at each frame time
export function ease(pose: number, lean: number, dt: number): number {
  return lean + (pose - lean) * Math.exp(-POSE_RATE * dt);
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

// Bike and rider in frame coordinates, m, from frame centre of mass; x forward, y up.
// Wheel axles rest near (±0.65, -0.50), the ground near y -0.83.
const PIVOT: Vec = { x: -0.22, y: -0.36 };
const STEERING_HEAD: Vec = { x: 0.42, y: -0.06 };
// fork axis up the steering head, caster from vertical
const BAR_CLAMP: Vec = { x: STEERING_HEAD.x - 0.25 * Math.sin(CASTER), y: STEERING_HEAD.y + 0.25 * Math.cos(CASTER) };
const GRIP: Vec = { x: BAR_CLAMP.x - 0.06, y: BAR_CLAMP.y + 0.1 };
const PEG: Vec = { x: -0.1, y: -0.33 };
const FRAME_TUBES: readonly (readonly Vec[])[] = [
  [STEERING_HEAD, { x: 0.24, y: -0.26 }, { x: 0.16, y: -0.46 }],
  [STEERING_HEAD, { x: -0.12, y: -0.08 }, PIVOT],
];
const TANK: readonly Vec[] = [
  { x: 0.4, y: -0.02 },
  { x: 0.3, y: 0.09 },
  { x: 0.08, y: 0.1 },
  { x: -0.06, y: 0.04 },
  { x: -0.04, y: -0.07 },
  { x: 0.3, y: -0.13 },
];
const ENGINE: readonly Vec[] = [
  { x: -0.16, y: -0.18 },
  { x: 0.14, y: -0.2 },
  { x: 0.2, y: -0.34 },
  { x: 0.12, y: -0.5 },
  { x: -0.14, y: -0.5 },
  { x: -0.22, y: -0.34 },
];
// side panel under seat, sweeps up into tail
const TAIL: readonly Vec[] = [
  { x: -0.06, y: -0.06 },
  { x: -0.28, y: -0.16 },
  { x: -0.5, y: -0.06 },
  { x: -0.86, y: 0.2 },
  { x: -0.8, y: 0.24 },
  { x: -0.46, y: 0.06 },
  { x: -0.06, y: 0.04 },
];
const SEAT: readonly Vec[] = [
  { x: -0.04, y: 0.05 },
  { x: -0.12, y: 0.1 },
  { x: -0.48, y: 0.1 },
  { x: -0.72, y: 0.2 },
  { x: -0.74, y: 0.17 },
  { x: -0.46, y: 0.04 },
];
// collision points of physics: bottom of skid plate row
const PLATE: readonly Vec[] = FRAME_POINTS.filter((p) => p !== HEAD).map((p) => ({ x: p.at.x, y: p.at.y - p.radius }));
// m, line widths of the bike
const TUBE = 0.045;
const BAR = 0.035;
const TYRE = 0.07;
const HUB = 0.05;
const SPOKES = 5;

// rider: hip position and torso tilt from vertical, rad, forward positive
interface Stance {
  hip: Vec;
  torso: number;
}

export interface Rider {
  foot: Vec;
  knee: Vec;
  hip: Vec;
  shoulder: Vec;
  elbow: Vec;
  hand: Vec;
  head: Vec;
  // rad, head tilt from vertical, forward positive
  tilt: number;
}

// m
const THIGH = 0.34;
const SHIN = 0.32;
const TORSO = 0.5;
// shoulder to helmet centre
const NECK = 0.21;
// head tilts by this share of torso tilt
const HEAD_TILT = 0.5;
const NEUTRAL_TORSO = 0.25;
const up = (angle: number, length: number): Vec => ({ x: length * Math.sin(angle), y: length * Math.cos(angle) });
const shoulderOf = (s: Stance): Vec => ({ x: s.hip.x + up(s.torso, TORSO).x, y: s.hip.y + up(s.torso, TORSO).y });
const headOf = (s: Stance): Vec => {
  const shoulder = shoulderOf(s);
  const neck = up(HEAD_TILT * s.torso, NECK);
  return { x: shoulder.x + neck.x, y: shoulder.y + neck.y };
};
// neutral helmet on head point of physics: hip sits hip-to-helmet offset below it
const NEUTRAL_REACH = headOf({ hip: { x: 0, y: 0 }, torso: NEUTRAL_TORSO });
const NEUTRAL: Stance = {
  hip: { x: HEAD.at.x - NEUTRAL_REACH.x, y: HEAD.at.y - NEUTRAL_REACH.y },
  torso: NEUTRAL_TORSO,
};
// forward and low, arms bent
const FORWARD: Stance = { hip: { x: NEUTRAL.hip.x + 0.07, y: NEUTRAL.hip.y - 0.09 }, torso: 0.55 };
// back with straight arms
const BACK: Stance = { hip: { x: NEUTRAL.hip.x - 0.08, y: NEUTRAL.hip.y - 0.05 }, torso: 0.06 };
// upper arm and forearm: straight arm in BACK just reaches grip
const ARM = Math.hypot(GRIP.x - shoulderOf(BACK).x, GRIP.y - shoulderOf(BACK).y) / 2;

// pose -1 lean back, 0 neutral, +1 lean forward; feet on pegs, hands on grips
export function riderPose(pose: number): Rider {
  const t = Math.min(1, Math.abs(pose));
  const end = pose >= 0 ? FORWARD : BACK;
  const stance: Stance = {
    hip: { x: lerp(NEUTRAL.hip.x, end.hip.x, t), y: lerp(NEUTRAL.hip.y, end.hip.y, t) },
    torso: lerp(NEUTRAL.torso, end.torso, t),
  };
  const shoulder = shoulderOf(stance);
  return {
    foot: PEG,
    knee: limbJoint(stance.hip, PEG, THIGH, SHIN, 1),
    hip: stance.hip,
    shoulder,
    elbow: limbJoint(shoulder, GRIP, ARM, ARM, -1),
    hand: GRIP,
    head: headOf(stance),
    tilt: HEAD_TILT * stance.torso,
  };
}

// two-segment limb from a to b; side 1 bends left of a to b, -1 right; out of reach: straight
export function limbJoint(a: Vec, b: Vec, first: number, second: number, side: 1 | -1): Vec {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const d = Math.hypot(dx, dy);
  const reach = first + second;
  if (d >= reach) return { x: a.x + (dx * first) / reach, y: a.y + (dy * first) / reach };
  const along = (first * first - second * second + d * d) / (2 * d);
  const out = side * Math.sqrt(Math.max(0, first * first - along * along));
  return { x: a.x + (dx * along - dy * out) / d, y: a.y + (dy * along + dx * out) / d };
}

const SUIT_BLUE = '#2450c8';
const HELMET_YELLOW = '#f2c418';
const VISOR = '#1c2430';
const ENGINE_GREY = '#9a9a9a';
const ENGINE_DARK = '#5a5a5a';
// m, suit line widths
const LIMB = 0.08;
const BODY = 0.15;

function drawBike(ctx: CanvasRenderingContext2D, bike: Bike, rider: Rider): void {
  const f = bike.frame;
  const toWorld = (p: Vec): Vec => {
    const c = Math.cos(f.angle);
    const s = Math.sin(f.angle);
    return { x: f.x + c * p.x - s * p.y, y: f.y + s * p.x + c * p.y };
  };
  drawWheel(ctx, bike.rear);
  drawWheel(ctx, bike.front);

  ctx.save();
  // fork and swingarm follow the wheels on their springs
  ctx.strokeStyle = GREY;
  ctx.lineWidth = TUBE;
  ctx.beginPath();
  const pivot = toWorld(PIVOT);
  ctx.moveTo(pivot.x, pivot.y);
  ctx.lineTo(bike.rear.x, bike.rear.y);
  const head = toWorld(STEERING_HEAD);
  ctx.moveTo(head.x, head.y);
  ctx.lineTo(bike.front.x, bike.front.y);
  ctx.stroke();

  ctx.translate(f.x, f.y);
  ctx.rotate(f.angle);
  drawBody(ctx);
  drawRider(ctx, rider);
  ctx.restore();
}

function fillShape(ctx: CanvasRenderingContext2D, points: readonly Vec[], color: string): void {
  ctx.fillStyle = color;
  ctx.beginPath();
  polyline(ctx, points);
  ctx.closePath();
  ctx.fill();
}

// in frame transform
function drawBody(ctx: CanvasRenderingContext2D): void {
  ctx.strokeStyle = BIKE_RED;
  ctx.lineWidth = TUBE;
  ctx.beginPath();
  for (const tube of FRAME_TUBES) polyline(ctx, tube);
  ctx.stroke();

  // engine over the cradle, with cooling fins
  fillShape(ctx, ENGINE, ENGINE_GREY);
  ctx.strokeStyle = ENGINE_DARK;
  ctx.lineWidth = LINE / 2;
  ctx.beginPath();
  polyline(ctx, ENGINE);
  ctx.closePath();
  for (let i = 0; i < 3; i++) {
    const y = -0.25 - 0.05 * i;
    ctx.moveTo(-0.13, y);
    ctx.lineTo(0.13, y);
  }
  ctx.stroke();

  fillShape(ctx, TAIL, BIKE_RED);
  fillShape(ctx, TANK, BIKE_RED);
  fillShape(ctx, SEAT, INK);

  ctx.strokeStyle = INK;
  ctx.lineWidth = BAR;
  ctx.beginPath();
  ctx.moveTo(STEERING_HEAD.x, STEERING_HEAD.y);
  ctx.lineTo(BAR_CLAMP.x, BAR_CLAMP.y);
  ctx.lineTo(GRIP.x, GRIP.y);
  ctx.stroke();
  ctx.lineWidth = LINE;
  ctx.beginPath();
  polyline(ctx, PLATE);
  ctx.stroke();
}

// in frame transform
function drawRider(ctx: CanvasRenderingContext2D, r: Rider): void {
  ctx.strokeStyle = SUIT_BLUE;
  ctx.lineWidth = LIMB;
  ctx.beginPath();
  polyline(ctx, [r.hip, r.knee, r.foot]);
  ctx.stroke();
  ctx.lineWidth = BODY;
  ctx.beginPath();
  polyline(ctx, [r.hip, r.shoulder]);
  ctx.stroke();
  ctx.lineWidth = LIMB;
  ctx.beginPath();
  polyline(ctx, [r.shoulder, r.elbow, r.hand]);
  ctx.stroke();

  // boot along peg, glove on grip
  ctx.strokeStyle = INK;
  ctx.lineWidth = LIMB;
  ctx.beginPath();
  ctx.moveTo(r.foot.x - 0.03, r.foot.y);
  ctx.lineTo(r.foot.x + 0.1, r.foot.y);
  ctx.stroke();
  ctx.fillStyle = INK;
  ctx.beginPath();
  ctx.arc(r.hand.x, r.hand.y, LIMB * 0.55, 0, 2 * Math.PI);
  ctx.fill();

  // helmet: yellow shell, dark visor on the front side
  const { head } = r;
  const radius = HEAD.radius;
  // visor faces forward, tilted down with the head
  const front = -r.tilt;
  ctx.fillStyle = HELMET_YELLOW;
  ctx.beginPath();
  ctx.arc(head.x, head.y, radius, 0, 2 * Math.PI);
  ctx.fill();
  ctx.fillStyle = VISOR;
  ctx.beginPath();
  ctx.arc(head.x, head.y, radius, front - 0.55, front + 0.75);
  ctx.arc(head.x, head.y, radius * 0.35, front + 0.75, front - 0.55, true);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = INK;
  ctx.lineWidth = LINE / 2;
  ctx.beginPath();
  ctx.arc(head.x, head.y, radius, 0, 2 * Math.PI);
  ctx.stroke();
}

// m of height over which shadow fades from dark to light grey
const SHADOW_FADE = 3;
const SHADOW_DARK = 90;
const SHADOW_LIGHT = 225;

// wheel bottom height above line, 0 on ground
export function clearance(track: readonly Vec[], bike: Bike): number {
  const gap = (w: Wheel): number => w.y - w.radius - groundHeight(track, w.x);
  return Math.max(0, Math.min(gap(bike.rear), gap(bike.front)));
}

// grey line on track under wheels, lighter with height
function drawShadow(ctx: CanvasRenderingContext2D, track: readonly Vec[], bike: Bike): void {
  const { rear, front } = bike;
  const left = Math.min(rear.x - rear.radius, front.x - front.radius);
  const right = Math.max(rear.x + rear.radius, front.x + front.radius);
  const fade = Math.min(1, clearance(track, bike) / SHADOW_FADE);
  const grey = Math.round(lerp(SHADOW_DARK, SHADOW_LIGHT, fade));
  const points: Vec[] = [{ x: left, y: groundHeight(track, left) }];
  for (let i = firstVisible(track, left) + 1; i < track.length; i++) {
    const p = track[i] as Vec;
    if (p.x >= right) break;
    points.push(p);
  }
  points.push({ x: right, y: groundHeight(track, right) });
  ctx.strokeStyle = `rgb(${grey}, ${grey}, ${grey})`;
  ctx.lineWidth = 2 * LINE;
  ctx.beginPath();
  polyline(ctx, points);
  ctx.stroke();
  ctx.lineWidth = LINE;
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
