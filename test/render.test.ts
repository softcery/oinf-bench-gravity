import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LEAGUES } from '../src/bike.ts';
import { createWorld, step } from '../src/physics.ts';
import { backPoint, blendAngle, blendBike, type Camera, cameraTarget, follow } from '../src/render.ts';

const near = (a: number, b: number, eps = 1e-9): void => assert.ok(Math.abs(a - b) < eps, `${a} is not ${b}`);

test('angles blend along the short way', () => {
  near(blendAngle(0.1, 0.3, 0.5), 0.2);
  near(blendAngle(Math.PI - 0.1, -Math.PI + 0.1, 0.5), Math.PI);
  near(blendAngle(-Math.PI + 0.1, Math.PI - 0.1, 0.25), -Math.PI + 0.05);
  near(blendAngle(10, 10.4, 1), 10.4);
});

test('the bike blends between the states before and after the last step', () => {
  const world = createWorld(
    [
      { x: -50, y: 0 },
      { x: 50, y: 0 },
    ],
    LEAGUES['175cc'],
    1,
    0,
  );
  const before = structuredClone(world.bike);
  for (let i = 0; i < 20; i++) step(world, { throttle: 1, lean: -1 });
  const after = world.bike;
  assert.equal(blendBike(before, after, 0).frame.x, before.frame.x);
  assert.deepEqual(blendBike(before, after, 1), after);
  const half = blendBike(before, after, 0.5);
  near(half.frame.angle, (before.frame.angle + after.frame.angle) / 2);
  near(half.rear.angle, (before.rear.angle + after.rear.angle) / 2);
  near(half.front.y, (before.front.y + after.front.y) / 2);
});

test('the camera spring settles on its target with no overshoot at each frame time', () => {
  for (const dt of [1 / 30, 1 / 60, 1 / 144, 0.25]) {
    const c: Camera = { x: 0, y: 0, vx: 0, vy: 0 };
    let time = 0;
    while (time < 3) {
      follow(c, { x: 10, y: -4 }, dt);
      assert.ok(c.x <= 10 && c.y >= -4, `overshoot at dt ${dt}`);
      time += dt;
    }
    near(c.x, 10, 0.01);
    near(c.y, -4, 0.01);
  }
});

test('the camera spring gives the same path at each frame time', () => {
  const path = (dt: number): number => {
    const c: Camera = { x: 0, y: 0, vx: 0, vy: 0 };
    for (let i = 0; i < Math.round(0.5 / dt); i++) follow(c, { x: 10, y: 0 }, dt);
    return c.x;
  };
  near(path(1 / 30), path(1 / 240), 1e-9);
});

test('the camera looks ahead in the direction of motion, by a capped length', () => {
  const frame = { x: 5, y: 1, angle: 0, vx: 0, vy: 0, spin: 0, contact: false };
  assert.deepEqual(cameraTarget(frame), { x: 5, y: 1 });
  const slow = cameraTarget({ ...frame, vx: 2 });
  assert.ok(slow.x > 5 && slow.y === 1);
  const fast = cameraTarget({ ...frame, vx: -30, vy: 40 });
  near(Math.hypot(fast.x - 5, fast.y - 1), 3);
  assert.ok(fast.x < 5 && fast.y > 1);
});

test('the back line moves each point up toward a point above the camera', () => {
  const camera = { x: 0, y: 0 };
  const left = backPoint({ x: -8, y: 0 }, camera);
  const right = backPoint({ x: 8, y: 0 }, camera);
  assert.ok(left.y > 0 && right.y > 0);
  near(left.y, right.y);
  assert.ok(left.x > -8 && right.x < 8);
  assert.ok(backPoint({ x: 0, y: -3 }, camera).y - -3 > left.y, 'a lower point moves up more');
});
