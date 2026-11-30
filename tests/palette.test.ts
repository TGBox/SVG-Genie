import { describe, expect, it } from "vitest";
import { collectPalette, elementsUsing, ReplaceColorCommand } from "../src/core/palette";
import { SvgDocument } from "../src/core/svgDocument";
import { fixture } from "./fixtures";

const svg = (body: string, rootAttributes = "") =>
  SvgDocument.parse(`<svg xmlns="http://www.w3.org/2000/svg"${rootAttributes}>\n${body}\n</svg>\n`);

describe("collectPalette", () => {
  it("finds colours in attributes, inline styles, CSS rules and gradient stops", () => {
    const doc = svg(
      `<style>.a { fill: #F00 } .b{stroke:blue}</style>\n<rect class="a" stroke="#0000ff"/>\n<circle style="fill: red; stroke-width: 2"/>\n<linearGradient><stop stop-color="#00f"/></linearGradient>`,
    );
    const palette = collectPalette(doc.root);
    expect(palette.map((e) => [e.color, e.usages.map((u) => u.kind)])).toEqual([
      ["#0000ff", ["stylesheet", "attribute", "attribute"]],
      ["#ff0000", ["stylesheet", "inline-style"]],
    ]);
  });

  it("counts shapes without any fill as default black", () => {
    const doc = svg(`<path d="M0 0"/>\n<g fill="red"><rect/></g>`);
    const palette = collectPalette(doc.root);
    expect(palette.find((e) => e.color === "#000000")?.usages).toEqual([{ kind: "default-fill", element: doc.root.querySelector("path") }]);
  });

  it("reads the real-world fixtures", () => {
    const doc = SvgDocument.parse(fixture("shield-icon.svg"));
    expect(collectPalette(doc.root).map((e) => [e.color, e.usages.length])).toEqual([
      ["#0f294a", 2],
      ["#ffc700", 1],
    ]);
  });
});

describe("elementsUsing", () => {
  it("returns the shapes that inherit a colour from a group or the root", () => {
    const doc = SvgDocument.parse(fixture("youtube-logotype.svg"));
    const green = collectPalette(doc.root).find((e) => e.color === "#678901")!;
    const elements = elementsUsing(green, doc.root);
    expect(elements.map((e) => e.localName).sort()).toEqual(["path", "path", "path", "path", "path", "polygon"]);
  });
});

describe("ReplaceColorCommand", () => {
  it("replaces a colour everywhere and saves only those spots", () => {
    const source = `<svg xmlns="http://www.w3.org/2000/svg">\n<style>.a { fill: #F00 !important; stroke: #f00 } .b { fill: blue }</style>\n<rect class="a" fill="red"/>\n<circle style="fill:#ff0000;stroke:#ff0000 ; opacity: 1"/>\n<path d="M0 0" fill="#00f"/>\n</svg>\n`;
    const doc = SvgDocument.parse(source);
    const red = collectPalette(doc.root).find((e) => e.color === "#ff0000")!;
    const command = new ReplaceColorCommand(red, "#123456");
    command.apply();
    expect(doc.serialize()).toBe(
      `<svg xmlns="http://www.w3.org/2000/svg">\n<style>.a { fill: #123456 !important; stroke: #123456 } .b { fill: blue }</style>\n<rect class="a" fill="#123456"/>\n<circle style="fill:#123456;stroke:#123456 ; opacity: 1"/>\n<path d="M0 0" fill="#00f"/>\n</svg>\n`,
    );
    command.revert();
    expect(doc.serialize()).toBe(source);
    command.apply();
    expect(doc.serialize()).toContain(`fill="#123456"`);
  });

  it("gives default-black shapes an explicit fill", () => {
    const doc = svg(`<path d="M0 0"/>`);
    const black = collectPalette(doc.root)[0];
    new ReplaceColorCommand(black, "#ffffff").apply();
    expect(doc.serialize()).toContain(`<path d="M0 0" fill="#ffffff"/>`);
  });
});
