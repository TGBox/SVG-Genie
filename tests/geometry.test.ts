import { describe, expect, it } from "vitest";
import { flattenPath, type Matrix } from "../src/core/flatten";
import { booleanOperation, enclosedArea, fillArea, polygonBounds, polygonsToPathData, strokeArea, union } from "../src/core/geometry";
import { parsePath } from "../src/core/pathData";

const area = (d: string, rule: "nonzero" | "evenodd" = "nonzero") => fillArea(flattenPath(parsePath(d)), rule);
const size = (polygons: ReturnType<typeof area>) => {
  const b = polygonBounds(polygons);
  return [b.x, b.y, b.width, b.height].map((v) => Math.round(v * 100) / 100);
};
/** Area in square user units (shoelace over all polygons; holes count negative). */
const surface = (polygons: ReturnType<typeof area>) =>
  Math.abs(
    polygons.reduce((sum, p) => sum + p.reduce((s, a, i) => {
      const b = p[(i + 1) % p.length];
      return s + (a.X * b.Y - b.X * a.Y) / 2;
    }, 0), 0),
  ) / 1e6;

describe("flattenPath", () => {
  it("samples arcs through their extreme points", () => {
    const [ring] = flattenPath(parsePath("M0 5 A5 5 0 1 0 10 5 A5 5 0 1 0 0 5 Z"), undefined, 0.01);
    const ys = ring.points.map((p) => p.y);
    expect(Math.min(...ys)).toBeCloseTo(0, 2);
    expect(Math.max(...ys)).toBeCloseTo(10, 2);
    expect(ring.closed).toBe(true);
  });

  it("scales radii that are too small, like browsers do", () => {
    const [ring] = flattenPath(parsePath("M0 0 A1 1 0 0 1 10 0"), undefined, 0.01);
    const ys = ring.points.map((p) => p.y);
    expect(Math.min(...ys)).toBeCloseTo(-5, 1);
  });

  it("applies a transform", () => {
    const m: Matrix = { a: 2, b: 0, c: 0, d: 2, e: 10, f: 0 };
    const [ring] = flattenPath(parsePath("M0 0 L5 0"), m);
    expect(ring.points).toEqual([
      { x: 10, y: 0 },
      { x: 20, y: 0 },
    ]);
  });
});

describe("boolean operations", () => {
  const a = () => area("M0 0 L10 0 L10 10 L0 10 Z");
  const b = () => area("M5 5 L15 5 L15 15 L5 15 Z");

  it("unites, subtracts, intersects and excludes", () => {
    expect(surface(booleanOperation("union", [a(), b()]))).toBeCloseTo(175);
    expect(surface(booleanOperation("difference", [a(), b()]))).toBeCloseTo(75);
    expect(surface(booleanOperation("intersection", [a(), b()]))).toBeCloseTo(25);
    expect(surface(booleanOperation("exclusion", [a(), b()]))).toBeCloseTo(150);
    expect(size(booleanOperation("intersection", [a(), b()]))).toEqual([5, 5, 5, 5]);
  });

  it("honours the even-odd fill rule (a hole in a ring)", () => {
    const ring = "M0 0 L10 0 L10 10 L0 10 Z M3 3 L7 3 L7 7 L3 7 Z";
    expect(surface(area(ring, "evenodd"))).toBeCloseTo(84);
    expect(surface(area(ring, "nonzero"))).toBeCloseTo(100);
  });

  it("writes polygons as path data that reads back", () => {
    const d = polygonsToPathData(booleanOperation("union", [a(), b()]));
    expect(d).toMatch(/^M[\d. L-]+ Z$/);
    expect(surface(area(d))).toBeCloseTo(175);
  });
});

describe("strokeArea", () => {
  it("outlines a line with butt and round caps", () => {
    const line = flattenPath(parsePath("M0 0 L10 0"));
    const butt = strokeArea(line, { width: 2, linejoin: "miter", linecap: "butt", miterlimit: 4 });
    expect(size(butt)).toEqual([0, -1, 10, 2]);
    const round = strokeArea(line, { width: 2, linejoin: "round", linecap: "round", miterlimit: 4 });
    // Round caps are polygons within the arc tolerance (0.05).
    size(round).forEach((value, i) => expect(Math.abs(value - [-1, -1, 12, 2][i])).toBeLessThanOrEqual(0.1));
  });

  it("joins crossing strokes into one connected shape", () => {
    const style = { width: 2, linejoin: "miter", linecap: "butt", miterlimit: 4 };
    const cross = union([strokeArea(flattenPath(parsePath("M0 5 L10 5")), style), strokeArea(flattenPath(parsePath("M5 0 L5 10")), style)]);
    expect(cross).toHaveLength(1);
    expect(surface(cross)).toBeCloseTo(36);
  });
});

describe("enclosedArea", () => {
  const style = { width: 1, linejoin: "miter", linecap: "butt", miterlimit: 4 };
  // A square drawn from four separate strokes, with a cross line in the right half.
  const ink = union(
    ["M0 0 L20 0", "M20 0 L20 20", "M20 20 L0 20", "M0 20 L0 0", "M10 0 L10 20"].map((d) =>
      strokeArea(flattenPath(parsePath(d)), { ...style, linecap: "square" }),
    ),
  );

  it("finds the cell under the point", () => {
    const left = enclosedArea(ink, { x: 5, y: 10 })!;
    expect(size(left)).toEqual([0.5, 0.5, 9, 19]);
    const right = enclosedArea(ink, { x: 15, y: 10 })!;
    expect(size(right)).toEqual([10.5, 0.5, 9, 19]);
  });

  it("refuses points outside or on the ink", () => {
    expect(enclosedArea(ink, { x: 30, y: 10 })).toBeNull();
    expect(enclosedArea(ink, { x: 10, y: 10 })).toBeNull();
  });

  it("keeps islands inside the area as holes", () => {
    const withIsland = union([ink, area("M3 8 L7 8 L7 12 L3 12 Z")]);
    const cell = enclosedArea(withIsland, { x: 2, y: 2 })!;
    expect(cell).toHaveLength(2);
    expect(surface(cell)).toBeCloseTo(9 * 19 - 16);
  });
});
