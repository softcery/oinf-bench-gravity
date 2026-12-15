import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HEAD, LEAGUES, type Vec } from '../src/bike.ts';
import { createWorld, step } from '../src/physics.ts';
import {
  backPoint,
  blendAngle,
  blendBike,
  type Camera,
  cameraTarget,
  clearance,
  ease,
  follow,
  limbJoint,
  riderPose,
} from '../src/render.ts';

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
      follow(c, { x: 10, y: -4 }, { x: 0, y: 0 }, dt);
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
    for (let i = 0; i < Math.round(0.5 / dt); i++) follow(c, { x: 10, y: 0 }, { x: 0, y: 0 }, dt);
    return c.x;
  };
  near(path(1 / 30), path(1 / 240), 1e-9);
});

test('at a steady speed the camera holds the look-ahead, so the bike sits behind the screen centre', () => {
  for (const fps of [60, 144]) {
    const dt = 1 / fps;
    const c: Camera = { x: 0, y: 0, vx: 0, vy: 0 };
    const frame = { x: 0, y: 0, angle: 0, vx: 8, vy: 1, spin: 0, contact: false };
    for (let time = 0; time < 4; time += dt) {
      frame.x += frame.vx * dt;
      frame.y += frame.vy * dt;
      follow(c, cameraTarget(frame), { x: frame.vx, y: frame.vy }, dt);
    }
    const ahead = Math.hypot(c.x - frame.x, c.y - frame.y);
    near(ahead, Math.min(3, 0.35 * Math.hypot(8, 1)), 0.01);
    assert.ok(c.x > frame.x, `camera ${c.x - frame.x} m ahead at ${fps} fps`);
  }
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

const length = (a: Vec, b: Vec): number => Math.hypot(a.x - b.x, a.y - b.y);
const POSES = [-1, -0.6, -0.2, 0, 0.3, 0.7, 1];

test('the rider keeps feet on the pegs, hands on the grips and the limb lengths in each pose', () => {
  const neutral = riderPose(0);
  for (const pose of POSES) {
    const r = riderPose(pose);
    assert.deepEqual(r.foot, neutral.foot);
    assert.deepEqual(r.hand, neutral.hand);
    near(length(r.hip, r.knee), length(neutral.hip, neutral.knee));
    near(length(r.knee, r.foot), length(neutral.knee, neutral.foot));
    near(length(r.hip, r.shoulder), length(neutral.hip, neutral.shoulder));
    near(length(r.shoulder, r.elbow), length(neutral.shoulder, neutral.elbow));
    near(length(r.elbow, r.hand), length(neutral.elbow, neutral.hand));
    assert.ok(r.knee.x > r.hip.x, 'the knee bends forward');
  }
  near(neutral.head.x, HEAD.at.x);
  near(neutral.head.y, HEAD.at.y);
});

test('lean forward moves the rider forward and low, lean back moves the rider back with straight arms', () => {
  const back = riderPose(-1);
  const neutral = riderPose(0);
  const forward = riderPose(1);
  const bend = (r: typeof neutral): number => length(r.shoulder, r.hand);
  for (const part of ['hip', 'shoulder', 'head'] as const) {
    assert.ok(forward[part].x > neutral[part].x && neutral[part].x > back[part].x, `${part} x`);
    assert.ok(forward[part].y < neutral[part].y, `${part} y`);
  }
  assert.ok(forward.tilt > neutral.tilt && neutral.tilt > back.tilt);
  near(length(back.shoulder, back.elbow) + length(back.elbow, back.hand), length(back.shoulder, back.hand));
  assert.ok(length(neutral.shoulder, neutral.elbow) + length(neutral.elbow, neutral.hand) > bend(neutral), 'bent');
  assert.ok(bend(forward) < bend(neutral) && bend(neutral) < bend(back), 'arms open from forward to back');
});

test('a limb bends to the given side and goes straight when out of reach', () => {
  const a = { x: 0, y: 0 };
  const left = limbJoint(a, { x: 0, y: -1 }, 0.6, 0.6, 1);
  near(length(a, left), 0.6);
  assert.ok(left.x > 0, 'side 1 bends left of a to b');
  assert.ok(limbJoint(a, { x: 0, y: -1 }, 0.6, 0.6, -1).x < 0);
  assert.deepEqual(limbJoint(a, { x: 2, y: 0 }, 0.5, 0.5, 1), { x: 1, y: 0 });
});

test('the rider pose eases toward the lean axis with the same path at each frame time', () => {
  const path = (dt: number, lean: -1 | 1): number => {
    let pose = 0;
    for (let i = 0; i < Math.round(0.1 / dt); i++) pose = ease(pose, lean, dt);
    return pose;
  };
  near(path(1 / 30, 1), path(1 / 240, 1), 1e-9);
  assert.ok(path(1 / 60, 1) > 0.5 && path(1 / 60, 1) < 1);
  near(path(1 / 60, -1), -path(1 / 60, 1));
  near(ease(0.4, 0, 10), 0, 1e-6);
});

test('the clearance is zero while a wheel touches, and the height of the lower wheel above the line in the air', () => {
  const track = [
    { x: -50, y: 0 },
    { x: 50, y: 0 },
  ];
  const world = createWorld(track, LEAGUES['175cc'], 1, 0);
  step(world, { throttle: 0, lean: 0 });
  near(clearance(track, world.bike), 0, 1e-6);
  const bike = structuredClone(world.bike);
  bike.rear.y += 2;
  bike.front.y += 0.5;
  assert.equal(clearance(track, bike), 0, 'a wheel in contact');
  bike.rear.contact = bike.front.contact = false;
  near(clearance(track, bike), 0.5, 0.01);
});
