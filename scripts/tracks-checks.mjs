// Headless acceptance checks of the tracks tasks. Node runs the sources by type
// stripping, so this checks the track generator with no build and no browser.
// Usage: node scripts/tracks-checks.mjs
import { appendTrackPoint, World } from '../src/physics.ts';
import { FRAME_POINTS, LEAGUES } from '../src/physics-inputs.ts';
import { buildFeature, createTrackGenerator, FEATURE_KINDS, largestFeature, rangeTops } from '../src/tracks.ts';

const SETTINGS = ['easy', 'medium', 'hard'];
const SEEDS = [7, 13, 29, 31, 37, 41, 53, 67];
let failures = 0;

function report(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail === '' ? '' : `  (${detail})`}`);
  if (!ok) failures += 1;
}

function grow(seed, setting, targetX) {
  const line = [];
  createTrackGenerator(seed, setting).extend(line, targetX);
  return line;
}

// The range tops are positive and finite, and the climb slope stays under the traction cap.
{
  const tops = rangeTops();
  const all = Object.values(tops);
  report(
    'range tops are positive and finite',
    all.every((v) => Number.isFinite(v) && v > 0),
    JSON.stringify(tops),
  );
  report('climb slope under the traction cap', tops.climbSlope < 0.5, `climbSlope ${tops.climbSlope.toFixed(3)}`);
}

// Two tracks from one seed and one difficulty setting give the same points, and the
// incremental growth gives the same prefix as one call.
for (const setting of SETTINGS) {
  const a = grow(42, setting, 120);
  const b = grow(42, setting, 120);
  const same = JSON.stringify(a) === JSON.stringify(b);
  report(`same seed and setting give the same points, ${setting}`, same, `${a.length} points`);
  const line = [];
  const gen = createTrackGenerator(42, setting);
  gen.extend(line, 40);
  const mid = line.length;
  gen.extend(line, 120);
  const prefixSame = JSON.stringify(line.slice(0, mid)) === JSON.stringify(a.slice(0, mid));
  report(`incremental growth keeps the same prefix, ${setting}`, prefixSame);
}
{
  const easy = grow(42, 'easy', 120);
  const hard = grow(42, 'hard', 120);
  report('one setting always gives one track', JSON.stringify(easy) !== JSON.stringify(hard));
  const other = grow(43, 'hard', 120);
  report('another seed gives another track', JSON.stringify(hard) !== JSON.stringify(other));
}

// The line keeps x strictly increasing, the points round to whole millimetres, and
// the track starts with a flat run-in.
for (const setting of SETTINGS) {
  for (const seed of SEEDS) {
    const line = grow(seed, setting, 200);
    let increasing = true;
    let rounded = true;
    for (let i = 1; i < line.length; i += 1) {
      const a = line[i - 1];
      const b = line[i];
      if (a === undefined || b === undefined || b.x <= a.x) increasing = false;
      if (Math.abs(b.x * 1000 - Math.round(b.x * 1000)) > 1e-6) rounded = false;
      if (Math.abs(b.y * 1000 - Math.round(b.y * 1000)) > 1e-6) rounded = false;
    }
    report(`x strictly increases, ${setting} seed ${seed}`, increasing, `${line.length} points`);
    report(`points round to whole millimetres, ${setting} seed ${seed}`, rounded);
  }
  const line = grow(SEEDS[0], setting, 60);
  const flatRunIn = line.length >= 2 && line[0]?.x === -10 && line[0]?.y === 0 && line[1]?.x === 16 && line[1]?.y === 0;
  report(`track starts with a flat run-in, ${setting}`, flatRunIn);
}

// The track is angular: nearly every pair of neighbouring segments changes slope,
// and the segment lengths are uneven.
for (const setting of SETTINGS) {
  const line = grow(SEEDS[0], setting, 300);
  let changes = 0;
  let pairs = 0;
  for (let i = 2; i + 1 < line.length; i += 1) {
    const a = line[i - 1];
    const b = line[i];
    const c = line[i + 1];
    if (a === undefined || b === undefined || c === undefined) continue;
    const s1 = (b.y - a.y) / (b.x - a.x);
    const s2 = (c.y - b.y) / (c.x - b.x);
    pairs += 1;
    if (Math.abs(s2 - s1) > 1e-9) changes += 1;
  }
  report(`track is angular, ${setting}`, pairs > 0 && changes / pairs >= 0.85, `${changes}/${pairs} slope changes`);
  const lengths = new Set();
  for (let i = 1; i < line.length; i += 1) {
    const a = line[i - 1];
    const b = line[i];
    if (a === undefined || b === undefined) continue;
    if (b.x < 100) lengths.add(Math.round((b.x - a.x) * 1000));
  }
  report(`segment lengths are uneven, ${setting}`, lengths.size >= 8, `${lengths.size} distinct lengths per 100 m`);
}

// The track grows harder with distance, and Hard gives larger features earlier
// than Easy. The feature size of a window is the mean height change in it. The
// growth check is statistical over eight arbitrary seeds; the hard versus easy
// checks hold on every seed with a wide margin.
function windowMean(line, x0, x1) {
  let sum = 0;
  let count = 0;
  for (let i = 1; i < line.length; i += 1) {
    const a = line[i - 1];
    const b = line[i];
    if (a === undefined || b === undefined) continue;
    const mid = (a.x + b.x) / 2;
    if (mid < x0 || mid > x1) continue;
    sum += Math.abs(b.y - a.y);
    count += 1;
  }
  return count > 0 ? sum / count : 0;
}
for (const setting of SETTINGS) {
  let nearSum = 0;
  let farSum = 0;
  let wins = 0;
  for (const seed of SEEDS) {
    const line = grow(seed, setting, 300);
    const near = windowMean(line, 16, 40);
    const far = windowMean(line, 160, 300);
    nearSum += near;
    farSum += far;
    if (far > near) wins += 1;
  }
  const n = SEEDS.length;
  report(
    `track grows harder with distance, ${setting}`,
    farSum / n > nearSum / n && wins >= 6,
    `near mean ${(nearSum / n).toFixed(3)}, far mean ${(farSum / n).toFixed(3)}, ${wins}/${n} seeds grow`,
  );
}
for (const seed of SEEDS) {
  const hard = grow(seed, 'hard', 300);
  const easy = grow(seed, 'easy', 300);
  const hardNear = windowMean(hard, 16, 100);
  const easyNear = windowMean(easy, 16, 100);
  report(
    `hard gives larger features than easy at the same distance, seed ${seed}`,
    hardNear > easyNear,
    `hard mean ${hardNear.toFixed(3)}, easy mean ${easyNear.toFixed(3)}`,
  );
  // Hard reaches a 0.5 m feature earlier than Easy.
  const firstOver = (line, size) => {
    let best = 0;
    for (let i = 1; i < line.length; i += 1) {
      const a = line[i - 1];
      const b = line[i];
      if (a === undefined || b === undefined) continue;
      best = Math.max(best, Math.abs(b.y - a.y));
      if (best >= size) return b.x;
    }
    return Infinity;
  };
  const hardX = firstOver(hard, 0.5);
  const easyX = firstOver(easy, 0.5);
  report(
    `hard reaches a 0.5 m feature earlier than easy, seed ${seed}`,
    hardX < easyX,
    `hard at ${hardX.toFixed(1)} m, easy at ${easyX.toFixed(1)} m`,
  );
}

// Each feature kind is passable alone on 100cc at 0.5G and at 1.5G. The bike runs
// up on the flat, crosses the largest feature of the kind, and rides on.
const BODY_TOL = 0.005;
function lineHeightAt(line, x) {
  const first = line.at(0);
  if (first === undefined) return 0;
  if (x <= first.x) return first.y;
  const last = line.at(-1);
  if (last !== undefined && x >= last.x) return last.y;
  for (let i = 0; i + 1 < line.length; i += 1) {
    const a = line[i];
    const b = line[i + 1];
    if (a === undefined || b === undefined) continue;
    if (x <= b.x) {
      const t = (x - a.x) / (b.x - a.x);
      return a.y + t * (b.y - a.y);
    }
  }
  return last?.y ?? first.y;
}
function bodyMinHeight(line, world) {
  const frame = world.bike.frame;
  const cos = Math.cos(frame.angle);
  const sin = Math.sin(frame.angle);
  let min = world.bike.front.y - lineHeightAt(line, world.bike.front.x);
  min = Math.min(min, world.bike.rear.y - lineHeightAt(line, world.bike.rear.x));
  for (const p of FRAME_POINTS) {
    const px = frame.x + p.x * cos - p.y * sin;
    const py = frame.y + p.x * sin + p.y * cos;
    min = Math.min(min, py - lineHeightAt(line, px));
  }
  return min;
}
for (const kind of FEATURE_KINDS) {
  for (const gravity of [0.5, 1.5]) {
    const line = [];
    appendTrackPoint(line, -10, 0);
    appendTrackPoint(line, 22, 0);
    const featureEnd = buildFeature(line, kind, largestFeature(kind), 22, 0);
    const endY = line.at(-1)?.y ?? 0;
    // A long tail: the bike rides on past the feature for the whole run.
    appendTrackPoint(line, featureEnd + 250, endY);
    const world = new World(line, LEAGUES[0], gravity);
    let crash = false;
    let minHeight = Infinity;
    for (let i = 0; i < 240 * 16; i += 1) {
      world.step({ throttle: 1, lean: 0 });
      if (world.crashCause === 'head') crash = true;
      minHeight = Math.min(minHeight, bodyMinHeight(line, world));
    }
    const passed = world.bike.frame.x > featureEnd + 1 && !crash;
    const bodiesOutside = minHeight >= -BODY_TOL;
    report(
      `pass ${kind} alone at 100cc ${gravity}G`,
      passed && bodiesOutside,
      `endX ${world.bike.frame.x.toFixed(1)} featureEnd ${featureEnd.toFixed(1)} crash ${crash} minHeight ${minHeight.toFixed(4)} m`,
    );
  }
}

console.log(failures === 0 ? 'ALL CHECKS PASSED' : `${failures} FAILURES`);
process.exit(failures === 0 ? 0 : 1);
