import type { TrackLine, TrackPoint, WheelState, World } from './physics.ts';

export type WheelPose = {
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  readonly spinAngle: number;
  readonly contact: boolean;
};

export type BikePose = {
  readonly x: number;
  readonly y: number;
  readonly angle: number;
  readonly wheels: readonly [WheelPose, WheelPose];
};

export type RenderFrame = {
  readonly world: World;
  readonly previous: BikePose;
  readonly alpha: number;
  readonly track: TrackLine;
  readonly time: number;
  readonly elapsed: number;
  readonly lean: -1 | 0 | 1;
  readonly distance: number;
  readonly bestDistance: number;
  readonly message: string | null;
};

const VIEW_HEIGHT = 9;
const CAMERA_LOOKAHEAD = 0.35;
const CAMERA_LOOKAHEAD_LIMIT = 3;
const CAMERA_FREQUENCY = 5;
const VANISH_DISTANCE = 10_000;
const BAND_SCALE = 0.00005;
const FLAG_POLE = 2.1;
const FLAG_LENGTH = 0.9;
const FLAG_DROP = 0.5;
const WHEEL_SPOKES = 5;
const RIDER_EASE_SECONDS = 0.09;
const SHADOW_LENGTH = 0.7;
const SHADOW_WIDTH = 0.06;
const SHADOW_DARK = 0.5;
const SHADOW_FADE = 0.7;
const FRONT_GREEN = '#00b050';
const BACK_GREEN = '#00602e';
const POLE_BLACK = '#111111';
const FRAME_RED = '#c81e1e';
const TYRE_BLACK = '#111111';
const HUB_GREY = '#888888';
const SPOKE_GREY = '#777777';
const ENGINE_GREY = '#8a8a8a';
const ENGINE_DARK = '#4a4a4a';
const FORK_GREY = '#555555';
const EXHAUST_GREY = '#999999';
const SUIT_BLUE = '#1e4fc8';
const HELMET_YELLOW = '#f0c400';
const VISOR_DARK = '#1b1b1b';
const SEAT_BLACK = '#222222';

type Point = { readonly x: number; readonly y: number };
type Offset = readonly [number, number];

type RiderPose = {
  readonly hip: Point;
  readonly shoulder: Point;
  readonly head: Point;
  readonly elbow: Point;
  readonly hand: Point;
  readonly knee: Point;
  readonly foot: Point;
};

const NEUTRAL_RIDER: RiderPose = {
  hip: { x: -0.2, y: 0.26 },
  shoulder: { x: -0.08, y: 0.72 },
  head: { x: 0, y: 0.9 },
  elbow: { x: 0.16, y: 0.55 },
  hand: { x: 0.47, y: 0.44 },
  knee: { x: 0.06, y: 0.1 },
  foot: { x: -0.1, y: -0.18 },
};

const FORWARD_RIDER: RiderPose = {
  hip: { x: -0.1, y: 0.28 },
  shoulder: { x: 0.1, y: 0.68 },
  head: { x: 0.2, y: 0.82 },
  elbow: { x: 0.32, y: 0.58 },
  hand: { x: 0.47, y: 0.44 },
  knee: { x: 0.13, y: 0.1 },
  foot: { x: -0.1, y: -0.18 },
};

const BACK_RIDER: RiderPose = {
  hip: { x: -0.28, y: 0.25 },
  shoulder: { x: -0.26, y: 0.72 },
  head: { x: -0.22, y: 0.9 },
  elbow: { x: 0.11, y: 0.58 },
  hand: { x: 0.47, y: 0.44 },
  knee: { x: 0, y: 0.1 },
  foot: { x: -0.1, y: -0.18 },
};

type Spring = { readonly value: number; readonly velocity: number };

function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
}

function blend(from: number, to: number, alpha: number): number {
  return from + (to - from) * alpha;
}

function blendAngle(from: number, to: number, alpha: number): number {
  let delta = to - from;
  while (delta > Math.PI) delta -= 2 * Math.PI;
  while (delta < -Math.PI) delta += 2 * Math.PI;
  return from + delta * alpha;
}

function blendWheel(previous: WheelPose, current: WheelPose, alpha: number): WheelPose {
  return {
    x: blend(previous.x, current.x, alpha),
    y: blend(previous.y, current.y, alpha),
    radius: current.radius,
    spinAngle: blendAngle(previous.spinAngle, current.spinAngle, alpha),
    contact: current.contact,
  };
}

function captureWheel(wheel: WheelState): WheelPose {
  return {
    x: wheel.position.x,
    y: wheel.position.y,
    radius: wheel.radius,
    spinAngle: wheel.spinAngle,
    contact: wheel.contact,
  };
}

function blendPose(previous: BikePose, current: BikePose, alpha: number): BikePose {
  return {
    x: blend(previous.x, current.x, alpha),
    y: blend(previous.y, current.y, alpha),
    angle: blendAngle(previous.angle, current.angle, alpha),
    wheels: [
      blendWheel(previous.wheels[0], current.wheels[0], alpha),
      blendWheel(previous.wheels[1], current.wheels[1], alpha),
    ],
  };
}

export function capturePose(world: World): BikePose {
  return {
    x: world.frame.position.x,
    y: world.frame.position.y,
    angle: world.frame.angle,
    wheels: [captureWheel(world.wheels[0]), captureWheel(world.wheels[1])],
  };
}

function lowerBound(track: TrackLine, x: number): number {
  let low = 0;
  let high = track.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    const point = track[middle];
    if (point && point.x < x) low = middle + 1;
    else high = middle;
  }
  return low;
}

function trackHeightAt(track: TrackLine, x: number): number {
  if (track.length === 0) return 0;
  const index = lowerBound(track, x);
  if (index <= 0) return track[0]?.y ?? 0;
  if (index >= track.length) return track[track.length - 1]?.y ?? 0;
  const start = track[index - 1];
  const end = track[index];
  if (!start || !end) return 0;
  const span = end.x - start.x;
  if (span === 0) return start.y;
  return start.y + ((x - start.x) / span) * (end.y - start.y);
}

function blendRider(from: RiderPose, to: RiderPose, amount: number): RiderPose {
  const mix = (a: Point, b: Point): Point => ({ x: blend(a.x, b.x, amount), y: blend(a.y, b.y, amount) });
  return {
    hip: mix(from.hip, to.hip),
    shoulder: mix(from.shoulder, to.shoulder),
    head: mix(from.head, to.head),
    elbow: mix(from.elbow, to.elbow),
    hand: mix(from.hand, to.hand),
    knee: mix(from.knee, to.knee),
    foot: mix(from.foot, to.foot),
  };
}

function dampedStep(value: number, target: number, velocity: number, dt: number): Spring {
  const error = value - target;
  const decay = Math.exp(-CAMERA_FREQUENCY * dt);
  return {
    value: target + (error + (velocity + CAMERA_FREQUENCY * error) * dt) * decay,
    velocity: (velocity - CAMERA_FREQUENCY * (velocity + CAMERA_FREQUENCY * error) * dt) * decay,
  };
}

export class Renderer {
  private readonly canvas: HTMLCanvasElement;
  private readonly context: CanvasRenderingContext2D;
  private camera: Point = { x: 0, y: 0 };
  private cameraVelocity: Point = { x: 0, y: 0 };
  private cameraReady = false;
  private riderLean = 0;

  constructor(canvas: HTMLCanvasElement, context: CanvasRenderingContext2D) {
    this.canvas = canvas;
    this.context = context;
  }

  resize(width: number, height: number): void {
    this.canvas.width = Math.max(1, Math.round(width));
    this.canvas.height = Math.max(1, Math.round(height));
  }

  reset(): void {
    this.cameraReady = false;
    this.cameraVelocity = { x: 0, y: 0 };
    this.riderLean = 0;
  }

  draw(frame: RenderFrame): void {
    const width = this.canvas.width;
    const height = this.canvas.height;
    if (width <= 0 || height <= 0) return;
    const current = capturePose(frame.world);
    const pose = blendPose(frame.previous, current, clamp(frame.alpha, 0, 1));
    this.follow(pose, frame.world.frame.velocity.x, frame.elapsed);
    this.easeRider(frame.lean, frame.elapsed);
    const context = this.context;
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, width, height);
    this.drawTerrain(frame.track);
    this.drawShadow(frame.track, pose);
    this.drawStartFlag(frame.track, frame.time);
    this.drawBike(pose);
    this.drawHud(frame.distance, frame.bestDistance, frame.message);
  }

  private easeRider(target: -1 | 0 | 1, elapsed: number): void {
    const dt = clamp(elapsed, 0, 0.05);
    const ease = 1 - Math.exp(-dt / RIDER_EASE_SECONDS);
    this.riderLean += (target - this.riderLean) * ease;
  }

  private scale(): number {
    return this.canvas.height / VIEW_HEIGHT;
  }

  private screenX(x: number): number {
    return this.canvas.width / 2 + (x - this.camera.x) * this.scale();
  }

  private screenY(y: number): number {
    return this.canvas.height / 2 - (y - this.camera.y) * this.scale();
  }

  private follow(pose: BikePose, velocityX: number, elapsed: number): void {
    const lead = clamp(velocityX * CAMERA_LOOKAHEAD, -CAMERA_LOOKAHEAD_LIMIT, CAMERA_LOOKAHEAD_LIMIT);
    const target = { x: pose.x + lead, y: pose.y };
    if (!this.cameraReady) {
      this.camera = target;
      this.cameraVelocity = { x: 0, y: 0 };
      this.cameraReady = true;
      return;
    }
    const dt = clamp(elapsed, 0, 0.05);
    const horizontal = dampedStep(this.camera.x, target.x, this.cameraVelocity.x, dt);
    const vertical = dampedStep(this.camera.y, target.y, this.cameraVelocity.y, dt);
    this.camera = { x: horizontal.value, y: vertical.value };
    this.cameraVelocity = { x: horizontal.velocity, y: vertical.velocity };
  }

  private drawTerrain(track: TrackLine): void {
    if (track.length < 2) return;
    const scale = this.scale();
    const half = this.canvas.width / (2 * scale);
    const low = this.camera.x - half - 2;
    const high = this.camera.x + half + 2;
    const start = Math.max(0, lowerBound(track, low) - 1);
    const end = Math.min(track.length, lowerBound(track, high) + 1);
    if (end - start < 2) return;
    const vanish = { x: this.camera.x, y: this.camera.y + VANISH_DISTANCE };
    const back = (point: TrackPoint): Point => ({
      x: point.x + (vanish.x - point.x) * BAND_SCALE,
      y: point.y + (vanish.y - point.y) * BAND_SCALE,
    });
    const context = this.context;
    const width = Math.max(1, 0.024 * scale);
    context.lineWidth = width;
    context.lineCap = 'round';
    context.lineJoin = 'round';
    context.strokeStyle = BACK_GREEN;
    context.beginPath();
    for (let index = start; index < end; index += 1) {
      const point = track[index];
      if (!point) continue;
      const rear = back(point);
      if (index === start) context.moveTo(this.screenX(rear.x), this.screenY(rear.y));
      else context.lineTo(this.screenX(rear.x), this.screenY(rear.y));
    }
    context.stroke();
    context.beginPath();
    for (let index = start; index < end; index += 1) {
      const point = track[index];
      if (!point) continue;
      const rear = back(point);
      context.moveTo(this.screenX(rear.x), this.screenY(rear.y));
      context.lineTo(this.screenX(point.x), this.screenY(point.y));
    }
    context.stroke();
    context.strokeStyle = FRONT_GREEN;
    context.beginPath();
    for (let index = start; index < end; index += 1) {
      const point = track[index];
      if (!point) continue;
      if (index === start) context.moveTo(this.screenX(point.x), this.screenY(point.y));
      else context.lineTo(this.screenX(point.x), this.screenY(point.y));
    }
    context.stroke();
  }

  private drawShadow(track: TrackLine, pose: BikePose): void {
    const scale = this.scale();
    let clearance = Number.POSITIVE_INFINITY;
    for (const wheel of pose.wheels) {
      clearance = Math.min(clearance, wheel.y - wheel.radius - trackHeightAt(track, wheel.x));
    }
    const height = Math.max(0, clearance);
    const touching = pose.wheels.some((wheel) => wheel.contact);
    const alpha = touching ? SHADOW_DARK : clamp(SHADOW_DARK * Math.exp(-height / SHADOW_FADE), 0.08, SHADOW_DARK);
    const from = pose.x - SHADOW_LENGTH;
    const to = pose.x + SHADOW_LENGTH;
    const samples = 12;
    const context = this.context;
    context.strokeStyle = `rgba(70, 70, 70, ${alpha})`;
    context.lineWidth = Math.max(1, SHADOW_WIDTH * scale);
    context.lineCap = 'round';
    context.beginPath();
    for (let index = 0; index <= samples; index += 1) {
      const x = from + ((to - from) * index) / samples;
      const y = this.screenY(trackHeightAt(track, x));
      if (index === 0) context.moveTo(this.screenX(x), y);
      else context.lineTo(this.screenX(x), y);
    }
    context.stroke();
  }

  private drawStartFlag(track: TrackLine, time: number): void {
    const start = track[0];
    if (!start) return;
    const scale = this.scale();
    const poleX = this.screenX(start.x);
    const baseY = this.screenY(start.y);
    const topY = baseY - FLAG_POLE * scale;
    const context = this.context;
    context.strokeStyle = POLE_BLACK;
    context.lineWidth = Math.max(1, 0.03 * scale);
    context.beginPath();
    context.moveTo(poleX, baseY);
    context.lineTo(poleX, topY);
    context.stroke();
    const length = FLAG_LENGTH * scale;
    const drop = FLAG_DROP * scale;
    const samples = 8;
    const wave = (fraction: number): number => Math.sin(time * 8 + fraction * 6) * 0.05 * scale * fraction;
    context.fillStyle = FRONT_GREEN;
    context.beginPath();
    context.moveTo(poleX, topY);
    for (let index = 1; index <= samples; index += 1) {
      const fraction = index / samples;
      context.lineTo(poleX + length * fraction, topY + drop * 0.45 * fraction + wave(fraction));
    }
    for (let index = samples; index >= 0; index -= 1) {
      const fraction = index / samples;
      context.lineTo(poleX + length * fraction, topY + drop - drop * 0.55 * fraction + wave(fraction));
    }
    context.closePath();
    context.fill();
  }

  private drawBike(pose: BikePose): void {
    const scale = this.scale();
    for (const wheel of pose.wheels) this.drawWheel(wheel, scale);
    const cos = Math.cos(pose.angle);
    const sin = Math.sin(pose.angle);
    const context = this.context;
    context.save();
    context.transform(
      cos * scale,
      -sin * scale,
      -sin * scale,
      -cos * scale,
      this.screenX(pose.x),
      this.screenY(pose.y),
    );
    const rear = this.toFrame(pose, pose.wheels[1], cos, sin);
    const front = this.toFrame(pose, pose.wheels[0], cos, sin);
    this.drawFrameParts(rear, front);
    this.drawRider();
    context.restore();
  }

  private trace(points: readonly Offset[], closed = false): void {
    const context = this.context;
    points.forEach(([x, y], index) => {
      if (index === 0) context.moveTo(x, y);
      else context.lineTo(x, y);
    });
    if (closed) context.closePath();
  }

  private strokePath(points: readonly Offset[], closed = false): void {
    this.context.beginPath();
    this.trace(points, closed);
    this.context.stroke();
  }

  private fillOutline(points: readonly Offset[]): void {
    this.context.beginPath();
    this.trace(points, true);
    this.context.fill();
    this.context.stroke();
  }

  private drawFrameParts(rear: Point, front: Point): void {
    const context = this.context;
    context.lineCap = 'round';
    context.lineJoin = 'round';
    context.strokeStyle = EXHAUST_GREY;
    context.lineWidth = 0.035;
    this.strokePath([
      [0.14, -0.1],
      [-0.24, -0.12],
      [-0.54, -0.05],
    ]);
    context.fillStyle = ENGINE_GREY;
    context.strokeStyle = ENGINE_DARK;
    context.lineWidth = 0.02;
    this.fillOutline([
      [-0.15, -0.22],
      [0.17, -0.2],
      [0.18, -0.02],
      [-0.08, 0.02],
      [-0.16, -0.1],
    ]);
    this.strokePath([
      [0.02, -0.12],
      [0.1, 0.06],
    ]);
    context.strokeStyle = FORK_GREY;
    context.lineWidth = 0.045;
    this.strokePath([
      [0.34, 0.28],
      [front.x, front.y],
    ]);
    this.strokePath([
      [-0.1, -0.1],
      [rear.x, rear.y],
    ]);
    context.strokeStyle = ENGINE_DARK;
    context.lineWidth = 0.015;
    this.strokePath([
      [-0.12, -0.18],
      [rear.x, rear.y - 0.01],
    ]);
    context.fillStyle = FRAME_RED;
    context.strokeStyle = FRAME_RED;
    context.lineWidth = 0.03;
    this.fillOutline([
      [-0.01, 0.16],
      [0.16, 0.3],
      [0.34, 0.26],
      [0.37, 0.13],
      [0.14, 0.08],
    ]);
    this.strokePath([
      [-0.42, 0.225],
      [-0.62, 0.32],
    ]);
    context.strokeStyle = SEAT_BLACK;
    context.lineWidth = 0.045;
    this.strokePath([
      [-0.42, 0.225],
      [-0.04, 0.19],
    ]);
    context.strokeStyle = FRAME_RED;
    context.lineWidth = 0.03;
    this.strokePath([
      [0.36, 0.14],
      [0.1, -0.02],
      [-0.16, -0.02],
      [-0.3, 0.14],
    ]);
    context.beginPath();
    context.arc(front.x, front.y, 0.42, (30 * Math.PI) / 180, (150 * Math.PI) / 180);
    context.stroke();
    context.strokeStyle = SEAT_BLACK;
    context.lineWidth = 0.035;
    this.strokePath([
      [0.34, 0.28],
      [0.38, 0.42],
      [0.5, 0.45],
    ]);
  }

  private drawRider(): void {
    const lean = clamp(this.riderLean, -1, 1);
    const pose =
      lean >= 0 ? blendRider(NEUTRAL_RIDER, FORWARD_RIDER, lean) : blendRider(NEUTRAL_RIDER, BACK_RIDER, -lean);
    const context = this.context;
    context.lineCap = 'round';
    context.lineJoin = 'round';
    context.strokeStyle = SUIT_BLUE;
    context.lineWidth = 0.1;
    this.strokePath([
      [pose.hip.x, pose.hip.y],
      [pose.shoulder.x, pose.shoulder.y],
    ]);
    context.lineWidth = 0.055;
    this.strokePath([
      [pose.shoulder.x, pose.shoulder.y],
      [pose.head.x, pose.head.y],
    ]);
    context.lineWidth = 0.06;
    this.strokePath([
      [pose.hip.x, pose.hip.y],
      [pose.knee.x, pose.knee.y],
      [pose.foot.x, pose.foot.y],
    ]);
    this.strokePath([
      [pose.shoulder.x, pose.shoulder.y],
      [pose.elbow.x, pose.elbow.y],
      [pose.hand.x, pose.hand.y],
    ]);
    context.strokeStyle = SEAT_BLACK;
    context.lineWidth = 0.07;
    this.strokePath([
      [pose.knee.x, pose.knee.y],
      [pose.foot.x, pose.foot.y],
    ]);
    context.fillStyle = HELMET_YELLOW;
    context.strokeStyle = SEAT_BLACK;
    context.lineWidth = 0.015;
    context.beginPath();
    context.arc(pose.head.x, pose.head.y, 0.105, 0, 2 * Math.PI);
    context.fill();
    context.stroke();
    context.fillStyle = VISOR_DARK;
    context.beginPath();
    this.trace(
      [
        [pose.head.x + 0.03, pose.head.y + 0.055],
        [pose.head.x + 0.095, pose.head.y + 0.005],
        [pose.head.x + 0.085, pose.head.y - 0.035],
        [pose.head.x + 0.02, pose.head.y - 0.02],
      ],
      true,
    );
    context.fill();
  }

  private toFrame(pose: BikePose, wheel: WheelPose, cos: number, sin: number): Point {
    const dx = wheel.x - pose.x;
    const dy = wheel.y - pose.y;
    return { x: dx * cos + dy * sin, y: -dx * sin + dy * cos };
  }

  private drawWheel(wheel: WheelPose, scale: number): void {
    const context = this.context;
    const x = this.screenX(wheel.x);
    const y = this.screenY(wheel.y);
    const radius = wheel.radius * scale;
    context.fillStyle = '#ffffff';
    context.beginPath();
    context.arc(x, y, radius, 0, 2 * Math.PI);
    context.fill();
    context.strokeStyle = TYRE_BLACK;
    context.lineWidth = Math.max(1, 0.032 * scale);
    context.beginPath();
    context.arc(x, y, radius, 0, 2 * Math.PI);
    context.stroke();
    context.strokeStyle = HUB_GREY;
    context.lineWidth = Math.max(1, 0.02 * scale);
    context.beginPath();
    context.arc(x, y, radius * 0.16, 0, 2 * Math.PI);
    context.stroke();
    context.strokeStyle = SPOKE_GREY;
    context.lineWidth = Math.max(1, 0.012 * scale);
    context.beginPath();
    for (let index = 0; index < WHEEL_SPOKES; index += 1) {
      const angle = wheel.spinAngle + (index * 2 * Math.PI) / WHEEL_SPOKES;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      context.moveTo(x + cos * radius * 0.2, y - sin * radius * 0.2);
      context.lineTo(x + cos * radius * 0.94, y - sin * radius * 0.94);
    }
    context.stroke();
  }

  private drawHud(distance: number, bestDistance: number, message: string | null): void {
    const context = this.context;
    const width = this.canvas.width;
    const height = this.canvas.height;
    const size = Math.max(12, height * 0.034);
    const margin = Math.max(8, height * 0.03);
    context.textAlign = 'left';
    context.textBaseline = 'top';
    context.fillStyle = '#111111';
    context.font = `${Math.round(size)}px sans-serif`;
    context.fillText(`${distance} m`, margin, margin);
    context.fillText(`Best ${bestDistance} m`, margin, margin + size * 1.35);
    if (message) {
      context.textAlign = 'center';
      context.textBaseline = 'middle';
      context.font = `${Math.round(size * 1.45)}px sans-serif`;
      context.fillText(message, width / 2, height / 5);
    }
  }
}
