// Inputs of docs/spec/physics.yaml.

// Sourced, unchanged.
export const DRY_MASS = 68.5; // kg, beta2015
export const WHEELBASE = 1.305; // m, beta2015
export const WHEEL_RADIUS = 0.33; // m, beta2015
export const RIDER_MASS = 75; // kg, eu168
export const TYRE_FRICTION = 1.0;
export const TRAVEL = 0.17; // m, montesa2026
export const GRAVITY = 9.81; // m/s^2 per level

// Derived inputs.
export const TYRE_WIDTH_FRONT = 2.75 * 0.0254; // m, 2.75 in
export const TYRE_WIDTH_REAR = 4.0 * 0.0254; // m, 4.00 in
export const WHEEL_MASS_FRONT = (DRY_MASS * 0.08 * TYRE_WIDTH_FRONT) / (TYRE_WIDTH_FRONT + TYRE_WIDTH_REAR); // kg, 8% dry by width
export const WHEEL_MASS_REAR = (DRY_MASS * 0.08 * TYRE_WIDTH_REAR) / (TYRE_WIDTH_FRONT + TYRE_WIDTH_REAR); // kg, 8% dry by width
export const FRAME_MASS = DRY_MASS + RIDER_MASS - WHEEL_MASS_FRONT - WHEEL_MASS_REAR; // kg, dry + rider - wheels
export const TOTAL_MASS = DRY_MASS + RIDER_MASS; // kg, dry + rider
export const FRAME_INERTIA = (FRAME_MASS * WHEELBASE * WHEELBASE) / 12; // kg m^2, rod about centre
export const WHEEL_INERTIA_FRONT = WHEEL_MASS_FRONT * WHEEL_RADIUS * WHEEL_RADIUS; // kg m^2, hoop
export const WHEEL_INERTIA_REAR = WHEEL_MASS_REAR * WHEEL_RADIUS * WHEEL_RADIUS; // kg m^2, hoop
export const SAG = TRAVEL / 3; // m, third of travel
export const SPRING_LENGTH = 0.3; // m, gauge
export const ROLLING_RESISTANCE = 0.03; // loose ground
export const SPIN_EPS = 0.1; // rad/s, band
// Pitch inertia of whole bike about rear contact at rest.
export const PITCH_INERTIA =
  FRAME_INERTIA +
  FRAME_MASS * ((WHEELBASE / 2) ** 2 + (WHEEL_RADIUS + SPRING_LENGTH - SAG) ** 2) +
  WHEEL_INERTIA_FRONT +
  WHEEL_MASS_FRONT * (WHEELBASE ** 2 + WHEEL_RADIUS ** 2) +
  WHEEL_INERTIA_REAR +
  WHEEL_MASS_REAR * WHEEL_RADIUS ** 2;

// Arcade inputs.
export const THROTTLE_RAMP_TIME = 0.2; // s, gd2004 arcade ramp

export function springRate(gravity: number): number {
  return (FRAME_MASS * gravity) / (2 * SAG); // N/m, two springs at sag
}

export function damperRate(gravity: number): number {
  return 2 * Math.sqrt((springRate(gravity) * FRAME_MASS) / 2); // N s/m, critical
}

export function rollingTorque(gravity: number): number {
  return (ROLLING_RESISTANCE * TOTAL_MASS * gravity * WHEEL_RADIUS) / 2; // N m, per wheel load
}

export interface LeagueValues {
  peakPower: number; // W
  wheelTorque: number; // N m
  topSpeed: number; // m/s
  leanAccel: number; // rad/s^2
  leanSpinLimit: number; // rad/s
}

export type LeagueName = '100cc' | '175cc' | '220cc' | '325cc';

export const LEAGUES: Record<LeagueName, LeagueValues> = {
  '100cc': { peakPower: 4100, wheelTorque: 236, topSpeed: 27 / 3.6, leanAccel: 6.2, leanSpinLimit: 2.1 },
  '175cc': { peakPower: 7100, wheelTorque: 413, topSpeed: 27 / 3.6, leanAccel: 5.0, leanSpinLimit: 2.1 },
  '220cc': { peakPower: 9000, wheelTorque: 519, topSpeed: 32 / 3.6, leanAccel: 7.5, leanSpinLimit: 2.1 },
  '325cc': { peakPower: 13300, wheelTorque: 766, topSpeed: 35 / 3.6, leanAccel: 12.5, leanSpinLimit: 8.4 },
};
