// Render layer. Draws one frame from the interpolated bike. Owns camera state and rider pose.
import { BIKE } from './inputs.ts';
import type { Bike, TrackLine, Vec2 } from './physics.ts';

// Bike state at one step boundary, for interpolation.
export interface Pose {
  x: number;
  y: number;
  angle: number;
  fx: number;
  fy: number;
  fSpin: number;
  rx: number;
  ry: number;
  rSpin: number;
  vx: number;
  vy: number;
}

// Pose blended to step fraction; velocity only feeds the camera.
type Frame = Omit<Pose, 'vx' | 'vy'>;

// Display of render.yaml: distance, best distance, message.
export interface Hud {
  distance: number;
  best: number;
  message: string;
}

export function poseOf(b: Bike): Pose {
  return {
    x: b.x,
    y: b.y,
    angle: b.angle,
    fx: b.front.x,
    fy: b.front.y,
    fSpin: b.front.spinAngle,
    rx: b.rear.x,
    ry: b.rear.y,
    rSpin: b.rear.spinAngle,
    vx: b.vx,
    vy: b.vy,
  };
}

const VIEW_H = 10; // metres in the canvas height
const BACK_H = 0.35; // terrain band height, m
const OMEGA = 6; // camera spring, rad/s
const SNAP = 20; // camera snap distance, m
const LA_SPEED = 10; // speed of full look-ahead, m/s
const LA_DIST = 2.5; // look-ahead, m
const SHADOW_MAX = 2.5; // shadow fade height, m
const POSE_RATE = 10; // rider pose easing, 1/s
const TAU = Math.PI * 2;

// One rider pose in frame coordinates, in metres.
interface RiderJoints {
  hip: Vec2;
  shoulder: Vec2;
  head: Vec2;
  elbow: Vec2;
  hand: Vec2;
  knee: Vec2;
  foot: Vec2;
}

// Rider poses. The back pose has straight arms.
const RIDER: Record<'neutral' | 'forward' | 'back', RiderJoints> = {
  neutral: {
    hip: { x: -0.18, y: 0.56 },
    shoulder: { x: 0.14, y: 0.9 },
    head: { x: 0.26, y: 1.06 },
    elbow: { x: 0.3, y: 0.72 },
    hand: { x: 0.52, y: 0.6 },
    knee: { x: 0.16, y: 0.36 },
    foot: { x: 0.24, y: 0.14 },
  },
  forward: {
    hip: { x: 0.02, y: 0.52 },
    shoulder: { x: 0.42, y: 0.8 },
    head: { x: 0.52, y: 0.94 },
    elbow: { x: 0.46, y: 0.66 },
    hand: { x: 0.52, y: 0.6 },
    knee: { x: 0.28, y: 0.34 },
    foot: { x: 0.24, y: 0.14 },
  },
  back: {
    hip: { x: -0.34, y: 0.58 },
    shoulder: { x: -0.18, y: 0.94 },
    head: { x: -0.26, y: 1.1 },
    elbow: { x: 0.17, y: 0.77 },
    hand: { x: 0.52, y: 0.6 },
    knee: { x: -0.02, y: 0.36 },
    foot: { x: 0.24, y: 0.14 },
  },
};

function mix(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

// Blend angles along the short way.
function mixAngle(a: number, b: number, t: number): number {
  let d = b - a;
  while (d > Math.PI) d -= TAU;
  while (d < -Math.PI) d += TAU;
  return a + d * t;
}

export class Renderer {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private scale = 1; // device px per metre
  private dpr = 1;
  private camX = 0;
  private camY = 0;
  private camVX = 0;
  private camVY = 0;
  private wave = 0;
  private ready = false;
  private poseT = 0; // eased rider pose: -1 lean back, +1 lean forward

  // Eased rider pose: -1 lean back, +1 lean forward.
  get riderPose(): number {
    return this.poseT;
  }

  // New ride: the eased rider pose returns to neutral.
  resetRiderPose(): void {
    this.poseT = 0;
  }

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('canvas 2d context is unavailable');
    this.ctx = ctx;
  }

  // Pixel size is window size times device pixel ratio, passed by the shell.
  resize(width: number, height: number, dpr: number): void {
    this.dpr = dpr;
    this.canvas.width = Math.round(width * dpr);
    this.canvas.height = Math.round(height * dpr);
    this.scale = this.canvas.height / VIEW_H;
  }

  draw(track: TrackLine, before: Pose, after: Pose, fraction: number, lean: number, dt: number, hud: Hud): void {
    const w = this.canvas.width;
    const h = this.canvas.height;
    const s = this.scale;
    const p: Frame = {
      x: mix(before.x, after.x, fraction),
      y: mix(before.y, after.y, fraction),
      angle: mixAngle(before.angle, after.angle, fraction),
      fx: mix(before.fx, after.fx, fraction),
      fy: mix(before.fy, after.fy, fraction),
      fSpin: mixAngle(before.fSpin, after.fSpin, fraction),
      rx: mix(before.rx, after.rx, fraction),
      ry: mix(before.ry, after.ry, fraction),
      rSpin: mixAngle(before.rSpin, after.rSpin, fraction),
    };
    this.camera(after, p.x, p.y, dt);
    this.wave += Math.min(dt, 0.05) * 6;
    const X = (wx: number) => (wx - this.camX) * s + w / 2;
    const Y = (wy: number) => h / 2 - (wy - this.camY) * s;
    const ctx = this.ctx;
    // Background: plain white.
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, w, h);
    this.terrain(track, X, Y);
    this.shadow(track, p, X, Y);
    this.flag(X, Y);
    // Rider pose eases toward the lean axis.
    this.poseT += (lean - this.poseT) * (1 - Math.exp(-POSE_RATE * Math.min(dt, 0.05)));
    this.bike(p, X, Y);
    this.hud(hud, w, h);
  }

  // Critically damped spring to the frame centre plus look-ahead in the direction of motion.
  private camera(after: Pose, cx: number, cy: number, dt: number): void {
    const sp = Math.hypot(after.vx, after.vy);
    const la = sp > 0.01 ? (Math.min(sp, LA_SPEED) / LA_SPEED) * LA_DIST : 0;
    const tx = cx + (sp > 0.01 ? (after.vx / sp) * la : 0);
    const ty = cy + (sp > 0.01 ? (after.vy / sp) * la : 0);
    if (!this.ready || Math.hypot(tx - this.camX, ty - this.camY) > SNAP) {
      // New ride snaps the camera, no slow flight.
      this.camX = tx;
      this.camY = ty;
      this.camVX = 0;
      this.camVY = 0;
      this.ready = true;
      return;
    }
    const d = Math.min(dt, 0.05);
    this.camVX += (OMEGA * OMEGA * (tx - this.camX) - 2 * OMEGA * this.camVX) * d;
    this.camVY += (OMEGA * OMEGA * (ty - this.camY) - 2 * OMEGA * this.camVY) * d;
    this.camX += this.camVX * d;
    this.camY += this.camVY * d;
  }

  // Front line in bright green. Back line is a copy moved up, in darker green.
  private terrain(track: TrackLine, X: (x: number) => number, Y: (y: number) => number): void {
    const ctx = this.ctx;
    const pts = track.points;
    const half = this.canvas.width / (2 * this.scale);
    const lo = this.indexAt(pts, this.camX - half - 1);
    const hi = this.indexAt(pts, this.camX + half + 1);
    ctx.lineWidth = 2 * this.dpr;
    ctx.strokeStyle = '#0b6b23';
    ctx.beginPath();
    for (let i = lo; i <= hi; i++) {
      const p = pts[i] as Vec2;
      if (i === lo) ctx.moveTo(X(p.x), Y(p.y + BACK_H));
      else ctx.lineTo(X(p.x), Y(p.y + BACK_H));
    }
    ctx.stroke();
    // Join each front point to its back point.
    ctx.beginPath();
    for (let i = lo; i <= hi; i++) {
      const p = pts[i] as Vec2;
      ctx.moveTo(X(p.x), Y(p.y));
      ctx.lineTo(X(p.x), Y(p.y + BACK_H));
    }
    ctx.stroke();
    ctx.strokeStyle = '#1fc24a';
    ctx.beginPath();
    for (let i = lo; i <= hi; i++) {
      const p = pts[i] as Vec2;
      if (i === lo) ctx.moveTo(X(p.x), Y(p.y));
      else ctx.lineTo(X(p.x), Y(p.y));
    }
    ctx.stroke();
  }

  // First point index with x at or past x.
  private indexAt(pts: Vec2[], x: number): number {
    let lo = 0;
    let hi = pts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if ((pts[mid] as Vec2).x < x) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  // Track y at x, along the segment.
  private groundY(track: TrackLine, x: number): number {
    const pts = track.points;
    const a = pts[0] as Vec2;
    if (x <= a.x) return a.y;
    const last = pts[pts.length - 1] as Vec2;
    if (x >= last.x) return last.y;
    const i = this.indexAt(pts, x);
    const p = pts[i - 1] as Vec2;
    const q = pts[i] as Vec2;
    return p.y + ((q.y - p.y) * (x - p.x)) / (q.x - p.x);
  }

  // Grey line on track under the bike. Dark when wheels touch, lighter with height.
  private shadow(track: TrackLine, p: Frame, X: (x: number) => number, Y: (y: number) => number): void {
    const r = BIKE.wheelRadius;
    const gR = this.groundY(track, p.rx);
    const gF = this.groundY(track, p.fx);
    // Lowest wheel clear of the line.
    const height = Math.max(0, Math.min(p.fy - r - gF, p.ry - r - gR));
    if (height >= SHADOW_MAX) return;
    const a = height < 0.03 ? 0.45 : 0.45 * (1 - height / SHADOW_MAX);
    const ctx = this.ctx;
    ctx.strokeStyle = `rgba(90,90,90,${a.toFixed(3)})`;
    ctx.lineWidth = 3 * this.dpr;
    ctx.beginPath();
    ctx.moveTo(X(p.rx), Y(gR));
    ctx.lineTo(X(p.fx), Y(gF));
    ctx.stroke();
  }

  // Green pennant on a black pole at the start point. It waves.
  private flag(X: (x: number) => number, Y: (y: number) => number): void {
    const ctx = this.ctx;
    ctx.strokeStyle = '#000';
    ctx.lineWidth = 2 * this.dpr;
    ctx.beginPath();
    ctx.moveTo(X(0), Y(0));
    ctx.lineTo(X(0), Y(1.1));
    ctx.stroke();
    ctx.fillStyle = '#17a832';
    ctx.beginPath();
    ctx.moveTo(X(0.02), Y(1.1));
    ctx.lineTo(X(0.62), Y(0.95 + 0.06 * Math.sin(this.wave)));
    ctx.lineTo(X(0.02), Y(0.8));
    ctx.closePath();
    ctx.fill();
  }

  // Bike body and rider in frame coordinates, one transform with the frame pose.
  private bike(p: Frame, X: (x: number) => number, Y: (y: number) => number): void {
    const r = BIKE.wheelRadius;
    this.wheel(p.rx, p.ry, p.rSpin, r, X, Y);
    this.wheel(p.fx, p.fy, p.fSpin, r, X, Y);
    // Wheel centres in frame coordinates, for fork and swingarm.
    const c = Math.cos(p.angle);
    const s = Math.sin(p.angle);
    const fx = p.fx - p.x;
    const fy = p.fy - p.y;
    const rx = p.rx - p.x;
    const ry = p.ry - p.y;
    const fHub: Vec2 = { x: fx * c + fy * s, y: -fx * s + fy * c };
    const rHub: Vec2 = { x: rx * c + ry * s, y: -rx * s + ry * c };
    const ctx = this.ctx;
    ctx.save();
    ctx.translate(X(p.x), Y(p.y));
    ctx.rotate(p.angle);
    ctx.scale(this.scale, -this.scale);
    this.frameBody(fHub, rHub);
    this.riderFigure();
    ctx.restore();
  }

  // Body in frame coordinates: fork and swingarm to the wheels, then
  // engine, tank, seat with upswept tail and handlebar.
  private frameBody(fHub: Vec2, rHub: Vec2): void {
    const ctx = this.ctx;
    // Fork and swingarm, frame to wheel centre.
    ctx.strokeStyle = '#3a3a3a';
    ctx.lineWidth = 0.05;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(0.42, 0.34);
    ctx.lineTo(fHub.x, fHub.y);
    ctx.moveTo(-0.14, -0.04);
    ctx.lineTo(rHub.x, rHub.y);
    ctx.stroke();
    // Engine, grey.
    ctx.fillStyle = '#8a8f94';
    ctx.beginPath();
    ctx.rect(0.1, -0.08, 0.24, 0.22);
    ctx.fill();
    // Tank, red.
    ctx.fillStyle = '#c1272d';
    ctx.beginPath();
    ctx.moveTo(0.04, 0.16);
    ctx.lineTo(0.46, 0.18);
    ctx.lineTo(0.52, 0.34);
    ctx.lineTo(0.1, 0.44);
    ctx.closePath();
    ctx.fill();
    // Seat with upswept tail.
    ctx.fillStyle = '#1c1c1e';
    ctx.beginPath();
    ctx.moveTo(0.0, 0.48);
    ctx.lineTo(-0.36, 0.54);
    ctx.lineTo(-0.56, 0.63);
    ctx.lineTo(-0.5, 0.55);
    ctx.lineTo(-0.3, 0.44);
    ctx.lineTo(0.0, 0.4);
    ctx.closePath();
    ctx.fill();
    // Handlebar.
    ctx.strokeStyle = '#111';
    ctx.lineWidth = 0.035;
    ctx.beginPath();
    ctx.moveTo(0.42, 0.34);
    ctx.lineTo(0.47, 0.58);
    ctx.lineTo(0.55, 0.6);
    ctx.stroke();
  }

  // Rider in frame coordinates. Pose eases with the lean axis.
  private riderFigure(): void {
    const tF = Math.max(0, this.poseT);
    const tB = Math.max(0, -this.poseT);
    const n = RIDER.neutral;
    const f = RIDER.forward;
    const b = RIDER.back;
    const j = (a: Vec2, u: Vec2, v: Vec2): Vec2 => ({
      x: a.x + (u.x - a.x) * tF + (v.x - a.x) * tB,
      y: a.y + (u.y - a.y) * tF + (v.y - a.y) * tB,
    });
    const hip = j(n.hip, f.hip, b.hip);
    const shoulder = j(n.shoulder, f.shoulder, b.shoulder);
    const head = j(n.head, f.head, b.head);
    const elbow = j(n.elbow, f.elbow, b.elbow);
    const hand = j(n.hand, f.hand, b.hand);
    const knee = j(n.knee, f.knee, b.knee);
    const foot = j(n.foot, f.foot, b.foot);
    const ctx = this.ctx;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    // Suit, blue: leg, torso, arm.
    ctx.strokeStyle = '#2456c4';
    ctx.lineWidth = 0.055;
    ctx.beginPath();
    ctx.moveTo(foot.x, foot.y);
    ctx.lineTo(knee.x, knee.y);
    ctx.lineTo(hip.x, hip.y);
    ctx.stroke();
    ctx.lineWidth = 0.09;
    ctx.beginPath();
    ctx.moveTo(hip.x, hip.y);
    ctx.lineTo(shoulder.x, shoulder.y);
    ctx.stroke();
    ctx.lineWidth = 0.05;
    ctx.beginPath();
    ctx.moveTo(shoulder.x, shoulder.y);
    ctx.lineTo(elbow.x, elbow.y);
    ctx.lineTo(hand.x, hand.y);
    ctx.stroke();
    // Glove and boot.
    ctx.fillStyle = '#16161a';
    ctx.beginPath();
    ctx.arc(hand.x, hand.y, 0.03, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = '#16161a';
    ctx.lineWidth = 0.05;
    ctx.beginPath();
    ctx.moveTo(foot.x, foot.y);
    ctx.lineTo(foot.x + 0.08, foot.y - 0.02);
    ctx.stroke();
    // Yellow helmet with a dark front visor.
    ctx.fillStyle = '#f2c11f';
    ctx.beginPath();
    ctx.arc(head.x, head.y, 0.105, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = '#16161a';
    ctx.lineWidth = 0.035;
    ctx.beginPath();
    ctx.moveTo(head.x + 0.02, head.y + 0.05);
    ctx.lineTo(head.x + 0.105, head.y + 0.02);
    ctx.stroke();
  }

  // Wheel: black ring, white inside, grey hub, five spokes on the spin angle.
  private wheel(
    wx: number,
    wy: number,
    spin: number,
    r: number,
    X: (x: number) => number,
    Y: (y: number) => number,
  ): void {
    const ctx = this.ctx;
    const cx = X(wx);
    const cy = Y(wy);
    const rp = r * this.scale;
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.arc(cx, cy, rp * 0.92, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = '#000';
    ctx.lineWidth = Math.max(1, 0.055 * this.scale);
    ctx.beginPath();
    ctx.arc(cx, cy, rp * 0.95, 0, TAU);
    ctx.stroke();
    ctx.lineWidth = Math.max(1, 0.015 * this.scale);
    ctx.beginPath();
    for (let k = 0; k < 5; k++) {
      const a = -spin - (k * TAU) / 5;
      ctx.moveTo(cx + Math.cos(a) * rp * 0.18, cy + Math.sin(a) * rp * 0.18);
      ctx.lineTo(cx + Math.cos(a) * rp * 0.88, cy + Math.sin(a) * rp * 0.88);
    }
    ctx.stroke();
    ctx.fillStyle = '#888';
    ctx.beginPath();
    ctx.arc(cx, cy, rp * 0.18, 0, TAU);
    ctx.fill();
  }

  // Distance and best distance at the top left. Message centred at one fifth of the height.
  private hud(hud: Hud, w: number, h: number): void {
    const ctx = this.ctx;
    const f = Math.round(h * 0.045);
    ctx.fillStyle = '#111';
    ctx.font = `${f}px monospace`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(`${hud.distance} m`, w * 0.02, h * 0.03);
    ctx.fillText(`best ${hud.best} m`, w * 0.02, h * 0.03 + f * 1.25);
    if (hud.message !== '') {
      ctx.font = `${Math.round(h * 0.1)}px monospace`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(hud.message, w / 2, h / 5);
    }
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
  }
}
