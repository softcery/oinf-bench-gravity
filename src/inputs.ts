// Physical inputs of one trials bike and one rider.
// Sourced values match physics.yaml and stay unchanged; derivations state each rule.

export type LeagueName = '100cc' | '175cc' | '220cc' | '325cc';

export interface League {
  name: LeagueName;
  peakPowerW: number;
  wheelTorqueNm: number;
  topSpeedKmh: number;
  leanAccRadS2: number;
  leanSpinLimitRadS: number;
}

export const sourced = {
  dryMassKg: 68.5, // beta2015
  wheelbaseM: 1.305, // beta2015
  wheelRadiusM: 0.33, // 2.75-21 front, 4.00-18 rear
  riderMassKg: 75, // eu168
  tyreFriction: 1.0, // pacejka2012
  suspensionTravelM: 0.17, // montesa2026, rear travel 170 mm
  gravityBaseMps2: 9.81,
} as const;

export const leagues: readonly League[] = [
  { name: '100cc', peakPowerW: 4100, wheelTorqueNm: 236, topSpeedKmh: 27, leanAccRadS2: 6.2, leanSpinLimitRadS: 2.1 },
  { name: '175cc', peakPowerW: 7100, wheelTorqueNm: 413, topSpeedKmh: 27, leanAccRadS2: 5.0, leanSpinLimitRadS: 2.1 },
  { name: '220cc', peakPowerW: 9000, wheelTorqueNm: 519, topSpeedKmh: 32, leanAccRadS2: 7.5, leanSpinLimitRadS: 2.1 },
  { name: '325cc', peakPowerW: 13300, wheelTorqueNm: 766, topSpeedKmh: 35, leanAccRadS2: 12.5, leanSpinLimitRadS: 8.4 },
];

const wheelMassKg = 0.04 * sourced.dryMassKg;
const wheelInertiaKgM2 = 0.5 * wheelMassKg * sourced.wheelRadiusM ** 2;
const frameMassKg = sourced.dryMassKg - 2 * wheelMassKg + sourced.riderMassKg;
const frameInertiaKgM2 = (frameMassKg * sourced.wheelbaseM ** 2) / 12;
const reducedMassKg = (wheelMassKg * frameMassKg) / (wheelMassKg + frameMassKg);
const springRateNPerM = (frameMassKg * sourced.gravityBaseMps2 * 3) / (2 * sourced.suspensionTravelM);
const damperRateNsPerM = 2 * Math.sqrt(springRateNPerM * reducedMassKg);
const restitution = 0.05;
const restSpeedMps = 0.5;
const rollingDrag = 0.015;
const stepS = 1 / 120;
const gapMinM = 0.35;
const gapMaxM = gapMinM + sourced.suspensionTravelM;
const gapRestM = gapMaxM - sourced.suspensionTravelM / 3;
const throttleRampRatePerS = 1 / 0.2;
const leanInertiaKgM2 = frameInertiaKgM2 + 2 * wheelMassKg * ((sourced.wheelbaseM / 2) ** 2 + gapRestM ** 2);

export const derived = {
  wheelMassKg,
  wheelInertiaKgM2,
  frameMassKg,
  frameInertiaKgM2,
  reducedMassKg,
  springRateNPerM,
  damperRateNsPerM,
  restitution,
  restSpeedMps,
  rollingDrag,
  stepS,
  gapMinM,
  gapMaxM,
  gapRestM,
  throttleRampRatePerS,
  leanInertiaKgM2,
} as const;

// Derivation of each derived input, stated as data.
export const derivations: Record<keyof typeof derived, string> = {
  wheelMassKg: 'one wheel at 4 percent of dry mass',
  wheelInertiaKgM2: 'wheel as a uniform disc, I = 0.5 m r^2',
  frameMassKg: 'dry mass minus two wheels plus rider',
  frameInertiaKgM2: 'frame and rider as a rod about its centre, I = m L^2 / 12',
  reducedMassKg: 'wheel and frame in series, m M / (m + M)',
  springRateNPerM: 'half of frame weight sags one third of travel at 1G; wheel weight goes to ground',
  damperRateNsPerM: 'critical damping of wheel mass on spring, c = 2 sqrt(k m)',
  restitution: 'contact keeps 5 percent of normal speed, little bounce on landing',
  restSpeedMps: 'a slower normal speed stops dead, so rest never jitters',
  rollingDrag: 'rolling resistance coefficient of a tyre on hard ground',
  stepS: 'fixed step; spring frequency near 68 rad/s stays under the stability limit',
  gapMinM: 'bottom-out gap keeps wheel 0.35 m under anchor',
  gapMaxM: 'full droop, spring at free length',
  gapRestM: 'rest sag, one third of travel from full droop',
  throttleRampRatePerS: 'throttle ramp of 0.2 s in the throttle part, rate is one over the ramp time',
  leanInertiaKgM2: 'frame rod plus two wheels at the rest orbit radius, the lean torque turns the whole bike',
};
