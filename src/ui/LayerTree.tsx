import { createMemo, createSignal, For, Show } from "solid-js";
import { canMoveInto } from "../core/commands";
import { elementLabel } from "./labels";

/**
 * Hierarchical list of all elements in document order (later = drawn on top).
 * Rows can be dragged to reorder or regroup; visibility toggles are view-only (`data-sg-hidden`).
 */

interface LayerTreeProps {
  root: Element;
  selected: Element | null;
  revision: number;
  onSelect: (element: Element, additive: boolean) => void;
  extraSelected: readonly Element[];
  onToggleHidden: (element: Element) => void;
  onMove: (element: Element, parent: Element, before: Node | null) => void;
}

type DropZone = "before" | "after" | "inside";

const COLLAPSED_BY_DEFAULT = new Set(["defs", "style", "metadata", "clipPath", "mask", "linearGradient", "radialGradient"]);
const CONTAINERS = new Set(["svg", "g", "a", "defs", "symbol"]);

// Shared drag state of the tree (only one drag at a time).
const [dragged, setDragged] = createSignal<Element | null>(null);
const [dropTarget, setDropTarget] = createSignal<{ element: Element; zone: DropZone } | null>(null);

/** Where a drop on `target` would put the dragged element, or null if not allowed. */
function dropPlacement(element: Element, target: Element, zone: DropZone, root: Element) {
  const parent = zone === "inside" ? target : target.parentElement;
  if (!parent || target === element || (zone !== "inside" && target === root)) return null;
  if (!canMoveInto(element, parent)) return null;
  const before = zone === "before" ? target : zone === "after" ? target.nextSibling : null;
  return { parent, before };
}

function zoneAt(event: DragEvent, target: Element, root: Element): DropZone {
  const row = event.currentTarget as HTMLElement;
  const rect = row.getBoundingClientRect();
  const fraction = (event.clientY - rect.top) / rect.height;
  if (target === root) return "inside";
  if (CONTAINERS.has(target.localName)) return fraction < 0.25 ? "before" : fraction > 0.75 ? "after" : "inside";
  return fraction < 0.5 ? "before" : "after";
}

function LayerNode(props: LayerTreeProps & { element: Element; depth: number }) {
  const [open, setOpen] = createSignal(!COLLAPSED_BY_DEFAULT.has(props.element.localName));
  const children = createMemo(() => {
    void props.revision;
    return Array.from(props.element.children);
  });
  const hidden = createMemo(() => {
    void props.revision;
    return props.element.hasAttribute("data-sg-hidden");
  });
  const zone = () => (dropTarget()?.element === props.element ? dropTarget()!.zone : null);

  function onDragOver(event: DragEvent) {
    const element = dragged();
    if (!element) return;
    const zone = zoneAt(event, props.element, props.root);
    if (!dropPlacement(element, props.element, zone, props.root)) {
      setDropTarget(null);
      return;
    }
    event.preventDefault();
    event.dataTransfer!.dropEffect = "move";
    setDropTarget({ element: props.element, zone });
  }

  function onDrop(event: DragEvent) {
    event.preventDefault();
    event.stopPropagation(); // not a file drop on the app
    const element = dragged();
    const target = dropTarget();
    setDropTarget(null);
    setDragged(null);
    if (!element || !target) return;
    const placement = dropPlacement(element, target.element, target.zone, props.root);
    if (placement) props.onMove(element, placement.parent, placement.before);
  }

  return (
    <li>
      <div
        class="layer-row"
        classList={{
          selected: props.selected === props.element,
          extra: props.extraSelected.includes(props.element),
          hidden: hidden(),
          dragging: dragged() === props.element,
          "drop-before": zone() === "before",
          "drop-after": zone() === "after",
          "drop-inside": zone() === "inside",
        }}
        style={{ "padding-left": `${props.depth * 14 + 4}px` }}
        draggable={props.element !== props.root}
        onDragStart={(event) => {
          setDragged(props.element);
          event.dataTransfer!.effectAllowed = "move";
          event.dataTransfer!.setData("text/plain", elementLabel(props.element));
        }}
        onDragEnd={() => (setDragged(null), setDropTarget(null))}
        onDragOver={onDragOver}
        onDrop={onDrop}
        onClick={(event) => props.onSelect(props.element, event.shiftKey)}
      >
        <button
          class="twisty"
          classList={{ invisible: children().length === 0 }}
          onClick={(e) => (e.stopPropagation(), setOpen(!open()))}
          aria-label={open() ? "Zuklappen" : "Aufklappen"}
        >
          {open() ? "▾" : "▸"}
        </button>
        <span class="layer-name">{elementLabel(props.element)}</span>
        <button
          class="eye"
          title={hidden() ? "Einblenden" : "Ausblenden (nur Ansicht)"}
          onClick={(e) => (e.stopPropagation(), props.onToggleHidden(props.element))}
        >
          {hidden() ? "◌" : "●"}
        </button>
      </div>
      <Show when={open() && children().length > 0}>
        <ul>
          <For each={children()}>{(child) => <LayerNode {...props} element={child} depth={props.depth + 1} />}</For>
        </ul>
      </Show>
    </li>
  );
}

export function LayerTree(props: LayerTreeProps) {
  return (
    <ul class="layer-tree" onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setDropTarget(null)}>
      <LayerNode {...props} element={props.root} depth={0} />
    </ul>
  );
}
