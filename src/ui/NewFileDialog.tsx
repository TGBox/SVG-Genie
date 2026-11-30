import { createSignal, For } from "solid-js";
import { Dialog } from "./Dialog";

const PRESETS = [
  { label: "Icon 24 × 24", width: 24, height: 24 },
  { label: "Icon 64 × 64", width: 64, height: 64 },
  { label: "App-Icon 256 × 256", width: 256, height: 256 },
  { label: "512 × 512", width: 512, height: 512 },
  { label: "Querformat 800 × 600", width: 800, height: 600 },
  { label: "Full HD 1920 × 1080", width: 1920, height: 1080 },
];

export function NewFileDialog(props: { onCreate: (width: number, height: number) => void; onClose: () => void }) {
  const [width, setWidth] = createSignal(512);
  const [height, setHeight] = createSignal(512);
  const valid = () => width() > 0 && height() > 0;
  const submit = () => valid() && props.onCreate(width(), height());

  return (
    <Dialog
      title="Neue Datei"
      onClose={props.onClose}
      footer={
        <>
          <button onClick={props.onClose}>Abbrechen</button>
          <button class="primary" disabled={!valid()} onClick={submit}>
            Erstellen
          </button>
        </>
      }
    >
      <div class="preset-grid">
        <For each={PRESETS}>
          {(preset) => (
            <button
              classList={{ active: preset.width === width() && preset.height === height() }}
              onClick={() => (setWidth(preset.width), setHeight(preset.height))}
              onDblClick={() => props.onCreate(preset.width, preset.height)}
            >
              {preset.label}
            </button>
          )}
        </For>
      </div>
      <form class="size-row" onSubmit={(e) => (e.preventDefault(), submit())}>
        <label>
          Breite <input type="number" min="1" value={width()} onInput={(e) => setWidth(Number(e.currentTarget.value))} />
        </label>
        <label>
          Höhe <input type="number" min="1" value={height()} onInput={(e) => setHeight(Number(e.currentTarget.value))} />
        </label>
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}
