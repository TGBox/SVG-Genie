import { fixture } from "./fixtures";
import { describe, expect, it } from "vitest";
import { scanElements, SourceMapError } from "../src/core/sourceMap";


describe("scanElements", () => {
  it("finds elements in document order and skips comments, DOCTYPE and PIs", () => {
    const source = `<?xml version="1.0"?>\n<!DOCTYPE svg [ <!ENTITY a "<b>"> ]>\n<!-- <rect/> -->\n<svg><g id="x"><path d="M0 0"/></g><![CDATA[<circle/>]]></svg>`;
    const spans = scanElements(source);
    expect(spans.map((s) => s.name)).toEqual(["svg", "g", "path"]);
    const path = spans[2];
    expect(source.slice(path.start, path.end)).toBe('<path d="M0 0"/>');
    const group = spans[1];
    expect(source.slice(group.start, group.end)).toBe('<g id="x"><path d="M0 0"/></g>');
  });

  it("keeps quoted '>' inside attribute values", () => {
    const spans = scanElements(`<svg><text data-x="a>b">hi</text></svg>`);
    expect(spans[1].name).toBe("text");
    expect(spans[1].selfClosing).toBe(false);
  });

  it("rejects mismatched tags", () => {
    expect(() => scanElements("<svg><g></svg>")).toThrow(SourceMapError);
  });

  it.each(["youtube-logotype.svg", "youtube-badge.svg", "shield-icon.svg"])(
    "matches the DOM element count of %s",
    (name) => {
      const source = fixture(name);
      const dom = new DOMParser().parseFromString(source, "image/svg+xml");
      expect(scanElements(source)).toHaveLength(dom.getElementsByTagName("*").length);
    },
  );
});
