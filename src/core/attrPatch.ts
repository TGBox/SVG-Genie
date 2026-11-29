/**
 * Surgical edits on the text of a single start tag.
 *
 * Only the attributes that actually changed are touched; quoting style,
 * attribute order and line breaks of everything else stay intact.
 */

/** New attribute values; `null` removes the attribute. */
export type AttributeChanges = ReadonlyMap<string, string | null>;

interface AttributeLocation {
  /** Start of the whitespace that precedes the attribute name. */
  start: number;
  end: number;
  valueStart: number;
  valueEnd: number;
  quote: string;
}

const ATTRIBUTE_PATTERN = /(\s+)([^\s=/>]+)(\s*=\s*)("[^"]*"|'[^']*')/g;

function locateAttributes(tag: string): Map<string, AttributeLocation> {
  const found = new Map<string, AttributeLocation>();
  for (const match of tag.matchAll(ATTRIBUTE_PATTERN)) {
    const [whole, space, name, equals, quoted] = match;
    const start = match.index;
    const valueStart = start + space.length + name.length + equals.length + 1;
    found.set(name, {
      start,
      end: start + whole.length,
      valueStart,
      valueEnd: valueStart + quoted.length - 2,
      quote: quoted[0],
    });
  }
  return found;
}

export function escapeAttributeValue(value: string, quote: string): string {
  let escaped = value.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  escaped = quote === '"' ? escaped.replace(/"/g, "&quot;") : escaped.replace(/'/g, "&apos;");
  return escaped;
}

/** Offset where new attributes are inserted: right before `>` or `/>`, after any trailing whitespace is skipped backwards. */
function insertionPoint(tag: string): number {
  let i = tag.endsWith("/>") ? tag.length - 2 : tag.length - 1;
  while (i > 0 && /\s/.test(tag[i - 1])) i--;
  return i;
}

export function patchStartTag(tag: string, changes: AttributeChanges): string {
  const existing = locateAttributes(tag);
  const edits: { from: number; to: number; text: string }[] = [];
  const appended: string[] = [];

  for (const [name, value] of changes) {
    const location = existing.get(name);
    if (location) {
      if (value === null) {
        edits.push({ from: location.start, to: location.end, text: "" });
      } else {
        edits.push({
          from: location.valueStart,
          to: location.valueEnd,
          text: escapeAttributeValue(value, location.quote),
        });
      }
    } else if (value !== null) {
      appended.push(` ${name}="${escapeAttributeValue(value, '"')}"`);
    }
  }

  if (appended.length > 0) {
    const at = insertionPoint(tag);
    edits.push({ from: at, to: at, text: appended.join("") });
  }

  edits.sort((a, b) => b.from - a.from);
  let result = tag;
  for (const edit of edits) {
    result = result.slice(0, edit.from) + edit.text + result.slice(edit.to);
  }
  return result;
}
