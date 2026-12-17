// Headless acceptance checks for task render-01. Runs the shell rules and the render contract in Node, no DOM.
// Usage: node scripts/check-render-01.mjs
import { STEP_DT } from '../src/physics.ts';
import { dampAxis } from '../src/render.ts';
import {
  advanceSession,
  CRASH_MESSAGE,
  controlsOf,
  createSession,
  DEFAULT_SETTINGS,
  MAX_STEPS_PER_FRAME,
  restartSession,
  TRACK_AHEAD_M,
  TRACK_SEED,
  viewOf,
} from '../src/shell.ts';

const results = [];

function record(name, ok, detail) {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name} — ${detail}`);
}

const SETTINGS = { seed: TRACK_SEED, ...DEFAULT_SETTINGS };
const FRAME = 1 / 60;

// ---- Camera: the critically damped spring tracks a moving target without overshoot ----
{
  let x = 0;
  let v = 0;
  let target = 0;
  const dt = 1 / 60;
  let maxOvershoot = 0;
  for (let i = 0; i < 240; i++) {
    target += 5 * dt;
    [x, v] = dampAxis(x, v, target, dt);
    maxOvershoot = Math.max(maxOvershoot, x - target);
  }
  const lag = target - x;
  // Discrete damping tracks a moving target with a lag near twice v/omega; the bound allows it.
  const ok = v > 4.5 && lag > 0 && lag < 2 && maxOvershoot <= 1e-9;
  record(
    'the camera spring tracks motion with a small steady lag',
    ok,
    `lag ${lag.toFixed(2)} m at 5 m/s, speed ${v.toFixed(2)}, overshoot ${maxOvershoot}`,
  );
}

// ---- Keys: each key maps to its axis, opposite keys cancel ----
{
  const fails = [];
  const cases = [
    [['ArrowUp'], { throttle: 1, lean: 0 }],
    [['KeyW'], { throttle: 1, lean: 0 }],
    [['ArrowDown'], { throttle: -1, lean: 0 }],
    [['KeyS'], { throttle: -1, lean: 0 }],
    [['ArrowLeft'], { throttle: 0, lean: -1 }],
    [['KeyA'], { throttle: 0, lean: -1 }],
    [['ArrowRight'], { throttle: 0, lean: 1 }],
    [['KeyD'], { throttle: 0, lean: 1 }],
    [['ArrowUp', 'ArrowDown'], { throttle: 0, lean: 0 }],
    [['KeyW', 'KeyS'], { throttle: 0, lean: 0 }],
    [['ArrowLeft', 'ArrowRight'], { throttle: 0, lean: 0 }],
    [['KeyA', 'KeyD'], { throttle: 0, lean: 0 }],
    [[], { throttle: 0, lean: 0 }],
  ];
  for (const [keys, want] of cases) {
    const got = controlsOf(new Set(keys));
    if (got.throttle !== want.throttle || got.lean !== want.lean) {
      fails.push(`${keys.join('+') || 'none'}: got ${got.throttle},${got.lean} want ${want.throttle},${want.lean}`);
    }
  }
  record(
    'keys map to the two axes and opposite keys cancel',
    fails.length === 0,
    fails.join('; ') || `${cases.length} key cases`,
  );
}

// ---- Determinism: one control sequence gives one ride ----
{
  const a = createSession(SETTINGS);
  const b = createSession(SETTINGS);
  const controls = { throttle: 1, lean: 0 };
  for (let i = 0; i < 180; i++) {
    advanceSession(a, FRAME, controls);
    advanceSession(b, FRAME, controls);
  }
  const fa = a.world.bike.frame;
  const fb = b.world.bike.frame;
  const same =
    fa.pos.x === fb.pos.x &&
    fa.pos.y === fb.pos.y &&
    fa.angle === fb.angle &&
    a.world.bike.front.pos.x === b.world.bike.front.pos.x &&
    a.world.bike.rear.pos.y === b.world.bike.rear.pos.y &&
    a.distance === b.distance;
  record('one control sequence gives the same ride', same, `two rides match after 3 s, distance ${a.distance} m`);
}

// ---- Interpolation pair spans the last step, not the whole frame ----
{
  const s = createSession(SETTINGS);
  for (let i = 0; i < 120; i++) advanceSession(s, FRAME, { throttle: 1, lean: 0 });
  const v = Math.abs(s.world.bike.frame.vel.x);
  const gap = Math.abs(s.world.bike.frame.pos.x - s.prevBike.frame.pos.x);
  const oneStep = v * STEP_DT;
  // One substep move sits between STEP_DT/8 and STEP_DT of travel.
  const ok = v > 1 && gap > 0.08 * oneStep && gap < 1.25 * oneStep;
  record(
    'the interpolation pair spans one step',
    ok,
    `gap ${gap.toFixed(4)} m against one step ${oneStep.toFixed(4)} m`,
  );
}

// ---- Distance rule: whole metres of the front wheel past the start ----
{
  const s = createSession(SETTINGS);
  for (let i = 0; i < 120; i++) advanceSession(s, FRAME, { throttle: 1, lean: 0 });
  const want = Math.max(0, Math.floor(s.world.bike.front.pos.x));
  const view = viewOf(s);
  const ok = s.distance === want && view.distance === want && want > 3 && s.bestDistance === want;
  record(
    'the distance counts whole metres of the front wheel',
    ok,
    `front x ${s.world.bike.front.pos.x.toFixed(2)} m, distance ${s.distance} m`,
  );
}

// ---- Frame drop: capped steps per frame, the rest of the accumulator drops ----
{
  const s = createSession(SETTINGS);
  advanceSession(s, 5, { throttle: 0, lean: 0 });
  const cap = MAX_STEPS_PER_FRAME * STEP_DT;
  const ok = s.world.time <= cap + 1e-9 && s.acc < STEP_DT;
  record(
    'one frame runs capped steps and drops the rest',
    ok,
    `5 s pause advanced ${s.world.time.toFixed(4)} s, cap ${cap.toFixed(4)} s`,
  );
}

// ---- Crash and restart: Crashed message, one second on, new ride, best kept, same track ----
{
  const fails = [];
  const s = createSession(SETTINGS);
  // Ride flat out on gas until the track ends the ride, as a plain rider does.
  let crashFrames = 0;
  while (!s.world.crashed && crashFrames < 45 * 60) {
    advanceSession(s, FRAME, { throttle: 1, lean: 0 });
    crashFrames++;
  }
  const bestBefore = s.bestDistance;
  const distBefore = s.distance;
  if (!(bestBefore > 5 && distBefore === bestBefore)) fails.push(`no ride built: best ${bestBefore}`);
  // Track sample before the restart, to prove the new ride starts on the same track.
  const trackSample = s.world.track
    .slice(0, 200)
    .map((p) => `${p.x},${p.y}`)
    .join(';');
  if (!s.world.crashed) fails.push('no crash within 45 s of gas');
  else if (s.message !== CRASH_MESSAGE) fails.push(`message is "${s.message}"`);
  else {
    // The physics runs on for one second while the message shows, and the distance freezes.
    let postCrashT = 0;
    let guard = 0;
    while (s.message === CRASH_MESSAGE && guard < 600) {
      const tBefore = s.world.time;
      advanceSession(s, FRAME, { throttle: 0, lean: 0 });
      if (s.message === CRASH_MESSAGE) {
        postCrashT += s.world.time - tBefore;
        if (s.distance !== distBefore) fails.push(`distance moved during the wreck: ${s.distance} vs ${distBefore}`);
      }
      guard++;
    }
    // The restart call itself does not count, so the accumulated time sits one capped frame below one second.
    const capStep = MAX_STEPS_PER_FRAME * STEP_DT;
    if (postCrashT > 1 + 1e-9) fails.push(`restart came late at ${postCrashT.toFixed(3)} s`);
    if (postCrashT < 1 - capStep - 1e-9) fails.push(`restart came early at ${postCrashT.toFixed(3)} s`);
    if (s.message !== '') fails.push('no new ride after the crash');
    else if (s.world.crashed) fails.push('new ride still crashed');
    else if (s.distance !== 0) fails.push(`new ride kept distance ${s.distance}`);
    else if (s.bestDistance !== bestBefore) fails.push(`best changed: ${s.bestDistance} vs ${bestBefore}`);
    else {
      const nowSample = s.world.track
        .slice(0, 200)
        .map((p) => `${p.x},${p.y}`)
        .join(';');
      const sameLen = Math.min(trackSample.length, nowSample.length);
      if (sameLen < 80 || nowSample.slice(0, sameLen) !== trackSample.slice(0, sameLen))
        fails.push('new track differs');
    }
  }
  record(
    'a crash gives Crashed and a new ride with the best kept',
    fails.length === 0,
    fails.join('; ') || `crashed at ${(crashFrames / 60).toFixed(1)} s, best ${bestBefore} m kept, track identical`,
  );
}

// ---- R starts a new ride at each moment ----
{
  const s = createSession(SETTINGS);
  for (let i = 0; i < 120; i++) advanceSession(s, FRAME, { throttle: 1, lean: 0 });
  const best = s.bestDistance;
  restartSession(s);
  const fresh = s.world.bike;
  const ok =
    s.distance === 0 && s.bestDistance === best && !s.world.crashed && s.message === '' && fresh.frame.pos.x === 0;
  record(
    'R starts a new ride and keeps the best distance',
    ok,
    `best ${best} m kept, distance reset, bike back at spawn`,
  );
}

// ---- The shell extends the track ahead of the bike ----
{
  let err = null;
  const s = createSession(SETTINGS);
  try {
    for (let i = 0; i < 60 * 20; i++) advanceSession(s, FRAME, { throttle: 1, lean: 0 });
  } catch (e) {
    err = e;
  }
  const last = s.world.track[s.world.track.length - 1];
  const ahead = last ? last.x - s.world.bike.frame.pos.x : -1;
  const ok = err === null && ahead >= TRACK_AHEAD_M - 5;
  record(
    'the track grows ahead of the bike on a long ride',
    ok,
    err ? String(err) : `line ends ${ahead.toFixed(1)} m ahead after 20 s`,
  );
}

const failed = results.filter((r) => !r.ok);
console.log(`${results.length - failed.length}/${results.length} checks pass`);
process.exit(failed.length ? 1 : 0);
