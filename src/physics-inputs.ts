// Sourced values stay unchanged; derived values are formulas over them.

export type LeagueName = '100cc' | '175cc' | '220cc' | '325cc';

export type LeagueValues = {
  peakPowerW: number;
  wheelTorqueNm: number;
  topSpeedMs: number;
  leanAccelRadS2: number;
  leanSpinLimitRadS: number;
};

export const LEAGUES: Record<LeagueName, LeagueValues> = {
  '100cc': { peakPowerW: 4100, wheelTorqueNm: 236, topSpeedMs: 27 / 3.6, leanAccelRadS2: 6.2, leanSpinLimitRadS: 2.1 },
  '175cc': { peakPowerW: 7100, wheelTorqueNm: 413, topSpeedMs: 27 / 3.6, leanAccelRadS2: 5.0, leanSpinLimitRadS: 2.1 },
  '220cc': { peakPowerW: 9000, wheelTorqueNm: 519, topSpeedMs: 32 / 3.6, leanAccelRadS2: 7.5, leanSpinLimitRadS: 2.1 },
  '325cc': {
    peakPowerW: 13300,
    wheelTorqueNm: 766,
    topSpeedMs: 35 / 3.6,
    leanAccelRadS2: 12.5,
    leanSpinLimitRadS: 8.4,
  },
};

export const DRY_MASS_KG = 68.5; // beta2015
export const WHEELBASE_M = 1.305; // beta2015
export const WHEEL_RADIUS_M = 0.33; // beta2015
export const RIDER_MASS_KG = 75; // eu168
export const TYRE_FRICTION = 1.0; // physics.yaml
export const TRAVEL_M = 0.17; // montesa2026
export const GRAVITY_MS2 = 9.81; // physics.yaml

export const STATIC_SAG_M = TRAVEL_M / 3;
export const TOTAL_MASS_KG = DRY_MASS_KG + RIDER_MASS_KG;
export const FRAME_INERTIA_KG_M2 = (TOTAL_MASS_KG * WHEELBASE_M ** 2) / 12; // uniform rod
export const FRONT_TYRE_WIDTH_M = 2.75 * 0.0254; // 2.75 in, beta2015
export const REAR_TYRE_WIDTH_M = 4.0 * 0.0254; // 4.00 in, beta2015

const WHEEL_DENSITY_EFF_KG_M3 = 120; // hollow rim, spokes, brake
const WHEEL_INERTIA_FACTOR = 0.6; // disc 0.5, hoop 1

export const WHEEL_MASS_FRONT_KG = WHEEL_DENSITY_EFF_KG_M3 * Math.PI * WHEEL_RADIUS_M ** 2 * FRONT_TYRE_WIDTH_M;
export const WHEEL_MASS_REAR_KG = WHEEL_DENSITY_EFF_KG_M3 * Math.PI * WHEEL_RADIUS_M ** 2 * REAR_TYRE_WIDTH_M;
export const WHEEL_INERTIA_FRONT_KG_M2 = WHEEL_INERTIA_FACTOR * WHEEL_MASS_FRONT_KG * WHEEL_RADIUS_M ** 2;
export const WHEEL_INERTIA_REAR_KG_M2 = WHEEL_INERTIA_FACTOR * WHEEL_MASS_REAR_KG * WHEEL_RADIUS_M ** 2;

export const SPRING_RATE_N_M = (TOTAL_MASS_KG * GRAVITY_MS2) / 2 / STATIC_SAG_M;
export const DAMPING_RATIO = 0.5; // firm settle, stable at fixed step
export const DAMPER_N_S_M = 2 * DAMPING_RATIO * Math.sqrt((SPRING_RATE_N_M * TOTAL_MASS_KG) / 2);
export const BUMP_STOP_RATE_N_M = 8 * SPRING_RATE_N_M;
export const ROLLING_RESISTANCE = 0.02; // knobby tyre on firm ground

export const CO_M_HEIGHT_M = 0.75; // geometry: CoM height
export const SUSPENSION_FREE_LENGTH_M = 0.3;
export const ANCHOR_X_M = WHEELBASE_M / 2;
export const ANCHOR_Y_M = WHEEL_RADIUS_M + SUSPENSION_FREE_LENGTH_M - STATIC_SAG_M - CO_M_HEIGHT_M;
export const SUSPENSION_AXIS_X = 0; // fork and swingarm axes, vertical at rest
export const SUSPENSION_AXIS_Y = -1;
export const SUSPENSION_MIN_M = SUSPENSION_FREE_LENGTH_M - TRAVEL_M;
export const SUSPENSION_MAX_M = SUSPENSION_FREE_LENGTH_M + TRAVEL_M;

// Explicit stability: c dt / m < 2 on the light front wheel.
export const FIXED_STEP_S = 1 / 240;
