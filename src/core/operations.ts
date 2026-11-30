/**
 * Geometry operations on document elements: boolean operations, joining strokes
 * and filling enclosed areas. Each returns the new path and one undoable command.
 */

import { CompositeCommand, DeleteElementCommand, InsertElementCommand } from "./commands";
import type { Command } from "./history";
import { booleanOperation, enclosedArea, isEmpty, polygonBounds, polygonsToPathData, union, type BooleanOperation, type Polygons } from "./geometry";
import { toHexColor } from "./color";
import { GEOMETRY_ATTRIBUTES } from "./pathBuild";
import { elementOutline, isRendered, type OutlineOptions } from "./outline";
import { SVG_NAMESPACE } from "./svgDocument";
import type { Point } from "./shapes";

export interface OperationResult {
  path: Element;
  command: Command;
}

export class OperationError extends Error {}

/** Elements in drawing order: earlier in the document = further down. */
export function inDocumentOrder(elements: readonly Element[]): Element[] {
  return [...elements].sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
}

/** Attributes that describe geometry or identity and must not be copied to a result path. */
const NOT_COPIED = new Set(["id", "d", "transform", "points", ...Object.values(GEOMETRY_ATTRIBUTES).flat()]);

function newPath(d: string, styleSource: Element | null, overrides: Record<string, string | null> = {}): Element {
  const path = document.createElementNS(SVG_NAMESPACE, "path");
  if (styleSource) {
    for (const attribute of Array.from(styleSource.attributes)) {
      if (!NOT_COPIED.has(attribute.name) && !attribute.name.startsWith("data-sg-")) path.setAttribute(attribute.name, attribute.value);
    }
  }
  for (const [name, value] of Object.entries(overrides)) {
    if (value === null) path.removeAttribute(name);
    else path.setAttribute(name, value);
  }
  path.setAttribute("d", d);
  return path;
}

/** Replaces `sources` by `path`, placed where the bottom-most source was. */
function replaceWith(sources: readonly Element[], path: Element, label: string): Command {
  const bottom = sources[0];
  return new CompositeCommand(
    [new InsertElementCommand(bottom.parentElement!, path, bottom, label), ...sources.map((source) => new DeleteElementCommand(source))],
    label,
  );
}

const LABELS: Record<BooleanOperation, string> = {
  union: "Vereinigen",
  difference: "Differenz",
  intersection: "Schnittmenge",
  exclusion: "Ausschluss",
};

/**
 * Combines at least two shapes. The result takes the style of the bottom-most shape;
 * shapes without fill contribute their stroke area.
 */
export function combineShapes(operation: BooleanOperation, elements: readonly Element[], options: OutlineOptions = {}): OperationResult {
  const sources = inDocumentOrder(elements);
  if (sources.length < 2) throw new OperationError("Bitte mindestens zwei Formen auswählen (Umschalt+Klick).");
  const target = sources[0].parentElement!;
  const areas: Polygons[] = sources.map((element) => {
    const outline = elementOutline(element, target, options);
    if (!outline) throw new OperationError(`„${element.localName}“ ist keine Form (nur Pfade und Grundformen).`);
    return outline.fill.length > 0 ? outline.fill : outline.stroke;
  });
  const result = booleanOperation(operation, areas);
  if (isEmpty(result)) throw new OperationError("Das Ergebnis ist leer – die Formen überlappen sich nicht passend.");
  const label = LABELS[operation];
  const path = newPath(polygonsToPathData(result), sources[0], { "fill-rule": null });
  return { path, command: replaceWith(sources, path, label) };
}

/**
 * Turns strokes into filled shapes and merges everything that touches into one path,
 * coloured like the first stroke. Works on a single element too (stroke to path).
 */
export function joinStrokes(elements: readonly Element[], options: OutlineOptions = {}): OperationResult {
  const sources = inDocumentOrder(elements);
  if (sources.length === 0) throw new OperationError("Bitte mindestens einen Strich auswählen.");
  const target = sources[0].parentElement!;
  const outlines = sources.map((element) => {
    const outline = elementOutline(element, target, options);
    if (!outline) throw new OperationError(`„${element.localName}“ ist keine Form (nur Pfade und Grundformen).`);
    return outline;
  });
  const stroked = outlines.find((outline) => outline.stroke.length > 0);
  if (!stroked) throw new OperationError("Die Auswahl hat keine Striche.");
  const merged = union(outlines.flatMap((outline) => [outline.fill, outline.stroke]));
  const path = newPath(polygonsToPathData(merged), sources[0], {
    // Computed colours come as rgb(); write the usual #rrggbb instead.
    fill: stroked.style.stroke.startsWith("rgb") ? (toHexColor(stroked.style.stroke) ?? stroked.style.stroke) : stroked.style.stroke,
    "fill-rule": null,
    stroke: null,
    "stroke-width": null,
    "stroke-linecap": null,
    "stroke-linejoin": null,
    "stroke-dasharray": null,
  });
  // Inline styles may still set the stroke; clear it so the result is a pure fill.
  const style = (path as SVGElement).style;
  for (const property of ["stroke", "stroke-width", "fill"]) style?.removeProperty(property);
  if (path.getAttribute("style") === "") path.removeAttribute("style");
  return { path, command: replaceWith(sources, path, "Striche verbinden") };
}

/**
 * Fills the area around `point` (in `root` coordinates) that is enclosed by the
 * drawing's fills and strokes. The new shape goes just below the shapes around it.
 */
export function fillEnclosedArea(root: Element, point: Point, fill: string, options: OutlineOptions = {}): OperationResult {
  const shapes = Array.from(root.querySelectorAll("path, rect, circle, ellipse, line, polyline, polygon")).filter(isRendered);
  const parts = shapes
    .map((element) => ({ element, outline: elementOutline(element, root, options) }))
    .filter((part) => part.outline !== null)
    .map((part) => ({ element: part.element, area: union([part.outline!.fill, part.outline!.stroke]) }))
    .filter((part) => part.area.length > 0);
  const area = enclosedArea(union(parts.map((part) => part.area)), point);
  if (!area) throw new OperationError("Hier ist kein geschlossener Bereich. Klicke in eine Fläche, die ringsum begrenzt ist.");

  // Insert below the lowest shape that touches the area, as a direct child of the root.
  const box = polygonBounds(area);
  const touches = (polygons: Polygons) => {
    const b = polygonBounds(polygons);
    return b.x <= box.x + box.width && b.x + b.width >= box.x && b.y <= box.y + box.height && b.y + b.height >= box.y;
  };
  const lowest = parts.find((part) => touches(part.area))?.element ?? null;
  let before: Element | null = lowest;
  while (before && before.parentElement !== root) before = before.parentElement;

  const path = newPath(polygonsToPathData(area), null, { fill });
  return { path, command: new InsertElementCommand(root, path, before, "Bereich füllen") };
}
