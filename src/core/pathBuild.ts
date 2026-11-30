/** Building path data: from basic shapes, pen nodes and freehand strokes. */

import { serializePath, type Segment, type Subpath } from "./pathData";
import type { Point } from "./shapes";

/** Geometry attributes per shape; they are dropped when the shape becomes a path. */
export const GEOMETRY_ATTRIBUTES: Record<string, readonly string[]> = {
  rect: ["x", "y", "width", "height", "rx", "ry"],
  circle: ["cx", "cy", "r"],
  ellipse: ["cx", "cy", "rx", "ry"],
  line: ["x1", "y1", "x2", "y2"],
  polyline: ["points"],
  polygon: ["points"],
};

const num = (element: Element, name: string) => Number.parseFloat(element.getAttribute(name) ?? "") || 0;

function ellipsePath(cx: number, cy: number, rx: number, ry: number): string {
  if (rx <= 0 || ry <= 0) return "";
  return serializePath([
    {
      start: { x: cx - rx, y: cy },
      segments: [
        { type: "A", rx, ry, rotation: 0, largeArc: true, sweep: false, to: { x: cx + rx, y: cy } },
        { type: "A", rx, ry, rotation: 0, largeArc: true, sweep: false, to: { x: cx - rx, y: cy } },
      ],
      closed: true,
    },
  ]);
}

function pointsPath(points: string, closed: boolean): string {
  const values = points.trim().split(/[\s,]+/).filter(Boolean).map(Number);
  const nodes: Point[] = [];
  for (let i = 0; i + 1 < values.length; i += 2) nodes.push({ x: values[i], y: values[i + 1] });
  if (nodes.length === 0) return "";
  return serializePath([{ start: nodes[0], segments: nodes.slice(1).map((to) => ({ type: "L", to })), closed }]);
}

/** Path data equivalent to a basic shape, or null if the element is not one. */
export function shapeToPathData(element: Element): string | null {
  switch (element.localName) {
    case "rect": {
      const x = num(element, "x");
      const y = num(element, "y");
      const w = num(element, "width");
      const h = num(element, "height");
      // rx/ry default to each other, and are limited to half the size (SVG rules).
      let rx = element.hasAttribute("rx") ? num(element, "rx") : num(element, "ry");
      let ry = element.hasAttribute("ry") ? num(element, "ry") : rx;
      rx = Math.min(Math.max(rx, 0), w / 2);
      ry = Math.min(Math.max(ry, 0), h / 2);
      if (rx === 0 || ry === 0) {
        return serializePath([
          { start: { x, y }, segments: [{ type: "L", to: { x: x + w, y } }, { type: "L", to: { x: x + w, y: y + h } }, { type: "L", to: { x, y: y + h } }], closed: true },
        ]);
      }
      const arc = (to: Point): Segment => ({ type: "A", rx, ry, rotation: 0, largeArc: false, sweep: true, to });
      return serializePath([
        {
          start: { x: x + rx, y },
          segments: [
            { type: "L", to: { x: x + w - rx, y } },
            arc({ x: x + w, y: y + ry }),
            { type: "L", to: { x: x + w, y: y + h - ry } },
            arc({ x: x + w - rx, y: y + h }),
            { type: "L", to: { x: x + rx, y: y + h } },
            arc({ x, y: y + h - ry }),
            { type: "L", to: { x, y: y + ry } },
            arc({ x: x + rx, y }),
          ],
          closed: true,
        },
      ]);
    }
    case "circle":
      return ellipsePath(num(element, "cx"), num(element, "cy"), num(element, "r"), num(element, "r"));
    case "ellipse":
      return ellipsePath(num(element, "cx"), num(element, "cy"), num(element, "rx"), num(element, "ry"));
    case "line":
      return serializePath([{ start: { x: num(element, "x1"), y: num(element, "y1") }, segments: [{ type: "L", to: { x: num(element, "x2"), y: num(element, "y2") } }], closed: false }]);
    case "polyline":
      return pointsPath(element.getAttribute("points") ?? "", false);
    case "polygon":
      return pointsPath(element.getAttribute("points") ?? "", true);
    default:
      return null;
  }
}

/** A node placed with the pen tool: anchor plus optional handles. */
export interface PenNode {
  point: Point;
  handleIn: Point | null;
  handleOut: Point | null;
}

/** Path data for pen nodes; segments without handles are straight lines. */
export function penPathData(nodes: readonly PenNode[], closed: boolean): string {
  if (nodes.length === 0) return "";
  const segment = (a: PenNode, b: PenNode): Segment =>
    a.handleOut || b.handleIn ? { type: "C", c1: a.handleOut ?? a.point, c2: b.handleIn ?? b.point, to: b.point } : { type: "L", to: b.point };
  const segments = nodes.slice(1).map((node, i) => segment(nodes[i], node));
  if (closed && nodes.length > 2) {
    const first = nodes[0];
    const last = nodes.at(-1)!;
    // A curved closing segment must be explicit; a straight one is drawn by Z.
    if (last.handleOut || first.handleIn) segments.push(segment(last, first));
  }
  return serializePath([{ start: nodes[0].point, segments, closed: closed && nodes.length > 2 }]);
}

function distanceToLine(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSquared = dx * dx + dy * dy;
  if (lengthSquared === 0) return Math.hypot(p.x - a.x, p.y - a.y);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lengthSquared));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/** Ramer–Douglas–Peucker: drops points that deviate less than `tolerance` from the simplified line. */
export function simplifyPolyline(points: readonly Point[], tolerance: number): Point[] {
  if (points.length <= 2) return [...points];
  let maxDistance = 0;
  let index = 0;
  for (let i = 1; i < points.length - 1; i++) {
    const distance = distanceToLine(points[i], points[0], points.at(-1)!);
    if (distance > maxDistance) {
      maxDistance = distance;
      index = i;
    }
  }
  if (maxDistance <= tolerance) return [points[0], points.at(-1)!];
  const left = simplifyPolyline(points.slice(0, index + 1), tolerance);
  const right = simplifyPolyline(points.slice(index), tolerance);
  return [...left.slice(0, -1), ...right];
}

/** A smooth curve through the points (Catmull–Rom converted to cubic Béziers). */
export function smoothPathData(points: readonly Point[]): string {
  if (points.length === 0) return "";
  if (points.length === 1) return serializePath([{ start: points[0], segments: [{ type: "L", to: points[0] }], closed: false }]);
  const segments: Segment[] = [];
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i - 1] ?? points[i];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[i + 2] ?? p2;
    // Handles are limited to a third of the segment, so unevenly spaced points don't overshoot.
    const reach = Math.hypot(p2.x - p1.x, p2.y - p1.y) / 3;
    const limit = (v: Point): Point => {
      const length = Math.hypot(v.x, v.y);
      return length > reach && length > 0 ? { x: (v.x / length) * reach, y: (v.y / length) * reach } : v;
    };
    const out = limit({ x: (p2.x - p0.x) / 6, y: (p2.y - p0.y) / 6 });
    const back = limit({ x: (p3.x - p1.x) / 6, y: (p3.y - p1.y) / 6 });
    segments.push({ type: "C", c1: { x: p1.x + out.x, y: p1.y + out.y }, c2: { x: p2.x - back.x, y: p2.y - back.y }, to: p2 });
  }
  const subpath: Subpath = { start: points[0], segments, closed: false };
  return serializePath([subpath]);
}
