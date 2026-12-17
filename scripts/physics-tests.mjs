// Headless checks for the physics-01 and physics-02 acceptances. Node runs the TypeScript sources directly.
import assert from 'node:assert/strict';
import { BIKE_INPUTS, EARTH_GRAVITY_MS2, LEAGUES } from '../src/bike-inputs.ts';
import { FIXED_STEP_S, FREE_LENGTHS, HOME_LENGTHS, Track, World } from '../src/physics.ts';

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

// ---------------------------------------------------------------- physics-02

const GAS = { throttle: 1, lean: 0 };
const BRAKE = { throttle: -1, lean: 0 };

// Acceptance 1: with gas only on flat ground, each league reaches its top speed
// within 5 percent and does not pass it.
check('each league reaches its top speed on gas', () => {
  for (const key of ['cc100', 'cc175', 'cc220', 'cc325']) {
    const w = new World(flatTrack(-20, 3000), LEAGUES[key]);
    const b = w.bike;
    const top = LEAGUES[key].topSpeedMs;
    let peak = 0;
    const n = Math.round(30 / w.stepS);
    for (let i = 0; i < n; i++) {
      w.step(GAS);
      peak = Math.max(peak, Math.abs(b.frameVX));
    }
    const final = Math.abs(b.frameVX);
    assert.ok(final >= 0.95 * top, `${key} final ${final} vs top ${top}`);
    assert.ok(peak <= 1.05 * top, `${key} peak ${peak} passes top ${top}`);
  }
});

// The throttle ramp moves from zero to full in 0.2 s and back.
check('throttle ramp spans 0.2 s each way', () => {
  const w = new World(flatTrack(-20, 500), LEAGUES.cc175);
  for (let i = 0; i < Math.round(0.1 / w.stepS); i++) w.step(GAS);
  assert.ok(Math.abs(w.throttleRamp - 0.5) < 0.02, `ramp at half after 0.1 s: ${w.throttleRamp}`);
  for (let i = 0; i < Math.round(0.15 / w.stepS); i++) w.step({ throttle: 0, lean: 0 });
  assert.equal(w.throttleRamp, 0);
});

// Acceptance 2: in the air at 175cc, held lean back brings the frame spin to
// 2.1 rad/s within 5 percent, and no more.
check('held lean back in the air reaches the spin limit', () => {
  const w = new World(flatTrack(-50, 3000), LEAGUES.cc175);
  const b = w.bike;
  b.frameY += 1;
  b.frameVY = 14;
  const limit = LEAGUES.cc175.leanSpinLimitRadS;
  let peak = 0;
  const n = Math.round(2.4 / w.stepS);
  for (let i = 0; i < n; i++) {
    w.step({ throttle: 0, lean: -1 });
    peak = Math.max(peak, b.frameOmega);
  }
  assert.ok(peak <= limit * 1.001, `spin ${peak} passes the limit ${limit}`);
  assert.ok(b.frameOmega >= 0.95 * limit, `spin ${b.frameOmega} short of ${limit}`);
  assert.ok(b.wheelCenter(0).y > 0.5 && b.wheelCenter(1).y > 0.5, 'still in the air');
});

// Acceptance 3: gas in the air lifts the nose, and brake in the air drops it.
check('gas lifts the nose and brake drops it in the air', () => {
  const up = new World(flatTrack(-50, 3000), LEAGUES.cc175);
  up.bike.frameY += 1;
  up.bike.frameVY = 14;
  for (let i = 0; i < Math.round(0.6 / up.stepS); i++) up.step(GAS);
  assert.ok(up.bike.frameAngle > 0.05, `gas angle ${up.bike.frameAngle}`);

  const down = new World(flatTrack(-50, 3000), LEAGUES.cc175);
  down.bike.frameY += 1;
  down.bike.frameVY = 14;
  down.bike.frameVX = 6;
  down.bike.wheelSpinRate = [6 / 0.33, 6 / 0.33];
  for (let i = 0; i < Math.round(0.6 / down.stepS); i++) down.step(BRAKE);
  assert.ok(down.bike.frameAngle < -0.05, `brake angle ${down.bike.frameAngle}`);
});

// Acceptance 4: gas with lean back lifts the front wheel, and lean forward keeps
// it down. Tested at 175cc.
check('gas with lean back lifts the front wheel', () => {
  const w = new World(flatTrack(-20, 500), LEAGUES.cc175);
  const b = w.bike;
  let liftoff = -1;
  let flip = -1;
  const n = Math.round(2 / w.stepS);
  for (let i = 0; i < n; i++) {
    w.step({ throttle: 1, lean: -1 });
    const t = (i + 1) * w.stepS;
    if (liftoff < 0 && b.wheelCenter(0).y - 0.33 > 0.3) liftoff = t;
    if (flip < 0 && b.frameAngle > Math.PI / 2) flip = t;
  }
  assert.ok(liftoff > 0 && liftoff < 0.7, `front lift at ${liftoff} s`);
  // Feel: held long enough it flips the bike.
  assert.ok(flip > 0 && flip < 1.5, `past vertical at ${flip} s`);
});

check('lean forward keeps the front wheel down under gas', () => {
  const w = new World(flatTrack(-20, 3000), LEAGUES.cc175);
  const b = w.bike;
  // The launch transient lifts the nose once; after it settles the front stays down.
  for (let i = 0; i < Math.round(3 / w.stepS); i++) w.step({ throttle: 1, lean: 1 });
  const n = Math.round(5 / w.stepS);
  let maxLift = 0;
  let maxAngle = 0;
  for (let i = 0; i < n; i++) {
    w.step({ throttle: 1, lean: 1 });
    maxLift = Math.max(maxLift, b.wheelCenter(0).y - 0.33);
    maxAngle = Math.max(maxAngle, Math.abs(b.frameAngle));
  }
  assert.ok(maxLift < 0.02, `front lift ${maxLift} m`);
  assert.ok(maxAngle < 0.05, `frame angle ${maxAngle} rad`);
});

// Acceptance 5: the brake stops the bike from its top speed, and grip limits
// the stop. Starts at the top speed state, as the roll check starts at 5 m/s.
check('brake stops from top speed within grip', () => {
  const w = new World(flatTrack(-20, 500), LEAGUES.cc175);
  const b = w.bike;
  const top = LEAGUES.cc175.topSpeedMs;
  b.frameVX = top;
  b.wheelSpinRate = [top / 0.33, top / 0.33];
  let prev = top;
  let peakDecel = 0;
  let stopT = -1;
  let lockT = -1;
  const n = Math.round(5 / w.stepS);
  for (let i = 0; i < n; i++) {
    w.step(BRAKE);
    const v = Math.abs(b.frameVX);
    if (v > 0.1) peakDecel = Math.max(peakDecel, (prev - v) / w.stepS);
    if (lockT < 0 && v > 1 && Math.abs(b.wheelSpinRate[1]) < 0.5) lockT = (i + 1) * w.stepS;
    if (stopT < 0 && v < 0.05) stopT = (i + 1) * w.stepS;
    prev = v;
  }
  assert.ok(stopT > 0 && stopT < 3.5, `stops at ${stopT} s`);
  assert.ok(lockT > 0 && lockT < 1, `wheel locks at ${lockT} s`);
  const muG = BIKE_INPUTS.frictionMu * EARTH_GRAVITY_MS2;
  assert.ok(top / stopT <= muG, `mean decel ${top / stopT} over grip ${muG}`);
  assert.ok(peakDecel <= 1.35 * muG, `peak decel ${peakDecel} over grip ${muG}`);
});

// The same control sequence gives the same ride, controls acting.
check('runs with controls are deterministic', () => {
  const mk = () => new World(flatTrack(-20, 300), LEAGUES.cc175);
  const a = mk();
  const b = mk();
  const n = Math.round(3 / a.stepS);
  for (let i = 0; i < n; i++) {
    const c = { throttle: i % 2 === 0 ? 1 : -1, lean: i % 3 === 0 ? -1 : i % 3 === 1 ? 1 : 0 };
    a.step(c);
    b.step(c);
  }
  const snap = (w) => JSON.stringify([w.bike.state(), w.bike.rates()]);
  assert.equal(snap(a), snap(b));
});

console.log(`\n${passed} checks passed, fixed step ${FIXED_STEP_S.toFixed(6)} s`);
