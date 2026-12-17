export const DRY_MASS = 68.5;
export const RIDER_MASS = 75;
export const WHEELBASE = 1.305;
export const WHEEL_RADIUS = 0.33; // tyres 2.75-21 front, 4.00-18 rear
export const TYRE_FRICTION = 1.0;
export const GRAVITY_BASE = 9.81;
export const TRAVEL = 0.17;
export const STATIC_SAG = TRAVEL / 3;

export interface League {
  name: string;
  peakPowerKw: number;
  wheelTorqueNm: number;
  topSpeedKmh: number;
  leanAccelRadS2: number;
  leanSpinLimitRadS: number;
}

export const LEAGUES: readonly League[] = [
  { name: '100cc', peakPowerKw: 4.1, wheelTorqueNm: 236, topSpeedKmh: 27, leanAccelRadS2: 6.2, leanSpinLimitRadS: 2.1 },
  { name: '175cc', peakPowerKw: 7.1, wheelTorqueNm: 413, topSpeedKmh: 27, leanAccelRadS2: 5.0, leanSpinLimitRadS: 2.1 },
  { name: '220cc', peakPowerKw: 9.0, wheelTorqueNm: 519, topSpeedKmh: 32, leanAccelRadS2: 7.5, leanSpinLimitRadS: 2.1 },
  {
    name: '325cc',
    peakPowerKw: 13.3,
    wheelTorqueNm: 766,
    topSpeedKmh: 35,
    leanAccelRadS2: 12.5,
    leanSpinLimitRadS: 8.4,
  },
];

export const FRAME_MASS = DRY_MASS + RIDER_MASS; // frame carries the rider
export const WHEEL_MASS = 4; // mean front and rear wheels
export const FRAME_INERTIA = (FRAME_MASS * WHEELBASE * WHEELBASE) / 12; // rod, I = M L^2 / 12
export const WHEEL_INERTIA = WHEEL_MASS * WHEEL_RADIUS * WHEEL_RADIUS; // hoop, I = m R^2
export const SPRING_FREE = 0.5; // full extension length
export const COM_HEIGHT = 0.65; // centre of mass height
export const THROTTLE_RAMP_S = 0.2; // arcade input
// Derived: whole-bike pitch inertia about rear wheel contact.
export const LEAN_INERTIA =
  FRAME_INERTIA +
  FRAME_MASS * ((WHEELBASE / 2) ** 2 + COM_HEIGHT ** 2) +
  WHEEL_MASS * (WHEELBASE ** 2 + 2 * WHEEL_RADIUS ** 2);
export const SPRING_RATE = (3 * FRAME_MASS * GRAVITY_BASE) / (2 * TRAVEL); // half weight, sag third
export const DAMPING_RATIO = 0.7; // fraction of critical damping
export const DAMPER = 2 * DAMPING_RATIO * Math.sqrt(SPRING_RATE * (FRAME_MASS / 2 + WHEEL_MASS));
export const STOP_RATE = 30 * SPRING_RATE; // bump stops
export const ROLLING_COEFF = 0.02; // tyre on dirt
export const RESTITUTION = 0.1; // tyre on dirt
export const FIXED_STEP = 1 / 240; // stiff spring stable

const staticDistance = SPRING_FREE - STATIC_SAG;
const anchorY = staticDistance - (COM_HEIGHT - WHEEL_RADIUS);
export const FRONT_ANCHOR = { x: WHEELBASE / 2, y: anchorY };
export const REAR_ANCHOR = { x: -WHEELBASE / 2, y: anchorY };
// Fork and swingarm axes are vertical.
export const FRONT_AXIS = { x: 0, y: -1 };
export const REAR_AXIS = { x: 0, y: -1 };

export function topSpinRadS(league: League): number {
  return league.topSpeedKmh / 3.6 / WHEEL_RADIUS;
}

export function brakeTorqueNm(league: League): number {
  return league.wheelTorqueNm;
}

// Frame points on the shape, metres from centre of mass.
export interface FramePoint {
  x: number;
  y: number;
  head: boolean;
}

export const FRAME_POINTS: readonly FramePoint[] = [
  { x: -0.1, y: 1.0, head: true },
  { x: -0.2, y: -0.35, head: false },
  { x: 0.2, y: -0.35, head: false },
];

export const FRAME_REACH = Math.max(...FRAME_POINTS.map((p) => Math.hypot(p.x, p.y)));

export const SUBSTEP_MAX_MOVE = WHEEL_RADIUS / 8;
export const SUBSTEP_MAX_COUNT = 16;
