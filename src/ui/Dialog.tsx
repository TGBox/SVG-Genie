import { onCleanup, onMount, type JSX } from "solid-js";

/** Minimal modal dialog; Escape or a click on the backdrop closes it. */
export function Dialog(props: { title: string; onClose: () => void; children: JSX.Element; footer: JSX.Element }) {
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape") {
      event.stopPropagation();
      props.onClose();
    }
  };
  onMount(() => window.addEventListener("keydown", onKeyDown, true));
  onCleanup(() => window.removeEventListener("keydown", onKeyDown, true));

  return (
    <div class="backdrop" onPointerDown={(e) => e.target === e.currentTarget && props.onClose()}>
      <div class="dialog" role="dialog" aria-label={props.title}>
        <h3>{props.title}</h3>
        <div class="dialog-body">{props.children}</div>
        <div class="dialog-footer">{props.footer}</div>
      </div>
    </div>
  );
}
