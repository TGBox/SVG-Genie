/**
 * Editing of path nodes: anchors and their Bézier handles.
 *
 * A node is addressed by its subpath and its index: 0 is the start point,
 * i > 0 the end point of segment i - 1. In a closed subpath whose last
 * segment ends on the start point, that end point is the same node as 0.
 */

import { clonePath, pointOnSegment, type Segment, type Subpath } from "./pathData";
import type { Point } from "./shapes";

export interface NodeRef {
  subpath: number;
  index: number;
}

/** A Bézier handle: control point `which` of segment `segment`. */
export interface HandleRef {
  subpath: number;
  segment: number;
  which: "c1" | "c2" | "c";
}

export interface NodeView {
  ref: NodeRef;
  point: Point;
  /** Handles that belong to this node (in- and out-handle). */
  handles: { ref: HandleRef; point: Point }[];
}

const EPSILON = 1e-6;
const same = (a: Point, b: Point) => Math.abs(a.x - b.x) < EPSILON && Math.abs(a.y - b.y) < EPSILON;
const add = (a: Point, b: Point): Point => ({ x: a.x + b.x, y: a.y + b.y });
const sub = (a: Point, b: Point): Point => ({ x: a.x - b.x, y: a.y - b.y });
const length = (v: Point) => Math.hypot(v.x, v.y);

/** True if the last segment of a closed subpath ends on its start point (a duplicate node). */
function closesOnStart(subpath: Subpath): boolean {
  const last = subpath.segments.at(-1);
  return subpath.closed && last !== undefined && same(last.to, subpath.start);
}

function nodeCount(subpath: Subpath): number {
  return subpath.segments.length + 1 - (closesOnStart(subpath) ? 1 : 0);
}

function anchor(subpath: Subpath, index: number): Point {
  return index === 0 ? subpath.start : subpath.segments[index - 1].to;
}

/** Segment that ends at node `index` (its in-segment), honouring closed subpaths. */
function inSegment(subpath: Subpath, index: number): number | null {
  if (index > 0) return index - 1;
  return closesOnStart(subpath) ? subpath.segments.length - 1 : null;
}

/** Segment that starts at node `index`. */
function outSegment(subpath: Subpath, index: number): number | null {
  if (index < subpath.segments.length) {
    // In a closed subpath the duplicate last node has no own out-segment.
    if (closesOnStart(subpath) && index === subpath.segments.length) return null;
    return index;
  }
  return null;
}

export function listNodes(subpaths: readonly Subpath[]): NodeView[] {
  const nodes: NodeView[] = [];
  subpaths.forEach((subpath, s) => {
    for (let index = 0; index < nodeCount(subpath); index++) {
      const handles: NodeView["handles"] = [];
      const incoming = inSegment(subpath, index);
      const outgoing = outSegment(subpath, index);
      const inSeg = incoming === null ? null : subpath.segments[incoming];
      const outSeg = outgoing === null ? null : subpath.segments[outgoing];
      // When closing back with a straight line, node 0's in-segment is the closing line (not a handle).
      if (inSeg?.type === "C") handles.push({ ref: { subpath: s, segment: incoming!, which: "c2" }, point: inSeg.c2 });
      if (inSeg?.type === "Q") handles.push({ ref: { subpath: s, segment: incoming!, which: "c" }, point: inSeg.c });
      if (outSeg?.type === "C") handles.push({ ref: { subpath: s, segment: outgoing!, which: "c1" }, point: outSeg.c1 });
      if (outSeg?.type === "Q") handles.push({ ref: { subpath: s, segment: outgoing!, which: "c" }, point: outSeg.c });
      nodes.push({ ref: { subpath: s, index }, point: anchor(subpath, index), handles });
    }
  });
  return nodes;
}

function setAnchor(subpath: Subpath, index: number, point: Point): void {
  if (index === 0) {
    subpath.start = point;
    if (closesOnStart(subpath)) subpath.segments[subpath.segments.length - 1].to = point;
  } else {
    subpath.segments[index - 1].to = point;
  }
}

/** Moves a node by `delta`, together with its handles. */
export function moveNode(subpaths: readonly Subpath[], ref: NodeRef, delta: Point): Subpath[] {
  const result = clonePath(subpaths);
  const subpath = result[ref.subpath];
  const wasClosedOnStart = closesOnStart(subpath);
  setAnchor(subpath, ref.index, add(anchor(subpath, ref.index), delta));
  if (ref.index === 0 && wasClosedOnStart) subpath.segments[subpath.segments.length - 1].to = subpath.start;
  const incoming = inSegment(subpath, ref.index);
  const outgoing = outSegment(subpath, ref.index);
  const inSeg = incoming === null ? null : subpath.segments[incoming];
  const outSeg = outgoing === null ? null : subpath.segments[outgoing];
  if (inSeg?.type === "C") inSeg.c2 = add(inSeg.c2, delta);
  if (outSeg?.type === "C") outSeg.c1 = add(outSeg.c1, delta);
  return result;
}

function getHandle(subpath: Subpath, ref: HandleRef): Point {
  const segment = subpath.segments[ref.segment];
  if (segment.type === "C") return ref.which === "c1" ? segment.c1 : segment.c2;
  if (segment.type === "Q") return segment.c;
  throw new Error("Segment has no handle");
}

function setHandle(subpath: Subpath, ref: HandleRef, point: Point): void {
  const segment = subpath.segments[ref.segment];
  if (segment.type === "C") {
    if (ref.which === "c1") segment.c1 = point;
    else segment.c2 = point;
  } else if (segment.type === "Q") {
    segment.c = point;
  }
}

/** The node a cubic handle belongs to, and the handle on the other side of that node (if any). */
function oppositeHandle(subpath: Subpath, ref: HandleRef): { node: Point; opposite: HandleRef } | null {
  const segment = subpath.segments[ref.segment];
  if (segment.type !== "C") return null;
  const last = subpath.segments.length - 1;
  if (ref.which === "c1") {
    // c1 belongs to the node at the start of this segment; the opposite is c2 of the segment before.
    const previous = ref.segment > 0 ? ref.segment - 1 : subpath.closed ? last : null;
    if (previous === null || subpath.segments[previous].type !== "C") return null;
    const node = ref.segment > 0 ? subpath.segments[ref.segment - 1].to : subpath.start;
    if (ref.segment === 0 && !closesOnStart(subpath)) return null;
    return { node, opposite: { subpath: ref.subpath, segment: previous, which: "c2" } };
  }
  const next = ref.segment < last ? ref.segment + 1 : closesOnStart(subpath) ? 0 : null;
  if (next === null || subpath.segments[next].type !== "C") return null;
  return { node: segment.to, opposite: { subpath: ref.subpath, segment: next, which: "c1" } };
}

/**
 * Moves a handle to `point`. If the node was smooth (both handles on one line),
 * the opposite handle turns along so the node stays smooth, keeping its length.
 * `breakSmooth` (Alt) moves only this handle.
 */
export function moveHandle(subpaths: readonly Subpath[], ref: HandleRef, point: Point, breakSmooth = false): Subpath[] {
  const result = clonePath(subpaths);
  const subpath = result[ref.subpath];
  const before = getHandle(subpath, ref);
  setHandle(subpath, ref, point);

  const pair = breakSmooth ? null : oppositeHandle(subpath, ref);
  if (pair) {
    const own = sub(before, pair.node);
    const other = sub(getHandle(subpath, pair.opposite), pair.node);
    const ownLength = length(own);
    const otherLength = length(other);
    const cross = own.x * other.y - own.y * other.x;
    const dot = own.x * other.x + own.y * other.y;
    const smooth = ownLength > EPSILON && otherLength > EPSILON && Math.abs(cross) / (ownLength * otherLength) < 0.05 && dot < 0;
    const direction = sub(point, pair.node);
    const directionLength = length(direction);
    if (smooth && directionLength > EPSILON) {
      const scale = -otherLength / directionLength;
      setHandle(subpath, pair.opposite, { x: pair.node.x + direction.x * scale, y: pair.node.y + direction.y * scale });
    }
  }
  return result;
}

/** Removes a node; the neighbouring segments merge into one. Subpaths with fewer than two nodes disappear. */
export function deleteNode(subpaths: readonly Subpath[], ref: NodeRef): Subpath[] {
  const result = clonePath(subpaths);
  const subpath = result[ref.subpath];
  const count = nodeCount(subpath);
  if (count <= 2) {
    result.splice(ref.subpath, 1);
    return result;
  }

  if (ref.index === 0) {
    if (closesOnStart(subpath)) {
      // Node 0 sits between the closing segment and the first one: merge those two.
      const first = subpath.segments.shift()!;
      const closing = subpath.segments.pop()!;
      const previousNode = subpath.segments.at(-1)?.to ?? first.to;
      subpath.start = first.to;
      subpath.segments.push(mergeSegments(previousNode, closing, first));
    } else {
      // Open subpath (or implicit closing line): the next node becomes the start.
      subpath.start = subpath.segments.shift()!.to;
    }
    return result;
  }

  const index = ref.index;
  const before = subpath.segments[index - 1];
  const after = subpath.segments[index];
  if (!after) {
    subpath.segments.pop(); // last node of an open subpath
    return result;
  }
  subpath.segments.splice(index - 1, 2, mergeSegments(anchor(subpath, index - 1), before, after));
  return result;
}

/** One segment replacing `a` followed by `b`, keeping the outer handles if both are curves. */
function mergeSegments(from: Point, a: Segment, b: Segment): Segment {
  const c1 = a.type === "C" ? a.c1 : a.type === "Q" ? a.c : null;
  const c2 = b.type === "C" ? b.c2 : b.type === "Q" ? b.c : null;
  if (c1 || c2) return { type: "C", c1: c1 ?? from, c2: c2 ?? b.to, to: b.to };
  return { type: "L", to: b.to };
}

/** Splits segment `segment` at parameter t (de Casteljau), inserting a node there. */
export function splitSegment(subpaths: readonly Subpath[], subpathIndex: number, segment: number, t: number): Subpath[] {
  const result = clonePath(subpaths);
  const subpath = result[subpathIndex];
  const from = anchor(subpath, segment);
  const s = subpath.segments[segment];
  const lerp = (a: Point, b: Point): Point => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
  let parts: Segment[];
  if (s.type === "C") {
    const p01 = lerp(from, s.c1);
    const p12 = lerp(s.c1, s.c2);
    const p23 = lerp(s.c2, s.to);
    const p012 = lerp(p01, p12);
    const p123 = lerp(p12, p23);
    const mid = lerp(p012, p123);
    parts = [
      { type: "C", c1: p01, c2: p012, to: mid },
      { type: "C", c1: p123, c2: p23, to: s.to },
    ];
  } else if (s.type === "Q") {
    const p01 = lerp(from, s.c);
    const p12 = lerp(s.c, s.to);
    const mid = lerp(p01, p12);
    parts = [
      { type: "Q", c: p01, to: mid },
      { type: "Q", c: p12, to: s.to },
    ];
  } else {
    // Lines (and arcs, approximated) are split into two lines.
    parts = [
      { type: "L", to: lerp(from, s.to) },
      { type: "L", to: s.to },
    ];
  }
  subpath.segments.splice(segment, 1, ...parts);
  return result;
}

/** The segment and parameter closest to `point` (sampled), for inserting nodes by double-click. */
export function nearestSegment(subpaths: readonly Subpath[], point: Point): { subpath: number; segment: number; t: number; distance: number } | null {
  let best: { subpath: number; segment: number; t: number; distance: number } | null = null;
  subpaths.forEach((subpath, s) => {
    subpath.segments.forEach((segment, i) => {
      const from = anchor(subpath, i);
      for (let k = 1; k < 64; k++) {
        const t = k / 64;
        const p = pointOnSegment(from, segment, t);
        const distance = Math.hypot(p.x - point.x, p.y - point.y);
        if (!best || distance < best.distance) best = { subpath: s, segment: i, t, distance };
      }
    });
  });
  return best;
}

/**
 * Makes a node smooth: both neighbouring segments become curves whose handles lie on
 * one line, parallel to the line between the neighbouring nodes.
 */
export function smoothNode(subpaths: readonly Subpath[], ref: NodeRef): Subpath[] {
  const result = clonePath(subpaths);
  const subpath = result[ref.subpath];
  const node = anchor(subpath, ref.index);
  const incoming = inSegment(subpath, ref.index);
  const outgoing = outSegment(subpath, ref.index) ?? (ref.index === 0 && closesOnStart(subpath) ? 0 : null);
  const prevNode = incoming === null ? null : anchor(subpath, incoming);
  const nextNode = outgoing === null ? null : subpath.segments[outgoing].to;
  const direction = prevNode && nextNode ? sub(nextNode, prevNode) : nextNode ? sub(nextNode, node) : prevNode ? sub(node, prevNode) : null;
  if (!direction || length(direction) < EPSILON) return result;
  const unit = { x: direction.x / length(direction), y: direction.y / length(direction) };

  if (incoming !== null && prevNode) {
    const s = toCubic(subpath, incoming);
    const reach = length(sub(node, prevNode)) / 3;
    s.c2 = { x: node.x - unit.x * reach, y: node.y - unit.y * reach };
  }
  if (outgoing !== null && nextNode) {
    const s = toCubic(subpath, outgoing);
    const reach = length(sub(nextNode, node)) / 3;
    s.c1 = { x: node.x + unit.x * reach, y: node.y + unit.y * reach };
  }
  return result;
}

/** Makes a node a sharp corner: its handles are pulled back onto the node. */
export function cornerNode(subpaths: readonly Subpath[], ref: NodeRef): Subpath[] {
  const result = clonePath(subpaths);
  const subpath = result[ref.subpath];
  const node = anchor(subpath, ref.index);
  const incoming = inSegment(subpath, ref.index);
  const outgoing = outSegment(subpath, ref.index) ?? (ref.index === 0 && closesOnStart(subpath) ? 0 : null);
  if (incoming !== null) {
    const s = subpath.segments[incoming];
    if (s.type === "C") s.c2 = { ...node };
  }
  if (outgoing !== null) {
    const s = subpath.segments[outgoing];
    if (s.type === "C") s.c1 = { ...node };
  }
  // Curves whose handles both sit on their end points are plain lines again.
  subpath.segments = subpath.segments.map((s, i) =>
    s.type === "C" && same(s.c1, anchor(subpath, i)) && same(s.c2, s.to) ? { type: "L", to: s.to } : s,
  );
  return result;
}

/** Converts segment `index` into a cubic curve in place (lines get handles on their end points). */
function toCubic(subpath: Subpath, index: number): Extract<Segment, { type: "C" }> {
  const s = subpath.segments[index];
  if (s.type === "C") return s;
  const from = anchor(subpath, index);
  const cubic: Extract<Segment, { type: "C" }> =
    s.type === "Q"
      ? {
          type: "C",
          c1: { x: from.x + (2 / 3) * (s.c.x - from.x), y: from.y + (2 / 3) * (s.c.y - from.y) },
          c2: { x: s.to.x + (2 / 3) * (s.c.x - s.to.x), y: s.to.y + (2 / 3) * (s.c.y - s.to.y) },
          to: s.to,
        }
      : { type: "C", c1: { ...from }, c2: { ...s.to }, to: s.to };
  subpath.segments[index] = cubic;
  return cubic;
}
