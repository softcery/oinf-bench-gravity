// Inputs of trials bike, rider and leagues; sourced values stand; free choices: see physics rationale.

export interface League {
  readonly peakPower: number;
  readonly wheelTorque: number;
  readonly topSpeed: number;
  readonly leanAcceleration: number;
  readonly leanSpinLimit: number;
}

const gravity = 9.81;
const dryMass = 68.5;
const riderMass = 75;
const wheelbase = 1.305;
const wheelRadius = 0.33;
const frictionCoefficient = 1.0;
const suspensionTravel = 0.17;
const frontWheelMass = 2.4; // rim, hub, spokes, tyre, tube
const rearWheelMass = 3.2; // rim, hub, sprocket, spokes, tyre, tube
const boundingLength = wheelbase + 2 * wheelRadius;
const boundingHeight = 1.2; // ground to helmet top
const frameMass = dryMass + riderMass - frontWheelMass - rearWheelMass;
const frameInertia = (frameMass / 12) * (boundingLength * boundingLength + boundingHeight * boundingHeight);
const frameCoMHeight = 0.35; // low trials bike with rider
const frameAnchorHeight = 0.7; // steering head, swingarm pivot
const frontWheelInertia = frontWheelMass * wheelRadius * wheelRadius;
const rearWheelInertia = rearWheelMass * wheelRadius * wheelRadius;
const staticSag = suspensionTravel / 3;
const springRate = (frameMass * gravity) / 2 / staticSag; // half frame weight each
const damperZeta = 0.25;
const damperRate = 2 * damperZeta * Math.sqrt(springRate * (frameMass / 2));
const bumpStopRate = 6 * springRate;
const axleRate = 20000; // stiff rates shake this step; grip shifts wheel 35 mm
const axleZeta = 0.7;
const reducedFront = (frameMass * frontWheelMass) / (frameMass + frontWheelMass);
const reducedRear = (frameMass * rearWheelMass) / (frameMass + rearWheelMass);
const axleDamperFront = 2 * axleZeta * Math.sqrt(axleRate * reducedFront);
const axleDamperRear = 2 * axleZeta * Math.sqrt(axleRate * reducedRear);
const contactRestitution = 0.1; // tenth speed kept into ground
const contactBounceMin = 0.5; // below: ground holds
const rollingResistanceCoefficient = 0.03; // knobby tyre, hard ground
const frontStaticLoad = (frameMass * gravity) / 2 + frontWheelMass * gravity;
const rearStaticLoad = (frameMass * gravity) / 2 + rearWheelMass * gravity;
const rollingTorqueFront = rollingResistanceCoefficient * frontStaticLoad * wheelRadius;
const rollingTorqueRear = rollingResistanceCoefficient * rearStaticLoad * wheelRadius;
const rollingDragScale = 5; // rad/s; drag torque rises below it
const rollingDragFront = rollingTorqueFront / rollingDragScale;
const rollingDragRear = rollingTorqueRear / rollingDragScale;
const freeStrutLength = frameAnchorHeight - wheelRadius + staticSag;
const engineLocalY = wheelRadius - 0.03 - frameCoMHeight; // crank bottom 30 mm above axle line
const engineHalfWidth = 0.2; // half crank width

export const BIKE = {
  gravity,
  dryMass,
  riderMass,
  wheelbase,
  wheelRadius,
  frictionCoefficient,
  suspensionTravel,
  frontWheelMass,
  rearWheelMass,
  frameMass,
  frameInertia,
  frameCoMHeight,
  frameAnchorHeight,
  frontWheelInertia,
  rearWheelInertia,
  staticSag,
  freeStrutLength,
  springRate,
  damperRate,
  bumpStopRate,
  axleRate,
  axleDamperFront,
  axleDamperRear,
  contactRestitution,
  contactBounceMin,
  rollingResistanceCoefficient,
  rollingTorqueFront,
  rollingTorqueRear,
  rollingDragFront,
  rollingDragRear,
  boundingHeight,
  engineLocalY,
  engineHalfWidth,
} as const;

// Leagues of physics.yaml: W, N m, m/s from km/h, rad/s.
export const LEAGUES = {
  '100cc': {
    peakPower: 4100,
    wheelTorque: 236,
    topSpeed: 27 / 3.6,
    leanAcceleration: 6.2,
    leanSpinLimit: 2.1,
  },
  '175cc': {
    peakPower: 7100,
    wheelTorque: 413,
    topSpeed: 27 / 3.6,
    leanAcceleration: 5.0,
    leanSpinLimit: 2.1,
  },
  '220cc': {
    peakPower: 9000,
    wheelTorque: 519,
    topSpeed: 32 / 3.6,
    leanAcceleration: 7.5,
    leanSpinLimit: 2.1,
  },
  '325cc': {
    peakPower: 13300,
    wheelTorque: 766,
    topSpeed: 35 / 3.6,
    leanAcceleration: 12.5,
    leanSpinLimit: 8.4,
  },
} satisfies Record<string, League>;

export type LeagueName = keyof typeof LEAGUES;

// Gravity levels of game.yaml, multiples of g; one list for all layers.
export const GRAVITY_LEVELS = [0.5, 0.75, 1, 1.25, 1.5] as const;
export type GravityLevel = (typeof GRAVITY_LEVELS)[number];
