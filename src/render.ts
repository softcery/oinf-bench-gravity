import { type Bike, FIXED_STEP, type PhysicsWorld, type Point, type WheelBody } from './physics.ts';

export interface Ride {
  world: PhysicsWorld;
  distance: number;
  bestDistance: number;
  message: string;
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
  flag: '#2ecc40',
} as const;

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

function interpolateWheel(previous: WheelBody, current: WheelBody, t: number): WheelBody {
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

function interpolateBike(previous: Bike, current: Bike, t: number): Bike {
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
  #world: PhysicsWorld | null = null;
  #lastGameTime = 0;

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

  draw(ride: Ride, previousBike: Bike, fraction: number): void {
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
    this.drawFlag(track.points[0], gameTime, toX, toY, scale);
    this.drawBike(bike, toX, toY, scale);
    this.drawHud(ride, width, height);
  }

  private updateCamera(bike: Bike, gameTime: number, world: PhysicsWorld): void {
    const targetX = bike.frame.x + clamp(bike.frame.vx * CAMERA_LOOK_AHEAD, -CAMERA_MAX_X, CAMERA_MAX_X);
    const targetY = bike.frame.y + clamp(bike.frame.vy * CAMERA_LOOK_AHEAD * 0.45, -CAMERA_MAX_Y, CAMERA_MAX_Y);
    if (!this.#hasCamera || this.#world !== world || gameTime < this.#lastGameTime - 1e-6) {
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
    this.#lastGameTime = gameTime;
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
      return { x: cos * dx + sin * dy, y: -sin * dx + cos * dy };
    };
    const rearLocal = localPoint(bike.rearWheel);
    const frontLocal = localPoint(bike.frontWheel);
    this.drawWheel(bike.frontWheel, toX, toY, scale);
    this.drawWheel(bike.rearWheel, toX, toY, scale);
    ctx.save();
    ctx.translate(toX(frame.x), toY(frame.y));
    ctx.rotate(-frame.angle);
    ctx.scale(scale, -scale);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = COLORS.line;
    ctx.lineWidth = Math.max(1.5, 1.8 * this.#dpr) / scale;
    ctx.beginPath();
    ctx.moveTo(-0.18, -0.12);
    ctx.lineTo(rearLocal.x, rearLocal.y);
    ctx.moveTo(0.28, 0.18);
    ctx.lineTo(frontLocal.x, frontLocal.y);
    ctx.stroke();
    ctx.strokeStyle = COLORS.red;
    ctx.lineWidth = Math.max(2, 2.5 * this.#dpr) / scale;
    ctx.beginPath();
    ctx.moveTo(-0.42, 0.12);
    ctx.lineTo(-0.12, 0.02);
    ctx.lineTo(0.16, 0.1);
    ctx.lineTo(0.32, 0.24);
    ctx.stroke();
    ctx.restore();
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
