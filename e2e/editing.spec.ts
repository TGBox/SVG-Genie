import { expect, test } from "@playwright/test";
import { changedLines, drag, fixture, inSvg, openSvg, pickColor, save, status } from "./helpers";

test.beforeEach(async ({ page }) => {
  await page.goto("/");
});

test("changing a fill colour saves only that attribute", async ({ page }) => {
  const source = fixture("shield-icon.svg");
  await openSvg(page, source, "shield.svg");
  await page.locator(".layer-row", { hasText: "polygon" }).first().click();
  await pickColor(page, ".properties input[type=color]", "#e02424");
  await expect(status(page)).toHaveText("Füllfarbe ändern");

  const saved = await save(page);
  expect(changedLines(source, saved)).toEqual([`  <polygon points="256,64 416,96 416,256 256,448 96,256 96,96" fill="#e02424" />`]);
});

test("undo restores the file byte for byte", async ({ page }) => {
  const source = fixture("youtube-badge.svg");
  await openSvg(page, source, "badge.svg");
  await page.locator(".layer-row", { hasText: "path" }).first().click();
  await page.keyboard.press("Delete");
  await pickColor(page, ".palette-row input[type=color]", "#123456");
  await page.keyboard.press("Control+z");
  await page.keyboard.press("Control+z");
  expect(await save(page)).toBe(source);
});

test("the palette replaces a colour everywhere and selects its users", async ({ page }) => {
  await openSvg(page, fixture("shield-icon.svg"), "shield.svg");
  await expect(page.locator(".palette-row")).toHaveCount(2);
  await pickColor(page, ".palette-row input[type=color]", "#aa0000");
  expect(await inSvg<string[]>(page, `return [...root.children].map((e) => e.getAttribute("fill"));`)).toEqual(["#aa0000", "#FFC700", "#aa0000"]);

  await page.locator(".palette-row", { hasText: "#aa0000" }).click();
  await expect(status(page)).toHaveText("2 Elemente mit #aa0000 ausgewählt");
  await expect(page.locator(".element-name")).toContainText("+ 1 weitere");
});

test("a selection frame selects shapes that can then be moved together", async ({ page }) => {
  await openSvg(page, fixture("shield-icon.svg"), "shield.svg");
  await page.keyboard.press("Escape");
  await drag(page, [-20, -20], [532, 532]);
  await expect(page.locator(".element-name")).toContainText("+ 2 weitere");

  await drag(page, [256, 120], [296, 140]);
  const transforms = await inSvg<(string | null)[]>(page, `return [...root.children].map((e) => e.getAttribute("transform"));`);
  expect(new Set(transforms).size).toBe(1);
  expect(transforms[0]).toMatch(/^translate\(/);
  await expect(status(page)).toHaveText("Verschieben");
});

test("resizing a rectangle changes its size attributes", async ({ page }) => {
  await openSvg(page, fixture("shield-icon.svg"), "shield.svg");
  await page.locator(".layer-row", { hasText: "rect" }).click();
  const handle = (await page.locator(".handle-se").boundingBox())!;
  await page.mouse.move(handle.x + 4, handle.y + 4);
  await page.mouse.down();
  await page.mouse.move(handle.x - 100, handle.y - 50, { steps: 6 });
  await page.mouse.up();
  const rect = await inSvg<Record<string, string>>(page, `const r = root.querySelector("rect"); return { w: r.getAttribute("width"), t: r.getAttribute("transform") };`);
  expect(Number(rect.w)).toBeLessThan(512);
  expect(rect.t).toBeNull();
});
