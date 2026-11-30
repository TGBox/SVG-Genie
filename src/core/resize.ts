/** Resizing elements by dragging a handle of their bounding box. */

import type { Point } from "./shapes";

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Compass direction of a handle: n = top edge, se = bottom-right corner, … */
export type Handle = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";
export const HANDLES: readonly Handle[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];

const round = (n: number, digits = 2) => {
  const f = 10 ** digits;
  return Math.round(n * f) / f;
};

/**
 * The box after dragging `handle` to `pointer`; the opposite side stays fixed.
 * Dragging past the opposite side flips the box. `keepRatio` (Shift) preserves the aspect ratio.
 */
export function resizeBox(box: Box, handle: Handle, pointer: Point, keepRatio: boolean): Box {
  const movesX = handle.includes("e") || handle.includes("w");
  const movesY = handle.includes("n") || handle.includes("s");
  // The fixed edges, opposite to the handle.
  const fixedX = handle.includes("w") ? box.x + box.width : box.x;
  const fixedY = handle.includes("n") ? box.y + box.height : box.y;
  const startX = handle.includes("w") ? box.x : box.x + box.width;
  const startY = handle.includes("n") ? box.y : box.y + box.height;

  let sx = movesX && box.width !== 0 ? (pointer.x - fixedX) / (startX - fixedX) : 1;
  let sy = movesY && box.height !== 0 ? (pointer.y - fixedY) / (startY - fixedY) : 1;
  if (keepRatio) {
    // Corner handles follow the larger change; edge handles scale both axes alike.
    const s = movesX && movesY ? (Math.abs(sx) > Math.abs(sy) ? sx : sy) : movesX ? sx : sy;
    sx = movesX ? s : Math.abs(s);
    sy = movesY ? s : Math.abs(s);
  }

  // Edge handles with Shift scale around the centre of the other axis.
  const anchorX = movesX ? fixedX : box.x + box.width / 2;
  const anchorY = movesY ? fixedY : box.y + box.height / 2;
  const x1 = anchorX + (box.x - anchorX) * sx;
  const x2 = anchorX + (box.x + box.width - anchorX) * sx;
  const y1 = anchorY + (box.y - anchorY) * sy;
  const y2 = anchorY + (box.y + box.height - anchorY) * sy;
  // Rounding removes floating-point noise such as 110.00000000000001.
  const clean = (n: number) => round(n, 9) + 0;
  return { x: clean(Math.min(x1, x2)), y: clean(Math.min(y1, y2)), width: clean(Math.abs(x2 - x1)), height: clean(Math.abs(y2 - y1)) };
}

/** Maps a point from `from` to `to` (both boxes in the same coordinate system). */
function mapPoint(from: Box, to: Box, x: number, y: number): Point {
  return {
    x: from.width === 0 ? to.x : to.x + ((x - from.x) / from.width) * to.width,
    y: from.height === 0 ? to.y : to.y + ((y - from.y) / from.height) * to.height,
  };
}

const num = (element: Element, name: string) => Number.parseFloat(element.getAttribute(name) ?? "0") || 0;

/**
 * New geometry attributes for simple shapes without a transform, so resizing
 * keeps the file clean and stroke widths unchanged. Returns null when the
 * element must be scaled with a transform instead.
 */
export function resizeGeometry(element: Element, from: Box, to: Box): Map<string, string> | null {
  if (element.hasAttribute("transform")) return null;
  const s = (n: number) => String(round(n));
  switch (element.localName) {
    case "rect":
    case "image":
    case "use":
      if (element.localName === "use" && !element.hasAttribute("width")) return null;
      return new Map([["x", s(to.x)], ["y", s(to.y)], ["width", s(to.width)], ["height", s(to.height)]]);
    case "ellipse":
      return new Map([["cx", s(to.x + to.width / 2)], ["cy", s(to.y + to.height / 2)], ["rx", s(to.width / 2)], ["ry", s(to.height / 2)]]);
    case "circle":
      if (Math.abs(to.width - to.height) > 1e-6 * Math.max(to.width, 1)) return null;
      return new Map([["cx", s(to.x + to.width / 2)], ["cy", s(to.y + to.height / 2)], ["r", s(to.width / 2)]]);
    case "line": {
      const a = mapPoint(from, to, num(element, "x1"), num(element, "y1"));
      const b = mapPoint(from, to, num(element, "x2"), num(element, "y2"));
      return new Map([["x1", s(a.x)], ["y1", s(a.y)], ["x2", s(b.x)], ["y2", s(b.y)]]);
    }
    default:
      return null;
  }
}

/**
 * The transform that scales the element from box `from` to box `to` (both in its parent's
 * coordinates), prepended to its existing transform.
 */
export function scaleTransform(existing: string | null, from: Box, to: Box): string {
  const sx = from.width === 0 ? 1 : to.width / from.width;
  const sy = from.height === 0 ? 1 : to.height / from.height;
  const tx = to.x - from.x * sx;
  const ty = to.y - from.y * sy;
  const parts = [`translate(${round(tx, 3)} ${round(ty, 3)})`, `scale(${round(sx, 5)} ${round(sy, 5)})`];
  if (existing?.trim()) parts.push(existing.trim());
  return parts.join(" ");
}
