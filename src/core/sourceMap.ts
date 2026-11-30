/**
 * Locates every element of an XML/SVG source text, in document order.
 *
 * The positions let us save edits as small text patches instead of
 * re-serializing the whole file, so formatting, comments and unknown
 * markup stay exactly as the user wrote them.
 */

export interface ElementSpan {
  /** Qualified tag name as written in the source. */
  name: string;
  /** Offset of the `<` that opens the start tag. */
  start: number;
  /** Offset just after the `>` that closes the start tag. */
  startTagEnd: number;
  /** Offset of the `</` of the end tag, or -1 for self-closing elements. */
  endTagStart: number;
  /** Offset just after the whole element, including its end tag. */
  end: number;
  selfClosing: boolean;
}

export class SourceMapError extends Error {}

/** Returns the index just after `terminator`, searching from `from`. */
function skipPast(source: string, from: number, terminator: string): number {
  const at = source.indexOf(terminator, from);
  if (at < 0) throw new SourceMapError(`Unterminated markup: expected "${terminator}"`);
  return at + terminator.length;
}

/** Skips a `<!DOCTYPE …>` declaration, which may contain an internal subset in brackets. */
function skipDoctype(source: string, from: number): number {
  let depth = 0;
  let quote: string | null = null;
  for (let i = from; i < source.length; i++) {
    const ch = source[i];
    if (quote) {
      if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === "[") {
      depth++;
    } else if (ch === "]") {
      depth--;
    } else if (ch === ">" && depth === 0) {
      return i + 1;
    }
  }
  throw new SourceMapError("Unterminated DOCTYPE");
}

/** Returns the index just after the `>` of a tag, honouring quoted attribute values. */
function findTagEnd(source: string, from: number): number {
  let quote: string | null = null;
  for (let i = from; i < source.length; i++) {
    const ch = source[i];
    if (quote) {
      if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === ">") {
      return i + 1;
    }
  }
  throw new SourceMapError("Unterminated tag");
}

export function scanElements(source: string): ElementSpan[] {
  const spans: ElementSpan[] = [];
  const open: number[] = [];
  let i = 0;

  while (true) {
    const lt = source.indexOf("<", i);
    if (lt < 0) break;

    if (source.startsWith("<!--", lt)) {
      i = skipPast(source, lt + 4, "-->");
    } else if (source.startsWith("<![CDATA[", lt)) {
      i = skipPast(source, lt + 9, "]]>");
    } else if (source.startsWith("<?", lt)) {
      i = skipPast(source, lt + 2, "?>");
    } else if (source.startsWith("<!", lt)) {
      i = skipDoctype(source, lt + 2);
    } else if (source.startsWith("</", lt)) {
      const tagEnd = findTagEnd(source, lt + 2);
      const name = source.slice(lt + 2, tagEnd - 1).trim();
      const openIndex = open.pop();
      if (openIndex === undefined || spans[openIndex].name !== name) {
        throw new SourceMapError(`Unexpected end tag </${name}>`);
      }
      spans[openIndex].endTagStart = lt;
      spans[openIndex].end = tagEnd;
      i = tagEnd;
    } else {
      const tagEnd = findTagEnd(source, lt + 1);
      const name = /^[^\s/>]+/.exec(source.slice(lt + 1, tagEnd))?.[0];
      if (!name) throw new SourceMapError("Tag without a name");
      const selfClosing = /\/\s*>$/.test(source.slice(lt, tagEnd));
      spans.push({ name, start: lt, startTagEnd: tagEnd, endTagStart: -1, end: selfClosing ? tagEnd : -1, selfClosing });
      if (!selfClosing) open.push(spans.length - 1);
      i = tagEnd;
    }
  }

  if (open.length > 0) throw new SourceMapError(`Unclosed element <${spans[open[0]].name}>`);
  return spans;
}
