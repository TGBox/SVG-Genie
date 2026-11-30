import { expect, test } from "@playwright/test";
import { clickAt, drag, inSvg, newDocument, save, status, toScreen } from "./helpers";

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await newDocument(page);
});

test("draws shapes, text and a symbol into a new file", async ({ page }) => {
  await page.keyboard.press("r");
  await drag(page, [50, 50], [250, 200]);
  await page.keyboard.press("e");
  await drag(page, [300, 300], [450, 380], ["Shift"]);
  await page.keyboard.press("t");
  await clickAt(page, 60, 300);
  await expect(page.locator(".properties input[type=text]").first()).toBeFocused();
  await page.keyboard.type("Hallo SVG");
  await page.keyboard.press("Enter");
  await page.locator(".symbol-anchor .tool").click();
  await page.locator('.symbol-picker button[title="Stern"]').click();

  const saved = await save(page);
  expect(saved).toContain(`<rect x="50" y="50" width="200" height="150" fill="#4f9dff"/>`);
  expect(saved).toContain(`<circle cx="375" cy="375" r="75" fill="#4f9dff"/>`);
  expect(saved).toContain(`>Hallo SVG</text>`);
  expect(saved).toMatch(/<path d="M12 2L/);
});

test("the pen closes a path with a curve", async ({ page }) => {
  await page.keyboard.press("p");
  await clickAt(page, 100, 100);
  await drag(page, [250, 80], [320, 80]);
  await clickAt(page, 200, 250);
  await clickAt(page, 101, 101);
  const d = await inSvg<string>(page, `return root.querySelector("path").getAttribute("d");`);
  expect(d).toBe("M100 100 C100 100 180 80 250 80 C320 80 200 250 200 250 Z");
});

test("node editing: drag a node and insert one by double-click", async ({ page }) => {
  await page.keyboard.press("r");
  await drag(page, [100, 100], [300, 300]);
  await page.getByRole("button", { name: "In Pfad umwandeln" }).click();
  await page.keyboard.press("n");
  await expect(page.locator(".path-node")).toHaveCount(4);

  const node = (await page.locator(".path-node").nth(2).boundingBox())!;
  await page.mouse.move(node.x + 4, node.y + 4);
  await page.mouse.down();
  await page.mouse.move(node.x + 40, node.y + 40, { steps: 5 });
  await page.mouse.up();
  await expect(status(page)).toHaveText("Knoten verschieben");

  const top = await toScreen(page, 200, 100);
  await page.mouse.dblclick(top.x, top.y);
  await expect(page.locator(".path-node")).toHaveCount(5);
  await page.keyboard.press("Delete");
  await expect(page.locator(".path-node")).toHaveCount(4);
});
