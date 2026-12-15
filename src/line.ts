export type TrackPoint = { readonly x: number; readonly y: number };
export type TrackLine = TrackPoint[];

export function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
}

export function lineIndexAt(track: TrackLine, x: number): number {
  let low = 0;
  let high = track.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    const point = track[middle];
    if (point && point.x < x) low = middle + 1;
    else high = middle;
  }
  return low;
}

function interpolate(start: TrackPoint, end: TrackPoint, x: number): number {
  const span = end.x - start.x;
  if (span === 0) return start.y;
  return start.y + ((x - start.x) / span) * (end.y - start.y);
}

export function lineHeightAt(track: TrackLine, x: number): number {
  const first = track[0];
  if (!first) return 0;
  const lastIndex = track.length - 1;
  const last = track[lastIndex];
  const before = track[lastIndex - 1];
  if (!last || !before) return first.y;
  if (x <= first.x) {
    const second = track[1];
    return second ? interpolate(first, second, x) : first.y;
  }
  if (x >= last.x) return interpolate(before, last, x);
  const index = lineIndexAt(track, x);
  const start = track[index - 1];
  const end = track[index];
  if (!start || !end) return first.y;
  return interpolate(start, end, x);
}

export function assertTrackLine(track: TrackLine): void {
  if (track.length < 2) throw new Error('the track needs at least two points');
  for (let index = 1; index < track.length; index += 1) {
    const previous = track[index - 1];
    const point = track[index];
    if (!previous || !point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) {
      throw new Error('the track point is invalid');
    }
    if (point.x <= previous.x) throw new Error('track x must increase');
  }
}
