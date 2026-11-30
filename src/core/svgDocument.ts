/**
 * An opened SVG file: the original source text plus a live DOM tree that the
 * editor mutates. Saving compares the live tree against the original and
 * turns the differences into minimal text patches on the source.
 */

import { escapeAttributeValue, patchStartTag } from "./attrPatch";
import { scanElements, SourceMapError, type ElementSpan } from "./sourceMap";

/** Attributes with this prefix are editor-only view state and never saved. */
export const EDITOR_ATTRIBUTE_PREFIX = "data-sg-";

export const SVG_NAMESPACE = "http://www.w3.org/2000/svg";

export class SvgParseError extends Error {}

interface OriginalElement {
  attributes: Map<string, string>;
  parentIndex: number;
  /** Text content if the element contained only text (no child elements), else null. */
  text: string | null;
}

interface Edit {
  from: number;
  to: number;
  text: string;
}

function readAttributes(element: Element): Map<string, string> {
  const attributes = new Map<string, string>();
  for (const attribute of Array.from(element.attributes)) {
    if (!attribute.name.startsWith(EDITOR_ATTRIBUTE_PREFIX)) {
      attributes.set(attribute.name, attribute.value);
    }
  }
  return attributes;
}

function elementsInOrder(root: Element): Element[] {
  return [root, ...Array.from(root.querySelectorAll("*"))];
}

function textOnlyContent(element: Element): string | null {
  return element.children.length === 0 ? (element.textContent ?? "") : null;
}

function diffAttributes(before: Map<string, string>, after: Map<string, string>): Map<string, string | null> {
  const changes = new Map<string, string | null>();
  for (const [name, value] of after) {
    if (before.get(name) !== value) changes.set(name, value);
  }
  for (const name of before.keys()) {
    if (!after.has(name)) changes.set(name, null);
  }
  return changes;
}

function escapeText(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function lineStartOf(source: string, offset: number): number {
  return source.lastIndexOf("\n", offset - 1) + 1;
}

/** Leading whitespace of the line that contains `offset`. */
function indentationAt(source: string, offset: number): string {
  return /^[ \t]*/.exec(source.slice(lineStartOf(source, offset)))![0];
}

/** True if only spaces or tabs precede `offset` on its line. */
function startsLine(source: string, offset: number): boolean {
  return /^[ \t]*$/.test(source.slice(lineStartOf(source, offset), offset));
}

/** One indentation step as used in the file (falls back to two spaces). */
function indentStep(source: string): string {
  const match = /\n([ \t]+)</.exec(source);
  if (!match) return "  ";
  return match[1].startsWith("\t") ? "\t" : match[1].length >= 4 && match[1].length % 4 === 0 ? "    " : "  ";
}

/** Widens a removal range to the full line when the element stood on a line of its own. */
function widenToLine(source: string, from: number, to: number): [number, number] {
  let lineStart = from;
  while (lineStart > 0 && (source[lineStart - 1] === " " || source[lineStart - 1] === "\t")) lineStart--;
  let lineEnd = to;
  while (lineEnd < source.length && (source[lineEnd] === " " || source[lineEnd] === "\t")) lineEnd++;
  const ownLine =
    (lineStart === 0 || source[lineStart - 1] === "\n") &&
    (lineEnd === source.length || source[lineEnd] === "\r" || source[lineEnd] === "\n");
  if (!ownLine) return [from, to];
  if (source[lineEnd] === "\r") lineEnd++;
  if (source[lineEnd] === "\n") lineEnd++;
  return [lineStart, lineEnd];
}

class PatchImpossible extends Error {}

/**
 * Applies non-overlapping edits that lie within [from, to) of `source` and returns that range.
 * Back to front; for equal starts, replacements before insertions so offsets stay valid.
 */
function applyEdits(source: string, edits: readonly Edit[], from: number, to: number): string {
  let result = source.slice(from, to);
  for (const edit of [...edits].sort((a, b) => b.from - a.from || b.to - a.to)) {
    result = result.slice(0, edit.from - from) + edit.text + result.slice(edit.to - from);
  }
  return result;
}

/** Positions (into `values`) of one longest strictly increasing subsequence. */
export function longestIncreasingRun(values: readonly number[]): Set<number> {
  const tails: number[] = []; // tails[k] = position of the smallest tail of a run of length k+1
  const previous: number[] = new Array(values.length).fill(-1);
  values.forEach((value, i) => {
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (values[tails[mid]] < value) lo = mid + 1;
      else hi = mid;
    }
    if (lo > 0) previous[i] = tails[lo - 1];
    tails[lo] = i;
  });
  const run = new Set<number>();
  for (let i = tails.at(-1) ?? -1; i >= 0; i = previous[i]) run.add(i);
  return run;
}

/** Removes editor-only attributes from an element and its descendants. */
export function stripEditorAttributes(root: Element): void {
  for (const element of elementsInOrder(root)) {
    for (const attribute of Array.from(element.attributes)) {
      if (attribute.name.startsWith(EDITOR_ATTRIBUTE_PREFIX)) element.removeAttribute(attribute.name);
    }
  }
}

/** The start tag of a new element, e.g. `<g transform="…">`. */
function openTagOf(element: Element): string {
  const attributes = Array.from(element.attributes)
    .filter((attribute) => !attribute.name.startsWith(EDITOR_ATTRIBUTE_PREFIX) && !(attribute.name === "xmlns" && attribute.value === SVG_NAMESPACE))
    .map((attribute) => ` ${attribute.name}="${escapeAttributeValue(attribute.value, '"')}"`)
    .join("");
  return `<${element.tagName}${attributes}>`;
}

/** Serializes a new element as markup without the redundant SVG namespace declaration. */
function serializeElement(element: Element): string {
  const clone = element.cloneNode(true) as Element;
  stripEditorAttributes(clone);
  return new XMLSerializer().serializeToString(clone).replace(` xmlns="${SVG_NAMESPACE}"`, "");
}

/** Creates the source of a new, empty drawing. */
export function blankSvgSource(width: number, height: number): string {
  return `<svg xmlns="${SVG_NAMESPACE}" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">\n</svg>\n`;
}

export class SvgDocument {
  readonly root: Element;
  private readonly originals: OriginalElement[];
  private readonly indexOf = new WeakMap<Element, number>();
  private readonly liveByIndex: Element[];
  /** Indices of each original element's original child elements. */
  private readonly originalChildren: number[][];

  private constructor(
    readonly source: string,
    private readonly spans: ElementSpan[] | null,
    parsedRoot: Element,
    ownerDocument: Document,
  ) {
    const parsedElements = elementsInOrder(parsedRoot);
    const parsedIndex = new Map(parsedElements.map((element, index) => [element, index]));
    this.originals = parsedElements.map((element) => ({
      attributes: readAttributes(element),
      parentIndex: element.parentElement ? (parsedIndex.get(element.parentElement) ?? -1) : -1,
      text: textOnlyContent(element),
    }));

    this.originalChildren = this.originals.map(() => []);
    this.originals.forEach((original, index) => original.parentIndex >= 0 && this.originalChildren[original.parentIndex].push(index));

    this.root = ownerDocument.importNode(parsedRoot, true);
    this.liveByIndex = elementsInOrder(this.root);
    this.liveByIndex.forEach((element, index) => this.indexOf.set(element, index));
  }

  /**
   * Parses `source` and creates the live tree inside `ownerDocument` so it can be rendered there.
   * Throws {@link SvgParseError} with a user-facing message if the file is not valid SVG.
   */
  static parse(source: string, ownerDocument: Document = document): SvgDocument {
    const parsed = new DOMParser().parseFromString(source, "image/svg+xml");
    const error = parsed.getElementsByTagName("parsererror")[0];
    if (error) throw new SvgParseError(`Die Datei ist kein gültiges SVG: ${error.textContent?.trim() ?? ""}`);
    const root = parsed.documentElement;
    if (root.localName !== "svg") throw new SvgParseError("Die Datei enthält kein <svg>-Element.");

    let spans: ElementSpan[] | null;
    try {
      spans = scanElements(source);
    } catch (e) {
      if (!(e instanceof SourceMapError)) throw e;
      spans = null;
    }
    // Patching needs a 1:1 mapping between source tags and DOM elements.
    if (spans && spans.length !== elementsInOrder(root).length) spans = null;

    return new SvgDocument(source, spans, root, ownerDocument);
  }

  /** True if saving can patch the source; otherwise the file is fully re-serialized. */
  get preservesFormatting(): boolean {
    return this.spans !== null;
  }

  /** Whether the element existed in the file as loaded. */
  isOriginal(element: Element): boolean {
    return this.indexOf.has(element);
  }

  /** How the last {@link serialize} call produced its text (for diagnostics and tests). */
  lastSaveMode: "patch" | "full" | null = null;

  serialize(): string {
    // Temporary drawing previews (e.g. an unfinished pen path) are not part of the file.
    const previews = Array.from(this.root.querySelectorAll(`[${EDITOR_ATTRIBUTE_PREFIX}preview]`)).map((element) => ({
      element,
      parent: element.parentNode!,
      next: element.nextSibling,
    }));
    previews.forEach(({ element }) => element.remove());
    try {
      const patched = this.spans ? this.tryPatch(this.spans) : null;
      this.lastSaveMode = patched === null ? "full" : "patch";
      return patched ?? this.serializeFully();
    } finally {
      previews.forEach(({ element, parent, next }) => parent.insertBefore(element, next));
    }
  }

  /**
   * Original elements that no longer stand where they were: their parent changed, or they
   * were reordered among their siblings. For reordering, the longest run of siblings that
   * kept their relative order stays put, so swapping two elements moves just one of them.
   */
  private findMoved(): Set<Element> {
    const moved = new Set<Element>();
    const parents = new Set<Element>();
    for (const element of elementsInOrder(this.root)) {
      const index = this.indexOf.get(element);
      if (index === undefined || element === this.root) continue;
      const parent = element.parentElement!;
      if (this.indexOf.get(parent) !== this.originals[index].parentIndex) moved.add(element);
      else parents.add(parent);
    }
    for (const parent of parents) {
      const children = Array.from(parent.children).filter((child) => this.indexOf.has(child) && !moved.has(child));
      const stay = longestIncreasingRun(children.map((child) => this.indexOf.get(child)!));
      children.forEach((child, i) => !stay.has(i) && moved.add(child));
    }
    return moved;
  }

  /** Returns null when the tree contains changes that patches cannot express. */
  private tryPatch(spans: ElementSpan[]): string | null {
    const edits: Edit[] = [];
    const moved = this.findMoved();
    /** Original elements that keep their place; everything else is (re)inserted as markup. */
    const stays = (element: Element) => this.indexOf.has(element) && !moved.has(element);

    /** Collects the edits for `element` and its subtree into `into`. */
    const visit = (element: Element, into: Edit[]) => {
      const index = this.indexOf.get(element)!;
      if (spans[index].selfClosing && (element.children.length > 0 || (element.textContent ?? "") !== "")) {
        into.push(expandSelfClosing(element, index));
        return;
      }
      const textEdit = this.textEdit(element, index, spans[index]);
      if (textEdit === null) throw new PatchImpossible();
      if (textEdit) into.push(textEdit);
      const changes = diffAttributes(this.originals[index].attributes, readAttributes(element));
      if (changes.size > 0) {
        const span = spans[index];
        const tag = this.source.slice(span.start, span.startTagEnd);
        into.push({ from: span.start, to: span.startTagEnd, text: patchStartTag(tag, changes) });
      }
      // Original children that were removed or moved elsewhere disappear from here.
      for (const childIndex of this.originalChildren[index]) {
        const child = this.liveByIndex[childIndex];
        if (child.parentElement !== element || moved.has(child)) {
          const span = spans[childIndex];
          const [from, to] = widenToLine(this.source, span.start, span.end);
          into.push({ from, to, text: "" });
        }
      }
      const insertions = new Map<number, Edit>();
      for (const child of Array.from(element.children)) {
        if (stays(child)) {
          visit(child, into);
          continue;
        }
        const insertion = this.insertionFor(child, spans, stays, (indent) => markupOf(child, indent));
        if (!insertion) throw new PatchImpossible();
        // Several elements at the same spot keep their document order.
        const sameSpot = insertions.get(insertion.from);
        if (sameSpot) sameSpot.text += insertion.text;
        else insertions.set(insertion.from, insertion);
      }
      into.push(...insertions.values());
    };

    /** Markup for a new or moved element; moved ones keep their original text, with their own changes applied. */
    const markupOf = (element: Element, indent: string): string => {
      const index = this.indexOf.get(element);
      if (index === undefined) {
        // A new element that holds other elements (e.g. a new group) is written one child per line;
        // children that existed before keep their original text.
        if (element.children.length === 0 || (element.textContent ?? "").trim() !== "" && element.localName === "text") return serializeElement(element);
        const childIndent = indent + indentStep(this.source);
        const children = Array.from(element.children).map((child) => "\n" + childIndent + markupOf(child, childIndent)).join("");
        return `${openTagOf(element)}${children}\n${indent}</${element.tagName}>`;
      }
      if (this.originals[index].parentIndex < 0) return serializeElement(element);
      const span = spans[index];
      const inner: Edit[] = [];
      visit(element, inner);
      return applyEdits(this.source, inner, span.start, span.end);
    };

    /** Rewrites `<g/>` as `<g>…</g>` around its new content. */
    const expandSelfClosing = (element: Element, index: number): Edit => {
      const span = spans[index];
      const changes = diffAttributes(this.originals[index].attributes, readAttributes(element));
      const openTag = patchStartTag(this.source.slice(span.start, span.startTagEnd), changes).replace(/\s*\/>$/, ">");
      const indent = indentationAt(this.source, span.start);
      const childIndent = indent + indentStep(this.source);
      const content =
        element.children.length > 0
          ? Array.from(element.children).map((child) => "\n" + childIndent + markupOf(child, childIndent)).join("") + "\n" + indent
          : escapeText(element.textContent ?? "");
      return { from: span.start, to: span.end, text: `${openTag}${content}</${span.name}>` };
    };

    try {
      visit(this.root, edits);
    } catch (e) {
      if (e instanceof PatchImpossible) return null;
      throw e;
    }

    return applyEdits(this.source, edits, 0, this.source.length);
  }

  /** Patch for a changed text content; `undefined` if unchanged, `null` if it cannot be patched. */
  private textEdit(element: Element, index: number, span: ElementSpan): Edit | undefined | null {
    const before = this.originals[index].text;
    const after = textOnlyContent(element);
    if (before === null || after === null || before === after) return undefined;
    if (span.selfClosing) return null;
    return { from: span.startTagEnd, to: span.endTagStart, text: escapeText(after) };
  }

  /** Where and how to insert a new element next to its nearest original siblings. */
  private insertionFor(
    element: Element,
    spans: ElementSpan[],
    stays: (element: Element) => boolean,
    markupAt: (indent: string) => string,
  ): Edit | null {
    let previous = element.previousElementSibling;
    while (previous && !stays(previous)) previous = previous.previousElementSibling;
    if (previous) {
      const span = spans[this.indexOf.get(previous)!];
      const indent = indentationAt(this.source, span.start);
      return { from: span.end, to: span.end, text: "\n" + indent + markupAt(indent) };
    }

    let next = element.nextElementSibling;
    while (next && !stays(next)) next = next.nextElementSibling;
    if (next) {
      const span = spans[this.indexOf.get(next)!];
      const indent = indentationAt(this.source, span.start);
      if (startsLine(this.source, span.start)) {
        const at = lineStartOf(this.source, span.start);
        return { from: at, to: at, text: indent + markupAt(indent) + "\n" };
      }
      return { from: span.start, to: span.start, text: markupAt(indent) + " " };
    }

    const parentSpan = spans[this.indexOf.get(element.parentElement!)!];
    if (parentSpan.selfClosing) return null;
    const indent = indentationAt(this.source, parentSpan.start);
    const childIndent = indent + indentStep(this.source);
    if (startsLine(this.source, parentSpan.endTagStart)) {
      const at = lineStartOf(this.source, parentSpan.endTagStart);
      return { from: at, to: at, text: childIndent + markupAt(childIndent) + "\n" };
    }
    return { from: parentSpan.endTagStart, to: parentSpan.endTagStart, text: "\n" + childIndent + markupAt(childIndent) + "\n" + indent };
  }

  /** Fallback: keeps the prolog (XML declaration, comments, DOCTYPE) and re-serializes the tree. */
  private serializeFully(): string {
    const rootStart = this.spans?.[0]?.start ?? this.source.search(/<svg[\s>]/);
    const prolog = rootStart > 0 ? this.source.slice(0, rootStart) : "";
    const clone = this.root.cloneNode(true) as Element;
    stripEditorAttributes(clone);
    return prolog + new XMLSerializer().serializeToString(clone) + "\n";
  }
}
