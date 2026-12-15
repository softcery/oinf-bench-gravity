import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type Controls, STEP } from '../src/physics.ts';
import { START_X } from '../src/render.ts';
import { advance, controlsOf, createGame, type Game } from '../src/shell.ts';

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
});

test('the bike drops onto the run-in behind the start point and comes to rest', () => {
  const start = createGame(0);
  const { bike } = start.ride.world;
  assert.equal(bike.rear.contact || bike.front.contact, false);
  assert.ok(bike.front.x + bike.front.radius < START_X, `front wheel at ${bike.front.x}`);
  const game = run(start, 2, IDLE);
  const after = game.ride.world;
  assert.equal(game, start);
  assert.ok(after.bike.rear.contact && after.bike.front.contact);
  assert.equal(after.crash, null);
  assert.equal(game.ride.distance, 0);
  assert.ok(Math.abs(after.bike.frame.vx) < 0.05);
});

test('the distance is the whole metres of the front wheel past the start point, and the best keeps the top', () => {
  let game = createGame(0);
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
  let game = createGame(0);
  assert.equal(game.ride.lean, 0);
  game = advance(game, { throttle: 0, lean: 1 });
  assert.equal(game.ride.lean, 1);
  game = advance(game, { throttle: 1, lean: -1 });
  assert.equal(game.ride.lean, -1);
  game = advance(game, IDLE);
  assert.equal(game.ride.lean, 0);
});

test('the track grows ahead of the bike before the bike gets near its end', () => {
  let game = createGame(0);
  for (let i = 0; i < Math.round(20 / STEP); i++) {
    game = advance(game, { throttle: 1, lean: 1 });
    const { track } = game.ride.world;
    const end = (track[track.length - 1] as { x: number }).x;
    assert.ok(end - game.ride.world.bike.front.x >= 100, `line ends ${end - game.ride.world.bike.front.x} m ahead`);
    assert.equal(track, game.track.points);
  }
});

test('a head crash shows Crashed, runs on for one second, then starts a new ride with the best distance kept', () => {
  let game = createGame(0);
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
