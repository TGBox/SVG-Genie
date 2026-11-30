/** Helpers for the `transform` attribute. */

import type { Matrix } from "./flatten";

const round = (n: number) => Math.round(n * 1000) / 1000;

const LEADING_TRANSLATE = /^\s*translate\(\s*(-?[\d.eE+-]+)(?:[\s,]+(-?[\d.eE+-]+))?\s*\)\s*/;

/**
 * Returns `transform` moved by (dx, dy) in the parent's coordinate system.
 * A leading translate() is updated in place so repeated moves don't pile up.
 */
export function translateTransform(transform: string | null, dx: number, dy: number): string | null {
  const existing = transform ?? "";
  const match = LEADING_TRANSLATE.exec(existing);
  const rest = match ? existing.slice(match[0].length) : existing.trim();
  const x = round((match ? Number(match[1]) : 0) + dx);
  const y = round((match ? Number(match[2] ?? 0) : 0) + dy);
  const translate = x === 0 && y === 0 ? "" : `translate(${x} ${y})`;
  const result = [translate, rest].filter(Boolean).join(" ");
  return result === "" ? null : result;
}


/** a·b: first apply b, then a. */
export function multiply(a: Matrix, b: Matrix): Matrix {
  return {
    a: a.a * b.a + a.c * b.b,
    b: a.b * b.a + a.d * b.b,
    c: a.a * b.c + a.c * b.d,
    d: a.b * b.c + a.d * b.d,
    e: a.a * b.e + a.c * b.f + a.e,
    f: a.b * b.e + a.d * b.f + a.f,
  };
}

export function invert(m: Matrix): Matrix {
  const det = m.a * m.d - m.b * m.c;
  if (Math.abs(det) < 1e-12) throw new Error("Matrix is not invertible");
  return {
    a: m.d / det,
    b: -m.b / det,
    c: -m.c / det,
    d: m.a / det,
    e: (m.c * m.f - m.d * m.e) / det,
    f: (m.b * m.e - m.a * m.f) / det,
  };
}

const isIdentity = (m: Matrix) =>
  Math.abs(m.a - 1) < 1e-9 && Math.abs(m.b) < 1e-9 && Math.abs(m.c) < 1e-9 && Math.abs(m.d - 1) < 1e-9 && Math.abs(m.e) < 1e-9 && Math.abs(m.f) < 1e-9;

/** The shortest transform function for a matrix: translate(), rotate(), scale() or matrix(). */
export function matrixToTransform(m: Matrix): string {
  const r = (n: number) => String(Math.round(n * 1e4) / 1e4 + 0);
  if (Math.abs(m.a - 1) < 1e-9 && Math.abs(m.b) < 1e-9 && Math.abs(m.c) < 1e-9 && Math.abs(m.d - 1) < 1e-9) return `translate(${r(m.e)} ${r(m.f)})`;
  if (Math.abs(m.b) < 1e-9 && Math.abs(m.c) < 1e-9 && Math.abs(m.e) < 1e-9 && Math.abs(m.f) < 1e-9) return `scale(${r(m.a)} ${r(m.d)})`;
  return `matrix(${[m.a, m.b, m.c, m.d, m.e, m.f].map(r).join(" ")})`;
}

/** Prepends `m` (in the parent's coordinates) to an element's transform. Returns null for "no transform". */
export function prependMatrix(transform: string | null, m: Matrix): string | null {
  const rest = transform?.trim() ?? "";
  if (isIdentity(m)) return rest || null;
  return [matrixToTransform(m), rest].filter(Boolean).join(" ");
}

/** Rotation by `degrees` around (cx, cy). */
export function rotation(degrees: number, cx: number, cy: number): Matrix {
  const radians = (degrees * Math.PI) / 180;
  const cos = Math.round(Math.cos(radians) * 1e12) / 1e12;
  const sin = Math.round(Math.sin(radians) * 1e12) / 1e12;
  return { a: cos, b: sin, c: -sin, d: cos, e: cx - cos * cx + sin * cy, f: cy - sin * cx - cos * cy };
}

/** Mirror image across the vertical (horizontal flip) or horizontal axis through (cx, cy). */
export function mirror(horizontal: boolean, cx: number, cy: number): Matrix {
  return horizontal ? { a: -1, b: 0, c: 0, d: 1, e: 2 * cx, f: 0 } : { a: 1, b: 0, c: 0, d: -1, e: 0, f: 2 * cy };
}
