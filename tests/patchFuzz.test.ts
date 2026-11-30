import { describe, expect, it } from "vitest";
import { SVG_NAMESPACE, SvgDocument } from "../src/core/svgDocument";
import { fixture } from "./fixtures";

/** Deterministic pseudo-random numbers (mulberry32). */
function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Structure of a tree as plain data: tag, sorted attributes, text of text-only elements, children. */
function shape(element: Element): unknown {
  const attributes = Array.from(element.attributes)
    .filter((a) => !a.name.startsWith("data-sg-") && a.name !== "xmlns")
    .map((a) => `${a.name}=${a.value}`)
    .sort();
  const children = Array.from(element.children).map(shape);
  return { tag: element.localName, attributes, text: children.length === 0 ? (element.textContent ?? "").trim() : null, children };
}

const CONTAINERS = ["svg", "g"];

describe("saving after random edits", () => {
  const cases = ["shield-icon.svg", "youtube-badge.svg", "youtube-logotype.svg"].flatMap((name) =>
    Array.from({ length: 10 }, (_, i) => [name, i + 1] as const),
  );

  it.each(cases)("%s (seed %i) reloads to exactly the edited tree", (name, seed) => {
    const next = random(seed);
    const pick = <T,>(items: T[]): T => items[Math.floor(next() * items.length)];
    const doc = SvgDocument.parse(fixture(name));

    for (let step = 0; step < 40; step++) {
      const all = [doc.root, ...Array.from(doc.root.querySelectorAll("*"))];
      const nonRoot = all.slice(1);
      const containers = all.filter((e) => CONTAINERS.includes(e.localName));
      const op = Math.floor(next() * 5);

      if (op === 0 && nonRoot.length > 2) {
        pick(nonRoot).remove();
      } else if (op === 1 && nonRoot.length > 0) {
        const element = pick(nonRoot);
        const target = pick(containers.filter((c) => c !== element && !element.contains(c)));
        if (target) target.insertBefore(element, pick([...Array.from(target.children), null]));
      } else if (op === 2) {
        const created = document.createElementNS(SVG_NAMESPACE, pick(["rect", "circle", "g"]));
        created.setAttribute("data-step", String(step));
        const target = pick(containers);
        target.insertBefore(created, pick([...Array.from(target.children), null]));
      } else if (op === 3) {
        pick(all).setAttribute(pick(["fill", "stroke", "opacity"]), pick(["#123456", "none", "0.5"]));
      } else if (nonRoot.length > 0) {
        pick(nonRoot).removeAttribute(pick(["fill", "d", "points"]));
      }

      if (step % 5 === 4) {
        const saved = doc.serialize();
        expect(doc.lastSaveMode).toBe("patch");
        expect(shape(SvgDocument.parse(saved).root)).toEqual(shape(doc.root));
      }
    }
    expect(doc.preservesFormatting).toBe(true);
  });
});
