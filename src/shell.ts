// Shell layer: loop, keys and game rules.

import { leagues } from './inputs.ts';
import { type Controls, stepTime, World } from './physics.ts';
import { type BikePose, Render, type RideView } from './render.ts';
import { type Difficulty, TrackGenerator } from './tracks.ts';

const canvas = document.querySelector<HTMLCanvasElement>('#game');
if (!canvas) throw new Error('canvas #game is missing');
const ctx = canvas.getContext('2d');
if (!ctx) throw new Error('canvas 2d context is unavailable');

// One fixed setting set until selector exists.
const difficulty: Difficulty = 'medium';
const leagueName = '175cc';
const gravityLevel = 1;
const trackSeed = 12345;

const foundLeague = leagues.find((entry) => entry.name === leagueName);
if (!foundLeague) throw new Error(`league ${leagueName} missing`);
const league = foundLeague;

const render = new Render(ctx);
const bestBySetting = new Map<string, number>();
const settingKey = `${difficulty} ${leagueName} ${gravityLevel}`;

resize();
window.addEventListener('resize', resize);

function resize(): void {
  if (!canvas || !ctx) return;
  const ratio = window.devicePixelRatio;
  canvas.width = Math.round(window.innerWidth * ratio);
  canvas.height = Math.round(window.innerHeight * ratio);
}

interface Axis {
  axis: 'throttle' | 'lean';
  sign: number;
}

const keyMap: Record<string, Axis> = {
  ArrowUp: { axis: 'throttle', sign: 1 },
  KeyW: { axis: 'throttle', sign: 1 },
  ArrowDown: { axis: 'throttle', sign: -1 },
  KeyS: { axis: 'throttle', sign: -1 },
  ArrowLeft: { axis: 'lean', sign: -1 },
  KeyA: { axis: 'lean', sign: -1 },
  ArrowRight: { axis: 'lean', sign: 1 },
  KeyD: { axis: 'lean', sign: 1 },
};

const held = new Set<string>();

window.addEventListener('keydown', (event) => {
  if (event.code === 'KeyR' && !event.repeat) {
    newRide();
    return;
  }
  const key = keyMap[event.code];
  if (!key) return;
  event.preventDefault();
  held.add(event.code);
});

window.addEventListener('keyup', (event) => {
  held.delete(event.code);
});

// Lost focus releases each key.
window.addEventListener('blur', () => {
  held.clear();
});

// Sum held keys on each axis, keep sign.
function controls(): Controls {
  let throttle = 0;
  let lean = 0;
  for (const code of held) {
    const key = keyMap[code];
    if (!key) continue;
    if (key.axis === 'throttle') throttle += key.sign;
    else lean += key.sign;
  }
  return { throttle: Math.sign(throttle), lean: Math.sign(lean) };
}

interface Ride {
  world: World;
  generator: TrackGenerator;
  startX: number;
  distance: number;
  message: string | null;
  crashStep: number | null;
}

let ride: Ride;
let prevPose: BikePose;
let stepCount = 0;

const crashSteps = Math.round(1 / stepTime); // one second of physics after a crash
const trackAhead = 60; // m of track built ahead of bike

function poseOf(world: World): BikePose {
  return {
    frame: { x: world.frame.x, y: world.frame.y, angle: world.frame.angle },
    front: { x: world.front.x, y: world.front.y, spinAngle: world.front.spinAngle },
    rear: { x: world.rear.x, y: world.rear.y, spinAngle: world.rear.spinAngle },
  };
}

// New ride on same track; one seed gives one track.
function newRide(): void {
  const generator = new TrackGenerator({ seed: trackSeed, difficulty });
  const world = new World(generator.points, league, gravityLevel);
  ride = { world, generator, startX: world.front.x, distance: 0, message: null, crashStep: null };
  prevPose = poseOf(world);
  render.reset();
}

function afterStep(): void {
  stepCount += 1;
  const { world } = ride;
  const distance = Math.max(0, Math.floor(world.front.x - ride.startX));
  ride.distance = distance;
  const best = bestBySetting.get(settingKey) ?? 0;
  if (distance > best) bestBySetting.set(settingKey, distance);

  if (world.crashCause !== null && ride.crashStep === null) {
    ride.crashStep = stepCount;
    ride.message = 'Crashed';
  }
  if (ride.crashStep !== null && stepCount - ride.crashStep >= crashSteps) newRide();
}

let rafId = 0;
let lastTime: number | null = null;
let accumulator = 0;
const maxSteps = 10; // one frame runs a capped number of steps

function frame(t: number): void {
  rafId = requestAnimationFrame(frame);
  const now = t / 1000;
  if (lastTime === null) lastTime = now;
  let dt = now - lastTime;
  lastTime = now;
  if (dt < 0) dt = 0;
  if (dt > 0.25) dt = 0.25;
  accumulator += dt;

  let steps = 0;
  while (accumulator >= stepTime && steps < maxSteps) {
    prevPose = poseOf(ride.world);
    ride.world.step(controls());
    afterStep();
    steps += 1;
    accumulator -= stepTime;
  }
  // Long pause drops rest of accumulator, so game slows.
  if (steps === maxSteps) accumulator = 0;

  ride.generator.ensure(ride.world.frame.x + trackAhead);
  const view: RideView = {
    world: ride.world,
    startX: ride.startX,
    distance: ride.distance,
    best: bestBySetting.get(settingKey) ?? 0,
    message: ride.message,
    time: stepCount * stepTime,
    lean: ride.world.controls.lean,
  };
  render.draw(view, prevPose, accumulator / stepTime);
}

// Hidden page stops loop, releases keys; shown page starts it empty.
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    if (rafId !== 0) cancelAnimationFrame(rafId);
    rafId = 0;
    accumulator = 0;
    lastTime = null;
    held.clear();
  } else if (rafId === 0) {
    rafId = requestAnimationFrame(frame);
  }
});

newRide();
rafId = requestAnimationFrame(frame);
