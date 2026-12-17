// Trials bike and rider inputs, per physics.yaml.

// --- sourced ---

export const DRY_MASS_KG = 68.5;
export const WHEELBASE_M = 1.305;
export const FRONT_TYRE = '2.75-21';
export const REAR_TYRE = '4.00-18';
export const WHEEL_RADIUS_M = 0.33;
export const RIDER_MASS_KG = 75;
export const TYRE_FRICTION = 1.0;
export const TRAVEL_M = 0.17;
export const GRAVITY_BASE = 9.81;

export interface League {
  name: string;
  peakPowerW: number;
  wheelTorqueNm: number;
  topSpeedKmh: number;
  leanAccelRadS2: number;
  leanSpinLimitRadS: number;
}

// peak power in watts
export const LEAGUES: readonly League[] = [
  { name: '100cc', peakPowerW: 4100, wheelTorqueNm: 236, topSpeedKmh: 27, leanAccelRadS2: 6.2, leanSpinLimitRadS: 2.1 },
  { name: '175cc', peakPowerW: 7100, wheelTorqueNm: 413, topSpeedKmh: 27, leanAccelRadS2: 5.0, leanSpinLimitRadS: 2.1 },
  { name: '220cc', peakPowerW: 9000, wheelTorqueNm: 519, topSpeedKmh: 32, leanAccelRadS2: 7.5, leanSpinLimitRadS: 2.1 },
  {
    name: '325cc',
    peakPowerW: 13300,
    wheelTorqueNm: 766,
    topSpeedKmh: 35,
    leanAccelRadS2: 12.5,
    leanSpinLimitRadS: 8.4,
  },
];

// --- derived ---

export const TOTAL_MASS_KG = DRY_MASS_KG + RIDER_MASS_KG; // dry plus rider

// a fifth of the dry mass, by tyre width
export const FRONT_WHEEL_MASS_KG = (DRY_MASS_KG / 5) * (2.75 / 6.75);
export const REAR_WHEEL_MASS_KG = (DRY_MASS_KG / 5) * (4.0 / 6.75);

// disc ring, rim to tread
const FRONT_RIM_RADIUS_M = (21 * 0.0254) / 2;
const REAR_RIM_RADIUS_M = (18 * 0.0254) / 2;
export const FRONT_WHEEL_INERTIA_KG_M2 = 0.5 * FRONT_WHEEL_MASS_KG * (FRONT_RIM_RADIUS_M ** 2 + WHEEL_RADIUS_M ** 2);
export const REAR_WHEEL_INERTIA_KG_M2 = 0.5 * REAR_WHEEL_MASS_KG * (REAR_RIM_RADIUS_M ** 2 + WHEEL_RADIUS_M ** 2);

export const FRAME_MASS_KG = TOTAL_MASS_KG - FRONT_WHEEL_MASS_KG - REAR_WHEEL_MASS_KG; // minus two wheels

// uniform rod about its centre
export const FRAME_INERTIA_KG_M2 = (FRAME_MASS_KG * WHEELBASE_M ** 2) / 12;

// Vertical fork and swingarm axes; a tilted axis has no rest state.
export const SUSPENSION_AXIS_LOCAL = { x: 0, y: -1 } as const;

// rest at 0.15 m; compression clears the anchor
export const REST_LENGTH_M = 0.15;

// seated rider height
export const COM_HEIGHT_M = 0.7;
export const ANCHOR_LOCAL_Y_M = WHEEL_RADIUS_M + REST_LENGTH_M - COM_HEIGHT_M;
export const ANCHOR_LOCAL_X_M = WHEELBASE_M / 2;

// Each spring holds half the frame weight and sags a third of the travel.
export function springRateNPerM(gravity: number): number {
  return (FRAME_MASS_KG * gravity * 3) / (2 * TRAVEL_M);
}

// Half critical for the sprung share; the grounded wheel drops its mass out.
export const DAMPING_RATIO = 0.5;
export function damperRateNsPerM(gravity: number): number {
  return DAMPING_RATIO * 2 * Math.sqrt(springRateNPerM(gravity) * (FRAME_MASS_KG / 2));
}

// tyre on hard ground
export const ROLLING_RESISTANCE = 0.02;

// under stiffest mode bound
export const STEP_S = 1 / 120;
