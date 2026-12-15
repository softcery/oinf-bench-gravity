import {
  type Bike,
  FIXED_STEP,
  FRAME_COM_DROP,
  type FrameBody,
  type Point,
  type TrackLine,
  type WheelBody,
} from './physics.ts';

export type ReadonlyBike = {
  readonly frame: Readonly<FrameBody>;
  readonly frontWheel: Readonly<WheelBody>;
  readonly rearWheel: Readonly<WheelBody>;
};

export type RenderTrack = Pick<TrackLine, 'startX' | 'points' | 'heightAt' | 'slopeAt' | 'nearSegments'>;

export interface RideWorld {
  readonly bike: ReadonlyBike;
  readonly time: number;
  readonly track: RenderTrack;
}

export interface Ride {
  readonly world: RideWorld;
  readonly distance: number;
  readonly bestDistance: number;
  readonly message: string;
  readonly lean: number;
}

const VIEW_HEIGHT_M = 8;
const CAMERA_FREQUENCY = 4.5;
const CAMERA_LOOK_AHEAD = 0.32;
const CAMERA_MAX_X = 3.2;
const CAMERA_MAX_Y = 1.6;
const VANISH_HEIGHT_M = 120;
const BACK_FRACTION = 0.012;
const POLE_HEIGHT_M = 1.55;
const FLAG_TOP_M = 1.5;
const FLAG_BOTTOM_M = 1.1;
const FLAG_WIDTH_M = 0.65;

const COLORS = {
  background: '#ffffff',
  line: '#111111',
  grey: '#8a8a8a',
  brightGreen: '#20c040',
  darkGreen: '#0c7a2c',
  red: '#c62828',
  blue: '#1f5fbf',
  yellow: '#f2c21a',
  visor: '#222222',
  flag: '#2ecc40',
} as const;

interface RiderPose {
  hip: Point;
  shoulder: Point;
  head: Point;
  elbow: Point;
  knee: Point;
  foot: Point;
}

const HAND: Point = { x: 0.36, y: 0.45 };

const RIDER_NEUTRAL: RiderPose = {
  hip: { x: -0.2, y: 0.16 },
  shoulder: { x: -0.02, y: 0.42 },
  head: { x: 0.08, y: 0.55 },
  elbow: { x: 0.16, y: 0.34 },
  knee: { x: -0.04, y: 0.0 },
  foot: { x: -0.08, y: -0.14 },
};

const RIDER_FORWARD: RiderPose = {
  hip: { x: -0.1, y: 0.15 },
  shoulder: { x: 0.15, y: 0.34 },
  head: { x: 0.25, y: 0.47 },
  elbow: { x: 0.21, y: 0.28 },
  knee: { x: 0.01, y: 0.0 },
  foot: { x: -0.06, y: -0.14 },
};

const RIDER_BACK: RiderPose = {
  hip: { x: -0.33, y: 0.18 },
  shoulder: { x: -0.2, y: 0.41 },
  head: { x: -0.1, y: 0.54 },
  elbow: { x: 0.07, y: 0.43 },
  knee: { x: -0.1, y: 0.0 },
  foot: { x: -0.1, y: -0.14 },
};

function clamp(value: number, low: number, high: number): number {
  return Math.max(low, Math.min(high, value));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function lerpAngle(a: number, b: number, t: number): number {
  const delta = Math.atan2(Math.sin(b - a), Math.cos(b - a));
  return a + delta * t;
}

function lerpPoint(a: Point, b: Point, t: number): Point {
  return { x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t) };
}

function blendPose(a: RiderPose, b: RiderPose, t: number): RiderPose {
  return {
    hip: lerpPoint(a.hip, b.hip, t),
    shoulder: lerpPoint(a.shoulder, b.shoulder, t),
    head: lerpPoint(a.head, b.head, t),
    elbow: lerpPoint(a.elbow, b.elbow, t),
    knee: lerpPoint(a.knee, b.knee, t),
    foot: lerpPoint(a.foot, b.foot, t),
  };
}

function interpolateWheel(previous: Readonly<WheelBody>, current: Readonly<WheelBody>, t: number): WheelBody {
  return {
    ...previous,
    x: lerp(previous.x, current.x, t),
    y: lerp(previous.y, current.y, t),
    vx: lerp(previous.vx, current.vx, t),
    vy: lerp(previous.vy, current.vy, t),
    spin: lerpAngle(previous.spin, current.spin, t),
    spinRate: lerp(previous.spinRate, current.spinRate, t),
    travel: lerp(previous.travel, current.travel, t),
    travelRate: lerp(previous.travelRate, current.travelRate, t),
    contact: current.contact,
  };
}

function interpolateBike(previous: ReadonlyBike, current: ReadonlyBike, t: number): Bike {
  return {
    frame: {
      ...previous.frame,
      x: lerp(previous.frame.x, current.frame.x, t),
      y: lerp(previous.frame.y, current.frame.y, t),
      angle: lerpAngle(previous.frame.angle, current.frame.angle, t),
      vx: lerp(previous.frame.vx, current.frame.vx, t),
      vy: lerp(previous.frame.vy, current.frame.vy, t),
      angularVelocity: lerp(previous.frame.angularVelocity, current.frame.angularVelocity, t),
    },
    frontWheel: interpolateWheel(previous.frontWheel, current.frontWheel, t),
    rearWheel: interpolateWheel(previous.rearWheel, current.rearWheel, t),
  };
}

export class Renderer {
  readonly #canvas: HTMLCanvasElement;
  readonly #ctx: CanvasRenderingContext2D;
  #dpr = 1;
  #cameraX = 0;
  #cameraY = 0;
  #cameraVx = 0;
  #cameraVy = 0;
  #hasCamera = false;
  #world: RideWorld | null = null;
  #lastGameTime = 0;
  #leanPose = 0;
  #poseWorld: RideWorld | null = null;
  #lastPoseTime = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.#canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('canvas 2d context is unavailable');
    this.#ctx = ctx;
  }

  resize(width: number, height: number, dpr: number): void {
    this.#dpr = dpr;
    this.#canvas.width = Math.max(1, Math.round(width * dpr));
    this.#canvas.height = Math.max(1, Math.round(height * dpr));
  }

  draw(ride: Ride, previousBike: ReadonlyBike, fraction: number): void {
    const canvas = this.#canvas;
    const ctx = this.#ctx;
    const alpha = clamp(fraction, 0, 1);
    const bike = interpolateBike(previousBike, ride.world.bike, alpha);
    const gameTime = ride.world.time + alpha * FIXED_STEP;
    const width = canvas.width;
    const height = canvas.height;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.fillStyle = COLORS.background;
    ctx.fillRect(0, 0, width, height);
    if (width <= 0 || height <= 0) return;

    this.updateCamera(bike, gameTime, ride.world);
    this.updateLeanPose(ride, gameTime);
    const scale = height / VIEW_HEIGHT_M;
    const toX = (x: number): number => (x - this.#cameraX) * scale + width / 2;
    const toY = (y: number): number => height / 2 - (y - this.#cameraY) * scale;
    const track = ride.world.track;
    const halfWidth = width / (2 * scale);
    const segments = track.nearSegments(this.#cameraX, halfWidth + 4);
    const vertices: Point[] = [];
    for (const segment of segments) {
      if (vertices.length === 0) vertices.push({ x: segment.ax, y: segment.ay });
      vertices.push({ x: segment.bx, y: segment.by });
    }

    this.drawTerrain(vertices, toX, toY);
    this.drawShadow(bike, track, toX, toY);
    this.drawFlag({ x: track.startX, y: track.heightAt(track.startX) }, gameTime, toX, toY, scale);
    this.drawBike(bike, toX, toY, scale);
    this.drawHud(ride, width, height);
  }

  private updateLeanPose(ride: Ride, gameTime: number): void {
    if (this.#poseWorld !== ride.world) {
      this.#poseWorld = ride.world;
      this.#lastPoseTime = gameTime;
      this.#leanPose = 0;
      return;
    }
    const dt = Math.max(0, gameTime - this.#lastPoseTime);
    if (dt > 0) this.#lastPoseTime = gameTime;
    if (dt === 0) return;
    const target = clamp(ride.lean, -1, 1);
    this.#leanPose += (target - this.#leanPose) * (1 - Math.exp(-10 * dt));
  }

  private drawShadow(bike: Bike, track: RenderTrack, toX: (x: number) => number, toY: (y: number) => number): void {
    const ctx = this.#ctx;
    const low = Math.min(bike.rearWheel.x, bike.frontWheel.x);
    const high = Math.max(bike.rearWheel.x, bike.frontWheel.x);
    const wheelClearance = (wheel: WheelBody): number => {
      if (wheel.contact) return 0;
      const slope = track.slopeAt(wheel.x);
      const perpendicular = (wheel.y - track.heightAt(wheel.x)) / Math.hypot(1, slope);
      return Math.max(0, perpendicular - wheel.radius);
    };
    const clearance = Math.min(wheelClearance(bike.frontWheel), wheelClearance(bike.rearWheel));
    const shade = Math.round(lerp(85, 216, clamp(clearance, 0, 1)));
    ctx.strokeStyle = `rgb(${shade}, ${shade}, ${shade})`;
    ctx.lineWidth = Math.max(1.5, 2 * this.#dpr);
    ctx.lineCap = 'round';
    ctx.beginPath();
    const samples = 12;
    for (let i = 0; i <= samples; i += 1) {
      const x = lerp(low, high, i / samples);
      const px = toX(x);
      const py = toY(track.heightAt(x));
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.stroke();
  }

  private updateCamera(bike: Bike, gameTime: number, world: RideWorld): void {
    const targetX = bike.frame.x + clamp(bike.frame.vx * CAMERA_LOOK_AHEAD, -CAMERA_MAX_X, CAMERA_MAX_X);
    const targetY = bike.frame.y + clamp(bike.frame.vy * CAMERA_LOOK_AHEAD * 0.45, -CAMERA_MAX_Y, CAMERA_MAX_Y);
    if (!this.#hasCamera || this.#world !== world) {
      this.#cameraX = targetX;
      this.#cameraY = targetY;
      this.#cameraVx = 0;
      this.#cameraVy = 0;
      this.#hasCamera = true;
      this.#world = world;
      this.#lastGameTime = gameTime;
      return;
    }
    const dt = Math.max(0, gameTime - this.#lastGameTime);
    if (dt > 0) this.#lastGameTime = gameTime;
    if (dt === 0) return;
    const w = CAMERA_FREQUENCY;
    const offsetX = this.#cameraX - targetX;
    const offsetY = this.#cameraY - targetY;
    const gainX = this.#cameraVx + w * offsetX;
    const gainY = this.#cameraVy + w * offsetY;
    const decay = Math.exp(-w * dt);
    this.#cameraX = targetX + (offsetX + gainX * dt) * decay;
    this.#cameraVx = (this.#cameraVx - w * gainX * dt) * decay;
    this.#cameraY = targetY + (offsetY + gainY * dt) * decay;
    this.#cameraVy = (this.#cameraVy - w * gainY * dt) * decay;
  }

  private drawTerrain(vertices: readonly Point[], toX: (x: number) => number, toY: (y: number) => number): void {
    if (vertices.length < 2) return;
    const ctx = this.#ctx;
    const vanishX = this.#cameraX;
    const vanishY = this.#cameraY + VANISH_HEIGHT_M;
    const backPoint = (point: Point): Point => ({
      x: point.x + (vanishX - point.x) * BACK_FRACTION,
      y: point.y + (vanishY - point.y) * BACK_FRACTION,
    });
    const thin = Math.max(1, 1.4 * this.#dpr);
    const thick = Math.max(1.5, 2 * this.#dpr);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.strokeStyle = COLORS.darkGreen;
    ctx.lineWidth = thin;
    ctx.beginPath();
    for (const vertex of vertices) {
      const back = backPoint(vertex);
      ctx.moveTo(toX(vertex.x), toY(vertex.y));
      ctx.lineTo(toX(back.x), toY(back.y));
    }
    ctx.stroke();
    ctx.beginPath();
    for (let i = 0; i < vertices.length; i += 1) {
      const vertex = vertices[i];
      if (!vertex) continue;
      const back = backPoint(vertex);
      if (i === 0) ctx.moveTo(toX(back.x), toY(back.y));
      else ctx.lineTo(toX(back.x), toY(back.y));
    }
    ctx.stroke();
    ctx.strokeStyle = COLORS.brightGreen;
    ctx.lineWidth = thick;
    ctx.beginPath();
    for (let i = 0; i < vertices.length; i += 1) {
      const vertex = vertices[i];
      if (!vertex) continue;
      if (i === 0) ctx.moveTo(toX(vertex.x), toY(vertex.y));
      else ctx.lineTo(toX(vertex.x), toY(vertex.y));
    }
    ctx.stroke();
  }

  private drawFlag(
    start: Point | undefined,
    gameTime: number,
    toX: (x: number) => number,
    toY: (y: number) => number,
    scale: number,
  ): void {
    if (!start) return;
    const ctx = this.#ctx;
    const poleX = toX(start.x);
    const poleBottomY = toY(start.y);
    const poleTopY = toY(start.y + POLE_HEIGHT_M);
    ctx.strokeStyle = COLORS.line;
    ctx.lineWidth = Math.max(1.5, 2 * this.#dpr);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(poleX, poleBottomY);
    ctx.lineTo(poleX, poleTopY);
    ctx.stroke();
    const topY = toY(start.y + FLAG_TOP_M);
    const bottomY = toY(start.y + FLAG_BOTTOM_M);
    const wave = Math.sin(gameTime * 6) * 0.09;
    const tipX = poleX + FLAG_WIDTH_M * scale;
    const tipY = (topY + bottomY) / 2 + wave * scale;
    ctx.fillStyle = COLORS.flag;
    ctx.beginPath();
    ctx.moveTo(poleX, topY);
    ctx.lineTo(tipX, tipY);
    ctx.lineTo(poleX, bottomY);
    ctx.closePath();
    ctx.fill();
  }

  private drawBike(bike: Bike, toX: (x: number) => number, toY: (y: number) => number, scale: number): void {
    const ctx = this.#ctx;
    const frame = bike.frame;
    const cos = Math.cos(frame.angle);
    const sin = Math.sin(frame.angle);
    const localPoint = (point: Point): Point => {
      const dx = point.x - frame.x;
      const dy = point.y - frame.y;
      return { x: cos * dx + sin * dy, y: -sin * dx + cos * dy - FRAME_COM_DROP };
    };
    const rearLocal = localPoint(bike.rearWheel);
    const frontLocal = localPoint(bike.frontWheel);
    this.drawWheel(bike.rearWheel, toX, toY, scale);
    this.drawWheel(bike.frontWheel, toX, toY, scale);
    const thin = Math.max(1.2, 1.5 * this.#dpr) / scale;
    const medium = Math.max(1.8, 2.2 * this.#dpr) / scale;
    ctx.save();
    ctx.translate(toX(frame.x), toY(frame.y));
    ctx.rotate(-frame.angle);
    ctx.scale(scale, -scale);
    ctx.translate(0, FRAME_COM_DROP);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = COLORS.line;
    ctx.lineWidth = medium;
    ctx.beginPath();
    ctx.moveTo(-0.16, -0.1);
    ctx.lineTo(rearLocal.x, rearLocal.y);
    ctx.moveTo(0.34, 0.3);
    ctx.lineTo(frontLocal.x, frontLocal.y);
    ctx.stroke();
    ctx.fillStyle = COLORS.grey;
    ctx.strokeStyle = COLORS.line;
    ctx.lineWidth = thin;
    ctx.beginPath();
    ctx.moveTo(-0.16, -0.17);
    ctx.lineTo(-0.01, -0.19);
    ctx.lineTo(0.13, -0.14);
    ctx.lineTo(0.14, -0.02);
    ctx.lineTo(0.02, 0.04);
    ctx.lineTo(-0.12, 0.02);
    ctx.lineTo(-0.18, -0.06);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = COLORS.line;
    ctx.beginPath();
    ctx.moveTo(-0.5, 0.2);
    ctx.lineTo(-0.34, 0.12);
    ctx.lineTo(-0.08, 0.07);
    ctx.lineTo(0.04, 0.08);
    ctx.lineTo(0.05, 0.13);
    ctx.lineTo(-0.08, 0.12);
    ctx.lineTo(-0.33, 0.18);
    ctx.lineTo(-0.49, 0.25);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = COLORS.red;
    ctx.strokeStyle = COLORS.line;
    ctx.lineWidth = thin;
    ctx.beginPath();
    ctx.moveTo(0.02, 0.11);
    ctx.lineTo(0.1, 0.27);
    ctx.lineTo(0.24, 0.3);
    ctx.lineTo(0.32, 0.24);
    ctx.lineTo(0.3, 0.15);
    ctx.lineTo(0.18, 0.1);
    ctx.lineTo(0.1, 0.09);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.strokeStyle = COLORS.line;
    ctx.lineWidth = medium;
    ctx.beginPath();
    ctx.moveTo(0.34, 0.3);
    ctx.lineTo(0.33, 0.43);
    ctx.lineTo(0.26, 0.44);
    ctx.moveTo(0.33, 0.43);
    ctx.lineTo(0.4, 0.45);
    ctx.stroke();
    const pose = this.riderPose();
    this.drawRider(pose, scale);
    ctx.restore();
  }

  private riderPose(): RiderPose {
    const lean = clamp(this.#leanPose, -1, 1);
    if (lean >= 0) return blendPose(RIDER_NEUTRAL, RIDER_FORWARD, lean);
    return blendPose(RIDER_NEUTRAL, RIDER_BACK, -lean);
  }

  private drawRider(pose: RiderPose, scale: number): void {
    const ctx = this.#ctx;
    const limb = Math.max(3, 3.5 * this.#dpr) / scale;
    const torso = Math.max(7, 8 * this.#dpr) / scale;
    const outline = Math.max(1.1, 1.3 * this.#dpr) / scale;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = COLORS.blue;
    ctx.lineWidth = limb * 0.85;
    ctx.beginPath();
    ctx.moveTo(pose.shoulder.x - 0.025, pose.shoulder.y + 0.01);
    ctx.lineTo(pose.elbow.x - 0.015, pose.elbow.y);
    ctx.lineTo(HAND.x - 0.025, HAND.y);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(pose.hip.x - 0.02, pose.hip.y);
    ctx.lineTo(pose.knee.x - 0.02, pose.knee.y);
    ctx.lineTo(pose.foot.x - 0.02, pose.foot.y);
    ctx.stroke();
    ctx.lineWidth = torso;
    ctx.beginPath();
    ctx.moveTo(pose.hip.x, pose.hip.y);
    ctx.lineTo(pose.shoulder.x, pose.shoulder.y);
    ctx.stroke();
    ctx.lineWidth = limb;
    ctx.beginPath();
    ctx.moveTo(pose.hip.x, pose.hip.y);
    ctx.lineTo(pose.knee.x, pose.knee.y);
    ctx.lineTo(pose.foot.x, pose.foot.y);
    ctx.stroke();
    ctx.strokeStyle = COLORS.line;
    ctx.lineWidth = limb * 0.7;
    ctx.beginPath();
    ctx.moveTo(pose.foot.x, pose.foot.y);
    ctx.lineTo(pose.foot.x + 0.08, pose.foot.y - 0.01);
    ctx.stroke();
    ctx.strokeStyle = COLORS.blue;
    ctx.lineWidth = limb;
    ctx.beginPath();
    ctx.moveTo(pose.shoulder.x, pose.shoulder.y);
    ctx.lineTo(pose.elbow.x, pose.elbow.y);
    ctx.lineTo(HAND.x, HAND.y);
    ctx.stroke();
    ctx.fillStyle = COLORS.line;
    ctx.beginPath();
    ctx.arc(HAND.x, HAND.y, 0.045, 0, Math.PI * 2);
    ctx.fill();
    const head = pose.head;
    const radius = 0.115;
    ctx.fillStyle = COLORS.yellow;
    ctx.strokeStyle = COLORS.line;
    ctx.lineWidth = outline;
    ctx.beginPath();
    ctx.arc(head.x, head.y, radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = COLORS.visor;
    ctx.beginPath();
    ctx.moveTo(head.x + 0.015, head.y + 0.055);
    ctx.lineTo(head.x + 0.095, head.y + 0.035);
    ctx.lineTo(head.x + 0.115, head.y - 0.015);
    ctx.lineTo(head.x + 0.07, head.y - 0.05);
    ctx.lineTo(head.x + 0.015, head.y - 0.03);
    ctx.closePath();
    ctx.fill();
  }

  private drawWheel(wheel: WheelBody, toX: (x: number) => number, toY: (y: number) => number, scale: number): void {
    const ctx = this.#ctx;
    const radius = Math.max(1, wheel.radius * scale);
    const ring = Math.max(2 * this.#dpr, wheel.radius * 0.16 * scale);
    const hub = Math.max(1.2 * this.#dpr, radius * 0.16);
    ctx.save();
    ctx.translate(toX(wheel.x), toY(wheel.y));
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, Math.PI * 2);
    ctx.fillStyle = COLORS.background;
    ctx.fill();
    ctx.beginPath();
    ctx.arc(0, 0, Math.max(0.5, radius - ring / 2), 0, Math.PI * 2);
    ctx.lineWidth = ring;
    ctx.strokeStyle = COLORS.line;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, hub, 0, Math.PI * 2);
    ctx.fillStyle = COLORS.grey;
    ctx.fill();
    ctx.rotate(-wheel.spin);
    const outer = Math.max(0, radius - ring * 1.1);
    ctx.beginPath();
    for (let i = 0; i < 5; i += 1) {
      const angle = (i * Math.PI * 2) / 5;
      ctx.moveTo(Math.cos(angle) * hub, Math.sin(angle) * hub);
      ctx.lineTo(Math.cos(angle) * outer, Math.sin(angle) * outer);
    }
    ctx.lineWidth = Math.max(1, 1.2 * this.#dpr);
    ctx.strokeStyle = COLORS.line;
    ctx.stroke();
    ctx.restore();
  }

  private drawHud(ride: Ride, width: number, height: number): void {
    const ctx = this.#ctx;
    const dpr = this.#dpr;
    const pad = 16 * dpr;
    ctx.fillStyle = COLORS.line;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.font = `${Math.round(16 * dpr)}px sans-serif`;
    ctx.fillText(`Distance: ${ride.distance} m`, pad, pad);
    ctx.fillText(`Best: ${ride.bestDistance} m`, pad, pad + 22 * dpr);
    if (ride.message === '') return;
    ctx.font = `bold ${Math.round(28 * dpr)}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(ride.message, width / 2, height / 5);
  }
}
