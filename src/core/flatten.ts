/**
 * Turns path data into polygons (lists of points) for geometry operations.
 * Curves and arcs are sampled finely enough that the error stays below a tolerance.
 */

import type { Segment, Subpath } from "./pathData";
import type { Point } from "./shapes";

/** Affine matrix like DOMMatrix / SVG transform: x' = a·x + c·y + e, y' = b·x + d·y + f. */
export interface Matrix {
  a: number;
  b: number;
  c: number;
  d: number;
  e: number;
  f: number;
}

export const IDENTITY: Matrix = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };

export function applyMatrix(m: Matrix, p: Point): Point {
  return { x: m.a * p.x + m.c * p.y + m.e, y: m.b * p.x + m.d * p.y + m.f };
}

/** Average scale factor of a matrix (for stroke widths and tolerances). */
export function matrixScale(m: Matrix): number {
  return Math.sqrt(Math.abs(m.a * m.d - m.b * m.c)) || 1;
}

export interface Ring {
  points: Point[];
  closed: boolean;
}

/** Number of samples for a curve whose control polygon has the given length. */
function sampleCount(controlLength: number, tolerance: number): number {
  return Math.min(256, Math.max(2, Math.ceil(Math.sqrt(controlLength / Math.max(tolerance, 1e-9)) * 1.5)));
}

const distance = (a: Point, b: Point) => Math.hypot(b.x - a.x, b.y - a.y);

/**
 * Converts an SVG arc (endpoint form) to centre form and samples it
 * (SVG 1.1 implementation notes, F.6.5 and F.6.6).
 */
function sampleArc(from: Point, s: Extract<Segment, { type: "A" }>, tolerance: number): Point[] {
  let rx = Math.abs(s.rx);
  let ry = Math.abs(s.ry);
  if (rx === 0 || ry === 0 || (from.x === s.to.x && from.y === s.to.y)) return [s.to];
  const phi = (s.rotation * Math.PI) / 180;
  const cos = Math.cos(phi);
  const sin = Math.sin(phi);
  const dx = (from.x - s.to.x) / 2;
  const dy = (from.y - s.to.y) / 2;
  const x1 = cos * dx + sin * dy;
  const y1 = -sin * dx + cos * dy;
  // Radii that are too small are scaled up just enough.
  const lambda = (x1 * x1) / (rx * rx) + (y1 * y1) / (ry * ry);
  if (lambda > 1) {
    rx *= Math.sqrt(lambda);
    ry *= Math.sqrt(lambda);
  }
  const numerator = rx * rx * ry * ry - rx * rx * y1 * y1 - ry * ry * x1 * x1;
  const denominator = rx * rx * y1 * y1 + ry * ry * x1 * x1;
  let factor = Math.sqrt(Math.max(0, numerator / denominator));
  if (s.largeArc === s.sweep) factor = -factor;
  const cx1 = (factor * rx * y1) / ry;
  const cy1 = (-factor * ry * x1) / rx;
  const cx = cos * cx1 - sin * cy1 + (from.x + s.to.x) / 2;
  const cy = sin * cx1 + cos * cy1 + (from.y + s.to.y) / 2;
  const angle = (ux: number, uy: number, vx: number, vy: number) => {
    const sign = ux * vy - uy * vx < 0 ? -1 : 1;
    const dot = (ux * vx + uy * vy) / (Math.hypot(ux, uy) * Math.hypot(vx, vy));
    return sign * Math.acos(Math.max(-1, Math.min(1, dot)));
  };
  const theta = angle(1, 0, (x1 - cx1) / rx, (y1 - cy1) / ry);
  let delta = angle((x1 - cx1) / rx, (y1 - cy1) / ry, (-x1 - cx1) / rx, (-y1 - cy1) / ry);
  if (!s.sweep && delta > 0) delta -= 2 * Math.PI;
  if (s.sweep && delta < 0) delta += 2 * Math.PI;

  const steps = sampleCount(Math.abs(delta) * Math.max(rx, ry) * 2, tolerance);
  const points: Point[] = [];
  for (let i = 1; i <= steps; i++) {
    const t = theta + (delta * i) / steps;
    const px = rx * Math.cos(t);
    const py = ry * Math.sin(t);
    points.push(i === steps ? s.to : { x: cos * px - sin * py + cx, y: sin * px + cos * py + cy });
  }
  return points;
}

function sampleSegment(from: Point, s: Segment, tolerance: number): Point[] {
  switch (s.type) {
    case "L":
      return [s.to];
    case "A":
      return sampleArc(from, s, tolerance);
    case "Q": {
      const steps = sampleCount(distance(from, s.c) + distance(s.c, s.to), tolerance);
      return Array.from({ length: steps }, (_, i) => {
        const t = (i + 1) / steps;
        const u = 1 - t;
        return { x: u * u * from.x + 2 * u * t * s.c.x + t * t * s.to.x, y: u * u * from.y + 2 * u * t * s.c.y + t * t * s.to.y };
      });
    }
    case "C": {
      const steps = sampleCount(distance(from, s.c1) + distance(s.c1, s.c2) + distance(s.c2, s.to), tolerance);
      return Array.from({ length: steps }, (_, i) => {
        const t = (i + 1) / steps;
        const u = 1 - t;
        return {
          x: u * u * u * from.x + 3 * u * u * t * s.c1.x + 3 * u * t * t * s.c2.x + t * t * t * s.to.x,
          y: u * u * u * from.y + 3 * u * u * t * s.c1.y + 3 * u * t * t * s.c2.y + t * t * t * s.to.y,
        };
      });
    }
  }
}

/**
 * Samples subpaths into rings in the coordinate system given by `matrix`.
 * `tolerance` is the allowed deviation in the target coordinates.
 */
export function flattenPath(subpaths: readonly Subpath[], matrix: Matrix = IDENTITY, tolerance = 0.1): Ring[] {
  const localTolerance = tolerance / matrixScale(matrix);
  return subpaths
    .map((subpath) => {
      const points: Point[] = [subpath.start];
      let current = subpath.start;
      for (const segment of subpath.segments) {
        points.push(...sampleSegment(current, segment, localTolerance));
        current = segment.to;
      }
      return { points: points.map((p) => applyMatrix(matrix, p)), closed: subpath.closed };
    })
    .filter((ring) => ring.points.length > 1);
}
