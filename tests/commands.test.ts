import { describe, expect, it } from "vitest";
import { canMoveInto, MoveElementCommand } from "../src/core/commands";
import { SvgDocument } from "../src/core/svgDocument";

const svg = (body: string) => SvgDocument.parse(`<svg xmlns="http://www.w3.org/2000/svg">${body}</svg>`);
const order = (doc: SvgDocument) => Array.from(doc.root.querySelectorAll("*")).map((e) => e.id).join(",");

describe("MoveElementCommand", () => {
  it("moves and restores including the original neighbours", () => {
    const doc = svg(`<rect id="a"/><rect id="b"/><g id="g"><rect id="c"/></g>`);
    const a = doc.root.querySelector("#a")!;
    const g = doc.root.querySelector("#g")!;
    const command = new MoveElementCommand(a, g, null);
    command.apply();
    expect(order(doc)).toBe("b,g,c,a");
    command.revert();
    expect(order(doc)).toBe("a,b,g,c");
    expect(doc.serialize()).toBe(doc.source);
  });

  it("refuses to move a group into itself", () => {
    const doc = svg(`<g id="g"><g id="inner"/></g>`);
    const g = doc.root.querySelector("#g")!;
    expect(canMoveInto(g, doc.root.querySelector("#inner")!)).toBe(false);
    expect(canMoveInto(g, g)).toBe(false);
    expect(canMoveInto(doc.root.querySelector("#inner")!, doc.root)).toBe(true);
  });
});
