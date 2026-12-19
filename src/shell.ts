// Shell layer: keys, frame loop, track growth and game rules of game.yaml.
// Settings stay fixed on Medium, 175cc and 1G; selector comes in game-01.

import { LEAGUES } from './inputs.ts';
import { type Controls, STEP_DT, World } from './physics.ts';
import { capturePose, type Pose, Renderer, type Ride } from './render.ts';
import { TrackGenerator } from './tracks.ts';

const SEED = 1234567;
const LEAGUE = LEAGUES['175cc'];
const GRAVITY_LEVEL = 1;
const SPAWN_X = 0;
const TRACK_AHEAD = 70; // m of track kept grown ahead of the bike
const MAX_STEPS = 16; // steps in one frame; the shell drops the rest of the accumulator
const CRASH_LINGER = 240; // one game second of physics after a head crash

const canvas = document.querySelector<HTMLCanvasElement>('#game');
if (!canvas) throw new Error('canvas #game is missing');
const ctx = canvas.getContext('2d');
if (!ctx) throw new Error('canvas 2d context is unavailable');

runGame(canvas, ctx);

function runGame(canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D): void {
  const held = { gas: false, brake: false, back: false, forward: false };
  const keys: Record<string, keyof typeof held> = {
    ArrowUp: 'gas',
    KeyW: 'gas',
    ArrowDown: 'brake',
    KeyS: 'brake',
    ArrowLeft: 'back',
    KeyA: 'back',
    ArrowRight: 'forward',
    KeyD: 'forward',
  };
  function plainKey(e: KeyboardEvent): boolean {
    return !e.ctrlKey && !e.metaKey && !e.altKey;
  }
  window.addEventListener('keydown', (e) => {
    if (e.repeat) return;
    const action = keys[e.code];
    if (action !== undefined) {
      if (plainKey(e)) e.preventDefault();
      held[action] = true;
      return;
    }
    if (e.code === 'KeyR' && plainKey(e)) newRide();
  });
  window.addEventListener('keyup', (e) => {
    const action = keys[e.code];
    if (action !== undefined) held[action] = false;
  });
  function releaseKeys(): void {
    held.gas = false;
    held.brake = false;
    held.back = false;
    held.forward = false;
  }
  // Sum the held keys per axis and keep the sign; opposite keys cancel.
  function controls(): Controls {
    const throttle = (held.gas ? 1 : 0) - (held.brake ? 1 : 0);
    const lean = (held.forward ? 1 : 0) - (held.back ? 1 : 0);
    return { throttle: Math.sign(throttle) as -1 | 0 | 1, lean: Math.sign(lean) as -1 | 0 | 1 };
  }

  const generator = new TrackGenerator(SEED, 'medium');
  generator.ensureAhead(SPAWN_X, TRACK_AHEAD);
  const renderer = new Renderer();
  let best = 0;
  let ride: Ride;
  let from: Pose;
  let to: Pose;
  let crashSteps = -1;
  let acc = 0;
  let last = 0;
  let steps = 0; // total physics steps; game time is steps times fixed dt
  let raf = 0;

  function newRide(): void {
    const world = new World({ league: LEAGUE, gravityLevel: GRAVITY_LEVEL, x: SPAWN_X, track: generator.points });
    ride = { world, distance: 0, best, message: '' };
    from = capturePose(world);
    to = from;
    crashSteps = -1;
    renderer.recenter();
  }

  // Grow track ahead of the bike; feed new points to physics.
  function extendTrack(): void {
    const t = ride.world.track;
    generator.ensureAhead(ride.world.frame.pos.x, TRACK_AHEAD);
    while (t.length < generator.points.length) {
      const p = generator.points[t.length];
      if (p === undefined) break;
      ride.world.addTrackPoint(p);
    }
  }

  function stepGame(ctl: Controls): void {
    ride.world.step(ctl);
    steps += 1;
    extendTrack();
    to = capturePose(ride.world);
    if (crashSteps < 0 && ride.world.crashCause !== null) {
      ride.message = 'Crashed';
      crashSteps = 0;
    } else if (crashSteps >= 0) {
      crashSteps += 1;
      if (crashSteps === CRASH_LINGER) newRide();
    }
  }

  function frame(now: number): void {
    raf = requestAnimationFrame(frame);
    if (last === 0) last = now;
    acc += (now - last) / 1000;
    last = now;
    const ctl = controls();
    let ran = 0;
    while (acc >= STEP_DT && ran < MAX_STEPS) {
      from = to;
      stepGame(ctl);
      acc -= STEP_DT;
      ran += 1;
    }
    if (acc >= STEP_DT) acc = 0; // a long pause slows the game and never skips it ahead
    ride.distance = Math.max(0, Math.floor(ride.world.front.pos.x));
    if (ride.distance > best) best = ride.distance;
    ride.best = best;
    const f = acc / STEP_DT;
    // Controls act on physics only until a crash, and the rider pose follows that same lean.
    const lean = ride.world.crashCause === null ? ctl.lean : 0;
    renderer.draw(ctx, ride, from, f, (steps + f) * STEP_DT, lean);
  }

  function startLoop(): void {
    if (raf === 0) {
      acc = 0;
      last = 0;
      raf = requestAnimationFrame(frame);
    }
  }
  function stopLoop(): void {
    if (raf !== 0) {
      cancelAnimationFrame(raf);
      raf = 0;
    }
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      releaseKeys();
      stopLoop();
    } else {
      startLoop();
    }
  });
  window.addEventListener('blur', releaseKeys);

  function resize(): void {
    const ratio = window.devicePixelRatio;
    canvas.width = Math.round(window.innerWidth * ratio);
    canvas.height = Math.round(window.innerHeight * ratio);
  }
  resize();
  window.addEventListener('resize', resize);

  newRide();
  startLoop();
}
