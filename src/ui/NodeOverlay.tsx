import { createMemo, createSignal, Index, onCleanup, onMount, Show } from "solid-js";
import { deleteNode, listNodes, moveHandle, moveNode, type HandleRef, type NodeRef } from "../core/nodeEdit";
import { parsePath, serializePath, type Subpath } from "../core/pathData";
import type { Point } from "../core/shapes";

/**
 * Shows the nodes and Bézier handles of the selected path on top of the canvas
 * and lets the user drag them. Works in screen coordinates; edits happen in the
 * path's own coordinates.
 */

interface NodeOverlayProps {
  path: SVGPathElement;
  viewport: HTMLElement;
  /** Changes whenever zoom, pan or the document change, so positions are recomputed. */
  viewKey: unknown;
  activeNode: NodeRef | null;
  onActiveNode: (ref: NodeRef | null) => void;
  /** Called with the new path data after a finished edit. */
  onEdit: (d: string, label: string) => void;
}

type Drag =
  | { kind: "node"; ref: NodeRef; snapshot: Subpath[]; start: Point; d: string; moved: boolean }
  | { kind: "handle"; ref: HandleRef; snapshot: Subpath[]; d: string; moved: boolean };

export function NodeOverlay(props: NodeOverlayProps) {
  const [drag, setDrag] = createSignal<Drag | null>(null);
  const [tick, setTick] = createSignal(0);
  let overlay: SVGSVGElement | undefined;

  const geometry = createMemo(() => {
    void props.viewKey;
    void tick();
    let subpaths: Subpath[];
    try {
      subpaths = parsePath(props.path.getAttribute("d") ?? "");
    } catch {
      return null;
    }
    const matrix = props.path.getScreenCTM();
    if (!matrix) return null;
    const origin = props.viewport.getBoundingClientRect();
    const toScreen = (p: Point): Point => {
      const q = new DOMPoint(p.x, p.y).matrixTransform(matrix);
      return { x: q.x - origin.x, y: q.y - origin.y };
    };
    return { subpaths, nodes: listNodes(subpaths), toScreen, inverse: matrix.inverse() };
  });

  const toPath = (event: PointerEvent): Point => {
    const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(geometry()!.inverse);
    return { x: point.x, y: point.y };
  };

  function startDrag(event: PointerEvent, target: { node: NodeRef } | { handle: HandleRef }) {
    const g = geometry();
    if (!g || event.button !== 0) return;
    event.stopPropagation();
    event.preventDefault();
    // Capture on the overlay itself: node markers are re-rendered while dragging.
    overlay?.setPointerCapture(event.pointerId);
    const d = props.path.getAttribute("d") ?? "";
    if ("node" in target) {
      props.onActiveNode(target.node);
      setDrag({ kind: "node", ref: target.node, snapshot: g.subpaths, start: toPath(event), d, moved: false });
    } else {
      setDrag({ kind: "handle", ref: target.handle, snapshot: g.subpaths, d, moved: false });
    }
  }

  function onPointerMove(event: PointerEvent) {
    const current = drag();
    if (!current) return;
    const point = toPath(event);
    const edited =
      current.kind === "node"
        ? moveNode(current.snapshot, current.ref, { x: point.x - current.start.x, y: point.y - current.start.y })
        : moveHandle(current.snapshot, current.ref, point, event.altKey);
    props.path.setAttribute("d", serializePath(edited));
    current.moved = true;
    setTick((t) => t + 1);
  }

  function onPointerUp() {
    const current = drag();
    if (!current) return;
    setDrag(null);
    const edited = props.path.getAttribute("d") ?? "";
    // Restore, then let the app apply the change as an undoable command.
    props.path.setAttribute("d", current.d);
    if (current.moved && edited !== current.d) props.onEdit(edited, current.kind === "node" ? "Knoten verschieben" : "Griff verschieben");
    setTick((t) => t + 1);
  }

  // Delete removes the active node. Capture phase, so the app does not delete the whole element.
  const onKeyDown = (event: KeyboardEvent) => {
    const typing = event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement;
    const active = props.activeNode;
    const g = geometry();
    if (typing || !active || !g || (event.key !== "Delete" && event.key !== "Backspace")) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    props.onActiveNode(null);
    props.onEdit(serializePath(deleteNode(g.subpaths, active)), "Knoten löschen");
  };
  onMount(() => window.addEventListener("keydown", onKeyDown, true));
  onCleanup(() => window.removeEventListener("keydown", onKeyDown, true));

  const isActive = (ref: NodeRef) => props.activeNode?.subpath === ref.subpath && props.activeNode.index === ref.index;

  return (
    <Show when={geometry()}>
      {(g) => (
        <svg ref={overlay} class="node-overlay" onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp}>
          <Index each={g().nodes}>
            {(node) => {
              const p = () => g().toScreen(node().point);
              return (
                <>
                  <Index each={node().handles}>
                    {(handle) => {
                      const h = () => g().toScreen(handle().point);
                      return (
                        <>
                          <line class="handle-line" x1={p().x} y1={p().y} x2={h().x} y2={h().y} />
                          <circle class="bezier-handle" cx={h().x} cy={h().y} r="4" onPointerDown={(e) => startDrag(e, { handle: handle().ref })} />
                        </>
                      );
                    }}
                  </Index>
                  <rect
                    class="path-node"
                    classList={{ active: isActive(node().ref) }}
                    x={p().x - 4.5}
                    y={p().y - 4.5}
                    width="9"
                    height="9"
                    onPointerDown={(e) => startDrag(e, { node: node().ref })}
                  />
                </>
              );
            }}
          </Index>
        </svg>
      )}
    </Show>
  );
}
