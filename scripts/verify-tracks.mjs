import { GRAVITY_LEVELS, LEAGUES, physicsSettings } from '../src/inputs.ts';
import { assertTrackLine } from '../src/line.ts';
import { World } from '../src/physics.ts';
import {
  DIFFICULTY_MAX,
  DIFFICULTY_MIN,
  FEATURE_KINDS,
  FEATURES,
  RANGE_DERIVATIONS,
  RANGE_TOPS,
  TrackGenerator,
} from '../src/tracks.ts';

function report(name, ok, detail) {
  process.stdout.write(`${ok ? 'ok' : 'FAIL'} ${name}: ${detail}\n`);
  if (!ok) process.exitCode = 1;
}

function extendsTo(seed, difficulty, distance) {
  const generator = new TrackGenerator(seed, difficulty);
  generator.extend(distance);
  return generator;
}

function meanFraction(generator, low, high) {
  const values = generator.features
    .filter((span) => {
      const x = generator.track[span.first]?.x ?? 0;
      return x >= low && x <= high;
    })
    .map((span) => span.size / RANGE_TOPS[span.kind]);
  return values.reduce((sum, value) => sum + value, 0) / Math.max(1, values.length);
}

function meanSlope(generator) {
  let total = 0;
  let count = 0;
  for (let index = 1; index < generator.track.length; index += 1) {
    const previous = generator.track[index - 1];
    const point = generator.track[index];
    if (!previous || !point) continue;
    total += Math.abs((point.y - previous.y) / (point.x - previous.x));
    count += 1;
  }
  return total / Math.max(1, count);
}

{
  const first = extendsTo(42, 0.7, 700).track;
  const second = extendsTo(42, 0.7, 700).track;
  report('seeded points', JSON.stringify(first) === JSON.stringify(second), `${first.length} points match`);
  const other = extendsTo(43, 0.7, 700).track;
  report('seed changes points', JSON.stringify(first) !== JSON.stringify(other), 'a new seed gives a new line');
  const low = extendsTo(42, 0, 700).track;
  const high = extendsTo(42, 1, 700).track;
  report(
    'slider changes points',
    JSON.stringify(first) !== JSON.stringify(low) && JSON.stringify(low) !== JSON.stringify(high),
    'the same seed gives a different line at each slider value',
  );
  const edge = extendsTo(7, DIFFICULTY_MAX + 1, 200).track;
  const inside = extendsTo(7, DIFFICULTY_MAX, 200).track;
  report(
    'difficulty clamps',
    JSON.stringify(edge) === JSON.stringify(inside),
    `the top difficulty is ${DIFFICULTY_MAX}`,
  );
  report('difficulty range', DIFFICULTY_MIN === 0 && DIFFICULTY_MAX === 1, `${DIFFICULTY_MIN} to ${DIFFICULTY_MAX}`);
}

{
  const generator = extendsTo(7, 0.7, 1500);
  let increasing = true;
  let millimetres = true;
  for (const [index, point] of generator.track.entries()) {
    const previous = generator.track[index - 1];
    if (previous && point.x <= previous.x) increasing = false;
    if (Math.abs(point.x * 1000 - Math.round(point.x * 1000)) > 1e-9) millimetres = false;
    if (Math.abs(point.y * 1000 - Math.round(point.y * 1000)) > 1e-9) millimetres = false;
  }
  assertTrackLine(generator.track);
  report('x increases', increasing, `${generator.track.length} points`);
  report('whole millimetres', millimetres, 'each x and y is a whole millimetre');
  const first = generator.track[0];
  const second = generator.track[1];
  const runIn = first && second ? second.x - first.x : 0;
  report('flat run-in', runIn === 6 && second?.y === first?.y, `${runIn} m of flat ground`);
  const kinds = new Set(generator.features.map((span) => span.kind));
  const table = new Set(FEATURES.map((input) => input.kind));
  const covered = FEATURE_KINDS.every((kind) => table.has(kind)) && table.size === FEATURE_KINDS.length;
  const derived = FEATURE_KINDS.every(
    (kind) => typeof RANGE_DERIVATIONS[kind] === 'string' && RANGE_DERIVATIONS[kind].length > 0,
  );
  report('table covers each kind', covered && derived, `${table.size} of ${FEATURE_KINDS.length} kinds`);
  report('each kind appears', kinds.size === FEATURE_KINDS.length, `${kinds.size} of ${FEATURE_KINDS.length} kinds`);
}

{
  const generator = extendsTo(9, 1, 3000);
  let repeats = 0;
  let over = 0;
  for (const [index, span] of generator.features.entries()) {
    const previous = generator.features[index - 1];
    if (previous && previous.kind === span.kind) repeats += 1;
    if (span.size > RANGE_TOPS[span.kind] + 1e-9) over += 1;
  }
  report('no kind twice in a row', repeats === 0, `${generator.features.length} features in order`);
  report('range tops hold', over === 0, `${generator.features.length} features at or below the top`);
}

{
  const generator = extendsTo(11, 1, 1500);
  const lengths = new Set();
  let segments = 0;
  let changes = 0;
  for (let index = 2; index < generator.track.length; index += 1) {
    const a = generator.track[index - 2];
    const b = generator.track[index - 1];
    const c = generator.track[index];
    if (!a || !b || !c) continue;
    segments += 1;
    const first = (b.y - a.y) / (b.x - a.x);
    const second = (c.y - b.y) / (c.x - b.x);
    if (Math.abs(first - second) > 1e-9) changes += 1;
    lengths.add(Math.round(Math.hypot(c.x - b.x, c.y - b.y) * 1000));
  }
  report('angular line', changes > segments * 0.95, `${changes} slope changes in ${segments} joins`);
  report('uneven segments', lengths.size > 150, `${lengths.size} different segment lengths`);
}

{
  const generator = extendsTo(13, 0.5, 3000);
  let low = Number.POSITIVE_INFINITY;
  let high = Number.NEGATIVE_INFINITY;
  for (const point of generator.track) {
    low = Math.min(low, point.y);
    high = Math.max(high, point.y);
  }
  report('elevation range', high - low > 12 && high < 100 && low > -100, `y ${low.toFixed(1)} to ${high.toFixed(1)} m`);
  const short = extendsTo(13, 0.5, 800);
  let shortLow = Number.POSITIVE_INFINITY;
  let shortHigh = Number.NEGATIVE_INFINITY;
  for (const point of short.track) {
    shortLow = Math.min(shortLow, point.y);
    shortHigh = Math.max(shortHigh, point.y);
  }
  report('hills fit the view', shortHigh - shortLow > 6, `${(shortHigh - shortLow).toFixed(1)} m over 800 m`);
}

{
  const track = extendsTo(17, 1, 3000).track;
  const slopes = [];
  for (let index = 1; index < track.length; index += 1) {
    const previous = track[index - 1];
    const point = track[index];
    if (previous && point) slopes.push(Math.abs((point.y - previous.y) / (point.x - previous.x)));
  }
  slopes.sort((left, right) => left - right);
  const median = slopes[Math.floor(slopes.length * 0.5)] ?? 0;
  const ninety = slopes[Math.floor(slopes.length * 0.9)] ?? 0;
  report(
    'rough slopes',
    median > 0.1 && median < 0.7 && ninety > 0.35,
    `median ${median.toFixed(2)}, p90 ${ninety.toFixed(2)}`,
  );
}

{
  const easy = extendsTo(5, 0, 2000);
  const hard = extendsTo(5, 1, 2000);
  const earlyEasy = meanFraction(easy, 0, 300);
  const earlyHard = meanFraction(hard, 0, 300);
  report(
    'hard starts larger',
    earlyHard > earlyEasy + 0.1,
    `hard ${earlyHard.toFixed(2)} easy ${earlyEasy.toFixed(2)}`,
  );
  const medium = extendsTo(5, 0.5, 2000);
  const early = meanFraction(medium, 0, 300);
  const late = meanFraction(medium, 1200, 1600);
  report('harder with distance', late > early + 0.05, `${early.toFixed(2)} to ${late.toFixed(2)}`);
  const meanEasy = meanSlope(easy);
  const meanHard = meanSlope(hard);
  report('rougher at a higher slider', meanHard > meanEasy + 0.05, `${meanEasy.toFixed(2)} to ${meanHard.toFixed(2)}`);
}

function isolate(generator, span) {
  const points = generator.track.slice(span.first, span.last + 1);
  const first = points[0];
  const last = points[points.length - 1];
  if (!first || !last) throw new Error('the feature has no points');
  const shift = 30;
  const track = [
    { x: 0, y: 0 },
    { x: shift - 0.5, y: 0 },
  ];
  for (const point of points) track.push({ x: point.x - first.x + shift, y: point.y - first.y });
  const exit = last.x - first.x + shift;
  track.push({ x: exit + 8, y: last.y - first.y });
  track.push({ x: exit + 20, y: last.y - first.y });
  return { track, exit };
}

function pass(track, exit, league, gravityLevel) {
  const world = new World(track, physicsSettings(league, gravityLevel));
  const steps = Math.round(15 / world.stepSeconds);
  for (let step = 0; step < steps; step += 1) {
    world.step({ throttle: 1, lean: 0 });
    if (world.crash === 'head') return false;
    if (world.frame.position.x > exit + 2) return true;
  }
  return false;
}

{
  const seeds = [123, 124, 125, 126, 127];
  const generators = seeds.map((seed) => extendsTo(seed, 1, 1800));
  for (const kind of FEATURE_KINDS) {
    let tested = 0;
    let ok = true;
    let size = 0;
    for (const [index, generator] of generators.entries()) {
      const span = generator.features.find(
        (candidate) => candidate.kind === kind && generator.track[candidate.first].x > 700,
      );
      if (!span) continue;
      tested += 1;
      size = span.size;
      const { track, exit } = isolate(generator, span);
      for (const league of Object.keys(LEAGUES)) {
        for (const gravityLevel of GRAVITY_LEVELS) {
          const through = pass(track, exit, league, gravityLevel);
          if (!through) {
            ok = false;
            process.stdout.write(`  stuck: ${kind} seed ${seeds[index]} at ${league} ${gravityLevel}G\n`);
          }
        }
      }
    }
    report(
      `${kind} alone`,
      ok && tested === seeds.length,
      `${tested} shapes near ${size.toFixed(3)} m at the ${RANGE_TOPS[kind].toFixed(3)} m top, four leagues and five gravity levels`,
    );
  }
}
