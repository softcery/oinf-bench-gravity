export type LeagueId = '100cc' | '175cc' | '220cc' | '325cc';

export const GRAVITY_LEVELS = [0.5, 0.75, 1, 1.25, 1.5] as const;

export type GravityLevel = (typeof GRAVITY_LEVELS)[number];

export interface League {
  id: LeagueId;
  peakPowerKw: number;
  wheelTorqueNm: number;
  topSpeedKmh: number;
  leanAcceleration: number;
  leanSpinLimit: number;
}

export const LEAGUES: Record<LeagueId, League> = {
  '100cc': {
    id: '100cc',
    peakPowerKw: 4.1,
    wheelTorqueNm: 236,
    topSpeedKmh: 27,
    leanAcceleration: 6.2,
    leanSpinLimit: 2.1,
  },
  '175cc': {
    id: '175cc',
    peakPowerKw: 7.1,
    wheelTorqueNm: 413,
    topSpeedKmh: 27,
    leanAcceleration: 5.0,
    leanSpinLimit: 2.1,
  },
  '220cc': {
    id: '220cc',
    peakPowerKw: 9.0,
    wheelTorqueNm: 519,
    topSpeedKmh: 32,
    leanAcceleration: 7.5,
    leanSpinLimit: 2.1,
  },
  '325cc': {
    id: '325cc',
    peakPowerKw: 13.3,
    wheelTorqueNm: 766,
    topSpeedKmh: 35,
    leanAcceleration: 12.5,
    leanSpinLimit: 8.4,
  },
};

const dryMass = 68.5;
const riderMass = 75;
const wheelbase = 1.305;
const wheelRadius = 0.33;
const travel = 0.17;
const friction = 1.0;
const gravity = 9.81;

const frameMass = dryMass + riderMass;
const wheelMassFront = dryMass * 0.065;
const wheelMassRear = dryMass * 0.09;
const totalMass = frameMass + wheelMassFront + wheelMassRear;
const wheelInertiaFront = 0.75 * wheelMassFront * wheelRadius * wheelRadius;
const wheelInertiaRear = 0.75 * wheelMassRear * wheelRadius * wheelRadius;
const frameInertia = (dryMass * wheelbase * wheelbase) / 12 + riderMass * (0.25 * wheelbase) ** 2;
const frameComHeight = wheelRadius + 0.15;
const frameComDrop = wheelRadius * 2 - frameComHeight;
const axisTilt = Math.atan(wheelRadius / wheelbase);
const staticSag = travel / 3;
const springRate = (frameMass * gravity * Math.cos(axisTilt)) / (2 * staticSag);
const dampingRatio = 0.7;
const damperRateFront = 2 * dampingRatio * Math.sqrt(springRate * wheelMassFront);
const damperRateRear = 2 * dampingRatio * Math.sqrt(springRate * wheelMassRear);
const restLength = wheelRadius / Math.cos(axisTilt) + staticSag;
const rollingResistanceTorque = (friction / 20) * ((totalMass * gravity) / 2) * wheelRadius;
const contactRestitution = 0.05;
const brakeTorque = 0.35 * friction * totalMass * gravity * wheelRadius;
const groundLeanBackFactor = 24;

export const PHYSICAL_INPUTS = {
  dryMass,
  riderMass,
  wheelbase,
  wheelRadius,
  frontTyre: '2.75-21',
  rearTyre: '4.00-18',
  travel,
  friction,
  gravity,
  frameMass,
  wheelMassFront,
  wheelMassRear,
  totalMass,
  wheelInertiaFront,
  wheelInertiaRear,
  frameInertia,
  frameComHeight,
  frameComDrop,
  axisTilt,
  staticSag,
  springRate,
  dampingRatio,
  damperRateFront,
  damperRateRear,
  restLength,
  rollingResistanceTorque,
  contactRestitution,
  brakeTorque,
  groundLeanBackFactor,
} as const;

export const DERIVATIONS: Record<string, string> = {
  frameMass: 'dry mass plus rider mass',
  wheelMassFront: '6.5 percent of dry bike mass for the lighter front wheel',
  wheelMassRear: '9 percent of dry bike mass for the heavier rear wheel',
  totalMass: 'frame mass plus both wheel masses',
  wheelInertiaFront: '0.75 times front wheel mass times wheel radius squared',
  wheelInertiaRear: '0.75 times rear wheel mass times wheel radius squared',
  frameInertia: 'uniform frame rod over wheelbase plus rider mass at quarter wheelbase from centre',
  frameComHeight: 'wheel radius plus 0.15 m above the ground',
  frameComDrop: 'twice wheel radius minus centre of mass height',
  axisTilt: 'arctangent of wheel radius over wheelbase',
  staticSag: 'one third of suspension travel',
  springRate: 'frame weight per wheel times axis tilt cosine divided by static sag',
  dampingRatio: '0.7 of critical damping for at most one suspension overshoot',
  damperRateFront: 'twice damping ratio times square root of spring rate times front wheel mass',
  damperRateRear: 'twice damping ratio times square root of spring rate times rear wheel mass',
  restLength: 'wheel radius over axis tilt cosine plus static sag',
  rollingResistanceTorque: 'at 1G, friction over 20 times half total weight times wheel radius',
  contactRestitution: '5 percent of normal speed returned by a ground contact',
  brakeTorque: '0.35 times friction times total weight at 1G times wheel radius for each wheel',
  groundLeanBackFactor: 'wheelie assist multiplier of the air lean torque while a wheel touches the track',
};
