import { For, onCleanup, onMount } from "solid-js";
import { SYMBOLS, SYMBOL_GRID, type SymbolDefinition } from "../core/symbols";

/** Popover with the built-in symbols; a click inserts the symbol in the middle of the view. */
export function SymbolPicker(props: { onPick: (symbol: SymbolDefinition) => void; onClose: () => void }) {
  let panel!: HTMLDivElement;
  const onPointerDown = (event: PointerEvent) => {
    if (!panel.contains(event.target as Node)) props.onClose();
  };
  onMount(() => setTimeout(() => window.addEventListener("pointerdown", onPointerDown)));
  onCleanup(() => window.removeEventListener("pointerdown", onPointerDown));

  return (
    <div ref={panel} class="symbol-picker">
      <For each={SYMBOLS}>
        {(symbol) => (
          <button title={symbol.name} onClick={() => props.onPick(symbol)}>
            <svg viewBox={`0 0 ${SYMBOL_GRID} ${SYMBOL_GRID}`} width="24" height="24">
              <path d={symbol.path} fill="currentColor" />
            </svg>
            <span>{symbol.name}</span>
          </button>
        )}
      </For>
    </div>
  );
}
