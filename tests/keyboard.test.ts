import { describe, expect, it } from "vitest";
import { isTextEntry } from "../src/ui/keyboard";

describe("isTextEntry", () => {
  const input = (type: string) => Object.assign(document.createElement("input"), { type });

  it("blocks shortcuts only in fields that take text", () => {
    expect(isTextEntry(input("text"))).toBe(true);
    expect(isTextEntry(input("number"))).toBe(true);
    expect(isTextEntry(document.createElement("textarea"))).toBe(true);
    expect(isTextEntry(input("checkbox"))).toBe(false);
    expect(isTextEntry(input("color"))).toBe(false);
    expect(isTextEntry(input("range"))).toBe(false);
    expect(isTextEntry(document.body)).toBe(false);
  });
});
