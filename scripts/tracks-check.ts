// Headless acceptance check of tracks-01. Run: node scripts/tracks-check.ts
import { derived, leagues } from '../src/inputs.ts';
import { World, type Controls, type TrackPoint } from '../src/physics.ts';
import {
  difficultyLevel,
  difficultySettings,
  featureKinds,
  featureTrack,
  RUN_IN_END_M,
  rangeTops,
  rangeTopDerivations,
  TrackGenerator,
  type DifficultyName,
} from '../src/tracks.ts';

const SEED = 1;

function fail(message: string): never {
  throw new Error(message);
}

function check(ok: boolean, message: string): void {
  if (!ok) fail(message);
}

function done(name: string): void {
  console.log(`pass: ${name}`);
}

function settingAt(name: DifficultyName) {
  const setting = difficultySettings.find((s) => s.name === name);
  if (!setting) fail(`missing difficulty setting ${name}`);
  return setting;
}

function leagueAt(index: number) {
  const league = leagues[index];
  if (!league) fail(`missing league at index ${index}`);
  return league;
}

function checkTable(): void {
  const expected = 'rough,climb,descent,stepUp,stepDown,pit,ramp,drop,spikes';
  check(
    featureKinds.map((k) => k.name).join(',') === expected,
    'the feature table must list the nine kinds of the tracks document',
  );
  for (const kind of featureKinds) {
    check(kind.minLevel >= 0 && kind.minLevel < 1, `${kind.name}: minimum difficulty outside 0..1`);
    check(kind.weight > 0, `${kind.name}: the weight must be positive`);
  }
  for (const key of Object.keys(rangeTops)) {
    const typed = key as keyof typeof rangeTops;
    const note = rangeTopDerivations[typed];
    check(typeof note === 'string' && note.length > 0, `no derivation stated for ${key}`);
    check(rangeTops[typed] > 0, `the range top ${key} must be positive`);
  }
  done('table: nine feature kinds with minimum difficulty and weight, range tops with derivations');
}

function checkDeterminism(): void {
  const a = new TrackGenerator(SEED, 'medium');
  const b = new TrackGenerator(SEED, 'medium');
  a.aheadOf(1500);
  b.aheadOf(1500);
  check(JSON.stringify(a.points) === JSON.stringify(b.points), 'two tracks from one seed and setting differ');
  // One call to a far x gives the same points as repeated nearer calls.
  const inc = new TrackGenerator(SEED, 'medium');
  inc.aheadOf(50);
  inc.aheadOf(200);
  const one = new TrackGenerator(SEED, 'medium');
  one.aheadOf(200);
  check(JSON.stringify(inc.points) === JSON.stringify(one.points), 'repeated aheadOf calls change the points');
  const easy = new TrackGenerator(SEED, 'easy');
  easy.aheadOf(1500);
  check(JSON.stringify(a.points) !== JSON.stringify(easy.points), 'the difficulty setting gives no new track');
  const other = new TrackGenerator(SEED + 1, 'medium');
  other.aheadOf(1500);
  check(JSON.stringify(a.points) !== JSON.stringify(other.points), 'the seed gives no new track');
  for (let i = 1; i < a.points.length; i++) {
    const prev = a.points[i - 1];
    const cur = a.points[i];
    if (!prev || !cur) fail('missing track point');
    check(cur.x > prev.x, `track x must strictly increase at point ${i}`);
    check(Math.abs(cur.x * 1000 - Math.round(cur.x * 1000)) < 1e-6, `point x ${i} is off the millimetre grid`);
    check(Math.abs(cur.y * 1000 - Math.round(cur.y * 1000)) < 1e-6, `point y ${i} is off the millimetre grid`);
  }
  done('determinism: one seed and one setting give the same points, x increases, points on whole millimetres');
}

// True when one window holds a sudden turn above the limit; smooth lines fail.
function suddenTurnInWindow(pts: TrackPoint[], xs: number, window: number, minTurn: number): boolean {
  const n = pts.length;
  for (let i = 1; i < n - 1; i++) {
    const p = pts[i];
    const a = pts[i - 1];
    const b = pts[i + 1];
    if (!p || !a || !b) continue;
    if (p.x < xs) continue;
    if (p.x > xs + window) break;
    const inSlope = (p.y - a.y) / (p.x - a.x);
    const outSlope = (b.y - p.y) / (b.x - p.x);
    if (Math.abs(outSlope - inSlope) >= minTurn) return true;
  }
  return false;
}

// Deepest sudden turn inside each 10 m window past the run-in; a smooth line fails.
function checkAngular(): void {
  const gen = new TrackGenerator(SEED, 'medium');
  gen.aheadOf(1500);
  const pts = gen.points;
  const last = pts[pts.length - 1];
  if (!last) fail('empty track');
  const window = 10;
  const minTurn = 0.15;
  let windows = 0;
  for (let xs = RUN_IN_END_M; xs + window <= last.x; xs += 5) {
    windows++;
    check(suddenTurnInWindow(pts, xs, window, minTurn), `no sudden slope change of ${minTurn} in the window at ${xs} m`);
  }
  check(windows > 100, `the angular check needs a long track, it ran ${windows} windows`);
  // Control: the same test must reject a smooth sine-like line of many small segments.
  const smooth: TrackPoint[] = [];
  for (let x = -10; x <= 100; x += 0.2) smooth.push({ x, y: 0.05 * Math.sin((2 * Math.PI * x) / 4) });
  let smoothTurn = false;
  for (let xs = 0; xs + window <= 100; xs += 5) {
    if (suddenTurnInWindow(smooth, xs, window, minTurn)) smoothTurn = true;
  }
  check(!smoothTurn, 'the angular control must reject a smooth line');
  done(`angular: every 10 m window past the run-in holds a sudden slope change, ${windows} windows, smooth control rejected`);
}

// Largest single-segment rise in a window, in metres.
function maxSegmentRise(points: TrackPoint[], x0: number, x1: number): number {
  let max = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    if (!a || !b || b.x < x0 || b.x > x1) continue;
    max = Math.max(max, Math.abs(b.y - a.y));
  }
  return max;
}

function checkGrowth(): void {
  for (const setting of difficultySettings) {
    let prev = -1;
    for (let x = 0; x <= 3000; x++) {
      const level = difficultyLevel(setting, x);
      check(level >= prev, `the difficulty of ${setting.name} falls at ${x} m`);
      prev = level;
    }
  }
  const easy = settingAt('easy');
  const medium = settingAt('medium');
  const hard = settingAt('hard');
  check(hard.topDistanceM < medium.topDistanceM && medium.topDistanceM < easy.topDistanceM, 'Hard must reach its top sooner');
  for (let x = 0; x <= 3000; x++) {
    check(
      difficultyLevel(easy, x) < difficultyLevel(medium, x) && difficultyLevel(medium, x) < difficultyLevel(hard, x),
      `the difficulty order breaks at ${x} m`,
    );
  }
  const hardTrack = new TrackGenerator(SEED, 'hard');
  hardTrack.aheadOf(600);
  const easyTrack = new TrackGenerator(SEED, 'easy');
  easyTrack.aheadOf(2100);
  const hardMax = maxSegmentRise(hardTrack.points, 0, 500);
  const easyMax = maxSegmentRise(easyTrack.points, 1500, 2000);
  check(
    hardMax > easyMax,
    `hard features in the first 500 m rise ${hardMax.toFixed(3)} m, easy features at 1500-2000 m rise ${easyMax.toFixed(3)} m`,
  );
  done(`growth: the curve rises and keeps order; hard rises ${hardMax.toFixed(2)} m early, easy ${easyMax.toFixed(2)} m late`);
}

// Ride one feature alone with gas; the bike must pass the run-out with no crash.
function ride(track: TrackPoint[], leagueIndex: number, gravity: number): { crashed: boolean; reached: boolean } {
  const world = new World(track, leagueAt(leagueIndex), gravity);
  const last = track[track.length - 1];
  if (!last) fail('empty track');
  const gas: Controls = { throttle: 1, lean: 0 };
  const cap = Math.round(60 / derived.stepS);
  for (let i = 1; i <= cap; i++) {
    world.step(gas);
    if (world.crashCause) return { crashed: true, reached: false };
    if (world.bike.frame.pos.x >= last.x - 0.5) return { crashed: false, reached: true };
  }
  return { crashed: false, reached: false };
}

function checkPassability(): void {
  const pairs: Array<[number, number]> = [
    [0, 0.5], // 100cc at 0.5G
    [0, 1.5], // 100cc at 1.5G
  ];
  const seeds = [7, 21, 35];
  for (const kind of featureKinds) {
    for (const seed of seeds) {
      const track = featureTrack(kind.name, seed);
      for (const [leagueIndex, gravity] of pairs) {
        const league = leagueAt(leagueIndex);
        const { crashed, reached } = ride(track, leagueIndex, gravity);
        check(!crashed, `${kind.name} seed ${seed} on ${league.name} at ${gravity}G ends in a crash`);
        check(reached, `${kind.name} seed ${seed} on ${league.name} at ${gravity}G is not passed`);
      }
    }
  }
  // Control: step of 2 m must fail the ride, proving discrimination.
  const wall: TrackPoint[] = [
    { x: -10, y: 0 },
    { x: 12, y: 0 },
    { x: 12.1, y: 2 },
    { x: 30, y: 2 },
  ];
  const { reached } = ride(wall, 0, 1.5);
  check(!reached, 'the control must reject a 2 m step the bike cannot climb');
  done('passability: each feature kind is passable alone on 100cc at 0.5G and at 1.5G, three seeds each');
}

checkTable();
checkDeterminism();
checkAngular();
checkGrowth();
checkPassability();
console.log('tracks: all checks pass');