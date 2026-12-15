export const GRAVITY = 9.81;

export const GRAVITY_LEVELS = [0.5, 0.75, 1, 1.25, 1.5] as const;

export type GravityLevel = (typeof GRAVITY_LEVELS)[number];

export const LEAGUE_NAMES = ['100cc', '175cc', '220cc', '325cc'] as const;

export type LeagueName = (typeof LEAGUE_NAMES)[number];

export type League = {
  readonly power: number;
  readonly torque: number;
  readonly topSpeed: number;
  readonly leanAcceleration: number;
  readonly leanSpinLimit: number;
};

const KMH = 1 / 3.6;

export const LEAGUES = {
  '100cc': { power: 4_100, torque: 236, topSpeed: 27 * KMH, leanAcceleration: 6.2, leanSpinLimit: 2.1 },
  '175cc': { power: 7_100, torque: 413, topSpeed: 27 * KMH, leanAcceleration: 5.0, leanSpinLimit: 2.1 },
  '220cc': { power: 9_000, torque: 519, topSpeed: 32 * KMH, leanAcceleration: 7.5, leanSpinLimit: 2.1 },
  '325cc': { power: 13_300, torque: 766, topSpeed: 35 * KMH, leanAcceleration: 12.5, leanSpinLimit: 8.4 },
} as const satisfies Record<LeagueName, League>;

export const DRY_MASS = 68.5;
export const WHEELBASE = 1.305;
export const WHEEL_RADIUS = 0.33;
export const RIDER_MASS = 75;
export const FRICTION_COEFFICIENT = 1;
export const SUSPENSION_TRAVEL = 0.17;

export const WHEEL_MASS = DRY_MASS / 10;
export const FRAME_MASS = DRY_MASS - 2 * WHEEL_MASS + RIDER_MASS;
export const WHEEL_INERTIA = WHEEL_MASS * WHEEL_RADIUS ** 2;
export const FRAME_INERTIA = FRAME_MASS * (WHEELBASE / 3) ** 2;
export const CENTRE_HEIGHT = WHEELBASE / 6;
export const REST_SAG = SUSPENSION_TRAVEL / 3;

export const FRONT_RAKE = (25 * Math.PI) / 180;
export const REAR_RAKE = (15 * Math.PI) / 180;
export const FRONT_AXIS = { x: Math.sin(FRONT_RAKE), y: -Math.cos(FRONT_RAKE) } as const;
export const REAR_AXIS = { x: -Math.sin(REAR_RAKE), y: -Math.cos(REAR_RAKE) } as const;

const REST_AXLE_DISTANCE = SUSPENSION_TRAVEL - REST_SAG;

function anchor(x: number, y: number, axis: { x: number; y: number }): { x: number; y: number } {
  return { x: x - axis.x * REST_AXLE_DISTANCE, y: y - axis.y * REST_AXLE_DISTANCE };
}

export const FRONT_ANCHOR = anchor(WHEELBASE / 2, -CENTRE_HEIGHT, FRONT_AXIS);
export const REAR_ANCHOR = anchor(-WHEELBASE / 2, -CENTRE_HEIGHT, REAR_AXIS);

function springRate(axis: { x: number; y: number }): number {
  return (FRAME_MASS * GRAVITY * -axis.y) / (2 * REST_SAG);
}

export const FRONT_SPRING_RATE = springRate(FRONT_AXIS);
export const REAR_SPRING_RATE = springRate(REAR_AXIS);

function damping(rate: number): number {
  return 2 * Math.sqrt(rate * (FRAME_MASS / 2 + WHEEL_MASS));
}

export const FRONT_DAMPING = damping(FRONT_SPRING_RATE);
export const REAR_DAMPING = damping(REAR_SPRING_RATE);

export const ROLLING_RESISTANCE = 0.015;
const WHEEL_LOAD = (FRAME_MASS / 2 + WHEEL_MASS) * GRAVITY;
export const ROLLING_TORQUE = ROLLING_RESISTANCE * WHEEL_LOAD * WHEEL_RADIUS;

export const FIXED_STEP = 1 / 240;

export type FramePoint = {
  readonly local: { readonly x: number; readonly y: number };
  readonly head: boolean;
};

export const HEAD_X = WHEELBASE / 10;
export const HEAD_Y = (3 * WHEELBASE) / 4;
export const ENGINE_X = WHEELBASE / 5;
export const ENGINE_Y = -CENTRE_HEIGHT;

export const FRAME_POINTS: readonly FramePoint[] = [
  { local: { x: HEAD_X, y: HEAD_Y }, head: true },
  { local: { x: 0, y: ENGINE_Y }, head: false },
  { local: { x: ENGINE_X, y: ENGINE_Y }, head: false },
  { local: { x: -ENGINE_X, y: ENGINE_Y }, head: false },
];

export const MAX_BODY_SPEED = LEAGUES['325cc'].topSpeed;
export const SUBSTEP_DISTANCE = WHEEL_RADIUS / 32;
export const SUBSTEPS = Math.ceil((MAX_BODY_SPEED * FIXED_STEP) / SUBSTEP_DISTANCE);

export type SuspensionInput = {
  readonly anchor: { readonly x: number; readonly y: number };
  readonly axis: { readonly x: number; readonly y: number };
  readonly springRate: number;
  readonly damping: number;
};

export const SUSPENSIONS: readonly [SuspensionInput, SuspensionInput] = [
  { anchor: FRONT_ANCHOR, axis: FRONT_AXIS, springRate: FRONT_SPRING_RATE, damping: FRONT_DAMPING },
  { anchor: REAR_ANCHOR, axis: REAR_AXIS, springRate: REAR_SPRING_RATE, damping: REAR_DAMPING },
];

export type PhysicsSettings = {
  readonly league: League;
  readonly gravity: number;
};

export function physicsSettings(leagueName: LeagueName, gravityLevel: GravityLevel): PhysicsSettings {
  return { league: LEAGUES[leagueName], gravity: GRAVITY * gravityLevel };
}

export const DERIVATIONS = {
  LEAGUE_POWER: 'kilowatts times 1000 to watts',
  LEAGUE_TOP_SPEED: 'the league top speed converted from km/h to m/s with 1/3.6',
  WHEEL_MASS: 'one tenth of the dry mass per wheel, from the wheel share of a trials bike',
  FRAME_MASS: 'dry mass less two wheels plus the rider',
  WHEEL_INERTIA: 'wheel mass times radius squared, since the tyre and rim sit at the rim',
  FRAME_INERTIA: 'frame mass times one third of the wheelbase squared, as the radius of gyration',
  CENTRE_HEIGHT: 'one sixth of the wheelbase above the axle line',
  REST_SAG: 'one third of the suspension travel',
  REST_AXLE_DISTANCE: 'suspension travel less the rest sag',
  FRONT_RAKE: '25 degrees, the fork rake of a trials bike',
  REAR_RAKE: '15 degrees, from the swingarm line to the rear axle',
  FRONT_AXIS: 'sine and minus cosine of the fork rake',
  REAR_AXIS: 'minus sine and minus cosine of the rear rake',
  FRONT_ANCHOR: 'wheel centre at half a wheelbase, offset by the front axis and the rest axle distance',
  REAR_ANCHOR: 'wheel centre at minus half a wheelbase, offset by the rear axis and the rest axle distance',
  FRONT_SPRING_RATE: 'half the frame weight at rest sag, divided by the sag and the front axis vertical share',
  REAR_SPRING_RATE: 'half the frame weight at rest sag, divided by the sag and the rear axis vertical share',
  FRONT_DAMPING: 'twice the root of spring rate times half the frame mass plus one wheel mass',
  REAR_DAMPING: 'twice the root of spring rate times half the frame mass plus one wheel mass',
  ROLLING_RESISTANCE: '0.015, the rolling resistance of a tyre on a hard line',
  ROLLING_TORQUE: 'rolling resistance 0.015 times half the wheel load times the radius',
  FIXED_STEP: '1/240 s, short enough for semi-implicit Euler with the stiffest spring',
  HEAD_X: 'the rider head point at one tenth of the wheelbase forward of the frame centre',
  HEAD_Y: 'the rider head point at three quarters of the wheelbase above the frame centre',
  ENGINE_X: 'one fifth of the wheelbase on each side of the frame centre',
  ENGINE_Y: 'minus the centre height, the axle line that holds the engine bottom one wheel radius above the ground',
  FRAME_POINTS: 'the rider head point and three engine points, fixed to the frame shape',
  MAX_BODY_SPEED: 'the top speed of the fastest league, 35 km/h, the fastest body speed of the bike',
  SUBSTEP_DISTANCE: 'one thirty-second of the wheel radius, the thinnest part of the line that a body detects',
  SUBSTEPS: 'the distance a body moves in one fixed step divided by the substep distance, rounded up',
} as const;
