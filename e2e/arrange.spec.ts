import { expect, test } from "@playwright/test";
import { fixture, inSvg, openSvg, save, status } from "./helpers";

const children = (page: import("@playwright/test").Page) =>
  inSvg<string[]>(page, `return [...root.children].map((e) => e.tagName + (e.getAttribute("transform") ? "[" + e.getAttribute("transform") + "]" : ""));`);

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await openSvg(page, fixture("shield-icon.svg"), "shield.svg");
});

test("copy and paste puts shifted copies on the clipboard and into the drawing", async ({ page }) => {
  await page.locator(".layer-row", { hasText: "polygon" }).nth(1).click();
  await page.keyboard.press("Control+c");
  await expect(status(page)).toHaveText("1 Element kopiert");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain(`<polygon points="160,160`);
  await page.keyboard.press("Control+v");
  await page.keyboard.press("Control+v");
  expect(await children(page)).toEqual(["rect", "polygon", "polygon", "polygon[translate(10 10)]", "polygon[translate(20 20)]"]);
});

test("group, rotate and ungroup keep the look and undo cleanly", async ({ page }) => {
  const rows = page.locator(".layer-row", { hasText: "polygon" });
  await rows.nth(0).click();
  await rows.nth(1).click({ modifiers: ["Shift"] });
  await page.keyboard.press("Control+g");
  expect(await children(page)).toEqual(["rect", "g"]);
  await page.getByTitle("90° im Uhrzeigersinn").click();
  expect(await children(page)).toEqual(["rect", "g[matrix(0 1 -1 0 512 0)]"]);
  await page.keyboard.press("Control+Shift+g");
  expect(await children(page)).toEqual(["rect", "polygon[matrix(0 1 -1 0 512 0)]", "polygon[matrix(0 1 -1 0 512 0)]"]);
  for (let i = 0; i < 3; i++) await page.keyboard.press("Control+z");
  expect(await save(page)).toBe(fixture("shield-icon.svg"));
});

test("aligning moves the smaller shape to the shared left edge", async ({ page }) => {
  const rows = page.locator(".layer-row", { hasText: "polygon" });
  await rows.nth(0).click();
  await rows.nth(1).click({ modifiers: ["Shift"] });
  await page.getByTitle("Links ausrichten").click();
  await expect(status(page)).toHaveText("Ausgerichtet");
  expect(await children(page)).toEqual(["rect", "polygon", "polygon[translate(-64 0)]"]);
});

test("the rotation handle turns in 15° steps with Shift", async ({ page }) => {
  await page.locator(".layer-row", { hasText: "rect" }).click();
  const handle = (await page.locator(".rotate-handle").boundingBox())!;
  const box = (await page.locator(".selection-box").first().boundingBox())!;
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  await page.mouse.move(handle.x + 6, handle.y + 6);
  await page.mouse.down();
  await page.keyboard.down("Shift");
  await page.mouse.move(cx + 200, cy - 200, { steps: 6 });
  await page.mouse.up();
  await page.keyboard.up("Shift");
  expect((await children(page))[0]).toBe("rect[matrix(0.7071 0.7071 -0.7071 0.7071 256 -106.0387)]");
});
