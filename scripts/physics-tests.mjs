// Headless checks for the physics-01 acceptances. Node runs the TypeScript sources directly.
import assert from 'node:assert/strict';
import { BIKE_INPUTS, EARTH_GRAVITY_MS2, LEAGUES } from '../src/bike-inputs.ts';
import { FIXED_STEP_S, FREE_LENGTHS, HOME_LENGTHS, NO_CONTROLS, Track, World } from '../src/physics.ts';

let passed = 0;
function check(name, fn) {
  fn();
  passed++;
  console.log(`ok ${name}`);
}

function flatTrack(from, to, step = 1) {
  const t = new Track();
  for (let x = from; x <= to + 1e-9; x += step) t.append(x, 0);
  return t;
}

function stepSeconds(w, seconds) {
  const n = Math.round(seconds / w.stepS);
  for (let i = 0; i < n; i++) w.step();
}

// Acceptance 1: sourced values hold physics.yaml unchanged.
check('sourced masses and sizes', () => {
  assert.equal(BIKE_INPUTS.dryMassKg, 68.5);
  assert.equal(BIKE_INPUTS.riderMassKg, 75);
  assert.equal(BIKE_INPUTS.wheelbaseM, 1.305);
  assert.equal(BIKE_INPUTS.wheelRadiusM, 0.33);
  assert.equal(BIKE_INPUTS.frictionMu, 1.0);
  assert.equal(BIKE_INPUTS.travelM, 0.17);
  assert.equal(EARTH_GRAVITY_MS2, 9.81);
});

check('league table', () => {
  const expect = [
    ['cc100', 4100, 236, 27 / 3.6, 6.2, 2.1],
    ['cc175', 7100, 413, 27 / 3.6, 5.0, 2.1],
    ['cc220', 9000, 519, 32 / 3.6, 7.5, 2.1],
    ['cc325', 13300, 766, 35 / 3.6, 12.5, 8.4],
  ];
  for (const [key, power, torque, speed, lean, leanSpin] of expect) {
    const l = LEAGUES[key];
    assert.ok(l, `league ${key} exists`);
    assert.equal(l.peakPowerW, power);
    assert.equal(l.wheelTorqueNm, torque);
    assert.equal(l.topSpeedMs, speed);
    assert.equal(l.leanAccelRadS2, lean);
    assert.equal(l.leanSpinLimitRadS, leanSpin);
  }
});

check('derived inputs stay physical', () => {
  const total = BIKE_INPUTS.dryMassKg + BIKE_INPUTS.riderMassKg;
  assert.equal(BIKE_INPUTS.frameMassKg + 2 * BIKE_INPUTS.wheelMassKg, total);
  for (const v of [
    BIKE_INPUTS.wheelMassKg,
    BIKE_INPUTS.frameMassKg,
    BIKE_INPUTS.wheelInertiaKgM2,
    BIKE_INPUTS.frameInertiaKgM2,
    BIKE_INPUTS.springRateNPerM[0],
    BIKE_INPUTS.damperNsPerM[0],
    BIKE_INPUTS.rollingTorqueNm,
  ]) {
    assert.ok(v > 0, 'derived input positive');
  }
});

// Track line rules.
check('track x strictly increases', () => {
  const t = new Track();
  t.append(0, 0);
  t.append(1, 0.1);
  assert.throws(() => t.append(1, 0.2));
  assert.throws(() => t.append(-1, 0));
  assert.equal(t.points.length, 2);
});

check('track height interpolates', () => {
  const t = new Track();
  t.append(0, 0);
  t.append(2, 1);
  assert.equal(t.yAt(1), 0.5);
  assert.equal(t.yAt(-5), 0);
  assert.equal(t.yAt(9), 1);
});

// The world starts with the bike at rest on the line.
check('world starts at rest on the line', () => {
  const w = new World(flatTrack(-10, 10));
  const b = w.bike;
  assert.equal(b.frameVX, 0);
  assert.equal(b.frameVY, 0);
  assert.equal(b.frameOmega, 0);
  assert.deepEqual(b.wheelLenRate, [0, 0]);
  assert.deepEqual(b.wheelSpinRate, [0, 0]);
  assert.ok(Math.abs(b.wheelCenter(0).y - 0.33) < 1e-9);
  assert.ok(Math.abs(b.wheelCenter(1).y - 0.33) < 1e-9);
  assert.deepEqual(b.wheelLen, [...HOME_LENGTHS]);
});

// Acceptance 2: at rest with the rider, each spring sags one third of the travel within 10 percent.
check('static sag is one third of travel within 10 pct', () => {
  const w = new World(flatTrack(-10, 10));
  stepSeconds(w, 4);
  const target = BIKE_INPUTS.travelM / 3;
  for (const i of [0, 1]) {
    const sag = FREE_LENGTHS[i] - w.bike.wheelLen[i];
    assert.ok(Math.abs(sag - target) <= 0.1 * target, `wheel ${i} sag ${sag} vs ${target}`);
  }
  // And it stays there: no drift, no buzz.
  const fy = w.bike.frameY;
  stepSeconds(w, 10);
  assert.ok(Math.abs(w.bike.frameY - fy) < 1e-6, 'no static drift');
});

// Acceptance 3: dropped from 0.5 m, the bike comes to rest with one bounce at most.
check('drop from 0.5 m settles with at most one bounce', () => {
  const w = new World(flatTrack(-10, 10));
  const b = w.bike;
  b.frameY += 0.5;
  let touched = false;
  let airTime = 0;
  let rise = 0;
  let bounces = 0;
  let maxOverlap = 0;
  let restTime = -1;
  const total = Math.round(10 / w.stepS);
  for (let i = 0; i < total; i++) {
    w.step();
    const overlap0 = 0.33 - b.wheelCenter(0).y;
    const overlap1 = 0.33 - b.wheelCenter(1).y;
    maxOverlap = Math.max(maxOverlap, overlap0, overlap1);
    const low = overlap0 > -0.005 && overlap1 > -0.005;
    if (!touched && low) touched = true;
    if (touched) {
      const airborne = b.wheelCenter(0).y > 0.345 && b.wheelCenter(1).y > 0.345;
      if (airborne) {
        airTime += w.stepS;
        rise = Math.max(rise, b.frameY - 0.55);
      } else if (airTime > 0) {
        if (airTime > 0.08 || rise > 0.01) bounces++;
        airTime = 0;
        rise = 0;
      }
      const speed = Math.hypot(b.frameVX, b.frameVY);
      if (restTime < 0 && low && speed < 0.02 && i * w.stepS > 1) restTime = i * w.stepS;
    }
  }
  assert.ok(bounces <= 1, `bounces ${bounces}`);
  assert.ok(restTime > 0, 'comes to rest');
  assert.ok(maxOverlap < 0.01, `overlap ${maxOverlap} m stays shallow`);
  const target = BIKE_INPUTS.travelM / 3;
  for (const i of [0, 1]) {
    const sag = FREE_LENGTHS[i] - b.wheelLen[i];
    assert.ok(Math.abs(sag - target) <= 0.1 * target, `final sag wheel ${i}`);
  }
});

// Acceptance 4: pushed to 5 m/s, the bike rolls on for 3 s or more and slows to a stop.
check('roll at 5 m/s lasts 3 s and slows to a stop', () => {
  const w = new World(flatTrack(-10, 400));
  const b = w.bike;
  b.frameVX = 5;
  b.wheelSpinRate = [5 / BIKE_INPUTS.wheelRadiusM, 5 / BIKE_INPUTS.wheelRadiusM];
  let speedAt3 = 0;
  let stopTime = -1;
  let maxSlip = 0;
  const total = Math.round(45 / w.stepS);
  for (let i = 0; i < total; i++) {
    w.step();
    const t = (i + 1) * w.stepS;
    if (Math.abs(t - 3) < w.stepS / 2) speedAt3 = Math.abs(b.frameVX);
    const slip = Math.abs(b.frameVX - b.wheelSpinRate[0] * BIKE_INPUTS.wheelRadiusM);
    if (t < 20) maxSlip = Math.max(maxSlip, slip);
    if (stopTime < 0 && Math.abs(b.frameVX) < 0.05) stopTime = t;
  }
  assert.ok(speedAt3 > 3, `still rolling at 3 s: ${speedAt3} m/s`);
  assert.ok(stopTime > 0, 'slows to a stop');
  assert.ok(b.frameX < 390, 'stays on the track');
  assert.ok(maxSlip < 0.5, `grip holds the roll, slip ${maxSlip}`);
});

// Same control sequence gives the same ride.
check('runs are deterministic', () => {
  const mk = () => {
    const w = new World(flatTrack(-10, 400));
    w.bike.frameVX = 5;
    w.bike.wheelSpinRate = [5 / 0.33, 5 / 0.33];
    return w;
  };
  const a = mk();
  const b = mk();
  stepSeconds(a, 10);
  stepSeconds(b, 10);
  const snap = (w) => JSON.stringify([w.bike.state(), w.bike.rates()]);
  assert.equal(snap(a), snap(b));
});

// Gravity acts as 9.81 times the gravity level.
check('gravity scales with the level', () => {
  const fall = (level) => {
    const w = new World(flatTrack(-10, 10), LEAGUES.cc175, level);
    w.bike.frameY += 5;
    stepSeconds(w, 0.5);
    return w.bike.frameVY;
  };
  const g1 = fall(1);
  const g2 = fall(2);
  assert.ok(Math.abs(g2 / g1 - 2) < 0.02, `ratio ${g2 / g1}`);
});

// Limits: the controls do not act until physics-02.
check('controls stay inert in physics-01', () => {
  const a = new World(flatTrack(-10, 10));
  const b = new World(flatTrack(-10, 10));
  stepSeconds(a, 2);
  for (let i = 0; i < Math.round(2 / a.stepS); i++) b.step({ throttle: 1, lean: -1 });
  const snap = (w) => JSON.stringify([w.bike.state(), w.bike.rates()]);
  assert.equal(snap(a), snap(b));
  assert.deepEqual(NO_CONTROLS, { throttle: 0, lean: 0 });
});

console.log(`\n${passed} checks passed, fixed step ${FIXED_STEP_S.toFixed(6)} s`);
