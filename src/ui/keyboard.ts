/** True if keys typed now go into a text field (so shortcuts like Delete or Ctrl+Z must not fire). */
export function isTextEntry(target: EventTarget | null): boolean {
  if (target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) return true;
  if (!(target instanceof HTMLInputElement)) return false;
  // Checkboxes, colour pickers and sliders don't take text.
  return !["checkbox", "radio", "color", "range", "button", "submit"].includes(target.type);
}
