/** Creation of new shapes from a drag gesture, in the user coordinates of their container. */

export type DrawTool = "rect" | "ellipse" | "line" | "text";
/** All canvas tools: shapes by dragging, plus pen (Bézier), freehand, node editing, the fill bucket and the colour picker. */
export type Tool = "select" | "node" | DrawTool | "pen" | "freehand" | "fill" | "picker";

export interface Point {
  x: number;
  y: number;
}

/** Style applied to newly drawn shapes. */
export interface NewShapeStyle {
  fill: string;
  stroke: string;
  strokeWidth: number;
}

export interface ShapeSpec {
  tag: string;
  attributes: Record<string, string>;
  text?: string;
}

const round = (n: number) => String(Math.round(n * 100) / 100);

/** Snaps the end point of a line to multiples of 45°. */
function snapAngle(a: Point, b: Point): Point {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = Math.hypot(dx, dy);
  const angle = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
  return { x: a.x + Math.cos(angle) * length, y: a.y + Math.sin(angle) * length };
}

function paint(style: NewShapeStyle): Record<string, string> {
  const attributes: Record<string, string> = { fill: style.fill };
  if (style.stroke !== "none") {
    attributes.stroke = style.stroke;
    attributes["stroke-width"] = round(style.strokeWidth);
  }
  return attributes;
}

/**
 * Builds the element for a drag from `a` to `b`.
 * `constrain` (Shift) makes squares, circles and 45° lines.
 */
export function shapeFromDrag(tool: DrawTool, a: Point, b: Point, style: NewShapeStyle, constrain: boolean, fontSize = 16): ShapeSpec {
  let w = b.x - a.x;
  let h = b.y - a.y;
  if (constrain && tool !== "line") {
    const size = Math.max(Math.abs(w), Math.abs(h));
    w = Math.sign(w || 1) * size;
    h = Math.sign(h || 1) * size;
  }
  const left = Math.min(a.x, a.x + w);
  const top = Math.min(a.y, a.y + h);

  switch (tool) {
    case "rect":
      return {
        tag: "rect",
        attributes: { x: round(left), y: round(top), width: round(Math.abs(w)), height: round(Math.abs(h)), ...paint(style) },
      };
    case "ellipse": {
      const cx = round(left + Math.abs(w) / 2);
      const cy = round(top + Math.abs(h) / 2);
      return constrain
        ? { tag: "circle", attributes: { cx, cy, r: round(Math.abs(w) / 2), ...paint(style) } }
        : { tag: "ellipse", attributes: { cx, cy, rx: round(Math.abs(w) / 2), ry: round(Math.abs(h) / 2), ...paint(style) } };
    }
    case "line": {
      const end = constrain ? snapAngle(a, b) : b;
      const stroke = style.stroke !== "none" ? style.stroke : style.fill === "none" ? "#000000" : style.fill;
      return {
        tag: "line",
        attributes: {
          x1: round(a.x),
          y1: round(a.y),
          x2: round(end.x),
          y2: round(end.y),
          stroke,
          "stroke-width": round(style.strokeWidth),
          "stroke-linecap": "round",
        },
      };
    }
    case "text":
      return {
        tag: "text",
        attributes: {
          x: round(a.x),
          y: round(a.y),
          "font-family": "sans-serif",
          "font-size": round(fontSize),
          fill: style.fill === "none" ? "#000000" : style.fill,
        },
        text: "Text",
      };
  }
}

/** A "nice" number (1, 2, 5 × 10ⁿ) close to `value`, for default sizes. */
export function niceNumber(value: number): number {
  if (!(value > 0)) return 1;
  const exponent = Math.floor(Math.log10(value));
  const base = 10 ** exponent;
  const fraction = value / base;
  const nice = fraction < 1.5 ? 1 : fraction < 3.5 ? 2 : fraction < 7.5 ? 5 : 10;
  return nice * base;
}
