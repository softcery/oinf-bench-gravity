// Headless check of the track invariants. Run: node scripts/tracks-check.ts
import { type Vec2 } from '../src/physics.ts';
import { Track, type ChunkKind } from '../src/tracks.ts';

let failed = 0;

function check(name: string, ok: boolean, detail = ''): void {
  if (!ok) failed++;
  console.log(`${ok ? 'pass' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`);
}

// 1. Two tracks from one seed and one difficulty give the same points.
{
  const a = new Track(42, 0.5);
  a.extendTo(3000);
  const b = new Track(42, 0.5);
  b.extendTo(3000);
  const key = (t: Track) => t.line.points.map((p) => `${p.x},${p.y}`).join('|');
  check('two tracks from one seed give the same points', key(a) === key(b), `${a.line.points.length} points`);
  const c = new Track(43, 0.5);
  c.extendTo(3000);
  check('two seeds give different tracks', key(c) !== key(a));
}

// 2. The line keeps x strictly increasing, every point is whole millimetres,
// and the terrain stays inside the difficulty band.
{
  for (const t of [0, 1]) {
    for (const seed of [42, 7]) {
    const track = new Track(seed, t);
    track.extendTo(4000);
    let mm = true;
    let inc = true;
    let minY = Infinity;
    let maxY = -Infinity;
    const pts = track.line.points;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i] as Vec2;
      if (Math.abs(p.x * 1000 - Math.round(p.x * 1000)) > 1e-6 || Math.abs(p.y * 1000 - Math.round(p.y * 1000)) > 1e-6)
        mm = false;
      if (i > 0 && p.x <= (pts[i - 1] as Vec2).x) inc = false;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
    const band = 3 + 4 * t;
    check(`t=${t} points are whole millimetres`, mm);
    check(`t=${t} x strictly increases`, inc, `${pts.length} points`);
    check(`t=${t} stays inside the level band`, minY >= -band && maxY <= band, `seed ${seed}, y ${minY.toFixed(2)} to ${maxY.toFixed(2)} m, band ${band}`);
    }
  }
}

// 3. The placement rules: no kind twice in a row except flats and slopes
// (three at most), no bold feature in the first stretch past the run-in,
// and the track uses the chunk kinds its difficulty allows.
{
  const t = new Track(42, 1);
  t.extendTo(3000);
  const run = (k: ChunkKind): number => {
    let n = 0;
    for (let i = t.chunks.length - 1; i >= 0 && t.chunks[i]?.kind === k; i--) n++;
    return n;
  };
  let rep = false;
  let early = false;
  for (let i = 0; i < t.chunks.length; i++) {
    const c = t.chunks[i] as { kind: ChunkKind; x0: number };
    const prev = i > 0 ? (t.chunks[i - 1] as { kind: ChunkKind }).kind : null;
    if (prev === c.kind && c.kind !== 'flat' && c.kind !== 'slope') rep = true;
    if (prev === c.kind && (c.kind === 'flat' || c.kind === 'slope') && run(c.kind) > 3) rep = true;
    if (c.x0 < 70 && c.kind !== 'flat' && c.kind !== 'slope' && c.kind !== 'rough') early = true;
  }
  check('no chunk kind twice in a row (flats and slopes to three)', !rep, `${t.chunks.length} chunks`);
  check('no bold feature in the first stretch', !early);
  const kinds = new Set(t.chunks.map((c) => c.kind));
  check('difficulty one uses every chunk kind', kinds.size === 8, [...kinds].join(' '));
  const e = new Track(42, 0);
  e.extendTo(3000);
  const ke = new Set(e.chunks.map((c) => c.kind));
  check('difficulty zero never builds a ramp', !ke.has('ramp'), [...ke].join(' '));
}

// The mean size of one kind between two x values, or null when too few samples.
function bandMean(t: Track, from: number, to: number, kind: ChunkKind): number | null {
  const sizes = t.chunks.filter((c) => c.kind === kind && c.x0 >= from && c.x0 < to).map((c) => c.size);
  if (sizes.length < 3) return null;
  return sizes.reduce((a, b) => a + b, 0) / sizes.length;
}

// 4. Difficulty scales the features: one gives larger chunks than zero at the
// same distance. The track holds its difficulty; it does not change with x.
{
  const lo = new Track(42, 0);
  lo.extendTo(4000);
  const hi = new Track(42, 1);
  hi.extendTo(4000);
  const kinds: ChunkKind[] = ['slope', 'spike', 'pit', 'stepUp', 'stepDown', 'rough'];
  let ok = true;
  const detail: string[] = [];
  for (const k of kinds) {
    const a = bandMean(lo, 100, 4000, k);
    const b = bandMean(hi, 100, 4000, k);
    if (a === null || b === null || b <= a) {
      ok = false;
      detail.push(`${k} ${a?.toFixed(3)} vs ${b?.toFixed(3)}`);
    }
  }
  check('difficulty one gives larger chunks than zero', ok, detail.join(' ') || 'all kinds larger');
  // The difficulty is fixed for one track, so the chunk sizes stay in the
  // same range over the whole distance.
  let ok2 = true;
  const detail2: string[] = [];
  for (const k of kinds) {
    const a = bandMean(hi, 100, 1600, k);
    const b = bandMean(hi, 1600, 4000, k);
    if (a === null || b === null || Math.abs(b - a) / a > 0.15) {
      ok2 = false;
      detail2.push(`${k} ${a?.toFixed(3)} -> ${b?.toFixed(3)}`);
    }
  }
  check('the track holds its difficulty with distance', ok2, detail2.join(' ') || 'sizes steady');
}

// 5. The track is angular: long straight segments and sudden slope changes.
{
  const t = new Track(42, 1);
  t.extendTo(3000);
  const pts = t.line.points;
  const lengths: number[] = [];
  let short = 0;
  let maxTurn = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1] as Vec2;
    const b = pts[i] as Vec2;
    const l = Math.hypot(b.x - a.x, b.y - a.y);
    lengths.push(l);
    if (l < 0.15) short++;
    if (i >= 2) {
      const c = pts[i - 2] as Vec2;
      const a1 = Math.atan2(b.y - a.y, b.x - a.x);
      const a2 = Math.atan2(a.y - c.y, a.x - c.x);
      let d = Math.abs(a1 - a2) % Math.PI;
      if (d > Math.PI / 2) d = Math.PI - d;
      maxTurn = Math.max(maxTurn, d);
    }
  }
  const mean = lengths.reduce((x, y) => x + y, 0) / lengths.length;
  const sd = Math.sqrt(lengths.reduce((x, y) => x + (y - mean) ** 2, 0) / lengths.length);
  check('the track is long straight segments', short / lengths.length < 0.1, `mean ${mean.toFixed(2)} m, ${(100 * (1 - short / lengths.length)).toFixed(1)}% over 0.15 m`);
  check('the slopes change abruptly', maxTurn > 0.17, `${((maxTurn * 180) / Math.PI).toFixed(1)} deg`);
  check('the segment lengths are uneven', sd / mean > 0.1, `cv ${(sd / mean).toFixed(2)}`);
}

console.log(failed === 0 ? 'all checks pass' : `${failed} check(s) fail`);
process.exit(failed === 0 ? 0 : 1);
