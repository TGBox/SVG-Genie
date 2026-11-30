import { describe, expect, it } from "vitest";
import { niceNumber, shapeFromDrag, type NewShapeStyle } from "../src/core/shapes";
import { SYMBOLS, symbolTransform } from "../src/core/symbols";
import { SvgDocument } from "../src/core/svgDocument";
import { DEFAULT_STAGE_SIZE, drawingSize, stageFallbackSize } from "../src/core/viewBox";

const style: NewShapeStyle = { fill: "#4f9dff", stroke: "none", strokeWidth: 2 };

describe("shapeFromDrag", () => {
  it("normalizes a rectangle dragged up and to the left", () => {
    expect(shapeFromDrag("rect", { x: 50, y: 40 }, { x: 10, y: 20 }, style, false)).toEqual({
      tag: "rect",
      attributes: { x: "10", y: "20", width: "40", height: "20", fill: "#4f9dff" },
    });
  });

  it("makes a circle with Shift", () => {
    const spec = shapeFromDrag("ellipse", { x: 0, y: 0 }, { x: 10, y: 4 }, style, true);
    expect(spec.tag).toBe("circle");
    expect(spec.attributes).toMatchObject({ cx: "5", cy: "5", r: "5" });
  });

  it("adds stroke attributes only when a stroke is set", () => {
    const spec = shapeFromDrag("rect", { x: 0, y: 0 }, { x: 1, y: 1 }, { ...style, stroke: "#000" }, false);
    expect(spec.attributes).toMatchObject({ stroke: "#000", "stroke-width": "2" });
  });

  it("gives lines a visible stroke and snaps them to 45°", () => {
    const spec = shapeFromDrag("line", { x: 0, y: 0 }, { x: 10, y: 9 }, style, true);
    expect(spec.attributes.stroke).toBe("#4f9dff");
    expect(spec.attributes.x2).toBe(spec.attributes.y2);
  });

  it("creates text at the click position", () => {
    const spec = shapeFromDrag("text", { x: 3, y: 4 }, { x: 3, y: 4 }, style, false, 24);
    expect(spec).toMatchObject({ tag: "text", text: "Text", attributes: { x: "3", y: "4", "font-size": "24" } });
  });
});

describe("niceNumber", () => {
  it.each([
    [0.24, 0.2],
    [8, 10],
    [3, 2],
    [640, 500],
  ])("rounds %s to %s", (input, expected) => {
    expect(niceNumber(input)).toBeCloseTo(expected);
  });
});

describe("symbols", () => {
  it("are valid path data", () => {
    for (const symbol of SYMBOLS) {
      const doc = SvgDocument.parse(`<svg xmlns="http://www.w3.org/2000/svg"><path d="${symbol.path}"/></svg>`);
      expect(doc.root.querySelector("path")!.getAttribute("d")).toBe(symbol.path);
      expect(symbol.path).toMatch(/^M[\d .,a-zA-Z-]+$/);
    }
  });

  it("are centred and scaled", () => {
    expect(symbolTransform(50, 50, 48)).toBe("translate(26 26) scale(2)");
  });
});

describe("drawingSize", () => {
  const parse = (svg: string) => SvgDocument.parse(svg).root;

  it("prefers the viewBox and falls back to width/height", () => {
    expect(drawingSize(parse(`<svg xmlns="http://www.w3.org/2000/svg" width="64px" viewBox="0 0 97.75 97.75"/>`))).toEqual({ width: 97.75, height: 97.75 });
    expect(drawingSize(parse(`<svg xmlns="http://www.w3.org/2000/svg" width="64px" height="32"/>`))).toEqual({ width: 64, height: 32 });
    expect(drawingSize(parse(`<svg xmlns="http://www.w3.org/2000/svg"/>`))).toBeNull();
  });

  it("handles viewBox-only and percentage-sized SVGs", () => {
    expect(drawingSize(parse(`<svg viewBox='0 0 108 95' xmlns='http://www.w3.org/2000/svg'/>`))).toEqual({ width: 108, height: 95 });
    expect(drawingSize(parse(`<svg xmlns="http://www.w3.org/2000/svg" width="100%" height="100%"/>`))).toBeNull();
    expect(drawingSize(parse(`<svg xmlns="http://www.w3.org/2000/svg" width="100%" height="100%" viewBox="0 0 108 95"/>`))).toEqual({
      width: 108,
      height: 95,
    });
  });
});

describe("stageFallbackSize", () => {
  const parse = (svg: string) => SvgDocument.parse(svg).root;

  it("uses drawingSize when available and falls back to the default stage size", () => {
    expect(stageFallbackSize(parse(`<svg viewBox='0 0 108 95' xmlns='http://www.w3.org/2000/svg'/>`))).toEqual({ width: 108, height: 95 });
    expect(stageFallbackSize(parse(`<svg xmlns="http://www.w3.org/2000/svg"/>`))).toEqual(DEFAULT_STAGE_SIZE);
  });

  it("scales sub-pixel viewBoxes up proportionally so the stage stays non-zero", () => {
    expect(stageFallbackSize(parse(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 0.5 0.25"/>`))).toEqual({ width: 2, height: 1 });
  });
});
