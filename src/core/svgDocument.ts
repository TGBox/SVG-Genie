/**
 * An opened SVG file: the original source text plus a live DOM tree that the
 * editor mutates. Saving compares the live tree against the original and
 * turns the differences into minimal text patches on the source.
 */

import { patchStartTag } from "./attrPatch";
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

/** Removes editor-only attributes from an element and its descendants. */
export function stripEditorAttributes(root: Element): void {
  for (const element of elementsInOrder(root)) {
    for (const attribute of Array.from(element.attributes)) {
      if (attribute.name.startsWith(EDITOR_ATTRIBUTE_PREFIX)) element.removeAttribute(attribute.name);
    }
  }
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

  serialize(): string {
    const patched = this.spans ? this.tryPatch(this.spans) : null;
    return patched ?? this.serializeFully();
  }

  private isAttached(element: Element): boolean {
    return element === this.root || this.root.contains(element);
  }

  /** Returns null when the tree contains changes that patches cannot express (e.g. moved elements). */
  private tryPatch(spans: ElementSpan[]): string | null {
    const edits: Edit[] = [];
    const insertions = new Map<number, Edit>();

    for (const element of elementsInOrder(this.root)) {
      const index = this.indexOf.get(element);
      const parent = element.parentElement;
      if (index !== undefined) {
        if (element !== this.root && this.indexOf.get(parent!) !== this.originals[index].parentIndex) return null;
        if (this.isReordered(element, index)) return null;
        const textEdit = this.textEdit(element, index, spans[index]);
        if (textEdit === null) return null;
        if (textEdit) edits.push(textEdit);
      } else if (parent && this.indexOf.has(parent)) {
        // Outermost new element: inserted as a whole; its new descendants are serialized with it.
        const insertion = this.insertionFor(element, spans);
        if (!insertion) return null;
        // Several new elements at the same spot keep their document order.
        const sameSpot = insertions.get(insertion.from);
        if (sameSpot) sameSpot.text += insertion.text;
        else insertions.set(insertion.from, insertion);
      }
    }
    edits.push(...insertions.values());

    const removed = new Set<number>();
    this.liveByIndex.forEach((element, index) => {
      if (!this.isAttached(element)) {
        removed.add(index);
        return;
      }
      const changes = diffAttributes(this.originals[index].attributes, readAttributes(element));
      if (changes.size > 0) {
        const span = spans[index];
        const tag = this.source.slice(span.start, span.startTagEnd);
        edits.push({ from: span.start, to: span.startTagEnd, text: patchStartTag(tag, changes) });
      }
    });

    for (const index of removed) {
      // Only the outermost removed element needs a patch; its descendants go with it.
      if (removed.has(this.originals[index].parentIndex)) continue;
      const span = spans[index];
      const [from, to] = widenToLine(this.source, span.start, span.end);
      edits.push({ from, to, text: "" });
    }

    // Apply back to front; for equal starts, replacements before insertions so offsets stay valid.
    edits.sort((a, b) => b.from - a.from || b.to - a.to);
    let result = this.source;
    for (const edit of edits) {
      result = result.slice(0, edit.from) + edit.text + result.slice(edit.to);
    }
    return result;
  }

  /** True if an original sibling that came later in the file now stands before `element`. */
  private isReordered(element: Element, index: number): boolean {
    let previous = element.previousElementSibling;
    while (previous && !this.indexOf.has(previous)) previous = previous.previousElementSibling;
    return previous !== null && this.indexOf.get(previous)! > index;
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
  private insertionFor(element: Element, spans: ElementSpan[]): Edit | null {
    const markup = serializeElement(element);
    let previous = element.previousElementSibling;
    while (previous && !this.indexOf.has(previous)) previous = previous.previousElementSibling;
    if (previous) {
      const span = spans[this.indexOf.get(previous)!];
      return { from: span.end, to: span.end, text: "\n" + indentationAt(this.source, span.start) + markup };
    }

    let next = element.nextElementSibling;
    while (next && !this.indexOf.has(next)) next = next.nextElementSibling;
    if (next) {
      const span = spans[this.indexOf.get(next)!];
      if (startsLine(this.source, span.start)) {
        const at = lineStartOf(this.source, span.start);
        return { from: at, to: at, text: indentationAt(this.source, span.start) + markup + "\n" };
      }
      return { from: span.start, to: span.start, text: markup + " " };
    }

    const parentSpan = spans[this.indexOf.get(element.parentElement!)!];
    if (parentSpan.selfClosing) return null;
    const indent = indentationAt(this.source, parentSpan.start);
    const childIndent = indent + indentStep(this.source);
    if (startsLine(this.source, parentSpan.endTagStart)) {
      const at = lineStartOf(this.source, parentSpan.endTagStart);
      return { from: at, to: at, text: childIndent + markup + "\n" };
    }
    return { from: parentSpan.endTagStart, to: parentSpan.endTagStart, text: "\n" + childIndent + markup + "\n" + indent };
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
