/** Grouping, ungrouping, rotating/flipping and aligning elements. */

import { CompositeCommand, DeleteElementCommand, InsertElementCommand, MoveElementCommand, SetAttributesCommand } from "./commands";
import type { Matrix } from "./flatten";
import type { Command } from "./history";
import { SVG_NAMESPACE } from "./svgDocument";
import { prependMatrix } from "./transform";

export class ArrangeError extends Error {}

/** Elements in document order (bottom first). */
function inOrder(elements: readonly Element[]): Element[] {
  return [...elements].sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
}

/** Puts elements that share a parent into a new group at the position of the topmost one. */
export function groupElements(elements: readonly Element[]): { group: Element; command: Command } {
  if (elements.length === 0) throw new ArrangeError("Nichts ausgewählt.");
  const parent = elements[0].parentElement;
  if (!parent || elements.some((element) => element.parentElement !== parent)) {
    throw new ArrangeError("Gruppieren geht nur mit Elementen derselben Ebene (gleiche übergeordnete Gruppe).");
  }
  const ordered = inOrder(elements);
  const group = document.createElementNS(SVG_NAMESPACE, "g");
  const topmost = ordered.at(-1)!;
  return {
    group,
    command: new CompositeCommand(
      [
        new InsertElementCommand(parent, group, topmost.nextSibling, "Gruppieren"),
        ...ordered.map((element) => new MoveElementCommand(element, group, null, "Gruppieren")),
      ],
      ordered.length === 1 ? "Gruppieren" : `${ordered.length} Elemente gruppiert`,
    ),
  };
}

/** Presentation attributes a group passes on to its children (inherited CSS properties). */
const INHERITED_ATTRIBUTES = [
  "fill", "fill-opacity", "fill-rule", "stroke", "stroke-width", "stroke-opacity", "stroke-linecap", "stroke-linejoin",
  "stroke-dasharray", "stroke-dashoffset", "stroke-miterlimit", "color", "font-family", "font-size", "font-weight",
  "font-style", "text-anchor", "visibility", "clip-rule",
];

/** Dissolves groups: children move to the group's place and keep their look (transform, inherited style, opacity). */
export function ungroupElements(groups: readonly Element[]): { children: Element[]; command: Command } {
  const targets = groups.filter((group) => group.localName === "g" && group.parentElement);
  if (targets.length === 0) throw new ArrangeError("Bitte eine Gruppe auswählen.");
  const commands: Command[] = [];
  const children: Element[] = [];
  for (const group of targets) {
    const transform = group.getAttribute("transform");
    const opacity = group.getAttribute("opacity");
    const elementChildren = Array.from(group.children);
    for (const child of elementChildren) {
      const changes = new Map<string, string | null>();
      if (transform) changes.set("transform", [transform, child.getAttribute("transform")].filter(Boolean).join(" "));
      for (const name of INHERITED_ATTRIBUTES) {
        const value = group.getAttribute(name);
        if (value !== null && !child.hasAttribute(name)) changes.set(name, value);
      }
      for (const name of ["class", "style"]) {
        if (group.hasAttribute(name) && !child.hasAttribute(name)) changes.set(name, group.getAttribute(name));
      }
      if (opacity !== null) {
        // Group opacity applies to the whole group; on single children it is only an approximation.
        const own = Number(child.getAttribute("opacity") ?? 1);
        changes.set("opacity", String(Math.round(own * Number(opacity) * 1000) / 1000));
      }
      if (changes.size > 0) commands.push(new SetAttributesCommand(child, changes, "Gruppierung aufheben"));
      commands.push(new MoveElementCommand(child, group.parentElement!, group, "Gruppierung aufheben"));
      children.push(child);
    }
    commands.push(new DeleteElementCommand(group));
  }
  return { children, command: new CompositeCommand(commands, "Gruppierung aufheben") };
}

/** Applies a transformation, given per element in its parent's coordinates, as one undoable step. */
export function transformElements(elements: readonly Element[], matrixFor: (element: Element) => Matrix | null, label: string): Command {
  const commands = elements.flatMap((element) => {
    const m = matrixFor(element);
    return m ? [new SetAttributesCommand(element, new Map([["transform", prependMatrix(element.getAttribute("transform"), m)]]), label)] : [];
  });
  return new CompositeCommand(commands, label);
}

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type Alignment = "left" | "center" | "right" | "top" | "middle" | "bottom";

/** How far each box must move so that all line up on the selection's edge or centre. */
export function alignOffsets(boxes: readonly Box[], alignment: Alignment): { dx: number; dy: number }[] {
  const left = Math.min(...boxes.map((b) => b.x));
  const right = Math.max(...boxes.map((b) => b.x + b.width));
  const top = Math.min(...boxes.map((b) => b.y));
  const bottom = Math.max(...boxes.map((b) => b.y + b.height));
  return boxes.map((b) => {
    switch (alignment) {
      case "left":
        return { dx: left - b.x, dy: 0 };
      case "center":
        return { dx: (left + right) / 2 - (b.x + b.width / 2), dy: 0 };
      case "right":
        return { dx: right - (b.x + b.width), dy: 0 };
      case "top":
        return { dx: 0, dy: top - b.y };
      case "middle":
        return { dx: 0, dy: (top + bottom) / 2 - (b.y + b.height / 2) };
      case "bottom":
        return { dx: 0, dy: bottom - (b.y + b.height) };
    }
  });
}

/** Offsets that give equal gaps between the boxes along an axis; the outermost ones stay. */
export function distributeOffsets(boxes: readonly Box[], horizontal: boolean): { dx: number; dy: number }[] {
  const start = (b: Box) => (horizontal ? b.x : b.y);
  const size = (b: Box) => (horizontal ? b.width : b.height);
  const order = boxes.map((box, index) => ({ box, index })).sort((a, b) => start(a.box) - start(b.box));
  const first = order[0].box;
  const last = order.at(-1)!.box;
  const total = order.reduce((sum, { box }) => sum + size(box), 0);
  const gap = (start(last) + size(last) - start(first) - total) / Math.max(1, order.length - 1);
  const offsets = boxes.map(() => ({ dx: 0, dy: 0 }));
  let position = start(first);
  for (const { box, index } of order) {
    const delta = position - start(box);
    offsets[index] = horizontal ? { dx: delta, dy: 0 } : { dx: 0, dy: delta };
    position += size(box) + gap;
  }
  return offsets;
}
