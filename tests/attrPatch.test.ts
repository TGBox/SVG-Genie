import { describe, expect, it } from "vitest";
import { patchStartTag } from "../src/core/attrPatch";

describe("patchStartTag", () => {
  it("replaces a value and keeps the quote style", () => {
    expect(patchStartTag(`<rect fill='#fff' x="1"/>`, new Map([["fill", "#000"]]))).toBe(`<rect fill='#000' x="1"/>`);
  });

  it("appends new attributes before the closing bracket", () => {
    expect(patchStartTag(`<path d="M0 0" />`, new Map([["fill", "red"]]))).toBe(`<path d="M0 0" fill="red" />`);
    expect(patchStartTag(`<g>`, new Map([["stroke", "blue"]]))).toBe(`<g stroke="blue">`);
  });

  it("removes attributes including their leading whitespace", () => {
    expect(patchStartTag(`<rect x="1" fill="red" y="2"/>`, new Map([["fill", null]]))).toBe(`<rect x="1" y="2"/>`);
  });

  it("keeps multi-line tags intact", () => {
    const tag = `<svg fill="#000000"\n\t width="800px">`;
    expect(patchStartTag(tag, new Map([["fill", "#ff0000"]]))).toBe(`<svg fill="#ff0000"\n\t width="800px">`);
  });

  it("escapes special characters", () => {
    expect(patchStartTag(`<text/>`, new Map([["data-a", `a"b&<`]]))).toBe(`<text data-a="a&quot;b&amp;&lt;"/>`);
  });
});
