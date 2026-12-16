// Shape statistics of a line, and the reference levels of gd2004 in metres.
import { readFileSync } from 'node:fs';
import { type Vec, WHEELBASE } from '../src/bike.ts';

// shape of a stretch of line, as tracks.rationale states it for the reference levels
export interface Stats {
  // points per metre, segment lengths in m
  density: number;
  median: number;
  // height change per metre, faces of more than 0.2 m and grade 2 per 10 m
  relief: number;
  faces: number;
  // share of the length steeper than 0.6
  steep: number;
  // mean change of direction at a point, radians
  turn: number;
}

export function stats(points: readonly Vec[], from: number, to: number): Stats {
  const line = points.filter((p) => p.x >= from && p.x <= to);
  const length = (line.at(-1) as Vec).x - (line[0] as Vec).x;
  const segments = line.slice(1).map((b, i) => ({ dx: b.x - (line[i] as Vec).x, dy: b.y - (line[i] as Vec).y }));
  const grade = (s: { dx: number; dy: number }): number => Math.abs(s.dy / s.dx);
  const angles = segments.map((s) => Math.atan2(s.dy, s.dx));
  const sorted = segments.map((s) => s.dx).sort((a, b) => a - b);
  return {
    density: segments.length / length,
    median: sorted[sorted.length >> 1] as number,
    relief: segments.reduce((sum, s) => sum + Math.abs(s.dy), 0) / length,
    faces: (segments.filter((s) => grade(s) > 2 && Math.abs(s.dy) > 0.2).length / length) * 10,
    steep: segments.filter((s) => grade(s) > 0.6).reduce((sum, s) => sum + s.dx, 0) / length,
    turn: angles.slice(1).reduce((sum, a, i) => sum + Math.abs(a - (angles[i] as number)), 0) / (angles.length - 1),
  };
}

export const mean = (list: readonly Stats[]): Stats => {
  const out = { density: 0, median: 0, relief: 0, faces: 0, steep: 0, turn: 0 };
  for (const s of list) for (const key of Object.keys(out) as (keyof Stats)[]) out[key] += s[key] / list.length;
  return out;
};

interface Source {
  name: string;
  start: [number, number];
  finish: [number, number];
  points: [number, number][];
}

export interface Level {
  name: string;
  // m
  points: Vec[];
  start: number;
  finish: number;
  stats: Stats;
}

// 30 levels of gd2004 in m: its wheelbase is 56 level units
export const REFERENCE: Readonly<Record<'easy' | 'medium' | 'pro', Level[]>> = (() => {
  const file = new URL('../docs/ref/gravity-defied/levels.json', import.meta.url);
  const tiers = JSON.parse(readFileSync(file, 'utf8')) as Record<'easy' | 'medium' | 'pro', Source[]>;
  const unit = WHEELBASE / 56;
  const level = (l: Source): Level => {
    const points = l.points.map(([x, y]) => ({ x: x * unit, y: y * unit }));
    const [start, finish] = [l.start[0] * unit, l.finish[0] * unit];
    return { name: l.name, points, start, finish, stats: stats(points, start, finish) };
  };
  return { easy: tiers.easy.map(level), medium: tiers.medium.map(level), pro: tiers.pro.map(level) };
})();
