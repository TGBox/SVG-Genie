/**
 * Parsing and writing of SVG path data (`d` attribute).
 *
 * Paths are normalized to absolute coordinates with four segment types
 * (line, cubic, quadratic, arc); H/V become lines and the S/T shorthands
 * become full curves, so editing code only has to handle these cases.
 */

import type { Point } from "./shapes";

export type Segment =
  | { type: "L"; to: Point }
  | { type: "C"; c1: Point; c2: Point; to: Point }
  | { type: "Q"; c: Point; to: Point }
  | { type: "A"; rx: number; ry: number; rotation: number; largeArc: boolean; sweep: boolean; to: Point };

export interface Subpath {
  start: Point;
  segments: Segment[];
  closed: boolean;
}

export class PathParseError extends Error {}

const ARGUMENT_COUNT: Record<string, number> = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 };

type Token = { kind: "command"; value: string } | { kind: "number"; value: number };

function tokenize(d: string): Token[] {
  const tokens: Token[] = [];
  const pattern = /([MmLlHhVvCcSsQqTtAaZz])|([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)|([\s,]+)|(.)/g;
  for (const match of d.matchAll(pattern)) {
    if (match[1]) tokens.push({ kind: "command", value: match[1] });
    else if (match[2]) tokens.push({ kind: "number", value: Number(match[2]) });
    else if (match[4]) throw new PathParseError(`Unerwartetes Zeichen „${match[4]}“ in den Pfaddaten.`);
  }
  return tokens;
}

/** Arc flags may be written without separators ("a1 1 0 011 1"); split them off a number token. */
function readFlag(tokens: Token[], i: number, raw: string[]): [boolean, number] {
  const token = tokens[i];
  if (token?.kind !== "number") throw new PathParseError("Ungültige Bogen-Angabe in den Pfaddaten.");
  const text = raw[i];
  if (text.length > 1 && (text[0] === "0" || text[0] === "1")) {
    // "011" → flag 0, remaining "11"
    const rest = text.slice(1);
    raw[i] = rest;
    tokens[i] = { kind: "number", value: Number(rest) };
    return [text[0] === "1", i];
  }
  if (token.value !== 0 && token.value !== 1) throw new PathParseError("Ungültige Bogen-Angabe in den Pfaddaten.");
  return [token.value === 1, i + 1];
}

export function parsePath(d: string): Subpath[] {
  const tokens = tokenize(d);
  // Raw texts of number tokens, needed to split concatenated arc flags.
  const raw = Array.from(d.matchAll(/([MmLlHhVvCcSsQqTtAaZz])|([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)/g)).map((m) => m[0]);

  const subpaths: Subpath[] = [];
  let current: Subpath | null = null;
  let point: Point = { x: 0, y: 0 };
  let lastControl: Point | null = null;
  let lastCommand = "";
  let i = 0;
  let command = "";

  const number = (): number => {
    const token = tokens[i];
    if (token?.kind !== "number") throw new PathParseError("Zu wenige Zahlen in den Pfaddaten.");
    i++;
    return token.value;
  };
  const pointArg = (relative: boolean): Point => {
    const x = number();
    const y = number();
    return relative ? { x: point.x + x, y: point.y + y } : { x, y };
  };
  const ensureSubpath = (): Subpath => {
    if (!current) throw new PathParseError("Pfaddaten müssen mit einem M-Befehl beginnen.");
    if (current.closed) {
      // Drawing after Z starts a new subpath at the closed subpath's start.
      current = { start: { ...current.start }, segments: [], closed: false };
      subpaths.push(current);
    }
    return current;
  };

  while (i < tokens.length) {
    const token = tokens[i];
    if (token.kind === "command") {
      command = token.value;
      i++;
    } else if (!command || command === "Z" || command === "z") {
      throw new PathParseError("Zahl ohne Befehl in den Pfaddaten.");
    }
    // After the first pair, further pairs of M are treated as L.
    const upper = command.toUpperCase();
    const relative = command !== upper;
    let control: Point | null = null;

    switch (upper) {
      case "M": {
        point = pointArg(relative);
        current = { start: { ...point }, segments: [], closed: false };
        subpaths.push(current);
        command = relative ? "l" : "L";
        break;
      }
      case "L":
        ensureSubpath().segments.push({ type: "L", to: (point = pointArg(relative)) });
        break;
      case "H": {
        const x = number();
        point = { x: relative ? point.x + x : x, y: point.y };
        ensureSubpath().segments.push({ type: "L", to: point });
        break;
      }
      case "V": {
        const y = number();
        point = { x: point.x, y: relative ? point.y + y : y };
        ensureSubpath().segments.push({ type: "L", to: point });
        break;
      }
      case "C": {
        const c1 = pointArg(relative);
        const c2 = pointArg(relative);
        const to = pointArg(relative);
        ensureSubpath().segments.push({ type: "C", c1, c2, to });
        point = to;
        control = c2;
        break;
      }
      case "S": {
        const c1: Point = lastControl && "CS".includes(lastCommand) ? { x: 2 * point.x - lastControl.x, y: 2 * point.y - lastControl.y } : { ...point };
        const c2 = pointArg(relative);
        const to = pointArg(relative);
        ensureSubpath().segments.push({ type: "C", c1, c2, to });
        point = to;
        control = c2;
        break;
      }
      case "Q": {
        const c = pointArg(relative);
        const to = pointArg(relative);
        ensureSubpath().segments.push({ type: "Q", c, to });
        point = to;
        control = c;
        break;
      }
      case "T": {
        const c: Point = lastControl && "QT".includes(lastCommand) ? { x: 2 * point.x - lastControl.x, y: 2 * point.y - lastControl.y } : { ...point };
        const to = pointArg(relative);
        ensureSubpath().segments.push({ type: "Q", c, to });
        point = to;
        control = c;
        break;
      }
      case "A": {
        const rx = number();
        const ry = number();
        const rotation = number();
        let largeArc: boolean;
        let sweep: boolean;
        [largeArc, i] = readFlag(tokens, i, raw);
        [sweep, i] = readFlag(tokens, i, raw);
        const to = pointArg(relative);
        ensureSubpath().segments.push({ type: "A", rx, ry, rotation, largeArc, sweep, to });
        point = to;
        break;
      }
      case "Z": {
        const subpath = ensureSubpath();
        subpath.closed = true;
        point = { ...subpath.start };
        break;
      }
      default:
        throw new PathParseError(`Unbekannter Pfadbefehl „${command}“.`);
    }
    lastControl = control;
    lastCommand = upper === "M" ? "M" : upper;
    if (ARGUMENT_COUNT[upper] === 0 && tokens[i]?.kind === "number") {
      throw new PathParseError("Zahl nach Z in den Pfaddaten.");
    }
  }
  return subpaths;
}

function format(n: number, precision: number): string {
  const f = 10 ** precision;
  const rounded = Math.round(n * f) / f;
  return String(rounded === 0 ? 0 : rounded);
}

/** Writes absolute path data, e.g. `M10 20 L30 40 C… Z`. */
export function serializePath(subpaths: readonly Subpath[], precision = 2): string {
  const p = (point: Point) => `${format(point.x, precision)} ${format(point.y, precision)}`;
  const parts: string[] = [];
  for (const subpath of subpaths) {
    parts.push(`M${p(subpath.start)}`);
    for (const s of subpath.segments) {
      switch (s.type) {
        case "L":
          parts.push(`L${p(s.to)}`);
          break;
        case "C":
          parts.push(`C${p(s.c1)} ${p(s.c2)} ${p(s.to)}`);
          break;
        case "Q":
          parts.push(`Q${p(s.c)} ${p(s.to)}`);
          break;
        case "A":
          parts.push(
            `A${format(s.rx, precision)} ${format(s.ry, precision)} ${format(s.rotation, precision)} ${s.largeArc ? 1 : 0} ${s.sweep ? 1 : 0} ${p(s.to)}`,
          );
          break;
      }
    }
    if (subpath.closed) parts.push("Z");
  }
  return parts.join(" ");
}

export function clonePath(subpaths: readonly Subpath[]): Subpath[] {
  return structuredClone(subpaths) as Subpath[];
}

/** Point at parameter t (0…1) on a segment that starts at `from`. Arcs are approximated by a line. */
export function pointOnSegment(from: Point, segment: Segment, t: number): Point {
  const u = 1 - t;
  switch (segment.type) {
    case "C":
      return {
        x: u * u * u * from.x + 3 * u * u * t * segment.c1.x + 3 * u * t * t * segment.c2.x + t * t * t * segment.to.x,
        y: u * u * u * from.y + 3 * u * u * t * segment.c1.y + 3 * u * t * t * segment.c2.y + t * t * t * segment.to.y,
      };
    case "Q":
      return {
        x: u * u * from.x + 2 * u * t * segment.c.x + t * t * segment.to.x,
        y: u * u * from.y + 2 * u * t * segment.c.y + t * t * segment.to.y,
      };
    default:
      return { x: u * from.x + t * segment.to.x, y: u * from.y + t * segment.to.y };
  }
}
