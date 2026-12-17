// Derives the range tops of tracks.yaml: for each feature kind, the largest size every
// league and gravity pair passes alone, searched over all twenty pairs. Node runs the
// TypeScript sources directly. Usage: node scripts/tracks-range-tops.mjs [kind]
import { LEAGUES } from '../src/bike-inputs.ts';
import { FEATURE_KINDS } from '../src/tracks.ts';
import { soloRide } from './solo-ride.mjs';

const GRAVITY_LEVELS = [0.5, 0.75, 1, 1.25, 1.5];
const MIN_SIZE = 20; // mm, the floor of every bisection; it must pass everywhere.
const HI_BOUNDS = {
  rough: 350,
  climb: 3000,
  descent: 6000,
  stepUp: 900,
  stepDown: 2500,
  pit: 1500,
  ramp: 1500,
  drop: 2500,
  spikes: 400,
};

// Bisection per pair: the largest passing size, found down from a generous bound.
function maxSizeForPair(kind, leagueKey, gravityLevel) {
  if (!soloRide(kind, MIN_SIZE, leagueKey, gravityLevel).passed) {
    throw new Error(`${kind} fails even at ${MIN_SIZE} mm on ${leagueKey} @ ${gravityLevel}G`);
  }
  let lo = MIN_SIZE;
  let hi = HI_BOUNDS[kind];
  if (soloRide(kind, hi, leagueKey, gravityLevel).passed) return hi;
  while (hi - lo > 2) {
    const mid = Math.floor((lo + hi) / 2);
    if (soloRide(kind, mid, leagueKey, gravityLevel).passed) lo = mid;
    else hi = mid;
  }
  return lo;
}

// Landing dynamics can break the monotone size assumption of the bisection, so the
// final top must prove itself on every pair directly. Each failure lowers it by 25 mm.
function validatedTop(kind, startTop) {
  let top = startTop;
  for (;;) {
    let failing = '';
    for (const key of Object.keys(LEAGUES)) {
      for (const g of GRAVITY_LEVELS) {
        if (!soloRide(kind, top, key, g).passed) {
          failing = `${key} @ ${g}G`;
          break;
        }
      }
      if (failing) break;
    }
    if (!failing) return top;
    top -= 25;
    if (top < MIN_SIZE) throw new Error(`${kind} has no passing size above the floor`);
    console.error(`${kind}: ${top + 25} mm fails on ${failing}, lowering`);
  }
}

const only = process.argv[2];
const kinds = only ? [only] : [...FEATURE_KINDS];
const tops = {};
for (const kind of kinds) {
  const started = Date.now();
  let top = HI_BOUNDS[kind];
  let limiter = 'none, the generous bound passes';
  for (const key of Object.keys(LEAGUES)) {
    for (const g of GRAVITY_LEVELS) {
      const size = maxSizeForPair(kind, key, g);
      if (size < top) {
        top = size;
        limiter = `${key} @ ${g}G`;
      }
    }
  }
  top = validatedTop(kind, top);
  tops[kind] = { topMm: top, limiter };
  console.error(`${kind}: top ${top} mm, first limited by ${limiter}, ${((Date.now() - started) / 1000).toFixed(1)} s`);
}
console.log(JSON.stringify(tops, null, 2));
