// Physical inputs; sourced values as in physics.yaml. Units kg, m, s, rad.

export const DRY_MASS = 68.5;
export const WHEELBASE = 1.305;
export const WHEEL_RADIUS = 0.33;
export const RIDER_MASS = 75;
export const TYRE_FRICTION = 1.0;
export const TRAVEL = 0.17;
export const GRAVITY = 9.81;

export const WHEEL_MASS = DRY_MASS * 0.05; // 5% dry mass, wheels+tyres
export const FRAME_MASS = DRY_MASS - 2 * WHEEL_MASS; // dry less wheels
export const WHEEL_INERTIA = 0.5 * WHEEL_MASS * WHEEL_RADIUS ** 2; // solid disc
export const FRAME_INERTIA = ((FRAME_MASS + RIDER_MASS) * 1.4 ** 2) / 12; // rod 1.4 m
export const REST_LENGTH = WHEEL_RADIUS; // centre one radius up
export const FREE_LENGTH = REST_LENGTH + TRAVEL / 3; // rest + third travel
export const SPRING_RATE = ((FRAME_MASS + RIDER_MASS) * GRAVITY) / (2 * (TRAVEL / 3)); // sag a third
export const DAMPING = 2.5 * Math.sqrt(SPRING_RATE * WHEEL_MASS); // 1.25x critical, wheel
export const BUMP_RATE = 3 * SPRING_RATE; // travel-top stiffener
export const ROLLING_TORQUE = 0.015 * ((DRY_MASS + RIDER_MASS) * GRAVITY * 0.5) * WHEEL_RADIUS; // 0.015 of load

export interface League {
  peakPower: number;
  wheelTorque: number;
  topSpeed: number;
  leanAccel: number;
  leanSpinLimit: number;
}

export type LeagueName = '100cc' | '175cc' | '220cc' | '325cc';

export const LEAGUES: Record<LeagueName, League> = {
  '100cc': { peakPower: 4100, wheelTorque: 236, topSpeed: 27 / 3.6, leanAccel: 6.2, leanSpinLimit: 2.1 },
  '175cc': { peakPower: 7100, wheelTorque: 413, topSpeed: 27 / 3.6, leanAccel: 5.0, leanSpinLimit: 2.1 },
  '220cc': { peakPower: 9000, wheelTorque: 519, topSpeed: 32 / 3.6, leanAccel: 7.5, leanSpinLimit: 2.1 },
  '325cc': { peakPower: 13300, wheelTorque: 766, topSpeed: 35 / 3.6, leanAccel: 12.5, leanSpinLimit: 8.4 },
};
