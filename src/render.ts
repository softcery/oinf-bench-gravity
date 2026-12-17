// Render layer: draws one frame from the interpolated bike. Owns the camera.

import { bikeInputs } from './inputs.ts';
import { anchors, lineHeight, type TrackPoint, type World } from './physics.ts';

const viewMetres = 12; // fixed metres in the canvas height, bike near one eighth
const bandMargin = 4; // m of track drawn past each canvas edge
const bandDepth = 1.6; // m, terrain band depth toward the sky point
const skyHeight = 400; // m above camera, band lines lean toward this point
const flagHeight = 1.3; // m of start flag pole
const cameraRate = 5; // rad/s of the critically damped camera spring
const lookSeconds = 0.45; // s of motion, camera lead in direction of travel
const leadCap = 4; // m of camera lead
const maxCameraDt = 0.05; // s, camera step cap
const riderEase = 0.15; // s of ease, rider pose follows the lean axis

const white = '#ffffff';
const brightGreen = '#00c000';
const darkGreen = '#007800';
const flagGreen = '#00a000';
const black = '#111111';
const grey = '#999999';
const spokeGrey = '#666666';
const bikeDark = '#222222';
const tankRed = '#d40000';
const engineGrey = '#8a8a8a';
const suitBlue = '#1550cc';
const suitDark = '#0e3a94';
const helmetYellow = '#f4c400';
const visorDark = '#202020';
const shadowGrey = '#7a7a7a';

export interface BikePose {
  frame: { x: number; y: number; angle: number };
  front: { x: number; y: number; spinAngle: number };
  rear: { x: number; y: number; spinAngle: number };
}

interface RiderJoints {
  hip: { x: number; y: number };
  shoulder: { x: number; y: number };
  head: { x: number; y: number };
  hand: { x: number; y: number };
  foot: { x: number; y: number };
  elbow: { x: number; y: number };
  knee: { x: number; y: number };
}

export interface RideView {
  world: World;
  startX: number;
  distance: number;
  best: number;
  message: string | null;
  time: number; // s of game time
  lean: number; // lean axis of the last step, -1 back to 1 forward
}

// Blend along short way round circle.
function blendAngle(from: number, to: number, frac: number): number {
  let delta = (to - from) % (2 * Math.PI);
  if (delta > Math.PI) delta -= 2 * Math.PI;
  if (delta < -Math.PI) delta += 2 * Math.PI;
  return from + delta * frac;
}

// First point index at or after x.
function firstAtOrAfter(points: readonly TrackPoint[], x: number): number {
  let lo = 0;
  let hi = points.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    const point = points[mid];
    if (!point || point.x < x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

export class Render {
  private readonly ctx: CanvasRenderingContext2D;
  private camX = 0;
  private camY = 0;
  private camVX = 0;
  private camVY = 0;
  private camReady = false;
  private lastTime: number | null = null;
  private riderLean = 0; // eased lean axis of the rider pose

  constructor(ctx: CanvasRenderingContext2D) {
    this.ctx = ctx;
  }

  // Drop camera state; next frame snaps to bike.
  reset(): void {
    this.camReady = false;
    this.lastTime = null;
    this.riderLean = 0;
  }

  draw(view: RideView, prev: BikePose, frac: number): void {
    const { ctx } = this;
    const width = ctx.canvas.width;
    const height = ctx.canvas.height;
    if (width === 0 || height === 0) return;

    const dt = this.lastTime === null ? 0 : Math.min(maxCameraDt, Math.max(0, view.time - this.lastTime));
    this.lastTime = view.time;

    const pose = this.blend(prev, view.world, frac);
    this.moveCamera(pose, view.world, dt);
    this.riderLean += (view.lean - this.riderLean) * Math.min(1, dt / riderEase);

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = white;
    ctx.fillRect(0, 0, width, height);

    const scale = height / viewMetres;
    ctx.setTransform(scale, 0, 0, -scale, width / 2 - this.camX * scale, height / 2 + this.camY * scale);

    this.band(view.world.points);
    this.flag(view.world.points, view.startX, view.time);
    this.shadow(pose, view.world.points);
    this.bike(pose);
    this.hud(view);
  }

  // Blend two states by step fraction.
  private blend(prev: BikePose, world: World, frac: number): BikePose {
    const t = Math.min(1, Math.max(0, frac));
    return {
      frame: {
        x: prev.frame.x + (world.frame.x - prev.frame.x) * t,
        y: prev.frame.y + (world.frame.y - prev.frame.y) * t,
        angle: blendAngle(prev.frame.angle, world.frame.angle, t),
      },
      front: {
        x: prev.front.x + (world.front.x - prev.front.x) * t,
        y: prev.front.y + (world.front.y - prev.front.y) * t,
        spinAngle: blendAngle(prev.front.spinAngle, world.front.spinAngle, t),
      },
      rear: {
        x: prev.rear.x + (world.rear.x - prev.rear.x) * t,
        y: prev.rear.y + (world.rear.y - prev.rear.y) * t,
        spinAngle: blendAngle(prev.rear.spinAngle, world.rear.spinAngle, t),
      },
    };
  }

  // Critically damped spring toward the frame centre plus look-ahead.
  private moveCamera(pose: BikePose, world: World, dt: number): void {
    const frame = world.frame;
    const speed = Math.hypot(frame.vx, frame.vy);
    let targetX = pose.frame.x;
    let targetY = pose.frame.y;
    if (speed > 0.05) {
      const lead = Math.min(leadCap, speed * lookSeconds);
      targetX += (frame.vx / speed) * lead;
      targetY += (frame.vy / speed) * lead;
    }
    if (!this.camReady) {
      this.camX = targetX;
      this.camY = targetY;
      this.camVX = 0;
      this.camVY = 0;
      this.camReady = true;
      return;
    }
    if (dt <= 0) return;
    const rate = cameraRate;
    this.camVX += (rate * rate * (targetX - this.camX) - 2 * rate * this.camVX) * dt;
    this.camVY += (rate * rate * (targetY - this.camY) - 2 * rate * this.camVY) * dt;
    this.camX += this.camVX * dt;
    this.camY += this.camVY * dt;
  }

  // Front line bright, back line moved toward the sky point, joins between.
  private band(points: readonly TrackPoint[]): void {
    const { ctx } = this;
    const scale = ctx.canvas.height / viewMetres;
    const half = ctx.canvas.width / (2 * scale) + bandMargin;
    const lo = this.camX - half;
    const hi = this.camX + half;
    const i0 = Math.max(0, firstAtOrAfter(points, lo) - 1);
    let i1 = i0;
    while (i1 + 1 < points.length) {
      const point = points[i1 + 1];
      if (!point || point.x > hi) break;
      i1 += 1;
    }
    if (i1 <= i0) return;

    ctx.strokeStyle = brightGreen;
    ctx.lineWidth = 0.08;
    ctx.beginPath();
    for (let i = i0; i <= i1; i += 1) {
      const point = points[i];
      if (!point) continue;
      if (i === i0) ctx.moveTo(point.x, point.y);
      else ctx.lineTo(point.x, point.y);
    }
    ctx.stroke();

    const skyY = this.camY + skyHeight;
    const back: { x: number; y: number }[] = [];
    for (let i = i0; i <= i1; i += 1) {
      const point = points[i];
      if (!point) {
        back.push({ x: 0, y: 0 });
        continue;
      }
      const dx = this.camX - point.x;
      const dy = skyY - point.y;
      const len = Math.max(1e-9, Math.hypot(dx, dy));
      back.push({ x: point.x + (dx / len) * bandDepth, y: point.y + (dy / len) * bandDepth });
    }

    ctx.strokeStyle = darkGreen;
    ctx.lineWidth = 0.04;
    ctx.beginPath();
    for (let i = 0; i + 1 < back.length; i += 1) {
      const a = back[i];
      const b = back[i + 1];
      if (!a || !b) continue;
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
    }
    for (let k = 0; k < back.length; k += 1) {
      const front = points[i0 + k];
      const b = back[k];
      if (!front || !b) continue;
      ctx.moveTo(front.x, front.y);
      ctx.lineTo(b.x, b.y);
    }
    ctx.stroke();
  }

  // Pennant waves on black pole at start point.
  private flag(points: readonly TrackPoint[], startX: number, time: number): void {
    const { ctx } = this;
    const ground = lineHeight(points, startX);
    ctx.strokeStyle = black;
    ctx.lineWidth = 0.05;
    ctx.beginPath();
    ctx.moveTo(startX, ground);
    ctx.lineTo(startX, ground + flagHeight);
    ctx.stroke();

    const wave = Math.sin(time * 5);
    const wave2 = Math.sin(time * 5 + 1.3);
    ctx.fillStyle = flagGreen;
    ctx.beginPath();
    ctx.moveTo(startX, ground + flagHeight);
    ctx.lineTo(startX, ground + flagHeight - 0.4);
    ctx.lineTo(startX + 0.55 + 0.1 * wave, ground + flagHeight - 0.2 + 0.07 * wave2);
    ctx.closePath();
    ctx.fill();
  }

  // Grey line on the track under the bike, dark at rest and light with height.
  private shadow(pose: BikePose, points: readonly TrackPoint[]): void {
    const { ctx } = this;
    const clearFront = pose.front.y - bikeInputs.wheelRadius - lineHeight(points, pose.front.x);
    const clearRear = pose.rear.y - bikeInputs.wheelRadius - lineHeight(points, pose.rear.x);
    const height = Math.max(0, Math.min(clearFront, clearRear));
    const lo = Math.min(pose.rear.x, pose.front.x);
    const hi = Math.max(pose.rear.x, pose.front.x);
    ctx.save();
    ctx.globalAlpha = Math.min(1, Math.max(0.25, 1 - height));
    ctx.strokeStyle = shadowGrey;
    ctx.lineWidth = 0.09;
    ctx.beginPath();
    for (let i = 0; i <= 8; i += 1) {
      const x = lo + ((hi - lo) * i) / 8;
      const y = lineHeight(points, x) + 0.05;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
    ctx.restore();
  }

  // Bike and rider in one transform, the frame pose.
  private bike(pose: BikePose): void {
    const { ctx } = this;
    const { frame, front, rear } = pose;
    ctx.save();
    ctx.translate(frame.x, frame.y);
    ctx.rotate(frame.angle);

    const cos = Math.cos(frame.angle);
    const sin = Math.sin(frame.angle);
    const frontLocal = {
      x: (front.x - frame.x) * cos + (front.y - frame.y) * sin,
      y: -(front.x - frame.x) * sin + (front.y - frame.y) * cos,
    };
    const rearLocal = {
      x: (rear.x - frame.x) * cos + (rear.y - frame.y) * sin,
      y: -(rear.x - frame.x) * sin + (rear.y - frame.y) * cos,
    };

    this.wheel(frontLocal.x, frontLocal.y, front.spinAngle);
    this.wheel(rearLocal.x, rearLocal.y, rear.spinAngle);

    // Fork and swingarm lines join wheels to frame anchors.
    ctx.strokeStyle = tankRed;
    ctx.lineWidth = 0.05;
    ctx.beginPath();
    ctx.moveTo(frontLocal.x, frontLocal.y);
    ctx.lineTo(anchors.front.x, anchors.front.y);
    ctx.lineTo(0.44, 0.36);
    ctx.moveTo(rearLocal.x, rearLocal.y);
    ctx.lineTo(anchors.rear.x, anchors.rear.y);
    ctx.lineTo(-0.16, -0.06);
    ctx.stroke();

    this.riderFar(this.riderLean);
    this.bikeBody();
    this.riderNear(this.riderLean);
    ctx.restore();
  }

  // Tank, grey engine, upswept seat tail, handlebar.
  private bikeBody(): void {
    const { ctx } = this;

    ctx.fillStyle = engineGrey;
    ctx.beginPath();
    ctx.moveTo(-0.2, -0.34);
    ctx.lineTo(0.18, -0.34);
    ctx.lineTo(0.22, -0.02);
    ctx.lineTo(-0.22, -0.02);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = tankRed;
    ctx.beginPath();
    ctx.moveTo(0.0, 0.0);
    ctx.lineTo(0.3, 0.06);
    ctx.lineTo(0.42, 0.26);
    ctx.lineTo(0.18, 0.34);
    ctx.lineTo(-0.02, 0.28);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(-0.02, 0.22);
    ctx.lineTo(-0.45, 0.26);
    ctx.lineTo(-0.66, 0.46);
    ctx.lineTo(-0.56, 0.48);
    ctx.lineTo(-0.4, 0.34);
    ctx.lineTo(-0.02, 0.34);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = bikeDark;
    ctx.lineWidth = 0.05;
    ctx.beginPath();
    ctx.moveTo(0.44, 0.36);
    ctx.lineTo(0.56, 0.5);
    ctx.stroke();
  }

  // Joints of the rider pose, eased between neutral, forward and back.
  private riderJoints(lean: number): RiderJoints {
    const fwd = Math.max(0, lean);
    const back = Math.max(0, -lean);
    const hip = { x: -0.16 + 0.34 * fwd - 0.28 * back, y: 0.26 - 0.14 * fwd + 0.04 * back };
    const shoulder = { x: -0.02 + 0.3 * fwd - 0.2 * back, y: 0.6 - 0.2 * fwd + 0.06 * back };
    const head = { x: 0.1 + 0.32 * fwd - 0.16 * back, y: 0.72 - 0.18 * fwd + 0.05 * back };
    const hand = { x: 0.54, y: 0.49 };
    const foot = { x: 0.02, y: -0.3 };
    // Back lean straightens arms, forward lean bends knees low.
    const armBend = 0.12 * (1 - 0.7 * back);
    const legBend = 0.14 + 0.1 * fwd - 0.08 * back;
    const elbow = {
      x: (shoulder.x + hand.x) / 2 + (hand.y - shoulder.y) * armBend,
      y: (shoulder.y + hand.y) / 2 - (hand.x - shoulder.x) * armBend,
    };
    const knee = {
      x: (hip.x + foot.x) / 2 - (foot.y - hip.y) * legBend,
      y: (hip.y + foot.y) / 2 + (foot.x - hip.x) * legBend,
    };
    return { hip, shoulder, head, hand, foot, elbow, knee };
  }

  // Far limbs behind the body, darker blue.
  private riderFar(lean: number): void {
    const j = this.riderJoints(lean);
    this.limb(
      { x: j.shoulder.x - 0.03, y: j.shoulder.y - 0.02 },
      { x: j.elbow.x - 0.03, y: j.elbow.y - 0.02 },
      j.hand,
      suitDark,
      0.05,
    );
    this.limb(
      { x: j.hip.x - 0.03, y: j.hip.y - 0.02 },
      { x: j.knee.x - 0.04, y: j.knee.y - 0.02 },
      j.foot,
      suitDark,
      0.06,
    );
  }

  // Near limbs, torso and helmet of the rider.
  private riderNear(lean: number): void {
    const { ctx } = this;
    const j = this.riderJoints(lean);
    ctx.strokeStyle = suitBlue;
    ctx.lineWidth = 0.11;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(j.hip.x, j.hip.y);
    ctx.lineTo(j.shoulder.x, j.shoulder.y);
    ctx.stroke();
    this.limb(j.shoulder, j.elbow, j.hand, suitBlue, 0.06);
    this.limb(j.hip, j.knee, j.foot, suitBlue, 0.07);

    ctx.fillStyle = helmetYellow;
    ctx.beginPath();
    ctx.arc(j.head.x, j.head.y, 0.14, 0, 2 * Math.PI);
    ctx.fill();
    ctx.fillStyle = visorDark;
    ctx.beginPath();
    ctx.moveTo(j.head.x, j.head.y);
    ctx.arc(j.head.x, j.head.y, 0.14, -0.7, 0.6);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = bikeDark;
    ctx.lineWidth = 0.02;
    ctx.beginPath();
    ctx.arc(j.head.x, j.head.y, 0.14, 0, 2 * Math.PI);
    ctx.stroke();
  }

  // Limb joint line, root through joint to end.
  private limb(
    a: { x: number; y: number },
    b: { x: number; y: number },
    c: { x: number; y: number },
    color: string,
    width: number,
  ): void {
    const { ctx } = this;
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.lineTo(c.x, c.y);
    ctx.stroke();
  }

  // Black ring, white inside, grey hub, five spokes on the spin angle.
  private wheel(x: number, y: number, spinAngle: number): void {
    const { ctx } = this;
    const radius = bikeInputs.wheelRadius;
    ctx.save();
    ctx.translate(x, y);

    ctx.fillStyle = white;
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, 2 * Math.PI);
    ctx.fill();

    ctx.strokeStyle = spokeGrey;
    ctx.lineWidth = 0.028;
    ctx.beginPath();
    for (let i = 0; i < 5; i += 1) {
      const angle = spinAngle + (i * 2 * Math.PI) / 5;
      ctx.moveTo(0, 0);
      ctx.lineTo(radius * Math.cos(angle), radius * Math.sin(angle));
    }
    ctx.stroke();

    ctx.fillStyle = grey;
    ctx.beginPath();
    ctx.arc(0, 0, 0.045, 0, 2 * Math.PI);
    ctx.fill();

    ctx.strokeStyle = black;
    ctx.lineWidth = 0.06;
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, 2 * Math.PI);
    ctx.stroke();
    ctx.restore();
  }

  // Distance and best at the top left, message centred at one fifth.
  private hud(view: RideView): void {
    const { ctx } = this;
    const width = ctx.canvas.width;
    const height = ctx.canvas.height;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = black;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    const size = Math.max(12, Math.round(height * 0.04));
    ctx.font = `${size}px sans-serif`;
    const pad = Math.round(height * 0.025);
    ctx.fillText(`${view.distance} m`, pad, pad);
    ctx.fillText(`best ${view.best} m`, pad, pad + size + Math.round(size * 0.3));

    if (view.message !== null) {
      const big = Math.max(16, Math.round(height * 0.07));
      ctx.font = `${big}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(view.message, width / 2, height * 0.2);
    }
  }
}
