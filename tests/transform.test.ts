import { describe, expect, it } from "vitest";
import { translateTransform } from "../src/core/transform";

describe("translateTransform", () => {
  it("adds a translate to an element without transform", () => {
    expect(translateTransform(null, 5, -2)).toBe("translate(5 -2)");
  });

  it("merges with a leading translate", () => {
    expect(translateTransform("translate(10,20) rotate(45)", 1.5, 2)).toBe("translate(11.5 22) rotate(45)");
    expect(translateTransform("translate(10)", 0, 3)).toBe("translate(10 3)");
  });

  it("prepends to other transforms and removes a zero translate", () => {
    expect(translateTransform("scale(2)", 1, 1)).toBe("translate(1 1) scale(2)");
    expect(translateTransform("translate(1 1)", -1, -1)).toBeNull();
  });
});
