import { fixture } from "./fixtures";
import { describe, expect, it } from "vitest";
import { collectStyleRules, effectiveValue, parseStyleRules, resolveProperty } from "../src/core/styleResolver";
import { SvgDocument } from "../src/core/svgDocument";


describe("resolveProperty", () => {
  it("finds a colour inherited from the root element", () => {
    const doc = SvgDocument.parse(fixture("youtube-logotype.svg"));
    const path = doc.root.querySelector("path")!;
    const result = resolveProperty(path, "fill", []);
    expect(result.inherited).toBe(true);
    expect(result.source).toMatchObject({ kind: "attribute", element: doc.root, value: "#678901" });
    expect(result.writeTarget).toBe("attribute");
  });

  it("reads a direct attribute", () => {
    const doc = SvgDocument.parse(fixture("shield-icon.svg"));
    const shield = doc.root.querySelector("polygon")!;
    const result = resolveProperty(shield, "fill", []);
    expect(result.inherited).toBe(false);
    expect(effectiveValue(result, "fill")).toBe("#FFC700");
  });

  it("lets CSS rules win over attributes and writes edits to the inline style", () => {
    const doc = SvgDocument.parse(
      `<svg xmlns="http://www.w3.org/2000/svg"><style>.a { fill: #00f } /* c */ .b{stroke:red}</style><rect class="a" fill="#f00"/></svg>`,
    );
    const rect = doc.root.querySelector("rect")!;
    const result = resolveProperty(rect, "fill", collectStyleRules(doc.root));
    expect(result.source).toMatchObject({ kind: "stylesheet", value: "#00f", selector: ".a" });
    expect(result.writeTarget).toBe("inline-style");
  });

  it("prefers inline styles over everything", () => {
    const doc = SvgDocument.parse(`<svg xmlns="http://www.w3.org/2000/svg"><rect style="fill: lime" fill="#f00"/></svg>`);
    const result = resolveProperty(doc.root.querySelector("rect")!, "fill", []);
    expect(result.source).toMatchObject({ kind: "inline-style", value: "lime" });
  });

  it("falls back to the SVG default", () => {
    const doc = SvgDocument.parse(`<svg xmlns="http://www.w3.org/2000/svg"><rect/></svg>`);
    const rect = doc.root.querySelector("rect")!;
    expect(effectiveValue(resolveProperty(rect, "fill", []), "fill")).toBe("black");
    expect(effectiveValue(resolveProperty(rect, "stroke", []), "stroke")).toBe("none");
  });

  it("does not inherit opacity", () => {
    const doc = SvgDocument.parse(`<svg xmlns="http://www.w3.org/2000/svg" opacity="0.5"><rect/></svg>`);
    expect(resolveProperty(doc.root.querySelector("rect")!, "opacity", []).source.kind).toBe("default");
  });
});

describe("parseStyleRules", () => {
  it("skips at-rules and strips !important", () => {
    const rules = parseStyleRules(`@import url(x.css); .cls-1{fill:#fff !important;stroke-width:2}`);
    expect(rules).toHaveLength(1);
    expect(rules[0].declarations.get("fill")).toBe("#fff");
    expect(rules[0].declarations.get("stroke-width")).toBe("2");
  });
});
