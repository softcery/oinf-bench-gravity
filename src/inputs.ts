// Physical inputs of a trials bike and its rider. Units: m, kg, s, rad.

const dryMass = 68.5;
const wheelbase = 1.305;
const wheelRadius = 0.33;
const riderMass = 75;
const tyreFriction = 1.0;
const travel = 0.17;
const sagFraction = 1 / 3;
const throttleRamp = 0.2;
const gravityBase = 9.81; // at gravity level 1

// Derived, each from sourced inputs.

const wheelMass = 0.05 * dryMass; // 5 percent of dry mass
const frameMass = dryMass - 2 * wheelMass + riderMass; // frame body with rider
const frameInertia = (frameMass * wheelbase * wheelbase) / 12; // rod of the wheelbase
const wheelInertia = wheelMass * wheelRadius * wheelRadius; // hoop of mass at radius
const springRate = (3 * frameMass * gravityBase) / (2 * travel); // load sags one third of travel
const springFreeLength = 0.3;
const restLength = springFreeLength - travel * sagFraction; // length at rest
const damperRate = Math.sqrt((springRate * frameMass) / 2); // half of critical damping
const rollingResist = 0.02; // tyre rolling resistance

export interface BikeInputs {
  dryMass: number;
  wheelbase: number;
  wheelRadius: number;
  riderMass: number;
  tyreFriction: number;
  travel: number;
  sagFraction: number;
  throttleRamp: number;
  gravityBase: number;
  wheelMass: number;
  frameMass: number;
  frameInertia: number;
  wheelInertia: number;
  springRate: number;
  springFreeLength: number;
  restLength: number;
  damperRate: number;
  rollingResist: number;
}

export const bikeInputs: BikeInputs = {
  dryMass,
  wheelbase,
  wheelRadius,
  riderMass,
  tyreFriction,
  travel,
  sagFraction,
  throttleRamp,
  gravityBase,
  wheelMass,
  frameMass,
  frameInertia,
  wheelInertia,
  springRate,
  springFreeLength,
  restLength,
  damperRate,
  rollingResist,
};

export type LeagueName = '100cc' | '175cc' | '220cc' | '325cc';

// Gravity levels of the game setting, multiples of gravity base.
export const gravityLevels: readonly number[] = [0.5, 0.75, 1, 1.25, 1.5];

// League values in W, N m, km/h and rad.
export interface League {
  name: LeagueName;
  peakPower: number;
  wheelTorque: number;
  topSpeed: number;
  topSpeedMs: number; // derived: topSpeed / 3.6
  leanAccel: number;
  leanSpinLimit: number;
}

export const leagues: readonly League[] = [
  {
    name: '100cc',
    peakPower: 4100,
    wheelTorque: 236,
    topSpeed: 27,
    topSpeedMs: 27 / 3.6,
    leanAccel: 6.2,
    leanSpinLimit: 2.1,
  },
  {
    name: '175cc',
    peakPower: 7100,
    wheelTorque: 413,
    topSpeed: 27,
    topSpeedMs: 27 / 3.6,
    leanAccel: 5.0,
    leanSpinLimit: 2.1,
  },
  {
    name: '220cc',
    peakPower: 9000,
    wheelTorque: 519,
    topSpeed: 32,
    topSpeedMs: 32 / 3.6,
    leanAccel: 7.5,
    leanSpinLimit: 2.1,
  },
  {
    name: '325cc',
    peakPower: 13300,
    wheelTorque: 766,
    topSpeed: 35,
    topSpeedMs: 35 / 3.6,
    leanAccel: 12.5,
    leanSpinLimit: 8.4,
  },
];
