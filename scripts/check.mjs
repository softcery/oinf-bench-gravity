// Headless checks for physics and tracks. Node runs the TypeScript sources directly.

import { GRAVITY_LEVELS, LEAGUES, PHYSICAL_INPUTS } from '../src/physical-inputs.ts';
import { FIXED_STEP, PhysicsWorld, TrackLine } from '../src/physics.ts';
import {
  difficultyCurve,
  FEATURE_TABLE,
  generateFeatureTrack,
  generateTrack,
  RANGE_TOPS,
  TrackGenerator,
  valueNoise,
} from '../src/tracks.ts';

const lines = [];
let failures = 0;

function record(label, ok, detail = '') {
  lines.push(`${ok ? 'PASS' : 'FAIL'} ${label}${detail ? `: ${detail}` : ''}`);
  if (!ok) failures += 1;
}

function flatTrack(from = -20, to = 2000) {
  return new TrackLine([
    { x: from, y: 0 },
    { x: to, y: 0 },
  ]);
}

function speedKmh(world) {
  const bike = world.bike;
  return Math.hypot(bike.frontWheel.vx, bike.frontWheel.vy) * 3.6;
}

function wheelPenetration(track, wheel) {
  let nearest = Number.POSITIVE_INFINITY;
  for (const segment of track.nearSegments(wheel.x, wheel.radius + 0.1)) {
    const dx = segment.bx - segment.ax;
    const dy = segment.by - segment.ay;
    const lengthSquared = dx * dx + dy * dy;
    if (lengthSquared === 0) continue;
    const along = Math.max(0, Math.min(1, ((wheel.x - segment.ax) * dx + (wheel.y - segment.ay) * dy) / lengthSquared));
    const px = segment.ax + along * dx;
    const py = segment.ay + along * dy;
    nearest = Math.min(nearest, Math.hypot(wheel.x - px, wheel.y - py));
  }
  if (!Number.isFinite(nearest)) return 0;
  return Math.max(0, wheel.radius - nearest);
}

function perpendicularClearance(track, x, y, radius) {
  const slope = track.slopeAt(x);
  const normalDistance = (y - track.heightAt(x)) / Math.hypot(1, slope);
  return normalDistance - radius;
}

const flat = flatTrack();

{
  const world = new PhysicsWorld(flat, LEAGUES['175cc'], 1, { startX: 0 });
  for (let i = 0; i < 480 * 3; i += 1) world.step();
  const target = PHYSICAL_INPUTS.travel / 3;
  const front = world.bike.frontWheel.travel;
  const rear = world.bike.rearWheel.travel;
  const ok = Math.abs(front - target) <= target * 0.1 && Math.abs(rear - target) <= target * 0.1;
  record(
    'static sag within 10 percent',
    ok,
    `front ${front.toFixed(4)} m, rear ${rear.toFixed(4)} m, target ${target.toFixed(4)} m`,
  );
}

{
  const world = new PhysicsWorld(flat, LEAGUES['175cc'], 1, { startX: 0, dropHeight: 0.5 });
  let contacts = 0;
  let touching = false;
  for (let i = 0; i < 480 * 4; i += 1) {
    world.step();
    const now = world.bike.frontWheel.contact || world.bike.rearWheel.contact;
    if (now && !touching) contacts += 1;
    touching = now;
  }
  const restSpeed = Math.hypot(world.bike.frame.vx, world.bike.frame.vy);
  record(
    'drop from 0.5 m settles in one contact',
    contacts === 1 && restSpeed < 0.05,
    `contacts ${contacts}, rest speed ${restSpeed.toExponential(2)} m/s`,
  );
}

{
  const world = new PhysicsWorld(flat, LEAGUES['175cc'], 1, { startX: 0, speed: 5 });
  let time = 0;
  let speed = speedKmh(world) / 3.6;
  while (time < 20 && speed >= 0.05) {
    world.step();
    time += FIXED_STEP;
    speed = speedKmh(world) / 3.6;
  }
  record(
    'push at 5 m/s rolls for at least 3 s and stops',
    time >= 3 && speed < 0.05,
    `rolled ${time.toFixed(2)} s, final speed ${speed.toFixed(3)} m/s`,
  );
}

{
  let gasFailures = 0;
  let forwardFailures = 0;
  let overshoot = 0;
  let undershoot = 0;
  const crashPairs = [];
  for (const [id, league] of Object.entries(LEAGUES)) {
    for (const gravity of GRAVITY_LEVELS) {
      for (const [lean, isGas] of [
        [0, true],
        [1, false],
      ]) {
        const world = new PhysicsWorld(flat, league, gravity, { startX: 0, dropHeight: 0.25 });
        let peak = 0;
        let crashed = false;
        for (let i = 0; i < 480 * 6; i += 1) {
          world.step({ throttle: 1, lean });
          peak = Math.max(peak, speedKmh(world));
          if (world.crashCause !== null) {
            crashed = true;
            break;
          }
        }
        const final = speedKmh(world);
        const high = peak / league.topSpeedKmh - 1;
        const low = final / league.topSpeedKmh - 1;
        overshoot = Math.max(overshoot, high);
        undershoot = Math.max(undershoot, -low);
        const ok = !crashed && high <= 0.05 && low >= -0.05;
        if (!ok) {
          crashPairs.push(
            `${id}@${gravity}G lean ${lean}: peak ${peak.toFixed(2)}, final ${final.toFixed(2)}, crash ${crashed}`,
          );
          if (isGas) gasFailures += 1;
          else forwardFailures += 1;
        }
      }
    }
  }
  record(
    'gas alone passes all 20 league and gravity pairs',
    gasFailures === 0,
    `max overshoot ${(overshoot * 100).toFixed(2)} percent, max undershoot ${(undershoot * 100).toFixed(2)} percent${crashPairs.length ? `, ${crashPairs.join('; ')}` : ''}`,
  );
  record('gas with lean forward passes all 20 pairs', forwardFailures === 0);
}

{
  let failures = 0;
  let maxCrashTime = 0;
  for (const [id, league] of Object.entries(LEAGUES)) {
    for (const gravity of GRAVITY_LEVELS) {
      const world = new PhysicsWorld(flat, league, gravity, { startX: 0, dropHeight: 0.25 });
      let crashTime = null;
      let maxLift = 0;
      for (let i = 0; i < 480 * 8; i += 1) {
        world.step({ throttle: 1, lean: -1 });
        maxLift = Math.max(
          maxLift,
          perpendicularClearance(flat, world.bike.frontWheel.x, world.bike.frontWheel.y, world.bike.frontWheel.radius),
        );
        if (world.crashCause === 'head') {
          crashTime = (i + 1) * FIXED_STEP;
          break;
        }
      }
      if (crashTime === null || maxLift <= 0.01) {
        failures += 1;
        lines.push(
          `note gas with lean back failed ${id}@${gravity}G: crash ${crashTime}, lift ${maxLift.toFixed(3)} m`,
        );
      } else {
        maxCrashTime = Math.max(maxCrashTime, crashTime);
      }
    }
  }
  record(
    'gas with lean back flips all 20 pairs into a head crash',
    failures === 0,
    `max crash time ${maxCrashTime.toFixed(2)} s`,
  );
}

{
  const air = flatTrack(-100, 500);
  const league = LEAGUES['175cc'];
  const world = new PhysicsWorld(air, league, 1, { startX: 0, dropHeight: 1000 });
  let peak = 0;
  for (let i = 0; i < 480 * 3; i += 1) {
    world.step({ throttle: 0, lean: -1 });
    peak = Math.max(peak, world.bike.frame.angularVelocity);
  }
  const final = world.bike.frame.angularVelocity;
  const ok = peak <= league.leanSpinLimit * 1.0001 && final >= league.leanSpinLimit * 0.95;
  record(
    'air lean back stops at the league spin limit',
    ok,
    `final ${final.toFixed(4)} rad/s, peak ${peak.toFixed(4)} rad/s, limit ${league.leanSpinLimit} rad/s`,
  );
}

{
  const air = flatTrack(-100, 500);
  const league = LEAGUES['175cc'];
  const gas = new PhysicsWorld(air, league, 1, { startX: 0, dropHeight: 1000 });
  for (let i = 0; i < 480 * 0.4; i += 1) gas.step({ throttle: 1, lean: 0 });
  const gasAngle = gas.bike.frame.angle;
  const rolling = new PhysicsWorld(air, league, 1, { startX: 0, dropHeight: 1000, speed: 5 });
  for (let i = 0; i < 480 * 0.4; i += 1) rolling.step({ throttle: -1, lean: 0 });
  const rollingAngle = rolling.bike.frame.angle;
  const switched = new PhysicsWorld(air, league, 1, { startX: 0, dropHeight: 1000 });
  for (let i = 0; i < 480 * 0.4; i += 1) switched.step({ throttle: 1, lean: 0 });
  const omegaBefore = switched.bike.frame.angularVelocity;
  for (let i = 0; i < 480 * 0.4; i += 1) switched.step({ throttle: -1, lean: 0 });
  const omegaAfter = switched.bike.frame.angularVelocity;
  record('gas in air lifts the nose', gasAngle > 0.05, `angle ${gasAngle.toFixed(3)} rad`);
  record('brake in air on a rolling bike drops the nose', rollingAngle < -0.05, `angle ${rollingAngle.toFixed(3)} rad`);
  record(
    'brake after gas stops the nose lift',
    omegaAfter < omegaBefore * 0.25,
    `omega ${omegaBefore.toFixed(3)} to ${omegaAfter.toFixed(3)} rad/s`,
  );
}

{
  const world = new PhysicsWorld(flat, LEAGUES['175cc'], 1, { startX: 0 });
  for (let i = 0; i < 480 * 4; i += 1) world.step({ throttle: 1, lean: 0 });
  const startSpeed = speedKmh(world);
  let time = 0;
  while (time < 5 && speedKmh(world) >= 0.18) {
    world.step({ throttle: -1, lean: 0 });
    time += FIXED_STEP;
  }
  record(
    'brake stops the bike from top speed',
    startSpeed > 25 && time < 5 && speedKmh(world) < 0.18,
    `from ${startSpeed.toFixed(2)} km/h in ${time.toFixed(2)} s`,
  );
}

{
  const sloped = new TrackLine([
    { x: 0, y: 0 },
    { x: 30, y: 15 },
  ]);
  const world = new PhysicsWorld(sloped, LEAGUES['175cc'], 1, { startX: 5 });
  const radius = world.bike.frontWheel.radius;
  const frontClear = perpendicularClearance(sloped, world.bike.frontWheel.x, world.bike.frontWheel.y, radius);
  const rearClear = perpendicularClearance(sloped, world.bike.rearWheel.x, world.bike.rearWheel.y, radius);
  const frameAbove = world.bike.frame.y > sloped.heightAt(world.bike.frame.x);
  let crashed = false;
  for (let i = 0; i < 480; i += 1) {
    world.step();
    if (world.crashCause !== null) crashed = true;
  }
  record(
    'sloped start uses local line height and both wheel contacts',
    Math.abs(frontClear) < 1e-4 && Math.abs(rearClear) < 1e-4 && frameAbove && !crashed,
    `front clearance ${frontClear.toExponential(2)}, rear ${rearClear.toExponential(2)}`,
  );
}

{
  const startLine = new TrackLine([
    { x: 0, y: 0 },
    { x: 2000, y: 0 },
  ]);
  const world = new PhysicsWorld(startLine, LEAGUES['175cc'], 1);
  const startX = startLine.points[0]?.x ?? 0;
  const distance = Math.max(0, Math.floor(world.bike.frontWheel.x - startX));
  record(
    'front wheel starts at the start point with zero distance',
    distance === 0,
    `front x ${world.bike.frontWheel.x.toFixed(3)} m, start ${startX} m`,
  );
}

{
  const spike = new TrackLine([
    { x: -5, y: 0 },
    { x: -0.75, y: 0 },
    { x: -0.65, y: 0.5 },
    { x: -0.55, y: 0 },
    { x: 5, y: 0 },
  ]);
  const world = new PhysicsWorld(spike, LEAGUES['175cc'], 1, { startX: 0, dropHeight: 0.3 });
  let moved = false;
  const startAngle = world.bike.frame.angle;
  for (let i = 0; i < 480 * 2; i += 1) {
    world.step();
    if (Math.abs(world.bike.frame.angle - startAngle) > 0.001) moved = true;
  }
  record(
    'engine frame point contact does not end the ride',
    world.crashCause === null && moved,
    `crash ${world.crashCause}, angle ${world.bike.frame.angle.toFixed(3)} rad`,
  );
}

{
  const world = new PhysicsWorld(flat, LEAGUES['175cc'], 1, { startX: 0 });
  for (let i = 0; i < 480 * 4 && world.crashCause === null; i += 1) world.step({ throttle: 1, lean: -1 });
  const crashed = world.crashCause === 'head';
  for (let i = 0; i < 480 * 0.3; i += 1) world.step({ throttle: 1, lean: 1 });
  record(
    'head contact ends the ride and ignores controls after crash',
    crashed && world.crashCause === 'head' && world.throttleRamp === 0,
    `crash ${world.crashCause}, throttle ramp ${world.throttleRamp.toFixed(2)}`,
  );
}

{
  let worstPenetration = 0;
  let samples = 0;
  let seedState = 12345;
  const next = () => {
    seedState = (Math.imul(seedState, 1664525) + 1013904223) >>> 0;
    return seedState / 0x100000000;
  };
  for (const difficulty of [0, 50, 100]) {
    const points = generateTrack(3, difficulty, 200);
    const track = new TrackLine(points);
    const world = new PhysicsWorld(track, LEAGUES['175cc'], 1, { startX: 40 });
    for (let i = 0; i < 480 * 4; i += 1) {
      const roll = next();
      const controls = { throttle: roll < 0.55 ? 1 : roll > 0.9 ? -1 : 0, lean: roll > 0.7 ? -1 : roll > 0.4 ? 1 : 0 };
      world.step(controls);
      for (const wheel of [world.bike.frontWheel, world.bike.rearWheel]) {
        worstPenetration = Math.max(worstPenetration, wheelPenetration(track, wheel));
      }
      const firstPoint = track.points[0];
      const lastPoint = track.points[track.points.length - 1];
      if (firstPoint && lastPoint && world.bike.frame.x >= firstPoint.x && world.bike.frame.x <= lastPoint.x) {
        const frameClearance = world.bike.frame.y - track.heightAt(world.bike.frame.x);
        if (frameClearance < 0) worstPenetration = Math.max(worstPenetration, -frameClearance);
      }
      samples += 1;
    }
  }
  record(
    'bodies do not end a step inside the solid side',
    worstPenetration < 1e-5,
    `${samples} steps, worst penetration ${worstPenetration.toExponential(2)} m`,
  );
}

{
  const a = generateTrack(7, 100, 140);
  const b = generateTrack(7, 100, 140);
  const same = JSON.stringify(a) === JSON.stringify(b);
  let strict = true;
  let millimetres = true;
  for (const difficulty of [0, 50, 100]) {
    for (let seed = 1; seed <= 60; seed += 1) {
      const points = generateTrack(seed, difficulty, 140);
      for (let i = 1; i < points.length; i += 1) {
        const prev = points[i - 1];
        const point = points[i];
        if (!prev || !point || point.x <= prev.x) strict = false;
        if (Math.abs(point.x * 1000 - Math.round(point.x * 1000)) > 1e-6) millimetres = false;
        if (Math.abs(point.y * 1000 - Math.round(point.y * 1000)) > 1e-6) millimetres = false;
      }
    }
  }
  record('one seed and setting give equal track points', same);
  record('track x strictly increases in whole millimetres', strict && millimetres);
  const frozen = Object.isFrozen(generateTrack(1, 100, 50)[0]);
  const generator = new TrackGenerator(1, 100);
  generator.extendTo(50);
  const genFrozen = Object.isFrozen(generator.points[0]);
  let lineFrozen = false;
  try {
    const line = new TrackLine(generateTrack(1, 100, 50));
    const point = line.points[0];
    if (point) {
      point.x = 99;
      lineFrozen = false;
    }
  } catch {
    lineFrozen = true;
  }
  record('track points are read-only at the layer boundary', frozen && genFrozen && lineFrozen);
}

{
  const curves = [0, 25, 50, 75, 100].map((value) => difficultyCurve(value));
  let ordered = true;
  for (let i = 1; i < curves.length; i += 1) {
    if (curves[i].start <= curves[i - 1].start) ordered = false;
    if (curves[i].top <= curves[i - 1].top) ordered = false;
    if (curves[i].distance >= curves[i - 1].distance) ordered = false;
  }
  record('difficulty slider curve rises and shortens continuously', ordered);
  function stats(difficulty) {
    let sum = 0;
    let count = 0;
    let max = 0;
    let relief = 0;
    for (let seed = 1; seed <= 200; seed += 1) {
      const generator = new TrackGenerator(seed, difficulty);
      generator.extendTo(120);
      const points = generator.points;
      let prev = points.find((point) => point.x >= 0);
      let low = Number.POSITIVE_INFINITY;
      let high = Number.NEGATIVE_INFINITY;
      for (let i = 0; i < points.length; i += 1) {
        const point = points[i];
        if (!point) continue;
        if (point.x < 0) continue;
        if (point.x > 120) break;
        low = Math.min(low, point.y);
        high = Math.max(high, point.y);
        if (!prev) {
          prev = point;
          continue;
        }
        if (point.x <= prev.x) continue;
        const slope = Math.abs((point.y - prev.y) / (point.x - prev.x));
        sum += slope;
        count += 1;
        max = Math.max(max, slope);
        prev = point;
      }
      relief += high - low;
    }
    return { avg: sum / count, max, relief: relief / 200 };
  }
  const gentle = stats(0);
  const middle = stats(50);
  const rough = stats(100);
  record(
    'difficulty slider gives larger average slope, maximum slope and relief',
    middle.avg > gentle.avg &&
      rough.avg > middle.avg &&
      rough.avg > gentle.avg &&
      rough.max > gentle.max &&
      rough.relief > gentle.relief,
    `average ${rough.avg.toFixed(3)} vs ${gentle.avg.toFixed(3)}, maximum ${rough.max.toFixed(3)} vs ${gentle.max.toFixed(3)}, relief ${rough.relief.toFixed(2)} vs ${gentle.relief.toFixed(2)}`,
  );
  const seed = 17;
  const noiseFirst = valueNoise(0.37, seed, 101);
  const noiseSecond = valueNoise(0.37, seed, 101);
  const noiseStable = noiseFirst === noiseSecond && noiseFirst !== valueNoise(0.37, seed, 102);
  const gentleTrack = generateTrack(seed, 0, 120);
  const roughTrack = generateTrack(seed, 100, 120);
  record(
    'noise is deterministic and the slider changes the track line',
    noiseStable && JSON.stringify(gentleTrack) !== JSON.stringify(roughTrack),
  );
}

{
  const tops = Object.values(RANGE_TOPS);
  record(
    'range tops are finite positive numbers',
    tops.every((value) => Number.isFinite(value) && value > 0),
  );
  const spikePoints = generateFeatureTrack('spikeRow', 100, 1);
  let apices = 0;
  let spikeShapeOk = true;
  let flatGaps = 0;
  for (let i = 1; i < spikePoints.length - 1; i += 1) {
    const prev = spikePoints[i - 1];
    const point = spikePoints[i];
    const next = spikePoints[i + 1];
    if (!prev || !point || !next) continue;
    if (point.y > 0 && point.y > prev.y && point.y > next.y) {
      apices += 1;
      if (prev.y !== 0 || next.y !== 0) spikeShapeOk = false;
    }
    if (prev.y === 0 && point.y === 0 && point.x > prev.x) flatGaps += 1;
  }
  record(
    'spike row has a base point before each apex and flat gaps',
    apices >= 2 && spikeShapeOk && flatGaps >= 2,
    `apices ${apices}, flat gaps ${flatGaps}`,
  );
}

{
  const kinds = FEATURE_TABLE.map((spec) => spec.kind);
  const drive = (points, league, gravity) => {
    const end = points[points.length - 1];
    const track = new TrackLine(points);
    const controls = [
      { throttle: 1, lean: 0 },
      { throttle: 1, lean: 1 },
    ];
    for (const control of controls) {
      const world = new PhysicsWorld(track, league, gravity, { startX: 10 });
      for (let i = 0; i < 480 * 8; i += 1) {
        world.step(control);
        if (world.crashCause !== null) break;
        if (end && world.bike.frontWheel.x > end.x + 0.5) return true;
      }
    }
    return false;
  };
  let weakFailures = 0;
  for (const kind of kinds) {
    const points = generateFeatureTrack(kind, 100, 1);
    for (const gravity of [0.5, 1.5]) {
      if (!drive(points, LEAGUES['100cc'], gravity)) weakFailures += 1;
    }
  }
  record('each feature kind is passable alone on 100cc at 0.5G and 1.5G', weakFailures === 0, `kinds ${kinds.length}`);

  let pairFailures = 0;
  let pairChecks = 0;
  for (const league of Object.values(LEAGUES)) {
    for (const gravity of GRAVITY_LEVELS) {
      for (const kind of kinds) {
        pairChecks += 1;
        if (!drive(generateFeatureTrack(kind, 100, 1), league, gravity)) pairFailures += 1;
      }
    }
  }
  record('each feature kind is passable alone for all 20 pairs', pairFailures === 0, `${pairChecks} checks`);
}

for (const line of lines) process.stdout.write(`${line}\n`);
process.stdout.write(`${failures} failures\n`);
process.exit(failures > 0 ? 1 : 0);
