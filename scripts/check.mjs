// Headless checks for physics and tracks. Node runs the TypeScript sources directly.

import { readFileSync } from 'node:fs';
import { GRAVITY_LEVELS, LEAGUES, PHYSICAL_INPUTS } from '../src/physical-inputs.ts';
import { FIXED_STEP, PhysicsWorld, TrackLine } from '../src/physics.ts';
import { difficultyCurve, generateTrack, TrackGenerator } from '../src/tracks.ts';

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
  for (const difficulty of [0, 0.5, 1]) {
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

function quantile(sorted, p) {
  if (sorted.length === 0) return 0;
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] ?? 0;
}

function summarize(slopes, dxs, heights, density) {
  const sortedSlopes = [...slopes].sort((a, b) => a - b);
  const sortedDx = [...dxs].sort((a, b) => a - b);
  const avgHeight = heights.reduce((a, b) => a + b, 0) / Math.max(1, heights.length);
  const avgDensity = density.reduce((a, b) => a + b, 0) / Math.max(1, density.length);
  return {
    median: quantile(sortedSlopes, 0.5),
    p90: quantile(sortedSlopes, 0.9),
    p95: quantile(sortedSlopes, 0.95),
    max: sortedSlopes[sortedSlopes.length - 1] ?? 0,
    dxMedian: quantile(sortedDx, 0.5),
    height: avgHeight,
    density: avgDensity,
  };
}

function generatedStats(setting, seeds = 30, toX = 160) {
  const slopes = [];
  const dxs = [];
  const heights = [];
  const density = [];
  for (let seed = 1; seed <= seeds; seed += 1) {
    const generator = new TrackGenerator(seed, setting);
    generator.extendTo(toX);
    const points = generator.points;
    let minY = Number.POSITIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;
    let count = 0;
    for (let i = 1; i < points.length; i += 1) {
      const prev = points[i - 1];
      const point = points[i];
      if (!prev || !point || point.x <= 16) continue;
      const dx = point.x - prev.x;
      const dy = point.y - prev.y;
      dxs.push(dx);
      slopes.push(Math.abs(dy / dx));
      minY = Math.min(minY, point.y);
      maxY = Math.max(maxY, point.y);
      count += 1;
    }
    heights.push(maxY - minY);
    density.push((count / (toX - 16)) * 100);
  }
  return summarize(slopes, dxs, heights, density);
}

function referenceStats(levels) {
  const slopes = [];
  const dxs = [];
  const heights = [];
  const density = [];
  for (const level of levels) {
    const points = level.points;
    let minY = Number.POSITIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;
    for (let i = 1; i < points.length; i += 1) {
      const prev = points[i - 1];
      const point = points[i];
      if (!prev || !point) continue;
      const dx = point[0] - prev[0];
      const dy = point[1] - prev[1];
      dxs.push(dx * 0.04);
      slopes.push(Math.abs(dy / dx));
      minY = Math.min(minY, point[1]);
      maxY = Math.max(maxY, point[1]);
    }
    const length = (points[points.length - 1][0] - points[0][0]) * 0.04;
    heights.push((maxY - minY) * 0.04);
    density.push(((points.length - 1) / length) * 100);
  }
  return summarize(slopes, dxs, heights, density);
}

const reference = JSON.parse(readFileSync(new URL('../docs/ref/gravity-defied/levels.json', import.meta.url), 'utf8'));
const referenceTiers = [
  ['easy', 0],
  ['medium', 0.5],
  ['pro', 1],
];

{
  const a = generateTrack(7, 0.5, 140);
  const b = generateTrack(7, 0.5, 140);
  const same = JSON.stringify(a) === JSON.stringify(b);
  const chunked = new TrackGenerator(7, 0.5);
  for (let x = 20; x <= 140; x += 13) chunked.extendTo(x);
  chunked.extendTo(140);
  const direct = new TrackGenerator(7, 0.5);
  direct.extendTo(140);
  const chunkSame = JSON.stringify(chunked.points) === JSON.stringify(direct.points);
  let strict = true;
  let millimetres = true;
  for (const difficulty of [0, 0.5, 1]) {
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
  record('extending in chunks gives the same track points', chunkSame);
  record('track x strictly increases in whole millimetres', strict && millimetres);
  const frozen = Object.isFrozen(generateTrack(1, 1, 50)[0]);
  const generator = new TrackGenerator(1, 1);
  generator.extendTo(50);
  const genFrozen = Object.isFrozen(generator.points[0]);
  let lineFrozen = false;
  try {
    const line = new TrackLine(generateTrack(1, 1, 50));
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
  const low = difficultyCurve(0);
  const middle = difficultyCurve(0.5);
  const high = difficultyCurve(1);
  const near = difficultyCurve(0.5001);
  const ordered =
    low.top < middle.top &&
    middle.top < high.top &&
    low.start < middle.start &&
    middle.start < high.start &&
    low.distance > middle.distance &&
    middle.distance > high.distance;
  const continuous =
    Math.abs(near.start - middle.start) < 1e-4 &&
    Math.abs(near.top - middle.top) < 1e-4 &&
    Math.abs(near.distance - middle.distance) < 0.1;
  const generator = new TrackGenerator(1, 0.5);
  const topX = difficultyCurve(0.5).distance;
  const rises =
    generator.difficultyAt(0) < generator.difficultyAt(400) &&
    generator.difficultyAt(400) <= generator.difficultyAt(topX) &&
    Math.abs(generator.difficultyAt(2000) - generator.difficultyAt(topX)) < 1e-9;
  record('the difficulty slider curve is ordered and continuous', ordered && continuous);
  record('difficulty rises with distance and then holds the top level', rises);
}

{
  const slopeOk = [];
  const detail = [];
  for (const [tier, setting] of referenceTiers) {
    const ref = referenceStats(reference[tier]);
    const gen = generatedStats(setting);
    const ratio = (a, b) => a / b;
    const ok =
      ratio(gen.median, ref.median) > 0.5 &&
      ratio(gen.median, ref.median) < 1.6 &&
      ratio(gen.p90, ref.p90) > 0.5 &&
      ratio(gen.p90, ref.p90) < 1.7 &&
      ratio(gen.height, ref.height) > 0.6 &&
      ratio(gen.height, ref.height) < 1.5 &&
      ratio(gen.dxMedian, ref.dxMedian) > 0.5 &&
      ratio(gen.dxMedian, ref.dxMedian) < 1.6 &&
      ratio(gen.density, ref.density) > 0.6 &&
      ratio(gen.density, ref.density) < 1.5;
    slopeOk.push(ok);
    detail.push(
      `${tier} median ${gen.median.toFixed(2)}/${ref.median.toFixed(2)} p90 ${gen.p90.toFixed(2)}/${ref.p90.toFixed(2)} height ${gen.height.toFixed(1)}/${ref.height.toFixed(1)}`,
    );
  }
  record('noise tracks match Gravity Defied slope and scale statistics', slopeOk.every(Boolean), detail.join('; '));
}

{
  const easy = generatedStats(0);
  const medium = generatedStats(0.5);
  const hard = generatedStats(1);
  const grows =
    easy.median < medium.median &&
    medium.median < hard.median &&
    easy.p95 < medium.p95 &&
    medium.p95 < hard.p95 &&
    easy.height < medium.height &&
    medium.height < hard.height;
  record(
    'harder slider settings give steeper and taller terrain',
    grows,
    `median ${easy.median.toFixed(2)}, ${medium.median.toFixed(2)}, ${hard.median.toFixed(2)}; p95 ${easy.p95.toFixed(2)}, ${medium.p95.toFixed(2)}, ${hard.p95.toFixed(2)}`,
  );
  const points = generateTrack(1, 1, 200);
  let turns = 0;
  let steep = 0;
  let flat = 0;
  let segments = 0;
  const slopes = [];
  const lengths = [];
  for (let i = 1; i < points.length; i += 1) {
    const a = points[i - 1];
    const b = points[i];
    if (!a || !b || b.x <= 16) continue;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const slope = dy / dx;
    slopes.push(slope);
    lengths.push(dx);
    segments += 1;
    if (Math.abs(slope) > 5) steep += 1;
    if (Math.abs(slope) < 0.05) flat += 1;
  }
  for (let i = 1; i < slopes.length; i += 1) {
    const previous = slopes[i - 1] ?? 0;
    const current = slopes[i] ?? 0;
    if (previous * current < 0) turns += 1;
  }
  const meanLength = lengths.reduce((a, b) => a + b, 0) / Math.max(1, lengths.length);
  const variance = lengths.reduce((a, b) => a + (b - meanLength) ** 2, 0) / Math.max(1, lengths.length);
  const uneven = Math.sqrt(variance) / Math.max(1e-9, meanLength);
  record(
    'tracks are angular with uneven segments, flats and steep faces',
    steep > 0 && flat > segments * 0.01 && turns > segments * 0.2 && uneven > 0.5,
    `segments ${segments}, steep ${steep}, flat ${flat}, turns ${turns}, uneven ${uneven.toFixed(2)}`,
  );
  const runIn = points.filter((point) => point.x <= 16);
  const runInFlat = runIn.length === 3 && runIn.every((point) => point.y === 0) && runIn[1]?.x === 0;
  record('the track starts with a flat run-in from -16 m to 16 m', runInFlat);
}

for (const line of lines) process.stdout.write(`${line}\n`);
process.stdout.write(`${failures} failures\n`);
process.exit(failures > 0 ? 1 : 0);
