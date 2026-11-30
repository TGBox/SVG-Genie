import { describe, expect, it } from "vitest";
import { IDENTITY } from "../src/core/flatten";
import { combineShapes, fillEnclosedArea, joinStrokes, OperationError } from "../src/core/operations";
import type { OutlineOptions, PaintStyle } from "../src/core/outline";
import { SvgDocument } from "../src/core/svgDocument";

/** jsdom has no layout: identity transforms and paint read straight from the attributes. */
const options: OutlineOptions = {
  matrixOf: () => IDENTITY,
  styleOf: (element): PaintStyle => ({
    fill: element.getAttribute("fill") ?? "black",
    fillRule: "nonzero",
    stroke: element.getAttribute("stroke") ?? "none",
    strokeWidth: Number(element.getAttribute("stroke-width") ?? 1),
    linejoin: "miter",
    linecap: element.getAttribute("stroke-linecap") ?? "butt",
    miterlimit: 4,
  }),
};

const svg = (body: string) => SvgDocument.parse(`<svg xmlns="http://www.w3.org/2000/svg">\n${body}\n</svg>\n`);

describe("combineShapes", () => {
  it("unites two shapes into one path with the bottom style and is undoable", () => {
    const doc = svg(`  <rect id="a" x="0" y="0" width="10" height="10" fill="red" class="c"/>\n  <circle id="b" cx="10" cy="10" r="5" fill="blue"/>`);
    const [a, b] = Array.from(doc.root.children);
    const { path, command } = combineShapes("union", [b, a], options);
    command.apply();
    expect(Array.from(doc.root.children)).toEqual([path]);
    expect(path.getAttribute("fill")).toBe("red");
    expect(path.getAttribute("class")).toBe("c");
    expect(path.hasAttribute("id")).toBe(false);
    expect(path.getAttribute("d")).toMatch(/^M/);
    command.revert();
    expect(doc.serialize()).toBe(doc.source);
  });

  it("subtracts the upper shapes from the bottom one", () => {
    const doc = svg(`<rect x="0" y="0" width="10" height="10"/><rect x="5" y="0" width="10" height="10"/>`);
    const { path } = combineShapes("difference", Array.from(doc.root.children), options);
    expect(path.getAttribute("d")).toBe("M5 10 L0 10 L0 0 L5 0 Z");
  });

  it("explains what is wrong", () => {
    const doc = svg(`<rect width="1" height="1"/><text>x</text><rect x="5" width="1" height="1"/>`);
    const [rect, text, far] = Array.from(doc.root.children);
    expect(() => combineShapes("union", [rect], options)).toThrow(/mindestens zwei/);
    expect(() => combineShapes("union", [rect, text], options)).toThrow(OperationError);
    expect(() => combineShapes("intersection", [rect, far], options)).toThrow(/leer/);
  });
});

describe("joinStrokes", () => {
  it("merges crossing strokes into one filled shape", () => {
    const doc = svg(`<line x1="0" y1="5" x2="10" y2="5" stroke="#123" stroke-width="2"/><line x1="5" y1="0" x2="5" y2="10" stroke="#456" stroke-width="2"/>`);
    const { path, command } = joinStrokes(Array.from(doc.root.children), options);
    command.apply();
    expect(doc.root.children).toHaveLength(1);
    expect(path.getAttribute("fill")).toBe("#123");
    expect(path.hasAttribute("stroke")).toBe(false);
    expect(path.getAttribute("d")!.match(/M/g)).toHaveLength(1);
  });

  it("needs a stroke", () => {
    const doc = svg(`<rect width="5" height="5"/>`);
    expect(() => joinStrokes([doc.root.firstElementChild!], options)).toThrow(/keine Striche/);
  });
});

describe("fillEnclosedArea", () => {
  const drawing = () =>
    svg(
      `<rect width="40" height="40" fill="none" stroke="#000" stroke-width="2"/>\n<g><line x1="20" y1="0" x2="20" y2="40" stroke="#000" stroke-width="2"/></g>`,
    );

  it("fills the cell under the point and puts it below the strokes", () => {
    const doc = drawing();
    const { path, command } = fillEnclosedArea(doc.root, { x: 30, y: 20 }, "#ff0", options);
    command.apply();
    expect(doc.root.firstElementChild).toBe(path);
    expect(path.getAttribute("fill")).toBe("#ff0");
    expect(path.getAttribute("d")).toBe("M39 39 L21 39 L21 1 L39 1 Z");
  });

  it("refuses open areas", () => {
    expect(() => fillEnclosedArea(drawing().root, { x: 100, y: 100 }, "#ff0", options)).toThrow(/kein geschlossener Bereich/);
  });
});
