import { describe, expect, it } from "vitest";
import { toHexColor } from "../src/core/color";

describe("toHexColor", () => {
  it.each([
    ["#abc", "#aabbcc"],
    ["#FFC700", "#ffc700"],
    ["#11223344", "#112233"],
    ["rgb(103, 137, 1)", "#678901"],
    ["rgba(255,0,0,0.5)", "#ff0000"],
  ])("converts %s", (input, expected) => {
    expect(toHexColor(input)).toBe(expected);
  });

  it.each(["none", "url(#grad)", "currentColor"])("returns null for %s", (input) => {
    expect(toHexColor(input)).toBeNull();
  });
});
