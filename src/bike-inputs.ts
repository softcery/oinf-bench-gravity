// Bike physical inputs. Sources in physics.yaml references.

export const EARTH_GRAVITY_MS2 = 9.81;

// League of physics.yaml. Speeds: km/h / 3.6.
export interface League {
  peakPowerW: number;
  wheelTorqueNm: number;
  topSpeedMs: number;
  leanAccelRadS2: number;
  leanSpinLimitRadS: number;
}

export const LEAGUES = {
  cc100: { peakPowerW: 4100, wheelTorqueNm: 236, topSpeedMs: 27 / 3.6, leanAccelRadS2: 6.2, leanSpinLimitRadS: 2.1 },
  cc175: { peakPowerW: 7100, wheelTorqueNm: 413, topSpeedMs: 27 / 3.6, leanAccelRadS2: 5.0, leanSpinLimitRadS: 2.1 },
  cc220: { peakPowerW: 9000, wheelTorqueNm: 519, topSpeedMs: 32 / 3.6, leanAccelRadS2: 7.5, leanSpinLimitRadS: 2.1 },
  cc325: { peakPowerW: 13300, wheelTorqueNm: 766, topSpeedMs: 35 / 3.6, leanAccelRadS2: 12.5, leanSpinLimitRadS: 8.4 },
} satisfies Record<string, League>;

export interface BikeInputs {
  dryMassKg: number;
  riderMassKg: number;
  wheelbaseM: number;
  wheelRadiusM: number;
  frictionMu: number;
  travelM: number;
  wheelMassKg: number;
  frameMassKg: number;
  wheelInertiaKgM2: number;
  frameInertiaKgM2: number;
  springRateNPerM: [number, number];
  damperNsPerM: [number, number];
  rollingTorqueNm: number;
  brakeTorqueNm: number;
}

const DRY = 68.5;
const RIDER = 75;
const WHEELBASE = 1.305;
const RADIUS = 0.33;
const MU = 1.0;
const TRAVEL = 0.17;

// Derived: wheel = 5 pct dry mass; frame = dry + rider - 2 wheels.
const WHEEL_MASS = 0.05 * DRY;
const FRAME_MASS = DRY + RIDER - 2 * WHEEL_MASS;
const TOTAL_MASS = DRY + RIDER;

// Derived inertias: wheel 0.75 m r2; frame rod M L2/12.
const WHEEL_INERTIA = 0.75 * WHEEL_MASS * RADIUS * RADIUS;
const FRAME_INERTIA = (FRAME_MASS * WHEELBASE * WHEELBASE) / 12;

// Derived: spring carries half frame weight at sag travel/3; rate = load/sag.
// Damper 1.5 sqrt(k m), 0.75 critical on landing mass.
const STATIC_LOAD_N = (FRAME_MASS * EARTH_GRAVITY_MS2) / 2;
const SPRING_RATE = STATIC_LOAD_N / (TRAVEL / 3);
const DAMPER = 1.5 * Math.sqrt(SPRING_RATE * (WHEEL_MASS + FRAME_MASS / 2));
// Derived: rolling torque = 0.02 * half total weight * radius.
const ROLLING_TORQUE = 0.02 * ((TOTAL_MASS * EARTH_GRAVITY_MS2) / 2) * RADIUS;
// Derived: brake 1.5 x grip torque at half weight; brake locks wheel, grip caps stop.
const BRAKE_TORQUE = 1.5 * MU * ((TOTAL_MASS * EARTH_GRAVITY_MS2) / 2) * RADIUS;

export const BIKE_INPUTS: BikeInputs = {
  dryMassKg: DRY,
  riderMassKg: RIDER,
  wheelbaseM: WHEELBASE,
  wheelRadiusM: RADIUS,
  frictionMu: MU,
  travelM: TRAVEL,
  wheelMassKg: WHEEL_MASS,
  frameMassKg: FRAME_MASS,
  wheelInertiaKgM2: WHEEL_INERTIA,
  frameInertiaKgM2: FRAME_INERTIA,
  springRateNPerM: [SPRING_RATE, SPRING_RATE],
  damperNsPerM: [DAMPER, DAMPER],
  rollingTorqueNm: ROLLING_TORQUE,
  brakeTorqueNm: BRAKE_TORQUE,
};
