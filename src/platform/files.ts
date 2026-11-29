/**
 * File access. Inside the Tauri app the Rust backend reads and writes files;
 * in a plain browser (`npm run dev`) we fall back to file inputs and downloads
 * so the UI can be developed without building the app.
 */

import { invoke } from "@tauri-apps/api/core";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { ask, open, save } from "@tauri-apps/plugin-dialog";

/** Matches the Rust `FileEncoding` enum (serde kebab-case). */
export type FileEncoding = "utf8" | "utf8-bom" | "latin1";

export interface OpenedFile {
  /** Absolute path, or null when the file came from a browser file input. */
  path: string | null;
  name: string;
  text: string;
  encoding: FileEncoding;
}

export const isTauri = "__TAURI_INTERNALS__" in window;

const SVG_FILTER = [{ name: "SVG-Grafik", extensions: ["svg"] }];

export function fileName(path: string): string {
  return path.split(/[\\/]/).pop() ?? path;
}

export async function readFile(path: string): Promise<OpenedFile> {
  const loaded = await invoke<{ path: string; text: string; encoding: FileEncoding }>("read_svg", { path });
  return { ...loaded, name: fileName(loaded.path) };
}

function pickFileInBrowser(): Promise<OpenedFile | null> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".svg,image/svg+xml";
    input.onchange = async () => {
      const file = input.files?.[0];
      resolve(file ? { path: null, name: file.name, text: await file.text(), encoding: "utf8" } : null);
    };
    input.oncancel = () => resolve(null);
    input.click();
  });
}

export async function openFileDialog(): Promise<OpenedFile | null> {
  if (!isTauri) return pickFileInBrowser();
  const path = await open({ multiple: false, directory: false, filters: SVG_FILTER });
  return typeof path === "string" ? readFile(path) : null;
}

function downloadInBrowser(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: "image/svg+xml" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}

export async function writeFile(path: string, text: string, encoding: FileEncoding): Promise<void> {
  await invoke("write_svg", { path, text, encoding });
}

/** Asks for a target path and writes the file there. Returns the chosen path, or null if cancelled. */
export async function saveFileAs(suggestedName: string, text: string, encoding: FileEncoding): Promise<string | null> {
  if (!isTauri) {
    downloadInBrowser(suggestedName, text);
    return null;
  }
  const path = await save({ defaultPath: suggestedName, filters: SVG_FILTER });
  if (!path) return null;
  await writeFile(path, text, encoding);
  return path;
}

export async function launchFile(): Promise<string | null> {
  return isTauri ? invoke<string | null>("launch_file") : null;
}

export async function confirmDiscard(message: string): Promise<boolean> {
  if (!isTauri) return window.confirm(message);
  return ask(message, { title: "Ungespeicherte Änderungen", kind: "warning", okLabel: "Verwerfen", cancelLabel: "Abbrechen" });
}

/** Calls `handler` with the first dropped .svg path. Returns an unsubscribe function. */
export async function onSvgDropped(handler: (path: string) => void): Promise<() => void> {
  if (!isTauri) return () => {};
  return getCurrentWebview().onDragDropEvent((event) => {
    if (event.payload.type !== "drop") return;
    const path = event.payload.paths.find((p) => p.toLowerCase().endsWith(".svg"));
    if (path) handler(path);
  });
}

/** Asks before closing the window while `isDirty()` is true. */
export async function guardWindowClose(isDirty: () => boolean): Promise<void> {
  if (!isTauri) {
    window.addEventListener("beforeunload", (event) => {
      if (isDirty()) event.preventDefault(); // browsers show their own generic prompt
    });
    return;
  }
  await getCurrentWindow().onCloseRequested(async (event) => {
    if (isDirty() && !(await confirmDiscard("Es gibt ungespeicherte Änderungen. Trotzdem schließen?"))) {
      event.preventDefault();
    }
  });
}

export async function setWindowTitle(title: string): Promise<void> {
  document.title = title;
  if (isTauri) await getCurrentWindow().setTitle(title);
}

/** Asks for a target path and writes the SVG rendered as .ico. Returns the path, or null if cancelled. */
export async function exportIco(suggestedName: string, svg: string, sizes: number[]): Promise<string | null> {
  if (!isTauri) throw new Error("Der ICO-Export ist nur in der Desktop-App verfügbar.");
  const path = await save({ defaultPath: suggestedName, filters: [{ name: "Windows-Icon", extensions: ["ico"] }] });
  if (!path) return null;
  await invoke("export_ico", { path, svg, sizes });
  return path;
}
