const CONTACT_MARGIN = 0.001;

export interface Point {
  x: number;
  y: number;
}

export interface Segment {
  ax: number;
  ay: number;
  bx: number;
  by: number;
}

export interface Contact {
  shape: 'wheel' | 'point';
  index: number;
  nx: number;
  ny: number;
  tx: number;
  ty: number;
  pen: number;
  normalImpulse: number;
  tangentImpulse: number;
}

function required<T>(value: T | undefined): T {
  if (value === undefined) throw new Error('missing value');
  return value;
}

export class TrackLine {
  readonly startX: number;
  readonly #points: Point[];
  #view: readonly Point[] = Object.freeze([]);

  constructor(points: readonly Point[], startX?: number) {
    if (points.length < 2) throw new Error('track line needs at least two points');
    this.#points = [];
    for (const point of points) this.appendPoint(point.x, point.y);
    const first = required(this.#points[0]);
    const last = required(this.#points[this.#points.length - 1]);
    const chosen = startX ?? first.x;
    if (!Number.isFinite(chosen)) throw new Error('track start is not finite');
    if (chosen < first.x || chosen > last.x) throw new Error('track start is outside the line');
    this.startX = chosen;
  }

  get points(): readonly Point[] {
    return this.#view;
  }

  appendPoint(x: number, y: number): void {
    if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error('track point is not finite');
    const last = this.#points[this.#points.length - 1];
    if (last && x <= last.x) throw new Error('track x must strictly increase');
    this.#points.push(Object.freeze({ x, y }));
    this.#view = Object.freeze([...this.#points]);
  }

  heightAt(x: number): number {
    const points = this.#points;
    const first = required(points[0]);
    const last = required(points[points.length - 1]);
    if (x <= first.x) return first.y;
    if (x >= last.x) return last.y;
    let low = 0;
    let high = points.length - 1;
    while (low < high - 1) {
      const middle = Math.floor((low + high) / 2);
      const point = points[middle];
      if (point && point.x <= x) low = middle;
      else high = middle;
    }
    const a = required(points[low]);
    const b = required(points[low + 1]);
    const fraction = (x - a.x) / (b.x - a.x);
    return a.y + fraction * (b.y - a.y);
  }

  slopeAt(x: number): number {
    const points = this.#points;
    const first = required(points[0]);
    const last = required(points[points.length - 1]);
    if (points.length < 2) return 0;
    if (x <= first.x) {
      const b = required(points[1]);
      return (b.y - first.y) / (b.x - first.x);
    }
    if (x >= last.x) {
      const a = required(points[points.length - 2]);
      return (last.y - a.y) / (last.x - a.x);
    }
    let low = 0;
    let high = points.length - 1;
    while (low < high - 1) {
      const middle = Math.floor((low + high) / 2);
      const point = points[middle];
      if (point && point.x <= x) low = middle;
      else high = middle;
    }
    const a = required(points[low]);
    const b = required(points[low + 1]);
    return (b.y - a.y) / (b.x - a.x);
  }

  nearSegments(x: number, reach: number): Segment[] {
    const points = this.#points;
    const low = x - reach;
    const high = x + reach;
    const out: Segment[] = [];
    let left = 0;
    let right = Math.max(0, points.length - 2);
    while (left < right) {
      const mid = Math.floor((left + right) / 2);
      const a = points[mid];
      const b = points[mid + 1];
      if (a && b && b.x < low) left = mid + 1;
      else right = mid;
    }
    for (let i = left; i < points.length - 1; i += 1) {
      const a = points[i];
      const b = points[i + 1];
      if (!a || !b) continue;
      if (a.x > high) break;
      if (b.x >= low) out.push({ ax: a.x, ay: a.y, bx: b.x, by: b.y });
    }
    return out;
  }

  nearVertices(x: number, reach: number): { x: number; y: number; index: number }[] {
    const points = this.#points;
    const low = x - reach;
    const high = x + reach;
    let left = 0;
    let right = points.length;
    while (left < right) {
      const mid = Math.floor((left + right) / 2);
      const point = points[mid];
      if (point && point.x < low) left = mid + 1;
      else right = mid;
    }
    const out: { x: number; y: number; index: number }[] = [];
    for (let i = left; i < points.length; i += 1) {
      const point = points[i];
      if (!point) continue;
      if (point.x > high) break;
      out.push({ x: point.x, y: point.y, index: i });
    }
    return out;
  }
}

export function makeContact(shape: 'wheel' | 'point', index: number, nx: number, ny: number, pen: number): Contact {
  return {
    shape,
    index,
    nx,
    ny,
    tx: ny,
    ty: -nx,
    pen,
    normalImpulse: 0,
    tangentImpulse: 0,
  };
}

export function collideShape(
  track: TrackLine,
  x: number,
  y: number,
  radius: number,
  shape: 'wheel' | 'point',
  index: number,
): Contact[] {
  const contacts: Contact[] = [];
  const reach = radius + CONTACT_MARGIN + 1e-6;
  const segments = track.nearSegments(x, reach);
  for (const segment of segments) {
    const dx = segment.bx - segment.ax;
    const dy = segment.by - segment.ay;
    const length = Math.hypot(dx, dy);
    if (length === 0) continue;
    const tx = dx / length;
    const ty = dy / length;
    const along = (x - segment.ax) * tx + (y - segment.ay) * ty;
    if (along <= 0 || along >= length) continue;
    const nx = -ty;
    const ny = tx;
    const d = (x - segment.ax) * nx + (y - segment.ay) * ny;
    if (d < radius + CONTACT_MARGIN) {
      contacts.push(makeContact(shape, index, nx, ny, radius - d));
    }
  }
  const points = track.points;
  const vertices = track.nearVertices(x, reach);
  for (const vertex of vertices) {
    const i = vertex.index;
    const prev = i > 0 ? points[i - 1] : undefined;
    const next = i < points.length - 1 ? points[i + 1] : undefined;
    const prevDx = prev ? vertex.x - prev.x : 0;
    const prevDy = prev ? vertex.y - prev.y : 0;
    const prevLength = Math.hypot(prevDx, prevDy);
    const nextDx = next ? next.x - vertex.x : 0;
    const nextDy = next ? next.y - vertex.y : 0;
    const nextLength = Math.hypot(nextDx, nextDy);
    const prevOutside =
      !prev || prevLength === 0 || ((x - prev.x) * prevDx + (y - prev.y) * prevDy) / prevLength >= prevLength;
    const nextOutside =
      !next || nextLength === 0 || ((x - vertex.x) * nextDx + (y - vertex.y) * nextDy) / nextLength <= 0;
    const prevUx = prevLength > 0 ? prevDx / prevLength : 0;
    const prevUy = prevLength > 0 ? prevDy / prevLength : 0;
    const nextUx = nextLength > 0 ? nextDx / nextLength : 0;
    const nextUy = nextLength > 0 ? nextDy / nextLength : 0;
    const convex = prevLength > 0 && nextLength > 0 && prevUx * nextUy - prevUy * nextUx < -1e-6;
    const vx = x - vertex.x;
    const vy = y - vertex.y;
    const distance = Math.hypot(vx, vy);
    if (!prevOutside || !nextOutside) {
      if (!convex || distance >= radius + CONTACT_MARGIN) continue;
    }
    let fnx = 0;
    let fny = 0;
    if (prevLength > 0) {
      fnx += -prevUy;
      fny += prevUx;
    }
    if (nextLength > 0) {
      fnx += -nextUy;
      fny += nextUx;
    }
    const fallbackLength = Math.hypot(fnx, fny);
    if (fallbackLength > 1e-12) {
      fnx /= fallbackLength;
      fny /= fallbackLength;
    } else {
      fnx = 0;
      fny = 1;
    }
    let nx = fnx;
    let ny = fny;
    if (distance > 1e-9) {
      const cx = vx / distance;
      const cy = vy / distance;
      if (cx * fnx + cy * fny > 0) {
        nx = cx;
        ny = cy;
      }
    }
    const d = vx * nx + vy * ny;
    if (d < radius + CONTACT_MARGIN) {
      contacts.push(makeContact(shape, index, nx, ny, radius - d));
    }
  }
  if (y < track.heightAt(x) && contacts.length > 1) {
    let keep = 0;
    let bestPen = Number.POSITIVE_INFINITY;
    for (let i = 0; i < contacts.length; i += 1) {
      const contact = required(contacts[i]);
      if (contact.pen > 0 && contact.pen < bestPen) {
        bestPen = contact.pen;
        keep = i;
      }
    }
    if (bestPen < Number.POSITIVE_INFINITY) return [required(contacts[keep])];
  }
  return contacts;
}
