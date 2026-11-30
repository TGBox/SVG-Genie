import { expect, test } from "@playwright/test";
import { clickAt, drag, fixture, inSvg, openSvg, status } from "./helpers";

const STROKES = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="400" height="400">
  <line x1="10" y1="10" x2="90" y2="10" stroke="#222" stroke-width="3"/>
  <line x1="90" y1="10" x2="90" y2="90" stroke="#222" stroke-width="3"/>
  <line x1="90" y1="90" x2="10" y2="90" stroke="#222" stroke-width="3"/>
  <g transform="translate(10 0)"><line x1="0" y1="90" x2="0" y2="10" stroke="#222" stroke-width="3"/></g>
  <path d="M50 10 C70 40 30 60 50 90" fill="none" stroke="#222" stroke-width="3"/>
</svg>
`;

test.beforeEach(async ({ page }) => {
  await page.goto("/");
});

test("difference cuts the upper shape out of the lower one", async ({ page }) => {
  await openSvg(page, fixture("shield-icon.svg"), "shield.svg");
  const rows = page.locator(".layer-row", { hasText: "polygon" });
  await rows.nth(0).click();
  await rows.nth(1).click({ modifiers: ["Shift"] });
  await page.getByTitle("Differenz: unterste Form minus die übrigen").click();
  await expect(status(page)).toHaveText("Differenz");
  const d = await inSvg<string>(page, `return root.querySelector("path").getAttribute("d");`);
  expect(d.match(/M/g)).toHaveLength(2); // outline plus the cut-out V
});

test("the fill bucket fills an area enclosed by separate strokes", async ({ page }) => {
  await openSvg(page, STROKES, "strokes.svg");
  await page.keyboard.press("k");
  await clickAt(page, 25, 50);
  await expect(status(page)).toHaveText("Bereich füllen");
  expect(await inSvg<string>(page, `return root.firstElementChild.tagName;`)).toBe("path");
  await clickAt(page, 97, 50);
  await expect(status(page)).toContainText("kein geschlossener Bereich");
});

test("joining strokes gives one filled shape in the stroke colour", async ({ page }) => {
  await openSvg(page, STROKES, "strokes.svg");
  await page.keyboard.press("Escape");
  await drag(page, [0, 0], [100, 100]);
  await expect(page.locator(".element-name")).toContainText("+ 4 weitere");
  await page.getByRole("button", { name: "Striche verbinden" }).click();
  await expect(status(page)).toHaveText("Striche verbinden");
  expect(await inSvg<string | null>(page, `return root.querySelector("path").getAttribute("fill");`)).toBe("#222222");
  expect(await inSvg<number>(page, `return root.querySelectorAll("line").length;`)).toBe(0);
});
