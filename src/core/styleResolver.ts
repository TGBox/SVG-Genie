/**
 * Finds where a paint property of an element really comes from.
 *
 * In real-world SVGs a colour may be set by an attribute, an inline style,
 * a CSS rule in a <style> block, or be inherited from a group. Changing the
 * wrong place either has no visible effect or recolours other elements.
 */

export type PaintProperty =
  | "fill"
  | "stroke"
  | "stroke-width"
  | "stroke-dasharray"
  | "stroke-linecap"
  | "stroke-linejoin"
  | "opacity"
  | "font-size"
  | "font-family"
  | "font-weight";

const INHERITED: ReadonlySet<PaintProperty> = new Set([
  "fill",
  "stroke",
  "stroke-width",
  "stroke-dasharray",
  "stroke-linecap",
  "stroke-linejoin",
  "font-size",
  "font-family",
  "font-weight",
]);

export type ValueSource =
  | { kind: "inline-style"; element: Element; value: string }
  | { kind: "stylesheet"; element: Element; value: string; selector: string }
  | { kind: "attribute"; element: Element; value: string }
  | { kind: "default" };

/** Where an edit of the property should be written so that it takes effect on this element only. */
export type WriteTarget = "attribute" | "inline-style";

export interface Resolution {
  source: ValueSource;
  /** True if the value is set on an ancestor rather than on the element itself. */
  inherited: boolean;
  writeTarget: WriteTarget;
}

/** Simple CSS rule as found in the document's <style> blocks. */
export interface StyleRule {
  selector: string;
  declarations: ReadonlyMap<string, string>;
}

/**
 * Minimal parser for the flat rules that SVG editors emit (`.cls-1{fill:#f00}`).
 * At-rules and nested blocks are skipped.
 */
export function parseStyleRules(css: string): StyleRule[] {
  const rules: StyleRule[] = [];
  const withoutComments = css.replace(/\/\*[\s\S]*?\*\//g, "");
  for (const match of withoutComments.matchAll(/([^{}@]+)\{([^{}]*)\}/g)) {
    const declarations = new Map<string, string>();
    for (const declaration of match[2].split(";")) {
      const colon = declaration.indexOf(":");
      if (colon < 0) continue;
      const name = declaration.slice(0, colon).trim().toLowerCase();
      const value = declaration.slice(colon + 1).replace(/!important/i, "").trim();
      if (name && value) declarations.set(name, value);
    }
    rules.push({ selector: match[1].trim(), declarations });
  }
  return rules;
}

export function collectStyleRules(root: Element): StyleRule[] {
  return Array.from(root.querySelectorAll("style")).flatMap((style) => parseStyleRules(style.textContent ?? ""));
}

function matches(element: Element, selector: string): boolean {
  try {
    return element.matches(selector);
  } catch {
    return false; // selectors the DOM cannot evaluate are ignored
  }
}

/** Finds the value set directly on `element`, by CSS priority (later rules win). */
function ownValue(element: Element, property: PaintProperty, rules: readonly StyleRule[]): ValueSource | null {
  const inline = (element as HTMLElement | SVGElement).style?.getPropertyValue(property);
  if (inline) return { kind: "inline-style", element, value: inline };

  for (let i = rules.length - 1; i >= 0; i--) {
    const value = rules[i].declarations.get(property);
    if (value && matches(element, rules[i].selector)) {
      return { kind: "stylesheet", element, value, selector: rules[i].selector };
    }
  }

  const attribute = element.getAttribute(property);
  if (attribute !== null && attribute.trim() !== "") return { kind: "attribute", element, value: attribute.trim() };
  return null;
}

export function resolveProperty(
  element: Element,
  property: PaintProperty,
  rules: readonly StyleRule[],
  root?: Element,
): Resolution {
  let current: Element | null = element;
  while (current) {
    const source = ownValue(current, property, rules);
    // "inherit" defers to the parent, like CSS does.
    if (source && source.kind !== "default" && source.value !== "inherit") {
      const inherited = current !== element;
      // A CSS rule on the element itself outranks attributes, so edits must go to the inline style.
      const writeTarget: WriteTarget = !inherited && source.kind !== "attribute" ? "inline-style" : "attribute";
      return { source, inherited, writeTarget };
    }
    if (!INHERITED.has(property) || current === root) break;
    current = current.parentElement;
  }
  return { source: { kind: "default" }, inherited: false, writeTarget: "attribute" };
}

/** Initial values from the SVG specification, used when nothing is set. */
export const DEFAULT_VALUES: Record<PaintProperty, string> = {
  fill: "black",
  stroke: "none",
  "stroke-width": "1",
  "stroke-dasharray": "none",
  "stroke-linecap": "butt",
  "stroke-linejoin": "miter",
  opacity: "1",
  "font-size": "16",
  "font-family": "sans-serif",
  "font-weight": "normal",
};

export function effectiveValue(resolution: Resolution, property: PaintProperty): string {
  return resolution.source.kind === "default" ? DEFAULT_VALUES[property] : resolution.source.value;
}
