import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, type Page } from "@playwright/test";

export const fixture = (name: string): string => readFileSync(resolve("tests/fixtures", name), "utf8");

/** Opens SVG text in the app the way a file dropped from the explorer arrives in the browser build. */
export async function openSvg(page: Page, svg: string, name = "test.svg"): Promise<void> {
  await page.evaluate(
    ([text, fileName]) => {
      const transfer = new DataTransfer();
      transfer.items.add(new File([text], fileName, { type: "image/svg+xml" }));
      document.querySelector(".app")!.dispatchEvent(new DragEvent("drop", { dataTransfer: transfer, bubbles: true, cancelable: true }));
    },
    [svg, name],
  );
  await expect(page.locator(".statusbar span").first()).toContainText(name);
}

/** Runs code against the rendered <svg> (inside the canvas' shadow root) and returns its result. */
export function inSvg<T>(page: Page, body: string): Promise<T> {
  return page.evaluate(`(() => { const root = document.querySelector(".artboard").shadowRoot.querySelector("svg"); ${body} })()`) as Promise<T>;
}

/** Screen position of a point given in the drawing's root coordinates. */
export function toScreen(page: Page, x: number, y: number): Promise<{ x: number; y: number }> {
  return page.evaluate(
    ([px, py]) => {
      const root = document.querySelector(".artboard")!.shadowRoot!.querySelector("svg")!;
      const p = new DOMPoint(px, py).matrixTransform(root.getScreenCTM()!);
      return { x: p.x, y: p.y };
    },
    [x, y],
  );
}

/** Drags with the mouse between two points in drawing coordinates. */
export async function drag(page: Page, from: [number, number], to: [number, number], modifiers: ("Shift" | "Alt")[] = []): Promise<void> {
  const a = await toScreen(page, ...from);
  const b = await toScreen(page, ...to);
  for (const key of modifiers) await page.keyboard.down(key);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 8 });
  await page.mouse.up();
  for (const key of modifiers) await page.keyboard.up(key);
}

export async function clickAt(page: Page, x: number, y: number): Promise<void> {
  const p = await toScreen(page, x, y);
  await page.mouse.click(p.x, p.y);
}

/** Saves with Ctrl+S (a download in the browser build) and returns the file text. */
export async function save(page: Page): Promise<string> {
  const download = page.waitForEvent("download");
  await page.keyboard.press("Control+s");
  const file = await download;
  return readFileSync((await file.path())!, "utf8");
}

/** Sets a value on an <input type=color> the way the picker does when it closes. */
export async function pickColor(page: Page, selector: string, color: string): Promise<void> {
  await page.locator(selector).first().evaluate((input: HTMLInputElement, value) => {
    input.value = value;
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }, color);
}

export const status = (page: Page) => page.locator(".statusbar span").first();

/** Lines that differ between two texts with the same number of lines. */
export function changedLines(before: string, after: string): string[] {
  const old = before.split("\n");
  return after.split("\n").filter((line, i) => line !== old[i]);
}

export async function newDocument(page: Page, preset = "512 × 512"): Promise<void> {
  await page.keyboard.press("Control+n");
  await page.locator(".preset-grid button", { hasText: preset }).click();
  await page.locator(".dialog button.primary").click();
  await expect(status(page)).toContainText("Neue Zeichenfläche");
}
