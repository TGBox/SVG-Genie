/** Geometry of rendered elements: their filled area and stroke area as polygons. */

import { flattenPath, matrixScale, type Matrix } from "./flatten";
import { fillArea, strokeArea, type FillRule, type Polygons } from "./geometry";
import { shapeToPathData } from "./pathBuild";
import { parsePath } from "./pathData";

/** The paint values that decide which areas an element covers. */
export interface PaintStyle {
  fill: string;
  fillRule: FillRule;
  stroke: string;
  strokeWidth: number;
  linejoin: string;
  linecap: string;
  miterlimit: number;
}

export interface Outline {
  /** Area covered by the fill (empty if fill is none). */
  fill: Polygons;
  /** Area covered by the stroke (empty if there is none). */
  stroke: Polygons;
  style: PaintStyle;
}

export interface OutlineOptions {
  /** Maps the element's user coordinates to the target coordinates. */
  matrixOf?: (element: Element) => Matrix | null;
  styleOf?: (element: Element) => PaintStyle;
  /** Allowed deviation when sampling curves, in target units. */
  tolerance?: number;
}

/** Subtrees that are never drawn directly. */
const NON_RENDERED = "defs, clipPath, mask, pattern, symbol, marker, [data-sg-hidden], [data-sg-preview]";

export function isRendered(element: Element): boolean {
  return !element.closest(NON_RENDERED);
}

/** Matrix from `element`'s coordinates to `target`'s, via the screen (works across groups and transforms). */
export function screenMatrix(element: Element, target: Element): Matrix | null {
  const own = (element as SVGGraphicsElement).getScreenCTM?.();
  const base = (target as SVGGraphicsElement).getScreenCTM?.();
  if (!own || !base) return null;
  const m = base.inverse().multiply(own);
  return { a: m.a, b: m.b, c: m.c, d: m.d, e: m.e, f: m.f };
}

export function computedPaint(element: Element): PaintStyle {
  const style = getComputedStyle(element);
  const read = (name: string) => style.getPropertyValue(name).trim();
  return {
    fill: read("fill") || "black",
    fillRule: read("fill-rule") === "evenodd" ? "evenodd" : "nonzero",
    stroke: read("stroke") || "none",
    strokeWidth: Number.parseFloat(read("stroke-width")) || (read("stroke-width") === "" ? 1 : 0),
    linejoin: read("stroke-linejoin") || "miter",
    linecap: read("stroke-linecap") || "butt",
    miterlimit: Number.parseFloat(read("stroke-miterlimit")) || 4,
  };
}

const isPainted = (paint: string) => paint !== "" && paint !== "none" && !/^rgba\([^)]*,\s*0\)$/.test(paint) && paint !== "transparent";

/** The outline of a path or basic shape in the coordinates of `target`, or null for other elements. */
export function elementOutline(element: Element, target: Element, options: OutlineOptions = {}): Outline | null {
  const d = element.localName === "path" ? element.getAttribute("d") : shapeToPathData(element);
  if (!d || !isRendered(element)) return null;
  const matrix = (options.matrixOf ?? ((e: Element) => screenMatrix(e, target)))(element);
  if (!matrix) return null;
  let subpaths;
  try {
    subpaths = parsePath(d);
  } catch {
    return null;
  }
  const style = (options.styleOf ?? computedPaint)(element);
  const rings = flattenPath(subpaths, matrix, options.tolerance ?? 0.05);
  return {
    fill: isPainted(style.fill) ? fillArea(rings, style.fillRule) : [],
    stroke: isPainted(style.stroke)
      ? strokeArea(rings, { ...style, width: style.strokeWidth * matrixScale(matrix) })
      : [],
    style,
  };
}
