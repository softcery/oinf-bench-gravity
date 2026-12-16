// Render layer: one frame of a ride as thin line art. The renderer owns the camera state.

import { sourced } from './inputs.ts';
import {
  type Axis,
  type BikeState,
  firstPointAtOrAfter,
  lineHeightAt,
  type TrackPoint,
  type Vec,
  type WheelBody,
} from './physics.ts';

// What the render reads of a ride. Render writes nothing back.
export interface Ride {
  points: readonly TrackPoint[];
  prevBike: BikeState;
  bike: BikeState;
  distanceM: number;
  bestDistanceM: number;
  message: string | null;
  lean: Axis;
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
const CORNER_TURN = 0.45; // slope change that marks a corner, the place of a band tick
const TICK_SPACING_M = 1.2; // one tick per this many metres, so dense teeth stay clear
const DENSE_WINDOW_M = 1.5; // half width of the corner window that counts density
const DENSE_MAX = 5; // corners in the window that mark a dense zone, where ticks stop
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
const TAU = Math.PI * 2;
const POSE_RATE = 6; // rider pose eases toward the lean axis at this rate
// Bike and rider colours of render.yaml.
const RED = '#c82020';
const ENGINE_GREY = '#909090';
const ENGINE_FILL = '#e2e2e2';
const SEAT_DARK = '#282828';
const BAR_BLACK = '#101010';
const FORK_GREY = '#606060';
const HUB_GREY = '#808080';
const SUIT_BLUE = '#2255cc';
const HELMET_YELLOW = '#f0c020';
const VISOR_DARK = '#202020';
const HELMET_R_M = 0.11;
const SHADOW_DARK_A = 0.5; // shadow alpha when wheels touch the ground
const SHADOW_LIGHT_A = 0.12; // shadow alpha at full height
const SHADOW_FADE_M = 1.5; // height over track where shadow lightens
const SHADOW_HALF_M = 0.4; // half length of the shadow line

function blendPos(a: Vec, b: Vec, t: number): Vec {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

// Blend an angle along the short way, through the smallest turn.
function blendAngle(a: number, b: number, t: number): number {
  return a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * t;
}

interface RiderPose {
  hip: Vec;
  shoulder: Vec;
  head: Vec;
  elbow: Vec;
  hand: Vec;
  knee: Vec;
  foot: Vec;
}

const RIDER_NEUTRAL: RiderPose = {
  hip: { x: -0.12, y: 0.3 },
  shoulder: { x: 0.06, y: 0.5 },
  head: { x: -0.06, y: 0.62 },
  elbow: { x: 0.22, y: 0.49 },
  hand: { x: 0.4, y: 0.45 },
  knee: { x: 0.04, y: 0.04 },
  foot: { x: 0.14, y: -0.3 },
};

// Lean forward moves body forward and low.
const RIDER_FORWARD: RiderPose = {
  hip: { x: -0.02, y: 0.26 },
  shoulder: { x: 0.26, y: 0.46 },
  head: { x: 0.2, y: 0.56 },
  elbow: { x: 0.33, y: 0.46 },
  hand: { x: 0.4, y: 0.45 },
  knee: { x: 0.12, y: 0.06 },
  foot: { x: 0.16, y: -0.3 },
};

// Lean back moves body back with straight arms; elbow on shoulder to hand line.
const RIDER_BACK: RiderPose = {
  hip: { x: -0.28, y: 0.32 },
  shoulder: { x: -0.1, y: 0.58 },
  head: { x: -0.16, y: 0.7 },
  elbow: { x: 0.15, y: 0.515 },
  hand: { x: 0.4, y: 0.45 },
  knee: { x: -0.04, y: 0.1 },
  foot: { x: 0.08, y: -0.3 },
};

function blendPose(a: RiderPose, b: RiderPose, t: number): RiderPose {
  return {
    hip: blendPos(a.hip, b.hip, t),
    shoulder: blendPos(a.shoulder, b.shoulder, t),
    head: blendPos(a.head, b.head, t),
    elbow: blendPos(a.elbow, b.elbow, t),
    hand: blendPos(a.hand, b.hand, t),
    knee: blendPos(a.knee, b.knee, t),
    foot: blendPos(a.foot, b.foot, t),
  };
}

// Pose eases between neutral, lean forward and lean back with lean axis.
function riderPose(lean: number): RiderPose {
  return lean >= 0 ? blendPose(RIDER_NEUTRAL, RIDER_FORWARD, lean) : blendPose(RIDER_NEUTRAL, RIDER_BACK, -lean);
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

// Traces a path through points, closing it when asked.
function tracePath(ctx: CanvasRenderingContext2D, pts: readonly Vec[], close: boolean): void {
  ctx.beginPath();
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    if (!p) continue;
    if (i === 0) ctx.moveTo(p.x, p.y);
    else ctx.lineTo(p.x, p.y);
  }
  if (close) ctx.closePath();
}

function strokePolyline(ctx: CanvasRenderingContext2D, pts: readonly Vec[]): void {
  tracePath(ctx, pts, false);
  ctx.stroke();
}

export class Renderer {
  private readonly ctx: CanvasRenderingContext2D;
  private camera: Camera = { x: 0, y: 0, vx: 0, vy: 0, ready: false };
  private waveS = 0;
  private lastPosePos: Vec | null = null;
  private poseLean = 0;

  constructor(ctx: CanvasRenderingContext2D) {
    this.ctx = ctx;
  }

  draw(ride: Ride, fraction: number, dtS: number, size: ViewSize): void {
    const t = Math.min(1, Math.max(0, fraction));
    const pose = blendBike(ride.prevBike, ride.bike, t);
    const dt = Math.max(0, dtS);
    this.waveS += dt;
    // A new ride teleports the bike; the camera snaps instead of sweeping empty ground.
    const last = this.lastPosePos;
    const jump = last !== null && Math.hypot(pose.frame.pos.x - last.x, pose.frame.pos.y - last.y) > JUMP_M;
    this.lastPosePos = pose.frame.pos;
    // New ride snaps pose to lean axis, as camera snaps.
    if (jump) this.poseLean = ride.lean;
    else this.poseLean += (ride.lean - this.poseLean) * (1 - Math.exp(-POSE_RATE * dt));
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
    this.drawTerrain(ride.points, xMin, xMax, toScreen, size.dpr);
    this.drawStartFlag(ride.points, xMin, xMax, toScreen, size.dpr);
    this.drawShadow(pose, ride.points, toScreen, size.dpr);
    this.drawBike(pose, this.poseLean, toScreen, scale, size.dpr);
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
  // far above the camera, and a short line joins each corner front point to its back point.
  private drawTerrain(
    points: readonly TrackPoint[],
    xMin: number,
    xMax: number,
    toScreen: (p: Vec) => Vec,
    dpr: number,
  ): void {
    const farX = this.camera.x;
    const farY = this.camera.y + FAR_ABOVE_M;
    // Include the vertex before xMin and the one after xMax, so segments that straddle
    // the view borders draw across them.
    const start = Math.max(0, firstPointAtOrAfter(points, xMin) - 1);
    const end = Math.min(points.length - 1, firstPointAtOrAfter(points, xMax) + 1);
    const slice: TrackPoint[] = [];
    for (let i = start; i <= end; i++) {
      const p = points[i];
      if (!p) break;
      slice.push(p);
    }
    if (slice.length < 2) return;
    const front: Vec[] = [];
    const back: Vec[] = [];
    const corner: boolean[] = [];
    for (let i = 0; i < slice.length; i++) {
      const p = slice[i];
      if (!p) break;
      front.push(toScreen(p));
      back.push(toScreen({ x: p.x + (farX - p.x) * BACK_FRACTION, y: p.y + (farY - p.y) * BACK_FRACTION }));
      const prev = slice[i - 1];
      const next = slice[i + 1];
      let turn = 0;
      if (prev && next) {
        const inSlope = (p.y - prev.y) / (p.x - prev.x);
        const outSlope = (next.y - p.y) / (next.x - p.x);
        turn = Math.abs(outSlope - inSlope);
      }
      corner.push(turn >= CORNER_TURN);
    }
    const ctx = this.ctx;
    ctx.lineWidth = 2 * dpr;
    ctx.strokeStyle = FRONT_GREEN;
    strokePolyline(ctx, front);
    ctx.strokeStyle = BACK_GREEN;
    strokePolyline(ctx, back);
    ctx.beginPath();
    let lastTickX = -1e9;
    for (let i = 0; i < front.length; i++) {
      const f = front[i];
      const b = back[i];
      const p = slice[i];
      if (!f || !b || !p || !corner[i]) continue;
      if (p.x - lastTickX < TICK_SPACING_M) continue;
      let dense = 0;
      for (let j = 0; j < corner.length; j++) {
        const q = slice[j];
        if (!q || !corner[j]) continue;
        if (Math.abs(q.x - p.x) <= DENSE_WINDOW_M) dense++;
      }
      if (dense > DENSE_MAX) continue;
      lastTickX = p.x;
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
    const baseY = lineHeightAt(points, 0);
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

  // Grey line on track under bike, dark at rest, lighter with height.
  private drawShadow(pose: BikeState, points: readonly TrackPoint[], toScreen: (p: Vec) => Vec, dpr: number): void {
    const cx = pose.frame.pos.x;
    const trackY = lineHeightAt(points, cx);
    if (trackY === null) return;
    let height = Infinity;
    for (const wheel of [pose.front, pose.rear]) {
      const wy = lineHeightAt(points, wheel.pos.x);
      if (wy === null) continue;
      height = Math.min(height, wheel.pos.y - wheel.radius - wy);
    }
    if (!Number.isFinite(height)) return;
    const fade = Math.min(1, Math.max(0, Math.max(0, height) / SHADOW_FADE_M));
    const alpha = SHADOW_DARK_A - (SHADOW_DARK_A - SHADOW_LIGHT_A) * fade;
    const ctx = this.ctx;
    ctx.strokeStyle = `rgba(110, 110, 110, ${alpha.toFixed(3)})`;
    ctx.lineWidth = 3 * dpr;
    const pts: Vec[] = [];
    for (const x of [cx - SHADOW_HALF_M, cx, cx + SHADOW_HALF_M]) {
      const y = lineHeightAt(points, x) ?? trackY;
      pts.push(toScreen({ x, y: y + 0.012 }));
    }
    strokePolyline(ctx, pts);
  }

  // Bike of render.yaml in frame pose, rider in same transform.
  private drawBike(pose: BikeState, lean: number, toScreen: (p: Vec) => Vec, scale: number, dpr: number): void {
    const ctx = this.ctx;
    const c = Math.cos(pose.frame.angle);
    const s = Math.sin(pose.frame.angle);
    const origin = toScreen(pose.frame.pos);
    // One transform: frame-local metres to screen pixels with frame pose.
    const fp = (lx: number, ly: number): Vec => ({
      x: origin.x + (lx * c - ly * s) * scale,
      y: origin.y - (lx * s + ly * c) * scale,
    });
    const half = sourced.wheelbaseM / 2;
    const line = (a: Vec, b: Vec): void => {
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    };
    const poly = (pts: readonly Vec[], close: boolean, color: string, width: number): void => {
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      tracePath(ctx, pts, close);
      ctx.stroke();
    };
    const fillPoly = (pts: readonly Vec[], color: string): void => {
      ctx.fillStyle = color;
      tracePath(ctx, pts, true);
      ctx.fill();
    };
    ctx.strokeStyle = FORK_GREY;
    ctx.lineWidth = 2.5 * dpr;
    line(fp(half, 0), toScreen(pose.front.pos));
    line(fp(-half, 0), toScreen(pose.rear.pos));
    for (const wheel of [pose.rear, pose.front]) this.drawWheel(toScreen(wheel.pos), wheel, scale, dpr);
    const engine: Vec[] = [
      { x: -0.3, y: -0.26 },
      { x: 0.22, y: -0.26 },
      { x: 0.22, y: 0 },
      { x: -0.3, y: 0 },
    ].map((p) => fp(p.x, p.y));
    fillPoly(engine, ENGINE_FILL);
    poly(engine, true, ENGINE_GREY, 2 * dpr);
    // Red tank above engine, filled so body reads as one mass.
    const tank: Vec[] = [
      { x: -0.12, y: 0 },
      { x: 0.3, y: 0.06 },
      { x: 0.34, y: 0.24 },
      { x: 0.04, y: 0.32 },
      { x: -0.18, y: 0.16 },
    ].map((p) => fp(p.x, p.y));
    fillPoly(tank, RED);
    // Seat with upswept tail from tank top, and handlebar.
    poly(
      [
        { x: 0.04, y: 0.32 },
        { x: -0.26, y: 0.34 },
        { x: -0.54, y: 0.46 },
      ].map((p) => fp(p.x, p.y)),
      false,
      SEAT_DARK,
      3.5 * dpr,
    );
    poly(
      [
        { x: 0.42, y: 0.1 },
        { x: 0.46, y: 0.42 },
        { x: 0.36, y: 0.45 },
      ].map((p) => fp(p.x, p.y)),
      false,
      BAR_BLACK,
      2 * dpr,
    );
    this.drawRider(fp, lean, pose.frame.angle, scale, dpr);
  }

  // Each wheel: black ring with white inside, small grey hub, five spokes
  // turning with spin angle.
  private drawWheel(center: Vec, wheel: WheelBody, scale: number, dpr: number): void {
    const ctx = this.ctx;
    const r = wheel.radius * scale;
    ctx.beginPath();
    ctx.arc(center.x, center.y, r, 0, TAU);
    ctx.fillStyle = '#fff';
    ctx.fill();
    ctx.strokeStyle = '#000';
    ctx.lineWidth = 2.5 * dpr;
    ctx.stroke();
    ctx.lineWidth = 1.2 * dpr;
    ctx.beginPath();
    for (let k = 0; k < 5; k++) {
      const a = wheel.spin + (k * TAU) / 5;
      ctx.moveTo(center.x, center.y);
      ctx.lineTo(center.x + Math.cos(a) * r * 0.92, center.y + Math.sin(a) * r * 0.92);
    }
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(center.x, center.y, r * 0.16, 0, TAU);
    ctx.fillStyle = HUB_GREY;
    ctx.fill();
  }

  // Rider of render.yaml: blue suit, yellow helmet, dark visor, in frame pose.
  private drawRider(
    fp: (lx: number, ly: number) => Vec,
    lean: number,
    angle: number,
    scale: number,
    dpr: number,
  ): void {
    const ctx = this.ctx;
    const pose = riderPose(lean);
    const hip = fp(pose.hip.x, pose.hip.y);
    const shoulder = fp(pose.shoulder.x, pose.shoulder.y);
    const head = fp(pose.head.x, pose.head.y);
    const elbow = fp(pose.elbow.x, pose.elbow.y);
    const hand = fp(pose.hand.x, pose.hand.y);
    const knee = fp(pose.knee.x, pose.knee.y);
    const foot = fp(pose.foot.x, pose.foot.y);
    ctx.strokeStyle = SUIT_BLUE;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 3 * dpr;
    ctx.beginPath();
    ctx.moveTo(hip.x, hip.y);
    ctx.lineTo(knee.x, knee.y);
    ctx.lineTo(foot.x, foot.y);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(shoulder.x, shoulder.y);
    ctx.lineTo(elbow.x, elbow.y);
    ctx.lineTo(hand.x, hand.y);
    ctx.stroke();
    ctx.lineWidth = 4 * dpr;
    ctx.beginPath();
    ctx.moveTo(hip.x, hip.y);
    ctx.lineTo(shoulder.x, shoulder.y);
    ctx.stroke();
    const hr = HELMET_R_M * scale;
    ctx.beginPath();
    ctx.arc(head.x, head.y, hr, 0, TAU);
    ctx.fillStyle = HELMET_YELLOW;
    ctx.fill();
    // The visor faces the nose, so its arc turns with the frame angle.
    ctx.strokeStyle = VISOR_DARK;
    ctx.lineWidth = 2.5 * dpr;
    ctx.beginPath();
    ctx.arc(head.x, head.y, hr * 0.6, -1 - angle, 0.4 - angle);
    ctx.stroke();
    ctx.lineCap = 'butt';
    ctx.lineJoin = 'miter';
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
