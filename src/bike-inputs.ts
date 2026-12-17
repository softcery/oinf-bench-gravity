// Physical inputs of physics.yaml. Derived values state derivation.

export const GRAVITY_MS2 = 9.81;

export type LeagueName = '100cc' | '175cc' | '220cc' | '325cc';

export interface LeagueValues {
  peakPowerKw: number;
  wheelTorqueNm: number;
  topSpeedKmh: number;
  leanAccelRadS2: number;
  leanSpinLimitRadS: number;
}

export const LEAGUES: Record<LeagueName, LeagueValues> = {
  '100cc': { peakPowerKw: 4.1, wheelTorqueNm: 236, topSpeedKmh: 27, leanAccelRadS2: 6.2, leanSpinLimitRadS: 2.1 },
  '175cc': { peakPowerKw: 7.1, wheelTorqueNm: 413, topSpeedKmh: 27, leanAccelRadS2: 5.0, leanSpinLimitRadS: 2.1 },
  '220cc': { peakPowerKw: 9.0, wheelTorqueNm: 519, topSpeedKmh: 32, leanAccelRadS2: 7.5, leanSpinLimitRadS: 2.1 },
  '325cc': { peakPowerKw: 13.3, wheelTorqueNm: 766, topSpeedKmh: 35, leanAccelRadS2: 12.5, leanSpinLimitRadS: 8.4 },
};

export interface BikeSpec {
  dryMassKg: number;
  wheelbaseM: number;
  frontTyre: string;
  rearTyre: string;
  wheelRadiusM: number;
  riderMassKg: number;
  tyreFriction: number;
  suspensionTravelM: number;
  staticSagFraction: number;
}

export const BIKE_SPEC: BikeSpec = Object.freeze({
  dryMassKg: 68.5, // beta2015
  wheelbaseM: 1.305, // beta2015
  frontTyre: '2.75-21', // beta2015
  rearTyre: '4.00-18', // beta2015
  wheelRadiusM: 0.33, // from both tyre sizes
  riderMassKg: 75, // eu168
  tyreFriction: 1.0, // pacejka2012
  suspensionTravelM: 0.17, // montesa2026
  staticSagFraction: 1 / 3, // sag at rest with rider
});

export interface DerivedInputs {
  totalMassKg: number;
  wheelMassKg: number;
  wheelInertiaKgM2: number;
  frameMassKg: number;
  frameInertiaKgM2: number;
  supportedMassKg: number;
  staticCompressionM: number;
  springRateNm: number;
  damperNsPerM: number;
  rollingResistCoef: number;
}

export function deriveInputs(spec: BikeSpec = BIKE_SPEC): DerivedInputs {
  const totalMassKg = spec.dryMassKg + spec.riderMassKg; // dry mass plus rider mass
  const wheelMassKg = 0.05 * spec.dryMassKg; // 5% of dry mass
  const wheelInertiaKgM2 = 0.5 * wheelMassKg * spec.wheelRadiusM ** 2; // solid disc about centre
  const frameMassKg = totalMassKg - 2 * wheelMassKg; // minus two wheel masses
  const frameInertiaKgM2 = (frameMassKg * spec.wheelbaseM ** 2) / 12; // rod over wheelbase
  const supportedMassKg = frameMassKg / 2 + wheelMassKg; // half frame mass plus wheel
  const staticCompressionM = spec.suspensionTravelM * spec.staticSagFraction; // one third of travel
  const springRateNm = (supportedMassKg * GRAVITY_MS2) / staticCompressionM; // load share over static sag
  const damperNsPerM = Math.sqrt(springRateNm * supportedMassKg); // half critical damping
  const rollingResistCoef = 0.02; // 2% of normal load drag
  return Object.freeze({
    totalMassKg,
    wheelMassKg,
    wheelInertiaKgM2,
    frameMassKg,
    frameInertiaKgM2,
    supportedMassKg,
    staticCompressionM,
    springRateNm,
    damperNsPerM,
    rollingResistCoef,
  });
}
