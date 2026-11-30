import { fixture } from "./fixtures";
import { describe, expect, it } from "vitest";
import { DeleteElementCommand, InsertElementCommand, SetPropertyCommand, SetTextCommand } from "../src/core/commands";
import { History } from "../src/core/history";
import { blankSvgSource, SVG_NAMESPACE, SvgDocument, SvgParseError } from "../src/core/svgDocument";

const FIXTURES = ["youtube-logotype.svg", "youtube-badge.svg", "shield-icon.svg"];

/** Lines that differ between two texts with the same line count. */
function changedLines(a: string, b: string): string[] {
  const left = a.split("\n");
  const right = b.split("\n");
  return right.filter((line, i) => line !== left[i]);
}

describe("SvgDocument", () => {
  it.each(FIXTURES)("saves %s unchanged byte for byte", (name) => {
    const source = fixture(name);
    const doc = SvgDocument.parse(source);
    expect(doc.preservesFormatting).toBe(true);
    expect(doc.serialize()).toBe(source);
  });

  it("changes only the edited attribute", () => {
    const source = fixture("shield-icon.svg");
    const doc = SvgDocument.parse(source);
    const shield = doc.root.querySelectorAll("polygon")[0];
    new SetPropertyCommand(shield, "fill", "#FF0000", "attribute").apply();
    const saved = doc.serialize();
    expect(changedLines(source, saved)).toEqual([`  <polygon points="256,64 416,96 416,256 256,448 96,256 96,96" fill="#FF0000" />`]);
  });

  it("adds an attribute to an element that inherited its colour", () => {
    const source = fixture("youtube-logotype.svg");
    const doc = SvgDocument.parse(source);
    const polygon = doc.root.querySelector("polygon")!;
    new SetPropertyCommand(polygon, "fill", "#ff0000", "attribute").apply();
    const saved = doc.serialize();
    expect(saved).toContain(`49.047 25.676,49.047 " fill="#ff0000"/>`);
    expect(saved.length - source.length).toBe(` fill="#ff0000"`.length);
  });

  it("removes a deleted element including its own line", () => {
    const source = fixture("shield-icon.svg");
    const doc = SvgDocument.parse(source);
    new DeleteElementCommand(doc.root.querySelectorAll("polygon")[1]).apply();
    const saved = doc.serialize();
    expect(saved).not.toContain("160,160");
    expect(saved).toBe(source.replace(/  <polygon points="160,160[^\n]*\n/, ""));
  });

  it("removes a deleted group with all descendants", () => {
    const source = fixture("youtube-badge.svg");
    const doc = SvgDocument.parse(source);
    const innerGroup = doc.root.querySelector("g > g")!;
    new DeleteElementCommand(innerGroup).apply();
    const saved = doc.serialize();
    expect(saved).not.toContain("<path");
    expect(SvgDocument.parse(saved).root.querySelectorAll("*")).toHaveLength(1);
  });

  it("restores the original text after undo", () => {
    const source = fixture("youtube-badge.svg");
    const doc = SvgDocument.parse(source);
    const history = new History();
    const path = doc.root.querySelector("path")!;
    history.execute(new SetPropertyCommand(path, "stroke-width", "4", "inline-style"));
    history.execute(new DeleteElementCommand(doc.root.querySelectorAll("path")[2]));
    expect(history.isDirty).toBe(true);
    history.undo();
    history.undo();
    expect(history.isDirty).toBe(false);
    expect(doc.serialize()).toBe(source);
  });

  it("ignores editor-only attributes when saving", () => {
    const source = fixture("shield-icon.svg");
    const doc = SvgDocument.parse(source);
    doc.root.querySelector("rect")!.setAttribute("data-sg-hidden", "");
    expect(doc.serialize()).toBe(source);
  });

  it("rejects invalid files with a German message", () => {
    expect(() => SvgDocument.parse("<svg><g></svg>")).toThrow(SvgParseError);
    expect(() => SvgDocument.parse("<html/>")).toThrow(/kein <svg>/);
  });

  it("inserts a new element after its previous sibling with the same indentation", () => {
    const source = fixture("shield-icon.svg");
    const doc = SvgDocument.parse(source);
    const circle = document.createElementNS(SVG_NAMESPACE, "circle");
    circle.setAttribute("cx", "256");
    circle.setAttribute("r", "10");
    circle.setAttribute("data-sg-hidden", "");
    new InsertElementCommand(doc.root, circle, null, "Kreis").apply();
    const saved = doc.serialize();
    expect(saved).toBe(source.replace(`fill="#0F294A" />\n</svg>`, `fill="#0F294A" />\n  <circle cx="256" r="10"/>\n</svg>`));
  });

  it("inserts into an empty new document", () => {
    const doc = SvgDocument.parse(blankSvgSource(64, 32));
    const rect = document.createElementNS(SVG_NAMESPACE, "rect");
    rect.setAttribute("width", "10");
    new InsertElementCommand(doc.root, rect, null, "Rechteck").apply();
    expect(doc.serialize()).toBe(`<svg xmlns="${SVG_NAMESPACE}" width="64" height="32" viewBox="0 0 64 32">\n  <rect width="10"/>\n</svg>\n`);
  });

  it("inserts before the first original sibling", () => {
    const source = fixture("shield-icon.svg");
    const doc = SvgDocument.parse(source);
    const line = document.createElementNS(SVG_NAMESPACE, "line");
    new InsertElementCommand(doc.root, line, doc.root.querySelector("rect"), "Linie").apply();
    expect(doc.serialize()).toBe(source.replace(`  <rect x="0"`, `  <line/>\n  <rect x="0"`));
  });

  it("serializes a duplicated element including its children", () => {
    const source = fixture("youtube-badge.svg");
    const doc = SvgDocument.parse(source);
    const group = doc.root.querySelector("g > g")!;
    const copy = group.cloneNode(true) as Element;
    new InsertElementCommand(group.parentElement!, copy, group.nextSibling, "Duplizieren").apply();
    const saved = doc.serialize();
    const reparsed = SvgDocument.parse(saved);
    expect(reparsed.root.querySelectorAll("path")).toHaveLength(12);
    const innerGroupEnd = source.lastIndexOf("</g>", source.lastIndexOf("</g>") - 1) + "</g>".length;
    expect(saved.startsWith(source.slice(0, innerGroupEnd))).toBe(true);
    expect(saved.endsWith(source.slice(innerGroupEnd))).toBe(true);
  });

  it("patches changed text content", () => {
    const source = `<svg xmlns="${SVG_NAMESPACE}">\n  <text x="1">Hallo &amp; Tschüss</text>\n</svg>`;
    const doc = SvgDocument.parse(source);
    new SetTextCommand(doc.root.querySelector("text")!, "A < B").apply();
    expect(doc.serialize()).toBe(`<svg xmlns="${SVG_NAMESPACE}">\n  <text x="1">A &lt; B</text>\n</svg>`);
  });

  it("falls back to full serialization when an element was moved", () => {
    const source = fixture("shield-icon.svg");
    const doc = SvgDocument.parse(source);
    const [first, second] = Array.from(doc.root.querySelectorAll("polygon"));
    doc.root.insertBefore(second, first);
    const saved = doc.serialize();
    expect(saved.indexOf("160,160")).toBeLessThan(saved.indexOf("256,64"));
    expect(SvgDocument.parse(saved).root.querySelectorAll("polygon")).toHaveLength(2);
  });

  it("keeps the order of several new elements at the same spot", () => {
    const doc = SvgDocument.parse(blankSvgSource(10, 10));
    for (const tag of ["rect", "circle", "line"]) {
      new InsertElementCommand(doc.root, document.createElementNS(SVG_NAMESPACE, tag), null, tag).apply();
    }
    const shield = SvgDocument.parse(fixture("shield-icon.svg"));
    for (const tag of ["rect", "circle"]) {
      new InsertElementCommand(shield.root, document.createElementNS(SVG_NAMESPACE, tag), null, tag).apply();
    }
    expect(doc.serialize()).toMatch(/<rect\/>\n  <circle\/>\n  <line\/>/);
    expect(shield.serialize()).toMatch(/\/>\n  <rect\/>\n  <circle\/>\n<\/svg>/);
  });

  it("saves a viewBox-only single-quoted SVG unchanged byte for byte", () => {
    const source = `<svg viewBox='0 0 108 95' xmlns='http://www.w3.org/2000/svg'>\n<g transform='scale(0.1)'>\n<path d='M0,0h100v100z' fill='#fff000'/>\n</g>\n</svg>`;
    const doc = SvgDocument.parse(source);
    expect(doc.preservesFormatting).toBe(true);
    expect(doc.serialize()).toBe(source);
  });
});
