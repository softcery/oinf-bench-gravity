// Physical inputs, SI units, physics.yaml.

export interface Vec {
  x: number;
  y: number;
}

export interface League {
  power: number;
  torque: number;
  topSpeed: number;
  leanAcceleration: number;
  leanSpinLimit: number;
}

// centre from frame centre of mass
export interface FramePoint {
  at: Vec;
  radius: number;
}

export interface Mount {
  anchor: Vec;
  axis: Vec;
  stiffness: number;
  damping: number;
}

const KMH = 1 / 3.6;
const DEG = Math.PI / 180;

// Sourced inputs.
export const GRAVITY = 9.81;
// game.yaml
export const GRAVITY_LEVELS = [0.5, 0.75, 1, 1.25, 1.5] as const;
export const DRY_MASS = 68.5; // beta2015
export const WHEELBASE = 1.305; // beta2015
export const WHEEL_RADIUS = 0.33; // tyre sizes; front 0.337 rounded
export const RIDER_MASS = 75; // eu168
export const FRICTION = 1.0; // pacejka2012
export const TRAVEL = 0.17; // montesa2026
export const SAG = TRAVEL / 3; // foale2006
export const CASTER = 23 * DEG; // montesa2026
export const GROUND_CLEARANCE = 0.335; // montesa2026, unladen

// dirtrider2020, gd2004
export const LEAGUES: Readonly<Record<'100cc' | '175cc' | '220cc' | '325cc', League>> = {
  '100cc': { power: 4100, torque: 236, topSpeed: 27 * KMH, leanAcceleration: 6.2, leanSpinLimit: 2.1 },
  '175cc': { power: 7100, torque: 413, topSpeed: 27 * KMH, leanAcceleration: 5.0, leanSpinLimit: 2.1 },
  '220cc': { power: 9000, torque: 519, topSpeed: 32 * KMH, leanAcceleration: 7.5, leanSpinLimit: 2.1 },
  '325cc': { power: 13300, torque: 766, topSpeed: 35 * KMH, leanAcceleration: 12.5, leanSpinLimit: 8.4 },
};

// Derived inputs.
const WHEEL_SHARE_OF_DRY_MASS = 0.1; // estimate
export const WHEEL_MASS = DRY_MASS * WHEEL_SHARE_OF_DRY_MASS;
const RIM_AND_TYRE_RADIUS = 0.9 * WHEEL_RADIUS; // estimate: mass in rim and tyre
export const WHEEL_INERTIA = WHEEL_MASS * RIM_AND_TYRE_RADIUS ** 2;
const BODY_MASS = DRY_MASS - 2 * WHEEL_MASS;
export const FRAME_MASS = BODY_MASS + RIDER_MASS;
// estimates: body box, standing rider rod from axle height
const BODY_HEIGHT = 2 * WHEEL_RADIUS;
const BODY_CENTRE = 1.5 * WHEEL_RADIUS;
const RIDER_LENGTH = 1.5;
const RIDER_CENTRE = WHEEL_RADIUS + RIDER_LENGTH / 2;
export const FRAME_HEIGHT = (BODY_MASS * BODY_CENTRE + RIDER_MASS * RIDER_CENTRE) / FRAME_MASS;
export const FRAME_INERTIA =
  (BODY_MASS * (WHEELBASE ** 2 + BODY_HEIGHT ** 2)) / 12 +
  BODY_MASS * (FRAME_HEIGHT - BODY_CENTRE) ** 2 +
  (RIDER_MASS * RIDER_LENGTH ** 2) / 12 +
  RIDER_MASS * (RIDER_CENTRE - FRAME_HEIGHT) ** 2;
// whole bike at rest
export const BIKE_MASS = FRAME_MASS + 2 * WHEEL_MASS;
export const BIKE_HEIGHT = (FRAME_MASS * FRAME_HEIGHT + 2 * WHEEL_MASS * WHEEL_RADIUS) / BIKE_MASS;
export const BIKE_INERTIA =
  FRAME_INERTIA +
  FRAME_MASS * (FRAME_HEIGHT - BIKE_HEIGHT) ** 2 +
  2 * WHEEL_MASS * ((WHEELBASE / 2) ** 2 + (BIKE_HEIGHT - WHEEL_RADIUS) ** 2);
// per wheel: locks wheel under half weight at 1G
export const BRAKE_TORQUE = (FRICTION * BIKE_MASS * GRAVITY * WHEEL_RADIUS) / 2;
const SPRING_LOAD = (FRAME_MASS * GRAVITY) / 2; // mid wheelbase
const DAMPING_RATIO = 0.5; // estimate
export const ROLLING_RESISTANCE = 0.03; // estimate: knobby tyre, firm ground
export const RIDER_SHIFT = 0.2; // estimate: rider mass travel on full lean

// rest: frame level, springs at sag
function mount(side: -1 | 1, axis: Vec): Mount {
  const stiffness = (SPRING_LOAD * axis.y) / SAG;
  return {
    anchor: { x: (side * WHEELBASE) / 2 - SAG * axis.x, y: WHEEL_RADIUS - FRAME_HEIGHT - SAG * axis.y },
    axis,
    stiffness,
    damping: DAMPING_RATIO * 2 * Math.sqrt((stiffness * FRAME_MASS) / 2),
  };
}

export const REAR_MOUNT = mount(-1, { x: 0, y: 1 });
export const FRONT_MOUNT = mount(1, { x: -Math.sin(CASTER), y: Math.cos(CASTER) });

const HEAD_RADIUS = 0.12; // estimate: helmet
const PLATE_RADIUS = 0.05; // estimate: skid plate edge
const PLATE_HALF_LENGTH = 0.3; // estimate
const TAIL_RADIUS = 0.05; // estimate
const TAIL_OVER_AXLE: Vec = { x: -0.2, y: 0.7 }; // estimate
const LADEN_DROP = SAG * (1 - BODY_MASS / FRAME_MASS);
export const HEAD: FramePoint = {
  at: { x: 0, y: RIDER_CENTRE + RIDER_LENGTH / 2 - HEAD_RADIUS - FRAME_HEIGHT },
  radius: HEAD_RADIUS,
};
// one diameter apart
const PLATE_POINTS = Math.ceil(PLATE_HALF_LENGTH / PLATE_RADIUS) + 1;
const plate = Array.from({ length: PLATE_POINTS }, (_, i) => ({
  at: {
    x: PLATE_HALF_LENGTH * ((2 * i) / (PLATE_POINTS - 1) - 1),
    y: GROUND_CLEARANCE - LADEN_DROP + PLATE_RADIUS - FRAME_HEIGHT,
  },
  radius: PLATE_RADIUS,
}));
export const TAIL: FramePoint = {
  at: { x: TAIL_OVER_AXLE.x - WHEELBASE / 2, y: TAIL_OVER_AXLE.y + WHEEL_RADIUS - FRAME_HEIGHT },
  radius: TAIL_RADIUS,
};
export const FRAME_POINTS: readonly FramePoint[] = [HEAD, TAIL, ...plate];
