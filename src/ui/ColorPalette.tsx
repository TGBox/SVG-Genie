import { For, Show } from "solid-js";
import type { PaletteEntry } from "../core/palette";

/**
 * The colours of the document. Clicking a swatch opens a colour picker that
 * replaces the colour everywhere; clicking the row selects all elements using it.
 */
export function ColorPalette(props: {
  entries: readonly PaletteEntry[];
  onReplace: (entry: PaletteEntry, color: string) => void;
  onSelect: (entry: PaletteEntry) => void;
}) {
  return (
    <Show when={props.entries.length > 0} fallback={<p class="hint">Keine Farben gefunden.</p>}>
      <ul class="palette">
        <For each={props.entries}>
          {(entry) => (
            <li class="palette-row" title="Klicken: alle Elemente mit dieser Farbe auswählen" onClick={() => props.onSelect(entry)}>
              <label class="swatch" style={{ background: entry.color }} title="Farbe überall ersetzen" onClick={(e) => e.stopPropagation()}>
                <input type="color" value={entry.color} onChange={(e) => props.onReplace(entry, e.currentTarget.value)} />
              </label>
              <span class="palette-hex">{entry.color}</span>
              <span class="palette-count">
                {entry.usages.length}×
                <Show when={entry.usages.some((usage) => usage.kind === "default-fill")}>
                  <span title="Formen ohne eigene Füllung werden schwarz gezeichnet"> (Standard)</span>
                </Show>
              </span>
            </li>
          )}
        </For>
      </ul>
    </Show>
  );
}
