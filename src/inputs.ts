export interface League {
  power: number;
  torque: number;
  topSpeed: number;
  leanAccel: number;
  leanSpinLimit: number;
}

export type LeagueId = '100cc' | '175cc' | '220cc' | '325cc';

// W, N m, m/s, rad/s2, rad/s
export const LEAGUES: Record<LeagueId, League> = {
  '100cc': { power: 4100, torque: 236, topSpeed: 27 / 3.6, leanAccel: 6.2, leanSpinLimit: 2.1 },
  '175cc': { power: 7100, torque: 413, topSpeed: 27 / 3.6, leanAccel: 5.0, leanSpinLimit: 2.1 },
  '220cc': { power: 9000, torque: 519, topSpeed: 32 / 3.6, leanAccel: 7.5, leanSpinLimit: 2.1 },
  '325cc': { power: 13300, torque: 766, topSpeed: 35 / 3.6, leanAccel: 12.5, leanSpinLimit: 8.4 },
};

export const GRAVITY = 9.81;

const dryMass = 68.5;
const riderMass = 75;
const wheelbase = 1.305;
const wheelRadius = 0.33;
const friction = 1.0;
const travel = 0.17;
const sag = travel / 3; // third travel
const wheelMass = 0.05 * dryMass; // 5% dry mass
const frameMass = dryMass + riderMass - 2 * wheelMass; // wheels excluded
const wheelInertia = 0.75 * wheelMass * wheelRadius ** 2; // disc rim, hoop tyre
const frameInertia = (frameMass * (wheelbase ** 2 + 0.5 ** 2)) / 12; // plate, 0.5 m
const anchorHeight = 0.25; // above wheel
const springRate = ((frameMass / 2) * GRAVITY) / sag; // half frame over sag
const damping = 1.1 * Math.sqrt(2 * springRate * frameMass); // 1.1 critical
const rolling = 0.02; // rolling c
const ramp = 0.2; // s (gd2004)
const step = 1 / 120; // 12 per suspension period
const restitution = 0.1; // keeps 10%
const bounceSlop = 0.1; // kill impact under 1 m/s
const subTravel = wheelRadius / 100; // 1% wheel radius
const subMax = 16; // substep cap

export const BIKE = Object.freeze({
  dryMass,
  riderMass,
  wheelbase,
  wheelRadius,
  friction,
  travel,
  sag,
  wheelMass,
  frameMass,
  wheelInertia,
  frameInertia,
  anchorHeight,
  springRate,
  damping,
  rolling,
  ramp,
  step,
  restitution,
  bounceSlop,
  subTravel,
  subMax,
});
