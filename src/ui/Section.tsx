import { createSignal, type JSX } from "solid-js";

const STORAGE_PREFIX = "svg-genie.section.";

function remembered(id: string, fallback: boolean): boolean {
  try {
    const value = localStorage.getItem(STORAGE_PREFIX + id);
    return value === null ? fallback : value === "1";
  } catch {
    return fallback;
  }
}

/** A collapsible panel section; whether it is open is remembered between sessions. */
export function Section(props: { id: string; title: JSX.Element; defaultOpen?: boolean; children: JSX.Element }) {
  const [open, setOpen] = createSignal(remembered(props.id, props.defaultOpen ?? true));
  return (
    <details
      class="panel-section"
      open={open()}
      onToggle={(event) => {
        const isOpen = event.currentTarget.open;
        setOpen(isOpen);
        try {
          localStorage.setItem(STORAGE_PREFIX + props.id, isOpen ? "1" : "0");
        } catch {
          // Storage may be unavailable; the section then just doesn't remember.
        }
      }}
    >
      <summary>{props.title}</summary>
      <div class="panel-section-body">{props.children}</div>
    </details>
  );
}
