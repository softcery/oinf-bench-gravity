import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LEAGUES, WHEEL_RADIUS } from '../src/bike.ts';
import { type Controls, STEP } from '../src/physics.ts';
import {
  advance,
  type Bests,
  changeSettings,
  controlsOf,
  createGame,
  DIFFICULTY_TOP,
  type Game,
  LEVELS,
  levelName,
  OPENING,
  type Setting,
  type Settings,
  settingsKey,
} from '../src/shell.ts';
import { extendTrack, START_X } from '../src/tracks.ts';

const IDLE: Controls = { throttle: 0, lean: 0 };

function run(game: Game, seconds: number, controls: Controls): Game {
  let g = game;
  for (let i = 0; i < Math.round(seconds / STEP); i++) g = advance(g, controls);
  return g;
}

test('held keys sum per axis and opposite keys cancel', () => {
  assert.deepEqual(controlsOf([]), { throttle: 0, lean: 0 });
  assert.deepEqual(controlsOf(['ArrowUp', 'KeyA']), { throttle: 1, lean: -1 });
  assert.deepEqual(controlsOf(['KeyS', 'ArrowRight']), { throttle: -1, lean: 1 });
  assert.deepEqual(controlsOf(['ArrowUp', 'KeyW']), { throttle: 1, lean: 0 });
  assert.deepEqual(controlsOf(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'KeyD']), { throttle: 0, lean: 0 });
  assert.deepEqual(controlsOf(['ArrowUp', 'KeyW', 'KeyS']), { throttle: 1, lean: 0 });
  assert.deepEqual(controlsOf(['KeyR', 'Space']), { throttle: 0, lean: 0 });
  assert.deepEqual(controlsOf(['constructor', 'toString', '__proto__']), { throttle: 0, lean: 0 });
});

test('the bike drops onto the run-in behind the start point and comes to rest', () => {
  const start = createGame(OPENING);
  const { bike } = start.ride.world;
  assert.equal(bike.rear.contact || bike.front.contact, false);
  assert.ok(bike.front.x + WHEEL_RADIUS < START_X, `front wheel at ${bike.front.x}`);
  const game = run(start, 2, IDLE);
  const after = game.ride.world;
  assert.equal(game, start);
  assert.ok(after.bike.rear.contact && after.bike.front.contact);
  assert.equal(after.crash, null);
  assert.equal(game.ride.distance, 0);
  assert.ok(Math.abs(after.bike.frame.vx) < 0.05);
});

test('the distance is the whole metres of the front wheel past the start point, and the best keeps the top', () => {
  let game = createGame(OPENING);
  let top = 0;
  for (let i = 0; i < Math.round(4 / STEP); i++) {
    game = advance(game, { throttle: 1, lean: 1 });
    const { front } = game.ride.world.bike;
    assert.equal(game.ride.distance, Math.max(0, Math.floor(front.x - START_X)));
    top = Math.max(top, game.ride.distance);
    assert.equal(game.ride.best, top);
  }
  assert.ok(top > 10, `distance ${top}`);
  game = run(game, 3, { throttle: -1, lean: 0 });
  game = run(game, 3, { throttle: 0, lean: 0 });
  assert.ok(game.ride.best >= top);
});

test('the ride holds the lean axis of the last step for the rider pose', () => {
  let game = createGame(OPENING);
  assert.equal(game.ride.lean, 0);
  game = advance(game, { throttle: 0, lean: 1 });
  assert.equal(game.ride.lean, 1);
  game = advance(game, { throttle: 1, lean: -1 });
  assert.equal(game.ride.lean, -1);
  game = advance(game, IDLE);
  assert.equal(game.ride.lean, 0);
});

test('the track grows ahead of the bike before the bike gets near its end', () => {
  let game = createGame(OPENING);
  for (let i = 0; i < Math.round(20 / STEP); i++) {
    game = advance(game, { throttle: 1, lean: 1 });
    const { track } = game.ride.world;
    const end = (track[track.length - 1] as { x: number }).x;
    assert.ok(end - game.ride.world.bike.front.x >= 100, `line ends ${end - game.ride.world.bike.front.x} m ahead`);
    assert.equal(track, game.track.points);
  }
});

test('a crash shows Crashed, runs on for one second, then starts a new ride with the best distance kept', () => {
  let game = createGame(OPENING);
  const first = game;
  let steps = 0;
  while (!game.ride.world.crash) {
    game = advance(game, { throttle: 1, lean: -1 });
    steps++;
    assert.ok(steps < 3 / STEP, 'no crash in 3 s');
  }
  assert.equal(game.ride.message, 'Crashed');
  assert.equal(game.ride.lean, 0, 'the rider pose goes neutral after the crash');
  const best = game.ride.best;
  const distance = game.ride.distance;
  assert.ok(best > 0, `best ${best}`);
  let after = 1;
  while (game === first) {
    game = advance(game, { throttle: 1, lean: -1 });
    after++;
    assert.equal(first.ride.distance, distance, 'distance stays after the crash');
  }
  assert.equal(after, Math.round(1 / STEP));
  assert.equal(game.ride.best, best);
  assert.equal(game.ride.distance, 0);
  assert.equal(game.ride.message, null);
  assert.equal(game.ride.world.crash, null);
  assert.deepEqual(game.track.points.slice(0, 50), first.track.points.slice(0, 50));
});

// sets of settings: three difficulties, each league and gravity
const ALL: Settings[] = [0, OPENING.difficulty, DIFFICULTY_TOP].flatMap((difficulty) =>
  LEVELS.league.flatMap((league) => LEVELS.gravity.map((gravity) => ({ difficulty, league, gravity }))),
);

test('the selector has the levels of game.yaml in order and the page opens on difficulty 30, 100cc and 1G', () => {
  const names = (setting: Setting): string[] => LEVELS[setting].map((level) => levelName(setting, level));
  assert.deepEqual(Object.keys(LEVELS), ['league', 'gravity']);
  assert.equal(DIFFICULTY_TOP, 100);
  assert.deepEqual(names('league'), ['100cc', '175cc', '220cc', '325cc']);
  assert.deepEqual(names('gravity'), ['0.5G', '0.75G', '1G', '1.25G', '1.5G']);
  assert.deepEqual(OPENING, { difficulty: 30, league: '100cc', gravity: 1 });
  assert.equal(ALL.length, 60);
});

test('each ride passes its difficulty to tracks and its league values and gravity to physics', () => {
  for (const settings of ALL) {
    const game = createGame(settings);
    assert.equal(game.settings, settings);
    assert.equal(game.track.difficulty, settings.difficulty / DIFFICULTY_TOP);
    assert.equal(game.ride.world.league, LEAGUES[settings.league]);
    assert.equal(game.ride.world.gravity, settings.gravity);
  }
});

test('the track points change with the difficulty setting only', () => {
  const points = new Map<number, string>();
  for (const settings of ALL) {
    const { track } = createGame(settings);
    extendTrack(track, 2000);
    const line = JSON.stringify(track.points);
    const same = points.get(settings.difficulty);
    if (same === undefined) points.set(settings.difficulty, line);
    else assert.equal(line, same, `${settings.league} ${settings.gravity}G on ${settings.difficulty}`);
  }
  assert.equal(new Set(points.values()).size, 3);
});

test('with each league and gravity the bike drops onto the run-in and comes to rest with no crash', () => {
  for (const league of LEVELS.league) {
    for (const gravity of LEVELS.gravity) {
      const game = run(createGame({ ...OPENING, league, gravity }), 2, IDLE);
      const { bike, crash } = game.ride.world;
      const at = `${league} ${gravity}G`;
      assert.equal(crash, null, at);
      assert.ok(bike.rear.contact && bike.front.contact, at);
      assert.ok(Math.abs(bike.frame.vx) < 0.05, `${at}: ${bike.frame.vx} m/s`);
      assert.equal(game.ride.distance, 0, at);
    }
  }
});

test('a change of settings starts a new ride, and each set of settings keeps its own best distance', () => {
  const bests: Bests = new Map();
  let game = run(createGame(OPENING, bests), 3, { throttle: 1, lean: 1 });
  const best = game.ride.best;
  assert.ok(best > 5, `best ${best}`);
  assert.equal(bests.get(settingsKey(OPENING)), best, 'the map owns the best distance');
  const hard: Settings = { ...OPENING, difficulty: DIFFICULTY_TOP };
  game = changeSettings(game, hard);
  assert.equal(game.settings, hard);
  assert.equal(game.ride.best, 0);
  assert.equal(game.ride.distance, 0);
  assert.equal(game.ride.message, null);
  game = run(game, 1, { throttle: 1, lean: 1 });
  const hardBest = game.ride.best;
  game = changeSettings(game, { ...hard, gravity: 0.5 });
  assert.equal(game.ride.best, 0, 'another gravity has its own best');
  game = changeSettings(game, { ...OPENING });
  assert.equal(game.ride.best, best);
  assert.equal(game.ride.distance, 0);
  game = changeSettings(game, hard);
  assert.equal(game.ride.best, hardBest);
  assert.equal(game.bests, bests);
});

test('with gas only at the opening settings the bike rides the run-in with no crash', () => {
  let game = run(createGame(OPENING), 1, IDLE);
  const first = game;
  let lift = 0;
  while (game.ride.world.bike.front.x < START_X + 15) {
    game = advance(game, { throttle: 1, lean: 0 });
    lift = Math.max(lift, game.ride.world.bike.front.y - WHEEL_RADIUS);
    assert.equal(game, first, 'a new ride starts');
    assert.equal(game.ride.world.crash, null);
  }
  assert.ok(lift < 0.01, `front wheel lift ${lift} m`);
});

test('with gas and lean forward the bike rides the run-in at each league and gravity level', () => {
  for (const league of LEVELS.league) {
    for (const gravity of LEVELS.gravity) {
      let game = run(createGame({ ...OPENING, league, gravity }), 0.6, IDLE);
      const first = game;
      while (game.ride.world.bike.front.x < START_X + 15) {
        game = advance(game, { throttle: 1, lean: 1 });
        assert.equal(game, first, `${league} ${gravity}G: a new ride starts`);
        assert.equal(game.ride.world.crash, null, `${league} ${gravity}G`);
      }
    }
  }
});

test('a new ride after a crash keeps the settings', () => {
  const settings: Settings = { difficulty: 0, league: '325cc', gravity: 0.75 };
  let game = createGame(settings);
  const first = game;
  for (let i = 0; game === first; i++) {
    game = advance(game, { throttle: 1, lean: -1 });
    assert.ok(i < 10 / STEP, 'no new ride in 10 s');
  }
  assert.equal(game.settings, settings);
  assert.equal(game.ride.world.league, LEAGUES['325cc']);
  assert.equal(game.ride.world.gravity, 0.75);
});
