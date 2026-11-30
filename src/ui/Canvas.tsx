import { createEffect, createSignal, For, onCleanup, onMount, Show } from "solid-js";
import { HANDLES, resizeBox, resizeGeometry, scaleTransform, type Box, type Handle } from "../core/resize";
import { shapeFromDrag, type DrawTool, type NewShapeStyle, type Point, type ShapeSpec, type Tool } from "../core/shapes";
import { SVG_NAMESPACE } from "../core/svgDocument";
import { translateTransform } from "../core/transform";
import { stageFallbackSize } from "../core/viewBox";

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
  onSelect: (element: Element | null) => void;
  /** A finished move of `element` by (dx, dy) in its parent's coordinates. */
  onMoved: (element: Element, dx: number, dy: number) => void;
  /** A finished resize: the attributes to set (null removes). */
  onResized: (element: Element, changes: Map<string, string | null>) => void;
  onCreate: (spec: ShapeSpec, position: InsertPosition) => void;
  onReady: (api: CanvasApi) => void;
}

const SHADOW_CSS = `
  :host { display: block; }
  .stage > svg { display: block; overflow: visible; outline: 1px dashed rgba(255, 255, 255, 0.35); }
  svg { overflow: visible; }
  [data-sg-hidden] { display: none !important; }
  [data-sg-preview] { pointer-events: none; }
`;

const MIN_ZOOM = 0.05;
const MAX_ZOOM = 256;
/** Pointer travel (in screen pixels) below which a press counts as a click. */
const CLICK_TOLERANCE = 3;

type Gesture =
  | { kind: "pan"; last: Point }
  | { kind: "move"; element: Element; parent: Element; start: Point; origin: Point; transform: string | null; moved: boolean }
  | { kind: "draw"; tool: DrawTool; position: InsertPosition; start: Point; origin: Point; preview: Element; spec: ShapeSpec }
  | { kind: "resize"; element: Element; parent: Element; handle: Handle; from: Box; snapshot: Map<string, string | null>; changes: Map<string, string | null> | null };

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
  /** Bumped while dragging so the selection box follows the element. */
  const [tick, setTick] = createSignal(0);

  onMount(() => {
    const shadow = host.attachShadow({ mode: "open" });
    const style = document.createElement("style");
    style.textContent = SHADOW_CSS;
    stage = document.createElement("div");
    stage.className = "stage";
    shadow.append(style, stage);
    props.onReady({ fit, visibleCenterIn, pixelSizeIn });
  });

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
    const element = props.selected;
    if (!element || !element.isConnected) return setBox(null);
    const rect = element.getBoundingClientRect();
    const origin = viewport.getBoundingClientRect();
    setBox(rect.width + rect.height > 0 ? new DOMRect(rect.x - origin.x, rect.y - origin.y, rect.width, rect.height) : null);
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

  function startMove(event: PointerEvent, hit: Element | null) {
    const selected = props.selected;
    // Pressing inside the selected group moves the whole group.
    const element = hit && selected && selected !== props.root && selected.contains(hit) ? selected : hit;
    props.onSelect(element);
    if (!element || !element.parentElement) return;
    const start = toUser(element.parentElement, event.clientX, event.clientY);
    if (!start) return;
    setGesture({
      kind: "move",
      element,
      parent: element.parentElement,
      start,
      origin: { x: event.clientX, y: event.clientY },
      transform: element.getAttribute("transform"),
      moved: false,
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
    else startDraw(event, props.tool);
  }

  function onPointerMove(event: PointerEvent) {
    const g = gesture();
    if (!g) return;
    if (g.kind === "pan") {
      const dx = event.clientX - g.last.x;
      const dy = event.clientY - g.last.y;
      setGesture({ ...g, last: { x: event.clientX, y: event.clientY } });
      setView((v) => ({ ...v, x: v.x + dx, y: v.y + dy }));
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
    if (g.kind === "move") {
      if (!moved && !g.moved) return;
      const point = toUser(g.parent, event.clientX, event.clientY);
      if (!point) return;
      const transform = translateTransform(g.transform, point.x - g.start.x, point.y - g.start.y);
      if (transform === null) g.element.removeAttribute("transform");
      else g.element.setAttribute("transform", transform);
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
    const g = gesture();
    if (!g) return;
    if (viewport.hasPointerCapture(event.pointerId)) viewport.releasePointerCapture(event.pointerId);
    setGesture(null);
    if (g.kind === "move" && g.moved) {
      // Restore, then let the app apply the move as an undoable command.
      const now = toUser(g.parent, event.clientX, event.clientY);
      if (g.transform === null) g.element.removeAttribute("transform");
      else g.element.setAttribute("transform", g.transform);
      if (now) props.onMoved(g.element, now.x - g.start.x, now.y - g.start.y);
    } else if (g.kind === "resize") {
      restoreAttributes(g.element, g.snapshot);
      if (g.changes) props.onResized(g.element, g.changes);
    } else if (g.kind === "draw") {
      g.preview.remove();
      const dragged = Math.hypot(event.clientX - g.origin.x, event.clientY - g.origin.y) > CLICK_TOLERANCE;
      if (dragged) props.onCreate(g.spec, g.position);
    }
  }

  const isTyping = (event: KeyboardEvent) =>
    event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement || event.target instanceof HTMLTextAreaElement;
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
        drawing: props.tool !== "select" && !spaceHeld(),
        "text-tool": props.tool === "text" && !spaceHeld(),
      }}
      onWheel={onWheel}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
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
            <Show when={props.tool === "select" && props.selected !== props.root && gesture()?.kind !== "move"}>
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
