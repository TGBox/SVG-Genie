import { describe, expect, it } from "vitest";
import { resizeBox, resizeGeometry, scaleTransform, type Box } from "../src/core/resize";
import { SvgDocument } from "../src/core/svgDocument";

const box: Box = { x: 10, y: 20, width: 100, height: 50 };
const element = (markup: string) => SvgDocument.parse(`<svg xmlns="http://www.w3.org/2000/svg">${markup}</svg>`).root.firstElementChild!;

describe("resizeBox", () => {
  it("keeps the opposite corner fixed", () => {
    expect(resizeBox(box, "se", { x: 160, y: 90 }, false)).toEqual({ x: 10, y: 20, width: 150, height: 70 });
    expect(resizeBox(box, "nw", { x: 0, y: 0 }, false)).toEqual({ x: 0, y: 0, width: 110, height: 70 });
  });

  it("changes only one axis for edge handles", () => {
    expect(resizeBox(box, "e", { x: 60, y: 999 }, false)).toEqual({ x: 10, y: 20, width: 50, height: 50 });
    expect(resizeBox(box, "n", { x: 999, y: 10 }, false)).toEqual({ x: 10, y: 10, width: 100, height: 60 });
  });

  it("flips when dragged past the opposite side", () => {
    expect(resizeBox(box, "e", { x: 0, y: 0 }, false)).toEqual({ x: 0, y: 20, width: 10, height: 50 });
  });

  it("keeps the aspect ratio with Shift", () => {
    expect(resizeBox(box, "se", { x: 210, y: 30 }, true)).toEqual({ x: 10, y: 20, width: 200, height: 100 });
    // Edge handle: the other axis grows around its centre.
    expect(resizeBox(box, "e", { x: 210, y: 0 }, true)).toEqual({ x: 10, y: -5, width: 200, height: 100 });
  });
});

describe("resizeGeometry", () => {
  const to: Box = { x: 0, y: 0, width: 200, height: 100 };

  it("rewrites rect, ellipse and line attributes directly", () => {
    expect(Object.fromEntries(resizeGeometry(element(`<rect/>`), box, to)!)).toEqual({ x: "0", y: "0", width: "200", height: "100" });
    expect(Object.fromEntries(resizeGeometry(element(`<ellipse/>`), box, to)!)).toEqual({ cx: "100", cy: "50", rx: "100", ry: "50" });
    expect(Object.fromEntries(resizeGeometry(element(`<line x1="10" y1="20" x2="110" y2="70"/>`), box, to)!)).toEqual({
      x1: "0",
      y1: "0",
      x2: "200",
      y2: "100",
    });
  });

  it("keeps circles round or falls back to a transform", () => {
    expect(resizeGeometry(element(`<circle/>`), box, { x: 0, y: 0, width: 10, height: 10 })!.get("r")).toBe("5");
    expect(resizeGeometry(element(`<circle/>`), box, to)).toBeNull();
  });

  it("uses a transform for paths and transformed elements", () => {
    expect(resizeGeometry(element(`<path d="M0 0"/>`), box, to)).toBeNull();
    expect(resizeGeometry(element(`<rect transform="rotate(5)"/>`), box, to)).toBeNull();
  });
});

describe("scaleTransform", () => {
  it("maps the old box onto the new one", () => {
    const transform = scaleTransform("rotate(5)", box, { x: 0, y: 0, width: 200, height: 100 });
    expect(transform).toBe("translate(-20 -40) scale(2 2) rotate(5)");
    // Check: the old corner (10,20) lands on (0,0): 10*2-20 = 0, 20*2-40 = 0.
  });
});
