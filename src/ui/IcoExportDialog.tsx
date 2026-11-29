import { createSignal, For, onCleanup } from "solid-js";
import { Dialog } from "./Dialog";

const SIZES = [16, 24, 32, 48, 64, 128, 256];
const DEFAULT_SIZES = [16, 32, 48, 256];

/** Lets the user pick icon sizes and preview how the drawing looks at each of them. */
export function IcoExportDialog(props: { svg: string; onExport: (sizes: number[]) => void; onClose: () => void }) {
  const [chosen, setChosen] = createSignal(new Set(DEFAULT_SIZES));
  const url = URL.createObjectURL(new Blob([props.svg], { type: "image/svg+xml" }));
  onCleanup(() => URL.revokeObjectURL(url));

  const toggle = (size: number) => {
    const next = new Set(chosen());
    if (next.has(size)) next.delete(size);
    else next.add(size);
    setChosen(next);
  };
  const sizes = () => SIZES.filter((size) => chosen().has(size));

  return (
    <Dialog
      title="Als Icon (.ico) exportieren"
      onClose={props.onClose}
      footer={
        <>
          <button onClick={props.onClose}>Abbrechen</button>
          <button class="primary" disabled={sizes().length === 0} onClick={() => props.onExport(sizes())}>
            Exportieren…
          </button>
        </>
      }
    >
      <p class="hint">Vorschau in Originalgröße. Feine Linien können in 16 px verschwinden.</p>
      <div class="ico-sizes">
        <For each={SIZES}>
          {(size) => (
            <label class="ico-size" classList={{ active: chosen().has(size) }}>
              <div class="ico-preview">
                <img src={url} width={size} height={size} alt="" />
              </div>
              <span>
                <input type="checkbox" checked={chosen().has(size)} onChange={() => toggle(size)} /> {size} px
              </span>
            </label>
          )}
        </For>
      </div>
    </Dialog>
  );
}
