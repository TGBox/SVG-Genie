import { createEffect, createSignal, For, onCleanup, onMount, Show } from "solid-js";
import { nearestSegment, splitSegment, type NodeRef } from "../core/nodeEdit";
import { penPathData, simplifyPolyline, smoothPathData, type PenNode } from "../core/pathBuild";
import { parsePath, serializePath } from "../core/pathData";
import { NodeOverlay } from "./NodeOverlay";
import { HANDLES, resizeBox, resizeGeometry, scaleTransform, type Box, type Handle } from "../core/resize";
import { shapeFromDrag, type DrawTool, type NewShapeStyle, type Point, type ShapeSpec, type Tool } from "../core/shapes";
import { SVG_NAMESPACE } from "../core/svgDocument";
import { translateTransform } from "../core/transform";
import { stageFallbackSize } from "../core/viewBox";
import { isTextEntry } from "./keyboard";
import type { Matrix } from "../core/flatten";
import { prependMatrix, rotation } from "../core/transform";

/**
 * Renders the live SVG tree inside a shadow root, so <style> blocks of the
 * file cannot leak into the editor UI, and handles selection, moving,
 * drawing, zoom and pan.
 */

/** Where new elements go: into `container`, before `before` (null = on top). */
export interface InsertPosition {
  container: Element;
  before: Node | null;
}

export interface CanvasApi {
  fit(): void;
  /** Zooms so that the elements fill the view. */
  zoomToElements(elements: readonly Element[]): void;
  /** 100 %, keeping the centre of the view. */
  actualSize(): void;
  /** Centre of the visible area in the user coordinates of `container`. */
  visibleCenterIn(container: Element): Point | null;
  /** Size of one screen pixel in the user coordinates of `container`. */
  pixelSizeIn(container: Element): number;
}

interface CanvasProps {
  root: Element | null;
  selected: Element | null;
  /** Bumped by the app whenever the document changes, so overlays re-measure. */
  revision: number;
  tool: Tool;
  newShapeStyle: NewShapeStyle;
  insertPosition: () => InsertPosition | null;
  defaultFontSize: () => number;
  /** `additive` (Shift+click) adds the element to or removes it from the multi-selection. */
  onSelect: (element: Element | null, additive?: boolean) => void;
  /** Further selected elements besides `selected` (multi-selection). */
  extraSelected: readonly Element[];
  /** Fill tool: a click at `point` (root coordinates). */
  onFillAt: (point: Point) => void;
  /** A finished move of `element` by (dx, dy) in its parent's coordinates. */
  onMoved: (moves: { element: Element; dx: number; dy: number }[]) => void;
  /** Elements inside a selection frame; `additive` (Shift) adds them to the selection. */
  onSelectMany: (elements: Element[], additive: boolean) => void;
  /** Pipette: the element clicked; `stroke` when Shift was held. */
  onPick: (element: Element | null, stroke: boolean) => void;
  /** A finished rotation: matrices per element, in each element's parent coordinates. */
  onRotated: (rotations: { element: Element; matrix: Matrix }[]) => void;
  /** A finished resize: the attributes to set (null removes). */
  onResized: (element: Element, changes: Map<string, string | null>) => void;
  onCreate: (spec: ShapeSpec, position: InsertPosition) => void;
  onReady: (api: CanvasApi) => void;
  /** A path drawn with the pen or freehand tool, in the coordinates of `position.container`. */
  onCreatePath: (d: string, closed: boolean, position: InsertPosition) => void;
  /** New path data for the selected path after node editing. */
  onPathEdited: (path: Element, d: string, label: string) => void;
  onToolChange: (tool: Tool) => void;
  activeNode: NodeRef | null;
  onActiveNode: (ref: NodeRef | null) => void;
}

const SHADOW_CSS = `
  :host { display: block; }
  .stage > svg { display: block; overflow: visible; outline: 1px dashed rgba(255, 255, 255, 0.35); }
  svg { overflow: visible; }
  [data-sg-hidden] { display: none !important; }
  [data-sg-preview] { pointer-events: none; }
`;

/** Distance in screen pixels within which a click hits the first pen node (closing the path). */
const SNAP_DISTANCE = 8;

const MIN_ZOOM = 0.05;
const MAX_ZOOM = 256;
/** Pointer travel (in screen pixels) below which a press counts as a click. */
const CLICK_TOLERANCE = 3;

type Gesture =
  | { kind: "pan"; last: Point }
  | { kind: "move"; items: MoveItem[]; origin: Point; moved: boolean }
  | { kind: "marquee"; origin: Point; current: Point; additive: boolean }
  | { kind: "rotate"; center: Point; startAngle: number; items: { element: Element; parent: Element; pivot: Point; transform: string | null }[]; angle: number }
  | { kind: "draw"; tool: DrawTool; position: InsertPosition; start: Point; origin: Point; preview: Element; spec: ShapeSpec }
  | { kind: "freehand"; position: InsertPosition; points: Point[]; preview: Element }
  | { kind: "resize"; element: Element; parent: Element; handle: Handle; from: Box; snapshot: Map<string, string | null>; changes: Map<string, string | null> | null };

/** One element being dragged: its start point and transform in its parent's coordinates. */
interface MoveItem {
  element: Element;
  parent: Element;
  start: Point;
  transform: string | null;
}

/** Elements a selection frame can pick: drawn shapes, not groups. */
const FRAME_SELECTABLE = "path, rect, circle, ellipse, line, polyline, polygon, text, image, use";
const NOT_DRAWN = "defs, clipPath, mask, pattern, symbol, marker, [data-sg-hidden], [data-sg-preview]";

/** Attributes a resize may change; snapshotted so the preview can be undone. */
const RESIZE_ATTRIBUTES = ["transform", "x", "y", "width", "height", "cx", "cy", "r", "rx", "ry", "x1", "y1", "x2", "y2"];

const HANDLE_POSITION: Record<Handle, [number, number]> = {
  nw: [0, 0], n: [50, 0], ne: [100, 0], e: [100, 50], se: [100, 100], s: [50, 100], sw: [0, 100], w: [0, 50],
};

function toUser(container: Element, clientX: number, clientY: number): Point | null {
  const matrix = (container as SVGGraphicsElement).getScreenCTM?.();
  if (!matrix) return null;
  const point = new DOMPoint(clientX, clientY).matrixTransform(matrix.inverse());
  return { x: point.x, y: point.y };
}

/** Axis-aligned bounding box of `element` in the user coordinates of its parent. */
function boxInParent(element: Element, parent: Element): Box | null {
  const graphics = element as SVGGraphicsElement;
  if (typeof graphics.getBBox !== "function") return null;
  const bbox = graphics.getBBox();
  const own = graphics.getScreenCTM();
  const parentMatrix = (parent as SVGGraphicsElement).getScreenCTM?.();
  if (!own || !parentMatrix) return null;
  const toParent = parentMatrix.inverse().multiply(own);
  const corners = [
    [bbox.x, bbox.y],
    [bbox.x + bbox.width, bbox.y],
    [bbox.x, bbox.y + bbox.height],
    [bbox.x + bbox.width, bbox.y + bbox.height],
  ].map(([x, y]) => new DOMPoint(x, y).matrixTransform(toParent));
  const xs = corners.map((p) => p.x);
  const ys = corners.map((p) => p.y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}

function restoreAttributes(element: Element, snapshot: Map<string, string | null>): void {
  for (const [name, value] of snapshot) {
    if (value === null) element.removeAttribute(name);
    else element.setAttribute(name, value);
  }
}

function applySpec(element: Element, spec: ShapeSpec): void {
  for (const attribute of Array.from(element.attributes)) {
    if (!attribute.name.startsWith("data-sg-")) element.removeAttribute(attribute.name);
  }
  for (const [name, value] of Object.entries(spec.attributes)) element.setAttribute(name, value);
}

export function Canvas(props: CanvasProps) {
  let viewport!: HTMLDivElement;
  let host!: HTMLDivElement;
  let stage!: HTMLDivElement;

  const [view, setView] = createSignal({ x: 0, y: 0, zoom: 1 });
  const [gesture, setGesture] = createSignal<Gesture | null>(null);
  const [spaceHeld, setSpaceHeld] = createSignal(false);
  const [box, setBox] = createSignal<DOMRect | null>(null);
  const [extraBoxes, setExtraBoxes] = createSignal<DOMRect[]>([]);
  /** Bumped while dragging so the selection box follows the element. */
  const [tick, setTick] = createSignal(0);

  onMount(() => {
    const shadow = host.attachShadow({ mode: "open" });
    const style = document.createElement("style");
    style.textContent = SHADOW_CSS;
    stage = document.createElement("div");
    stage.className = "stage";
    shadow.append(style, stage);
    props.onReady({ fit, visibleCenterIn, pixelSizeIn, zoomToElements, actualSize });
  });

  function zoomToElements(elements: readonly Element[]) {
    const rects = elements.map((element) => element.getBoundingClientRect()).filter((r) => r.width + r.height > 0);
    if (rects.length === 0) return;
    const left = Math.min(...rects.map((r) => r.left));
    const top = Math.min(...rects.map((r) => r.top));
    const right = Math.max(...rects.map((r) => r.right));
    const bottom = Math.max(...rects.map((r) => r.bottom));
    const origin = viewport.getBoundingClientRect();
    const v = view();
    // Artboard coordinates (before zoom) of the area to show.
    const x = (left - origin.x - v.x) / v.zoom;
    const y = (top - origin.y - v.y) / v.zoom;
    const width = Math.max((right - left) / v.zoom, 1e-3);
    const height = Math.max((bottom - top) / v.zoom, 1e-3);
    const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.min((viewport.clientWidth * 0.8) / width, (viewport.clientHeight * 0.8) / height)));
    setView({ zoom, x: viewport.clientWidth / 2 - (x + width / 2) * zoom, y: viewport.clientHeight / 2 - (y + height / 2) * zoom });
  }

  function actualSize() {
    const v = view();
    const cx = viewport.clientWidth / 2;
    const cy = viewport.clientHeight / 2;
    setView({ zoom: 1, x: cx - (cx - v.x) / v.zoom, y: cy - (cy - v.y) / v.zoom });
  }

  function fit() {
    if (!props.root) return;
    setView({ x: 0, y: 0, zoom: 1 });
    const rect = props.root.getBoundingClientRect();
    const width = viewport.clientWidth;
    const height = viewport.clientHeight;
    if (rect.width === 0 || rect.height === 0) return;
    const zoom = Math.min((width - 64) / rect.width, (height - 64) / rect.height, MAX_ZOOM);
    setView({ zoom, x: (width - rect.width * zoom) / 2, y: (height - rect.height * zoom) / 2 });
  }

  function visibleCenterIn(container: Element): Point | null {
    const rect = viewport.getBoundingClientRect();
    return toUser(container, rect.x + rect.width / 2, rect.y + rect.height / 2);
  }

  function pixelSizeIn(container: Element): number {
    const a = toUser(container, 0, 0);
    const b = toUser(container, 1, 0);
    return a && b ? Math.hypot(b.x - a.x, b.y - a.y) : 1;
  }

  function syncStageSize(root: Element | null) {
    stage.style.width = "";
    stage.style.height = "";
    if (!root) return;
    const rect = root.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) return;
    // Give viewBox-only SVGs an explicit wrapper box without mutating <svg> attributes.
    const fallback = stageFallbackSize(root);
    stage.style.width = `${fallback.width}px`;
    stage.style.height = `${fallback.height}px`;
  }

  // Swap the rendered tree when another file is opened.
  createEffect(() => {
    const root = props.root;
    stage.replaceChildren(...(root ? [root] : []));
    syncStageSize(root);
    queueMicrotask(fit);
  });

  // Re-measure the selection box whenever anything that moves it changes.
  createEffect(() => {
    void props.revision;
    void view();
    void tick();
    const origin = viewport.getBoundingClientRect();
    const measure = (element: Element | null) => {
      if (!element || !element.isConnected) return null;
      const rect = element.getBoundingClientRect();
      return rect.width + rect.height > 0 ? new DOMRect(rect.x - origin.x, rect.y - origin.y, rect.width, rect.height) : null;
    };
    setBox(measure(props.selected));
    setExtraBoxes(props.extraSelected.map(measure).filter((rect): rect is DOMRect => rect !== null));
  });

  function onWheel(event: WheelEvent) {
    event.preventDefault();
    const origin = viewport.getBoundingClientRect();
    const cx = event.clientX - origin.x;
    const cy = event.clientY - origin.y;
    setView((v) => {
      const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, v.zoom * Math.exp(-event.deltaY * 0.0015)));
      const k = zoom / v.zoom;
      return { zoom, x: cx - (cx - v.x) * k, y: cy - (cy - v.y) * k };
    });
  }

  /** The element under the pointer, if it belongs to the drawing (the root itself does not count). */
  function hitElement(event: PointerEvent): Element | null {
    const target = event.composedPath()[0];
    const root = props.root;
    if (!(target instanceof Element) || !root || target === root || !root.contains(target)) return null;
    return target;
  }

  function startMarquee(event: PointerEvent, additive: boolean) {
    const point = { x: event.clientX, y: event.clientY };
    setGesture({ kind: "marquee", origin: point, current: point, additive });
  }

  function startMove(event: PointerEvent, hit: Element | null) {
    if (!hit) {
      startMarquee(event, event.shiftKey);
      return;
    }
    if (event.shiftKey) {
      props.onSelect(hit, true);
      return;
    }
    const selection = [props.selected, ...props.extraSelected].filter((e): e is Element => e !== null && e !== props.root);
    // Pressing on (or inside) a selected element drags the whole selection; otherwise the hit alone.
    const grabbed = selection.find((element) => element.contains(hit));
    if (!grabbed) props.onSelect(hit);
    const moving = grabbed ? selection.filter((element) => !selection.some((other) => other !== element && other.contains(element))) : [hit];
    const items: MoveItem[] = [];
    for (const element of moving) {
      const parent = element.parentElement;
      const start = parent && toUser(parent, event.clientX, event.clientY);
      if (parent && start) items.push({ element, parent, start, transform: element.getAttribute("transform") });
    }
    if (items.length > 0) setGesture({ kind: "move", items, origin: { x: event.clientX, y: event.clientY }, moved: false });
  }

  /** Drawn shapes whose bounding box lies completely inside the frame (client coordinates). */
  function elementsInFrame(a: Point, b: Point): Element[] {
    const root = props.root;
    if (!root) return [];
    const left = Math.min(a.x, b.x);
    const right = Math.max(a.x, b.x);
    const top = Math.min(a.y, b.y);
    const bottom = Math.max(a.y, b.y);
    return Array.from(root.querySelectorAll(FRAME_SELECTABLE)).filter((element) => {
      if (element.closest(NOT_DRAWN)) return false;
      const r = element.getBoundingClientRect();
      return r.width + r.height > 0 && r.left >= left && r.right <= right && r.top >= top && r.bottom <= bottom;
    });
  }

  function startDraw(event: PointerEvent, tool: DrawTool) {
    const position = props.insertPosition();
    if (!position) return;
    const start = toUser(position.container, event.clientX, event.clientY);
    if (!start) return;
    const spec = shapeFromDrag(tool, start, start, props.newShapeStyle, event.shiftKey, props.defaultFontSize());
    if (tool === "text") {
      // Keep the browser from moving the focus away from the text field that opens next.
      event.preventDefault();
      props.onCreate(spec, position);
      return;
    }
    const preview = document.createElementNS(SVG_NAMESPACE, spec.tag);
    preview.setAttribute("data-sg-preview", "");
    applySpec(preview, spec);
    position.container.insertBefore(preview, position.before);
    setGesture({ kind: "draw", tool, position, start, origin: { x: event.clientX, y: event.clientY }, preview, spec });
  }

  /** Pen tool: the path being built (nodes in the container's coordinates). */
  interface PenState {
    position: InsertPosition;
    nodes: PenNode[];
    preview: Element;
    dragging: boolean;
    pressOrigin: Point;
  }
  const [pen, setPen] = createSignal<PenState | null>(null);

  function createPreview(position: InsertPosition): Element {
    const preview = document.createElementNS(SVG_NAMESPACE, "path");
    preview.setAttribute("data-sg-preview", "");
    preview.setAttribute("fill", "none");
    preview.setAttribute("stroke", "#4f9dff");
    preview.setAttribute("stroke-width", "1.5");
    preview.setAttribute("vector-effect", "non-scaling-stroke");
    position.container.insertBefore(preview, position.before);
    return preview;
  }

  function updatePenPreview(state: PenState, cursor: Point | null) {
    const nodes = cursor && !state.dragging ? [...state.nodes, { point: cursor, handleIn: null, handleOut: null }] : state.nodes;
    state.preview.setAttribute("d", penPathData(nodes, false) || "M0 0");
  }

  function cancelPen() {
    pen()?.preview.remove();
    setPen(null);
  }

  function finishPen(closed: boolean) {
    const state = pen();
    if (!state) return;
    state.preview.remove();
    setPen(null);
    // A double-click adds the same point twice; drop such duplicates.
    const tolerance = pixelSizeIn(state.position.container) * 2;
    const nodes = state.nodes.filter((node, i) => i === 0 || Math.hypot(node.point.x - state.nodes[i - 1].point.x, node.point.y - state.nodes[i - 1].point.y) > tolerance || node.handleOut);
    if (nodes.length < 2) return;
    props.onCreatePath(penPathData(nodes, closed), closed && nodes.length > 2, state.position);
  }

  function penDown(event: PointerEvent) {
    let state = pen();
    if (!state) {
      const position = props.insertPosition();
      if (!position) return;
      state = { position, nodes: [], preview: createPreview(position), dragging: false, pressOrigin: { x: 0, y: 0 } };
    }
    const point = toUser(state.position.container, event.clientX, event.clientY);
    if (!point) return;
    const first = state.nodes[0];
    if (first && state.nodes.length > 1) {
      const distance = Math.hypot(point.x - first.point.x, point.y - first.point.y) / pixelSizeIn(state.position.container);
      if (distance < SNAP_DISTANCE) {
        setPen(state);
        finishPen(true);
        return;
      }
    }
    state.nodes = [...state.nodes, { point, handleIn: null, handleOut: null }];
    state.dragging = true;
    state.pressOrigin = { x: event.clientX, y: event.clientY };
    updatePenPreview(state, null);
    setPen({ ...state });
  }

  function penMove(event: PointerEvent) {
    const state = pen();
    if (!state) return;
    const point = toUser(state.position.container, event.clientX, event.clientY);
    if (!point) return;
    if (state.dragging && Math.hypot(event.clientX - state.pressOrigin.x, event.clientY - state.pressOrigin.y) > CLICK_TOLERANCE) {
      // Dragging pulls out symmetric handles: a smooth node.
      const node = state.nodes.at(-1)!;
      node.handleOut = point;
      node.handleIn = { x: 2 * node.point.x - point.x, y: 2 * node.point.y - point.y };
    }
    updatePenPreview(state, point);
  }

  // Leaving the pen tool discards an unfinished path.
  createEffect(() => {
    if (props.tool !== "pen") cancelPen();
  });

  function startFreehand(event: PointerEvent) {
    const position = props.insertPosition();
    if (!position) return;
    const point = toUser(position.container, event.clientX, event.clientY);
    if (!point) return;
    const preview = createPreview(position);
    preview.setAttribute("d", `M${point.x} ${point.y}`);
    setGesture({ kind: "freehand", position, points: [point], preview });
  }

  /** Union of the selection boxes (viewport coordinates). */
  const selectionBounds = () => {
    const rects = [box(), ...extraBoxes()].filter((r): r is DOMRect => r !== null);
    if (rects.length === 0) return null;
    const left = Math.min(...rects.map((r) => r.left));
    const top = Math.min(...rects.map((r) => r.top));
    return new DOMRect(left, top, Math.max(...rects.map((r) => r.right)) - left, Math.max(...rects.map((r) => r.bottom)) - top);
  };

  function startRotate(event: PointerEvent) {
    const bounds = selectionBounds();
    if (!bounds || event.button !== 0) return;
    event.stopPropagation();
    event.preventDefault();
    const origin = viewport.getBoundingClientRect();
    const center = { x: origin.x + bounds.x + bounds.width / 2, y: origin.y + bounds.y + bounds.height / 2 };
    const selection = [props.selected, ...props.extraSelected].filter((e): e is Element => e !== null && e !== props.root);
    const outermost = selection.filter((element) => !selection.some((other) => other !== element && other.contains(element)));
    const items = outermost.flatMap((element) => {
      const parent = element.parentElement;
      const pivot = parent && toUser(parent, center.x, center.y);
      return parent && pivot ? [{ element, parent, pivot, transform: element.getAttribute("transform") }] : [];
    });
    if (items.length === 0) return;
    viewport.setPointerCapture(event.pointerId);
    const startAngle = Math.atan2(event.clientY - center.y, event.clientX - center.x);
    setGesture({ kind: "rotate", center, startAngle, items, angle: 0 });
  }

  function startResize(event: PointerEvent, handle: Handle) {
    const element = props.selected;
    const parent = element?.parentElement;
    if (!element || !parent || event.button !== 0) return;
    event.stopPropagation();
    event.preventDefault();
    const from = boxInParent(element, parent);
    if (!from) return;
    viewport.setPointerCapture(event.pointerId);
    const snapshot = new Map(RESIZE_ATTRIBUTES.map((name) => [name, element.getAttribute(name)]));
    setGesture({ kind: "resize", element, parent, handle, from, snapshot, changes: null });
  }

  function onPointerDown(event: PointerEvent) {
    if (event.button === 1 || (event.button === 0 && spaceHeld())) {
      event.preventDefault();
      viewport.setPointerCapture(event.pointerId);
      setGesture({ kind: "pan", last: { x: event.clientX, y: event.clientY } });
      return;
    }
    if (event.button !== 0 || !props.root) return;
    viewport.setPointerCapture(event.pointerId);
    if (props.tool === "select") startMove(event, hitElement(event));
    else if (props.tool === "picker") props.onPick(hitElement(event), event.shiftKey);
    else if (props.tool === "node") {
      // A miss next to the path (e.g. the first click of a double-click on its outline) keeps the selection.
      const hit = hitElement(event);
      if (hit) props.onSelect(hit);
    }
    else if (props.tool === "pen") penDown(event);
    else if (props.tool === "freehand") startFreehand(event);
    else if (props.tool === "fill") {
      const point = toUser(props.root, event.clientX, event.clientY);
      if (point) props.onFillAt(point);
    }
    else startDraw(event, props.tool);
  }

  function onPointerMove(event: PointerEvent) {
    if (props.tool === "pen") penMove(event);
    const g = gesture();
    if (!g) return;
    if (g.kind === "freehand") {
      const point = toUser(g.position.container, event.clientX, event.clientY);
      if (!point) return;
      g.points.push(point);
      g.preview.setAttribute("d", `${g.preview.getAttribute("d")} L${point.x} ${point.y}`);
      return;
    }
    if (g.kind === "pan") {
      const dx = event.clientX - g.last.x;
      const dy = event.clientY - g.last.y;
      setGesture({ ...g, last: { x: event.clientX, y: event.clientY } });
      setView((v) => ({ ...v, x: v.x + dx, y: v.y + dy }));
      return;
    }
    if (g.kind === "rotate") {
      let angle = ((Math.atan2(event.clientY - g.center.y, event.clientX - g.center.x) - g.startAngle) * 180) / Math.PI;
      // Shift snaps to 15° steps.
      if (event.shiftKey) angle = Math.round(angle / 15) * 15;
      for (const item of g.items) {
        const transform = prependMatrix(item.transform, rotation(angle, item.pivot.x, item.pivot.y));
        if (transform === null) item.element.removeAttribute("transform");
        else item.element.setAttribute("transform", transform);
      }
      g.angle = angle;
      setTick((t) => t + 1);
      return;
    }
    if (g.kind === "resize") {
      const point = toUser(g.parent, event.clientX, event.clientY);
      if (!point) return;
      restoreAttributes(g.element, g.snapshot);
      const to = resizeBox(g.from, g.handle, point, event.shiftKey);
      const changes: Map<string, string | null> =
        resizeGeometry(g.element, g.from, to) ?? new Map([["transform", scaleTransform(g.snapshot.get("transform") ?? null, g.from, to)]]);
      restoreAttributes(g.element, changes);
      g.changes = changes;
      setTick((t) => t + 1);
      return;
    }
    const moved = Math.hypot(event.clientX - g.origin.x, event.clientY - g.origin.y) > CLICK_TOLERANCE;
    if (g.kind === "marquee") {
      setGesture({ ...g, current: { x: event.clientX, y: event.clientY } });
    } else if (g.kind === "move") {
      if (!moved && !g.moved) return;
      for (const item of g.items) {
        const point = toUser(item.parent, event.clientX, event.clientY);
        if (!point) continue;
        const transform = translateTransform(item.transform, point.x - item.start.x, point.y - item.start.y);
        if (transform === null) item.element.removeAttribute("transform");
        else item.element.setAttribute("transform", transform);
      }
      g.moved = true;
      setTick((t) => t + 1);
    } else {
      const point = toUser(g.position.container, event.clientX, event.clientY);
      if (!point) return;
      const spec = shapeFromDrag(g.tool, g.start, point, props.newShapeStyle, event.shiftKey);
      let preview = g.preview;
      if (spec.tag !== preview.localName) {
        // Shift toggles between ellipse and circle.
        const replacement = document.createElementNS(SVG_NAMESPACE, spec.tag);
        replacement.setAttribute("data-sg-preview", "");
        preview.replaceWith(replacement);
        preview = replacement;
      }
      applySpec(preview, spec);
      setGesture({ ...g, preview, spec });
    }
  }

  function onPointerUp(event: PointerEvent) {
    const state = pen();
    if (state?.dragging) setPen({ ...state, dragging: false });
    const g = gesture();
    if (!g) {
      if (state && viewport.hasPointerCapture(event.pointerId)) viewport.releasePointerCapture(event.pointerId);
      return;
    }
    if (viewport.hasPointerCapture(event.pointerId)) viewport.releasePointerCapture(event.pointerId);
    setGesture(null);
    if (g.kind === "rotate") {
      for (const item of g.items) {
        if (item.transform === null) item.element.removeAttribute("transform");
        else item.element.setAttribute("transform", item.transform);
      }
      if (Math.abs(g.angle) > 0.01) props.onRotated(g.items.map((item) => ({ element: item.element, matrix: rotation(g.angle, item.pivot.x, item.pivot.y) })));
      return;
    }
    if (g.kind === "marquee") {
      const dragged = Math.hypot(event.clientX - g.origin.x, event.clientY - g.origin.y) > CLICK_TOLERANCE;
      if (dragged) props.onSelectMany(elementsInFrame(g.origin, { x: event.clientX, y: event.clientY }), g.additive);
      else if (!g.additive) props.onSelect(null);
    } else if (g.kind === "move" && g.moved) {
      // Restore, then let the app apply the move as one undoable command.
      const moves = g.items.flatMap((item) => {
        const now = toUser(item.parent, event.clientX, event.clientY);
        if (item.transform === null) item.element.removeAttribute("transform");
        else item.element.setAttribute("transform", item.transform);
        return now ? [{ element: item.element, dx: now.x - item.start.x, dy: now.y - item.start.y }] : [];
      });
      props.onMoved(moves);
    } else if (g.kind === "resize") {
      restoreAttributes(g.element, g.snapshot);
      if (g.changes) props.onResized(g.element, g.changes);
    } else if (g.kind === "freehand") {
      g.preview.remove();
      const tolerance = 1.5 * pixelSizeIn(g.position.container);
      const points = simplifyPolyline(g.points, tolerance);
      if (points.length >= 2) props.onCreatePath(smoothPathData(points), false, g.position);
    } else if (g.kind === "draw") {
      g.preview.remove();
      const dragged = Math.hypot(event.clientX - g.origin.x, event.clientY - g.origin.y) > CLICK_TOLERANCE;
      if (dragged) props.onCreate(g.spec, g.position);
    }
  }

  function onDoubleClick(event: MouseEvent) {
    if (props.tool === "pen") {
      finishPen(false);
      return;
    }
    const selected = props.selected;
    if (props.tool === "select" && selected?.localName === "path") {
      props.onToolChange("node");
      return;
    }
    if (props.tool !== "node" || selected?.localName !== "path") return;
    // Double-click on the outline inserts a node there.
    const point = toUser(selected, event.clientX, event.clientY);
    if (!point) return;
    try {
      const subpaths = parsePath(selected.getAttribute("d") ?? "");
      const hit = nearestSegment(subpaths, point);
      if (hit && hit.distance / pixelSizeIn(selected) < SNAP_DISTANCE) {
        props.onPathEdited(selected, serializePath(splitSegment(subpaths, hit.subpath, hit.segment, hit.t)), "Knoten einfügen");
        props.onActiveNode({ subpath: hit.subpath, index: hit.segment + 1 });
      }
    } catch {
      // Unreadable path data: nothing to edit.
    }
  }

  const isTyping = (event: KeyboardEvent) =>
    isTextEntry(event.target);
  const onKeyDown = (event: KeyboardEvent) => {
    if (isTyping(event)) return;
    if (event.code === "Space") {
      event.preventDefault();
      setSpaceHeld(true);
    }
    if (event.key === "0" && !event.altKey) {
      event.preventDefault();
      fit();
    }
  };
  const onKeyUp = (event: KeyboardEvent) => event.code === "Space" && setSpaceHeld(false);
  // Pen keys run in the capture phase, before the app's shortcuts (Escape, Backspace = delete).
  const onPenKey = (event: KeyboardEvent) => {
    const state = pen();
    if (!state || isTyping(event)) return;
    const handled =
      event.key === "Enter" ? (finishPen(false), true)
      : event.key === "Escape" ? (cancelPen(), true)
      : event.key === "Backspace" || event.key === "Delete"
        ? (() => {
            state.nodes = state.nodes.slice(0, -1);
            if (state.nodes.length === 0) cancelPen();
            else updatePenPreview(state, null);
            return true;
          })()
        : false;
    if (handled) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  };
  window.addEventListener("keydown", onPenKey, true);
  onCleanup(() => window.removeEventListener("keydown", onPenKey, true));
  const onResize = () => props.root && fit();
  window.addEventListener("keydown", onKeyDown);
  window.addEventListener("keyup", onKeyUp);
  window.addEventListener("resize", onResize);
  onCleanup(() => {
    window.removeEventListener("keydown", onKeyDown);
    window.removeEventListener("keyup", onKeyUp);
    window.removeEventListener("resize", onResize);
  });

  return (
    <div
      ref={viewport}
      class="viewport"
      classList={{
        panning: gesture()?.kind === "pan",
        "space-held": spaceHeld(),
        drawing: !["select", "node", "fill", "picker"].includes(props.tool) && !spaceHeld(),
        "fill-tool": props.tool === "fill" && !spaceHeld(),
        "picker-tool": props.tool === "picker" && !spaceHeld(),
        "text-tool": props.tool === "text" && !spaceHeld(),
      }}
      onWheel={onWheel}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onDblClick={onDoubleClick}
    >
      <div
        ref={host}
        class="artboard"
        style={{ transform: `translate(${view().x}px, ${view().y}px) scale(${view().zoom})` }}
      />
      <Show when={box()}>
        {(rect) => (
          <div
            class="selection-box"
            style={{ left: `${rect().x}px`, top: `${rect().y}px`, width: `${rect().width}px`, height: `${rect().height}px` }}
          >
            <Show when={props.tool === "select" && props.selected !== props.root && props.extraSelected.length === 0 && gesture()?.kind !== "move"}>
              <For each={HANDLES}>
                {(handle) => (
                  <div
                    class={`handle handle-${handle}`}
                    style={{ left: `${HANDLE_POSITION[handle][0]}%`, top: `${HANDLE_POSITION[handle][1]}%` }}
                    onPointerDown={(event) => startResize(event, handle)}
                  />
                )}
              </For>
            </Show>
          </div>
        )}
      </Show>
      <Show when={props.tool === "node" && props.selected?.localName === "path" && (props.selected as SVGPathElement)}>
        {(path) => (
          <NodeOverlay
            path={path()}
            viewport={viewport}
            viewKey={[view(), props.revision, tick()]}
            activeNode={props.activeNode}
            onActiveNode={props.onActiveNode}
            onEdit={(d, label) => props.onPathEdited(path(), d, label)}
          />
        )}
      </Show>
      <Show when={gesture()?.kind === "marquee" && (gesture() as Extract<Gesture, { kind: "marquee" }>)}>
        {(m) => {
          const origin = () => viewport.getBoundingClientRect();
          return (
            <div
              class="marquee"
              style={{
                left: `${Math.min(m().origin.x, m().current.x) - origin().x}px`,
                top: `${Math.min(m().origin.y, m().current.y) - origin().y}px`,
                width: `${Math.abs(m().current.x - m().origin.x)}px`,
                height: `${Math.abs(m().current.y - m().origin.y)}px`,
              }}
            />
          );
        }}
      </Show>
      <Show when={props.tool === "select" && gesture()?.kind !== "move" && props.selected !== props.root && selectionBounds()}>
        {(bounds) => (
          <div
            class="rotate-handle"
            title="Drehen (Umschalt: 15°-Schritte)"
            style={{ left: `${bounds().x + bounds().width / 2}px`, top: `${bounds().y - 26}px` }}
            onPointerDown={startRotate}
          />
        )}
      </Show>
      <For each={extraBoxes()}>
        {(rect) => (
          <div class="selection-box extra" style={{ left: `${rect.x}px`, top: `${rect.y}px`, width: `${rect.width}px`, height: `${rect.height}px` }} />
        )}
      </For>
      <Show when={!props.root}>
        <div class="empty-hint">
          <p>SVG-Datei hierher ziehen</p>
          <p class="muted">oder mit Strg+O öffnen, Strg+N für eine neue Datei</p>
        </div>
      </Show>
      <div class="zoom-badge" title="0: einpassen" onPointerDown={(e) => e.stopPropagation()} onClick={() => fit()}>
        {Math.round(view().zoom * 100)} %
      </div>
    </div>
  );
}
