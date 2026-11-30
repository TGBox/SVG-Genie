/**
 * Polygon geometry with Clipper: boolean operations, stroke outlines and
 * finding the enclosed area under a point (fill tool).
 *
 * Clipper works on integers, so coordinates are scaled by {@link SCALE}.
 */

import ClipperLib from "clipper-lib";
import type { Ring } from "./flatten";
import type { Point } from "./shapes";

const SCALE = 1000;

/** Polygons as Clipper paths (scaled integer coordinates). */
export type Polygons = ClipperLib.Paths;

export type FillRule = "nonzero" | "evenodd";
export type BooleanOperation = "union" | "difference" | "intersection" | "exclusion";

const toInt = (p: Point): ClipperLib.IntPoint => ({ X: Math.round(p.x * SCALE), Y: Math.round(p.y * SCALE) });
const fromInt = (p: ClipperLib.IntPoint): Point => ({ x: p.X / SCALE, y: p.Y / SCALE });

const fillType = (rule: FillRule) => (rule === "evenodd" ? ClipperLib.PolyFillType.pftEvenOdd : ClipperLib.PolyFillType.pftNonZero);

/** The filled area of closed rings (open rings are closed implicitly, like SVG fills do). */
export function fillArea(rings: readonly Ring[], rule: FillRule): Polygons {
  const paths = rings.filter((r) => r.points.length >= 3).map((r) => r.points.map(toInt));
  // Normalizes self-intersections and the fill rule into simple non-zero polygons.
  return ClipperLib.Clipper.SimplifyPolygons(paths, fillType(rule));
}

export interface StrokeStyle {
  width: number;
  linejoin: string;
  linecap: string;
  miterlimit: number;
}

/** The area covered by the stroke of the rings. */
export function strokeArea(rings: readonly Ring[], style: StrokeStyle): Polygons {
  if (!(style.width > 0)) return [];
  const join =
    style.linejoin === "round" ? ClipperLib.JoinType.jtRound : style.linejoin === "bevel" ? ClipperLib.JoinType.jtSquare : ClipperLib.JoinType.jtMiter;
  const openEnd =
    style.linecap === "round" ? ClipperLib.EndType.etOpenRound : style.linecap === "square" ? ClipperLib.EndType.etOpenSquare : ClipperLib.EndType.etOpenButt;
  const offset = new ClipperLib.ClipperOffset(style.miterlimit, 0.05 * SCALE);
  for (const ring of rings) {
    offset.AddPath(ring.points.map(toInt), join, ring.closed ? ClipperLib.EndType.etClosedLine : openEnd);
  }
  const solution: Polygons = [];
  offset.Execute(solution, (style.width / 2) * SCALE);
  return union([solution]);
}

const CLIP_TYPES: Record<Exclude<BooleanOperation, "union">, ClipperLib.ClipType> = {
  difference: ClipperLib.ClipType.ctDifference,
  intersection: ClipperLib.ClipType.ctIntersection,
  exclusion: ClipperLib.ClipType.ctXor,
};

function execute(clipType: ClipperLib.ClipType, subject: Polygons, clip: Polygons): Polygons {
  const clipper = new ClipperLib.Clipper();
  clipper.AddPaths(subject, ClipperLib.PolyType.ptSubject, true);
  clipper.AddPaths(clip, ClipperLib.PolyType.ptClip, true);
  const solution: Polygons = [];
  clipper.Execute(clipType, solution, ClipperLib.PolyFillType.pftNonZero, ClipperLib.PolyFillType.pftNonZero);
  return solution;
}

export function union(parts: readonly Polygons[]): Polygons {
  return execute(ClipperLib.ClipType.ctUnion, parts.flat(), []);
}

/**
 * Combines shapes in drawing order (bottom first).
 * Difference: the bottom shape minus all others. Intersection: the area all shapes share.
 * Exclusion: the areas covered by an odd number of shapes.
 */
export function booleanOperation(operation: BooleanOperation, shapes: readonly Polygons[]): Polygons {
  if (shapes.length === 0) return [];
  if (operation === "union") return union(shapes);
  if (operation === "difference") return execute(CLIP_TYPES.difference, shapes[0], union(shapes.slice(1)));
  return shapes.slice(1).reduce((result, shape) => execute(CLIP_TYPES[operation], result, shape), shapes[0]);
}

/**
 * The closed area around `point` that is bounded by `ink` (all drawn shapes), or null if
 * the point lies on ink or the area is not enclosed (it reaches the outside).
 */
export function enclosedArea(ink: Polygons, point: Point): Polygons | null {
  if (ink.length === 0) return null;
  const bounds = ClipperLib.JS.BoundsOfPaths(ink);
  const margin = 10 * SCALE;
  const frame = [
    { X: bounds.left - margin, Y: bounds.top - margin },
    { X: bounds.right + margin, Y: bounds.top - margin },
    { X: bounds.right + margin, Y: bounds.bottom + margin },
    { X: bounds.left - margin, Y: bounds.bottom + margin },
  ];
  const clipper = new ClipperLib.Clipper();
  clipper.AddPath(frame, ClipperLib.PolyType.ptSubject, true);
  clipper.AddPaths(ink, ClipperLib.PolyType.ptClip, true);
  const tree = new ClipperLib.PolyTree();
  clipper.Execute(ClipperLib.ClipType.ctDifference, tree, ClipperLib.PolyFillType.pftNonZero, ClipperLib.PolyFillType.pftNonZero);

  const target = toInt(point);
  const inside = (path: ClipperLib.Path) => ClipperLib.Clipper.PointInPolygon(target, path) === 1;
  // Walk the outer polygons (not holes) down to the innermost one that contains the point.
  let found: ClipperLib.PolyNode | null = null;
  const visit = (node: ClipperLib.PolyNode) => {
    for (const child of node.Childs()) {
      if (!child.IsHole() && inside(child.Contour())) found = child;
      visit(child);
    }
  };
  visit(tree);
  if (!found) return null;
  const area = found as ClipperLib.PolyNode;
  const touchesFrame = area.Contour().some((p) => p.X <= bounds.left - margin || p.X >= bounds.right + margin || p.Y <= bounds.top - margin || p.Y >= bounds.bottom + margin);
  if (touchesFrame) return null;
  return [area.Contour(), ...area.Childs().map((hole) => hole.Contour())];
}

export function isEmpty(polygons: Polygons): boolean {
  return polygons.every((p) => Math.abs(ClipperLib.Clipper.Area(p)) < SCALE * SCALE * 1e-6);
}

/** Path data for polygons (straight segments; holes keep their winding, so the default fill rule works). */
export function polygonsToPathData(polygons: Polygons, precision = 2): string {
  const f = 10 ** precision;
  const n = (v: number) => String(Math.round(v * f) / f + 0);
  return ClipperLib.Clipper.CleanPolygons(polygons, 0.01 * SCALE)
    .filter((p) => p.length >= 3)
    .map((p) => "M" + p.map(fromInt).map((q) => `${n(q.x)} ${n(q.y)}`).join(" L") + " Z")
    .join(" ");
}

/** Bounding box of polygons in user units. */
export function polygonBounds(polygons: Polygons): { x: number; y: number; width: number; height: number } {
  const b = ClipperLib.JS.BoundsOfPaths(polygons);
  return { x: b.left / SCALE, y: b.top / SCALE, width: (b.right - b.left) / SCALE, height: (b.bottom - b.top) / SCALE };
}
