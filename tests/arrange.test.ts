import { describe, expect, it } from "vitest";
import { alignOffsets, distributeOffsets, groupElements, transformElements, ungroupElements } from "../src/core/arrange";
import { copyAsSvg, parseClipboard, placePasted } from "../src/core/clipboard";
import { SvgDocument } from "../src/core/svgDocument";
import { invert, matrixToTransform, mirror, multiply, prependMatrix, rotation } from "../src/core/transform";

const svg = (body: string) => SvgDocument.parse(`<svg xmlns="http://www.w3.org/2000/svg">\n${body}\n</svg>\n`);

describe("matrix helpers", () => {
  it("writes short transforms", () => {
    expect(matrixToTransform({ a: 1, b: 0, c: 0, d: 1, e: 5, f: -2 })).toBe("translate(5 -2)");
    expect(matrixToTransform({ a: 2, b: 0, c: 0, d: 2, e: 0, f: 0 })).toBe("scale(2 2)");
    expect(matrixToTransform(rotation(90, 10, 0))).toBe("matrix(0 1 -1 0 10 -10)");
    expect(prependMatrix("scale(2)", mirror(true, 5, 0))).toBe("matrix(-1 0 0 1 10 0) scale(2)");
  });

  it("inverts and multiplies", () => {
    const m = rotation(30, 4, 7);
    const identity = multiply(m, invert(m));
    expect(identity.a).toBeCloseTo(1);
    expect(identity.e).toBeCloseTo(0);
    expect(identity.f).toBeCloseTo(0);
  });
});

describe("groupElements / ungroupElements", () => {
  it("groups siblings at the top one's position and restores on undo", () => {
    const doc = svg(`<rect id="a"/><circle id="b"/><line id="c"/>`);
    const [a, b, c] = Array.from(doc.root.children);
    const { group, command } = groupElements([c, a]);
    command.apply();
    expect(Array.from(doc.root.children).map((e) => e.id || e.localName)).toEqual(["b", "g"]);
    expect(Array.from(group.children)).toEqual([a, c]);
    command.revert();
    expect(doc.serialize()).toBe(doc.source);
    expect(b.parentElement).toBe(doc.root);
  });

  it("writes a new group one child per line, keeping the children's original text", () => {
    const source = `<svg xmlns="http://www.w3.org/2000/svg">\n  <rect  x="1"/>\n  <circle r="2" />\n  <line/>\n</svg>\n`;
    const doc = SvgDocument.parse(source);
    const [rect, circle] = Array.from(doc.root.children);
    groupElements([rect, circle]).command.apply();
    expect(doc.serialize()).toBe(`<svg xmlns="http://www.w3.org/2000/svg">\n  <g>\n    <rect  x="1"/>\n    <circle r="2" />\n  </g>\n  <line/>\n</svg>\n`);
  });

  it("refuses elements from different groups", () => {
    const doc = svg(`<rect/><g><circle/></g>`);
    expect(() => groupElements([doc.root.querySelector("rect")!, doc.root.querySelector("circle")!])).toThrow(/derselben Ebene/);
  });

  it("ungroups and keeps transform, inherited style and opacity", () => {
    const doc = svg(`<g transform="translate(5 5)" fill="red" opacity="0.5"><rect transform="scale(2)" opacity="0.5"/><circle fill="blue"/></g>`);
    const group = doc.root.querySelector("g")!;
    const { children, command } = ungroupElements([group]);
    command.apply();
    expect(doc.root.querySelector("g")).toBeNull();
    const [rect, circle] = children;
    expect(rect.getAttribute("transform")).toBe("translate(5 5) scale(2)");
    expect(rect.getAttribute("fill")).toBe("red");
    expect(rect.getAttribute("opacity")).toBe("0.25");
    expect(circle.getAttribute("fill")).toBe("blue");
    command.revert();
    expect(doc.serialize()).toBe(doc.source);
  });
});

describe("transformElements", () => {
  it("prepends a rotation to each element", () => {
    const doc = svg(`<rect transform="translate(1 1)"/>`);
    const rect = doc.root.querySelector("rect")!;
    transformElements([rect], () => rotation(180, 0, 0), "Drehen").apply();
    expect(rect.getAttribute("transform")).toBe("scale(-1 -1) translate(1 1)");
  });
});

describe("alignment", () => {
  const boxes = [
    { x: 0, y: 0, width: 10, height: 10 },
    { x: 20, y: 5, width: 20, height: 30 },
  ];

  it("aligns edges and centres", () => {
    expect(alignOffsets(boxes, "left")).toEqual([{ dx: 0, dy: 0 }, { dx: -20, dy: 0 }]);
    expect(alignOffsets(boxes, "right")).toEqual([{ dx: 30, dy: 0 }, { dx: 0, dy: 0 }]);
    expect(alignOffsets(boxes, "middle")).toEqual([{ dx: 0, dy: 12.5 }, { dx: 0, dy: -2.5 }]);
  });

  it("distributes with equal gaps", () => {
    const row = [
      { x: 0, y: 0, width: 10, height: 1 },
      { x: 50, y: 0, width: 10, height: 1 },
      { x: 12, y: 0, width: 20, height: 1 },
    ];
    // Total span 0–60, boxes 40 wide → gaps of 10: 0, 20, 50.
    expect(distributeOffsets(row, true).map((o) => o.dx)).toEqual([0, 0, 8]);
  });
});

describe("clipboard", () => {
  it("copies with the group transform and referenced gradients, and pastes into another file", () => {
    const doc = svg(`<defs><linearGradient id="g1"><stop stop-color="red"/></linearGradient></defs><g transform="translate(10 0)"><rect id="r" width="5" height="5" fill="url(#g1)"/></g>`);
    const rect = doc.root.querySelector("#r")!;
    const text = copyAsSvg([rect], doc.root, () => ({ a: 1, b: 0, c: 0, d: 1, e: 10, f: 0 }));
    expect(text).toContain(`<linearGradient id="g1">`);
    expect(text).toContain(`transform="translate(10 0)"`);

    const target = svg(`<rect id="r"/>`);
    const pasted = placePasted(parseClipboard(text)!, target.root, null, 0);
    expect(pasted.definitions.map((d) => d.id)).toEqual(["g1"]);
    expect(pasted.elements[0].hasAttribute("id")).toBe(false); // "r" exists already
    expect(pasted.elements[0].getAttribute("transform")).toBe("translate(10 0)");
  });

  it("converts into a transformed container and offsets the copy", () => {
    const content = parseClipboard(`<rect width="1" height="1"/>`)!;
    const doc = svg(``);
    const placed = placePasted(content, doc.root, { a: 2, b: 0, c: 0, d: 2, e: 0, f: 0 }, 4);
    expect(placed.elements[0].getAttribute("transform")).toBe("matrix(0.5 0 0 0.5 2 2)");
  });

  it("ignores text that is not SVG", () => {
    expect(parseClipboard("hello")).toBeNull();
    expect(parseClipboard("<p>no svg")).toBeNull();
  });
});
