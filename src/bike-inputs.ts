// Sourced values unchanged; derivations below. Units m,s,kg,rad.

export interface LeagueValues {
  peakPowerW: number;
  wheelTorqueNm: number;
  topSpeedMs: number;
  leanAccelRadS2: number;
  leanSpinLimitRadS: number;
}

export type LeagueKey = '100cc' | '175cc' | '220cc' | '325cc';

export const DRY_MASS_KG = 68.5;
export const WHEELBASE_M = 1.305;
export const WHEEL_RADIUS_M = 0.33;
export const RIDER_MASS_KG = 75;
export const TYRE_FRICTION = 1.0;
export const TRAVEL_M = 0.17;
export const STANDARD_GRAVITY_MS2 = 9.81;

// Leagues: engine x displacement; game speeds/lean; km/h/3.6.
export const LEAGUES: Record<LeagueKey, LeagueValues> = {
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

// Derived: resting = dry + rider; wheel = 4% dry; I = mr^2.
export const TOTAL_MASS_KG = DRY_MASS_KG + RIDER_MASS_KG;
export const WHEEL_MASS_KG = 0.04 * DRY_MASS_KG;
export const WHEEL_INERTIA_KG_M2 = WHEEL_MASS_KG * WHEEL_RADIUS_M * WHEEL_RADIUS_M;

// Derived: frame = resting - wheels; I = mL^2/12.
export const FRAME_MASS_KG = TOTAL_MASS_KG - 2 * WHEEL_MASS_KG;
export const FRAME_INERTIA_KG_M2 = (FRAME_MASS_KG * WHEELBASE_M * WHEELBASE_M) / 12;

// Derived: droop length; sag = travel/3.
export const SPRING_FREE_LENGTH_M = 0.3;
export const REST_SAG_M = TRAVEL_M / 3;

// Derived: COM mid wheelbase, 0.62 m.
export const COM_HEIGHT_M = 0.62;

// Derived: half frame weight per spring, one third sag.
export const FRONT_SPRING_RATE_N_M = (FRAME_MASS_KG * STANDARD_GRAVITY_MS2) / 2 / REST_SAG_M;
export const REAR_SPRING_RATE_N_M = (FRAME_MASS_KG * STANDARD_GRAVITY_MS2) / 2 / REST_SAG_M;

// Derived: axle load = half frame + wheel; roll torque = .015 x load x r; ramp near zero.
export const STATIC_AXLE_LOAD_N = (FRAME_MASS_KG / 2 + WHEEL_MASS_KG) * STANDARD_GRAVITY_MS2;
export const ROLLING_RESISTANCE_TORQUE_NM = 0.015 * STATIC_AXLE_LOAD_N * WHEEL_RADIUS_M;
export const SPIN_RAMP_EPS_RAD_S = 0.05;
