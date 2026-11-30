import { createMemo, createSignal, For, Show } from "solid-js";
import { elementLabel } from "./labels";

/** Hierarchical list of all elements; view-only visibility toggles are stored as `data-sg-hidden`. */

interface LayerTreeProps {
  root: Element;
  selected: Element | null;
  revision: number;
  onSelect: (element: Element) => void;
  onToggleHidden: (element: Element) => void;
}

const COLLAPSED_BY_DEFAULT = new Set(["defs", "style", "metadata", "clipPath", "mask", "linearGradient", "radialGradient"]);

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

  return (
    <li>
      <div
        class="layer-row"
        classList={{ selected: props.selected === props.element, hidden: hidden() }}
        style={{ "padding-left": `${props.depth * 14 + 4}px` }}
        onClick={() => props.onSelect(props.element)}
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
    <ul class="layer-tree">
      <LayerNode {...props} element={props.root} depth={0} />
    </ul>
  );
}
