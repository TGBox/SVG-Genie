import { describe, expect, it } from "vitest";
import { cornerNode, deleteNode, listNodes, moveHandle, moveNode, nearestSegment, smoothNode, splitSegment } from "../src/core/nodeEdit";
import { penPathData, shapeToPathData, simplifyPolyline, smoothPathData } from "../src/core/pathBuild";
import { parsePath, PathParseError, serializePath } from "../src/core/pathData";
import { SvgDocument } from "../src/core/svgDocument";
import { fixture } from "./fixtures";

const roundtrip = (d: string) => serializePath(parsePath(d));

describe("parsePath", () => {
  it("normalizes relative commands, H/V and implicit lines", () => {
    expect(roundtrip("m10 10 20 0 v10 h-20z")).toBe("M10 10 L30 10 L30 20 L10 20 Z");
  });

  it("expands S and T shorthands", () => {
    expect(roundtrip("M0 0 C0 10 10 10 10 0 S20 -10 20 0")).toBe("M0 0 C0 10 10 10 10 0 C10 -10 20 -10 20 0");
    expect(roundtrip("M0 0 Q5 10 10 0 T20 0")).toBe("M0 0 Q5 10 10 0 Q15 -10 20 0");
  });

  it("reads compact numbers and arc flags without separators", () => {
    expect(roundtrip("M.5.5l-1-1")).toBe("M0.5 0.5 L-0.5 -0.5");
    expect(roundtrip("M0 0a5 5 0 1010 0")).toBe("M0 0 A5 5 0 1 0 10 0");
    expect(roundtrip("M0 0a5 5 0 0 1 10 0")).toBe("M0 0 A5 5 0 0 1 10 0");
  });

  it("starts drawing after Z at the start of the closed subpath", () => {
    expect(roundtrip("M10 10 l10 0 z l0 10")).toBe("M10 10 L20 10 Z M10 10 L10 20");
  });

  it("rejects broken data with a German message", () => {
    expect(() => parsePath("L10 10")).toThrow(PathParseError);
    expect(() => parsePath("M10")).toThrow(/Zu wenige Zahlen/);
    expect(() => parsePath("M0 0 X")).toThrow(/Unerwartetes Zeichen/);
  });

  it("parses every path of the real-world fixtures", () => {
    for (const name of ["youtube-logotype.svg", "youtube-badge.svg"]) {
      const doc = SvgDocument.parse(fixture(name));
      for (const path of Array.from(doc.root.querySelectorAll("path"))) {
        const subpaths = parsePath(path.getAttribute("d")!);
        expect(subpaths.length).toBeGreaterThan(0);
        // Writing and reading again gives the same geometry.
        expect(serializePath(parsePath(serializePath(subpaths, 4)), 4)).toBe(serializePath(subpaths, 4));
      }
    }
  });
});

describe("node editing", () => {
  const square = () => parsePath("M0 0 L10 0 L10 10 L0 10 Z");

  it("lists nodes and moves one", () => {
    expect(listNodes(square())).toHaveLength(4);
    expect(serializePath(moveNode(square(), { subpath: 0, index: 2 }, { x: 5, y: 5 }))).toBe("M0 0 L10 0 L15 15 L0 10 Z");
  });

  it("treats an explicit closing point as the start node", () => {
    const closed = parsePath("M0 0 L10 0 L10 10 L0 0 Z");
    expect(listNodes(closed)).toHaveLength(3);
    expect(serializePath(moveNode(closed, { subpath: 0, index: 0 }, { x: -1, y: 0 }))).toBe("M-1 0 L10 0 L10 10 L-1 0 Z");
  });

  it("moves the handles with their node", () => {
    const curve = parsePath("M0 0 C0 10 10 10 10 0 C10 -10 20 -10 20 0");
    expect(serializePath(moveNode(curve, { subpath: 0, index: 1 }, { x: 0, y: 1 }))).toBe("M0 0 C0 10 10 11 10 1 C10 -9 20 -10 20 0");
  });

  it("keeps smooth nodes smooth when a handle moves", () => {
    const curve = parsePath("M0 0 C0 10 5 10 10 10 C15 10 20 10 20 0");
    const moved = moveHandle(curve, { subpath: 0, segment: 0, which: "c2" }, { x: 10, y: 5 });
    expect(serializePath(moved)).toBe("M0 0 C0 10 10 5 10 10 C10 15 20 10 20 0");
    const broken = moveHandle(curve, { subpath: 0, segment: 0, which: "c2" }, { x: 10, y: 5 }, true);
    expect(serializePath(broken)).toBe("M0 0 C0 10 10 5 10 10 C15 10 20 10 20 0");
  });

  it("deletes nodes and merges segments", () => {
    expect(serializePath(deleteNode(square(), { subpath: 0, index: 1 }))).toBe("M0 0 L10 10 L0 10 Z");
    expect(serializePath(deleteNode(square(), { subpath: 0, index: 0 }))).toBe("M10 0 L10 10 L0 10 Z");
    expect(serializePath(deleteNode(parsePath("M0 0 L5 5 L10 0"), { subpath: 0, index: 2 }))).toBe("M0 0 L5 5");
    expect(deleteNode(parsePath("M0 0 L5 5"), { subpath: 0, index: 0 })).toEqual([]);
    const closed = parsePath("M0 0 L10 0 L10 10 L0 0 Z");
    expect(serializePath(deleteNode(closed, { subpath: 0, index: 0 }))).toBe("M10 0 L10 10 L10 0 Z");
  });

  it("keeps the curve handles of both sides when merging", () => {
    const curve = parsePath("M0 0 C0 10 5 10 10 10 C15 10 20 10 20 0");
    expect(serializePath(deleteNode(curve, { subpath: 0, index: 1 }))).toBe("M0 0 C0 10 20 10 20 0");
  });

  it("splits curves exactly", () => {
    const curve = parsePath("M0 0 C0 10 10 10 10 0");
    expect(serializePath(splitSegment(curve, 0, 0, 0.5))).toBe("M0 0 C0 5 2.5 7.5 5 7.5 C7.5 7.5 10 5 10 0");
    expect(serializePath(splitSegment(parsePath("M0 0 L10 0"), 0, 0, 0.25))).toBe("M0 0 L2.5 0 L10 0");
  });

  it("finds the nearest segment for inserting nodes", () => {
    const hit = nearestSegment(parsePath("M0 0 L10 0 L10 10"), { x: 9.5, y: 6 })!;
    expect(hit.segment).toBe(1);
    expect(hit.t).toBeCloseTo(0.6, 1);
  });

  it("smooths a corner and turns it back", () => {
    const smooth = smoothNode(parsePath("M0 0 L10 10 L20 0"), { subpath: 0, index: 1 });
    expect(serializePath(smooth)).toBe("M0 0 C0 0 5.29 10 10 10 C14.71 10 20 0 20 0");
    expect(serializePath(cornerNode(smooth, { subpath: 0, index: 1 }))).toBe("M0 0 L10 10 L20 0");
  });
});

describe("pathBuild", () => {
  const svg = (markup: string) => SvgDocument.parse(`<svg xmlns="http://www.w3.org/2000/svg">${markup}</svg>`).root.firstElementChild!;

  it("converts basic shapes", () => {
    expect(shapeToPathData(svg(`<rect x="1" y="2" width="10" height="5"/>`))).toBe("M1 2 L11 2 L11 7 L1 7 Z");
    expect(shapeToPathData(svg(`<rect width="10" height="10" rx="2"/>`))).toContain("A2 2 0 0 1 10 2");
    expect(shapeToPathData(svg(`<circle cx="5" cy="5" r="5"/>`))).toBe("M0 5 A5 5 0 1 0 10 5 A5 5 0 1 0 0 5 Z");
    expect(shapeToPathData(svg(`<polygon points="0,0 10,0 5,5"/>`))).toBe("M0 0 L10 0 L5 5 Z");
    expect(shapeToPathData(svg(`<path d="M0 0"/>`))).toBeNull();
  });

  it("builds pen paths with straight and curved segments", () => {
    const nodes = [
      { point: { x: 0, y: 0 }, handleIn: null, handleOut: null },
      { point: { x: 10, y: 0 }, handleIn: { x: 8, y: -5 }, handleOut: { x: 12, y: 5 } },
      { point: { x: 20, y: 0 }, handleIn: null, handleOut: null },
    ];
    expect(penPathData(nodes, false)).toBe("M0 0 C0 0 8 -5 10 0 C12 5 20 0 20 0");
    expect(penPathData([nodes[0], nodes[2], { point: { x: 10, y: 10 }, handleIn: null, handleOut: null }], true)).toBe("M0 0 L20 0 L10 10 Z");
  });

  it("simplifies a noisy stroke and smooths it", () => {
    const noisy = Array.from({ length: 50 }, (_, i) => ({ x: i, y: i % 2 === 0 ? 0 : 0.2 }));
    const simple = simplifyPolyline(noisy, 0.5);
    expect(simple).toHaveLength(2);
    expect(smoothPathData([{ x: 0, y: 0 }, { x: 10, y: 10 }, { x: 20, y: 0 }])).toMatch(/^M0 0 C/);
    // A short segment next to a long one keeps its handles short (no loops).
    const [curve] = parsePath(smoothPathData([{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 101, y: 0 }, { x: 200, y: 0 }]));
    const short = curve.segments[1];
    expect(short.type === "C" && short.c1.x - 100).toBeLessThanOrEqual(1 / 3 + 1e-9);
  });
});
