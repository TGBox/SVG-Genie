/**
 * Copy and paste as SVG text. Copied elements carry their full transform relative
 * to the document root, plus the gradients, patterns etc. they reference, so they
 * look the same when pasted into another file or another program.
 */

import type { Matrix } from "./flatten";
import { stripEditorAttributes, SVG_NAMESPACE } from "./svgDocument";
import { invert, multiply, prependMatrix } from "./transform";

const REFERENCE = /url\(\s*['"]?#([^'")\s]+)['"]?\s*\)/g;

/** ids referenced by url(#…) or href="#…" anywhere inside `element`. */
function referencedIds(element: Element): Set<string> {
  const ids = new Set<string>();
  for (const node of [element, ...Array.from(element.querySelectorAll("*"))]) {
    for (const attribute of Array.from(node.attributes)) {
      for (const match of attribute.value.matchAll(REFERENCE)) ids.add(match[1]);
      if ((attribute.name === "href" || attribute.name === "xlink:href") && attribute.value.startsWith("#")) ids.add(attribute.value.slice(1));
    }
  }
  return ids;
}

/** The elements behind the ids (and what they reference in turn, e.g. a gradient using another one). */
function collectDefinitions(elements: readonly Element[], root: Element): Element[] {
  const found = new Map<string, Element>();
  const queue = elements.flatMap((element) => [...referencedIds(element)]);
  while (queue.length > 0) {
    const id = queue.pop()!;
    if (found.has(id)) continue;
    const target = root.querySelector(`[id="${CSS.escape(id)}"]`);
    if (!target || elements.some((element) => element === target || element.contains(target))) continue;
    found.set(id, target);
    queue.push(...referencedIds(target));
  }
  return [...found.values()];
}

/**
 * SVG text for the clipboard. `toRoot` gives the matrix from an element's parent to the root,
 * so the copy keeps its position and size outside its group.
 */
export function copyAsSvg(elements: readonly Element[], root: Element, toRoot: (parent: Element) => Matrix | null): string {
  const copies = elements.map((element) => {
    const copy = element.cloneNode(true) as Element;
    stripEditorAttributes(copy);
    const m = element.parentElement ? toRoot(element.parentElement) : null;
    const transform = m ? prependMatrix(copy.getAttribute("transform"), m) : copy.getAttribute("transform");
    if (transform) copy.setAttribute("transform", transform);
    else copy.removeAttribute("transform");
    return copy;
  });
  const definitions = collectDefinitions(elements, root).map((element) => element.cloneNode(true) as Element);
  const serializer = new XMLSerializer();
  const markup = (element: Element) => serializer.serializeToString(element).replace(` xmlns="${SVG_NAMESPACE}"`, "");
  const viewBox = root.getAttribute("viewBox");
  const lines = [
    `<svg xmlns="${SVG_NAMESPACE}"${viewBox ? ` viewBox="${viewBox}"` : ""}>`,
    ...(definitions.length > 0 ? [`  <defs>${definitions.map(markup).join("")}</defs>`] : []),
    ...copies.map((copy) => "  " + markup(copy)),
    "</svg>",
  ];
  return lines.join("\n") + "\n";
}

export interface PastedContent {
  elements: Element[];
  definitions: Element[];
}

/** Reads SVG text from the clipboard (a whole SVG file or loose elements); null if it is not SVG. */
export function parseClipboard(text: string, ownerDocument: Document = document): PastedContent | null {
  const trimmed = text.trim();
  if (!trimmed.startsWith("<")) return null;
  const source = /<svg[\s>]/.test(trimmed) ? trimmed.replace(/^<\?xml[^>]*>/, "") : `<svg xmlns="${SVG_NAMESPACE}">${trimmed}</svg>`;
  const parsed = new DOMParser().parseFromString(source, "image/svg+xml");
  if (parsed.getElementsByTagName("parsererror").length > 0 || parsed.documentElement.localName !== "svg") return null;
  const definitions: Element[] = [];
  const elements: Element[] = [];
  for (const child of Array.from(parsed.documentElement.children)) {
    const imported = ownerDocument.importNode(child, true);
    if (child.localName === "defs") definitions.push(...Array.from(imported.children));
    else if (!["metadata", "title", "desc", "style", "script"].includes(child.localName)) elements.push(imported);
  }
  return elements.length > 0 ? { elements, definitions } : null;
}

/**
 * Prepares pasted elements for `container`: converts root coordinates into the container's,
 * adds an optional offset, and drops ids that already exist in the document.
 */
export function placePasted(content: PastedContent, root: Element, containerToRoot: Matrix | null, offset: number): PastedContent {
  const toContainer = containerToRoot ? invert(containerToRoot) : null;
  const shift: Matrix = { a: 1, b: 0, c: 0, d: 1, e: offset, f: offset };
  const m = toContainer ? multiply(toContainer, shift) : shift;
  for (const element of content.elements) {
    const transform = prependMatrix(element.getAttribute("transform"), m);
    if (transform) element.setAttribute("transform", transform);
    for (const withId of [element, ...Array.from(element.querySelectorAll("[id]"))]) {
      const id = withId.getAttribute("id");
      if (id && root.querySelector(`[id="${CSS.escape(id)}"]`)) withId.removeAttribute("id");
    }
  }
  // Definitions are only needed if the document doesn't have them already.
  const definitions = content.definitions.filter((definition) => {
    const id = definition.getAttribute("id");
    return !id || !root.querySelector(`[id="${CSS.escape(id)}"]`);
  });
  return { elements: content.elements, definitions };
}
