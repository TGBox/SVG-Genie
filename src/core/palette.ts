/**
 * The colours used in a document and where each one is set, so a colour can be
 * selected or replaced everywhere at once.
 */

import { parseColor } from "./color";
import type { Command } from "./history";
import { collectStyleRules, parseStyleRules, resolveProperty } from "./styleResolver";

/** Properties whose values are colours. */
const COLOR_PROPERTIES = ["fill", "stroke", "stop-color", "flood-color", "lighting-color", "color"];

/** Shapes that are painted black when no fill is set anywhere. */
const FILLED_BY_DEFAULT = new Set(["path", "rect", "circle", "ellipse", "polygon", "polyline", "text"]);

/** Elements that are part of the drawing and can be selected. */
const GRAPHICS = new Set(["path", "rect", "circle", "ellipse", "line", "polyline", "polygon", "text", "image", "use", "g"]);

export type ColorUsage =
  | { kind: "attribute"; element: Element; property: string }
  | { kind: "inline-style"; element: Element; property: string }
  | { kind: "stylesheet"; style: Element; selector: string; property: string }
  /** A shape without any fill: drawn in the default black. */
  | { kind: "default-fill"; element: Element };

export interface PaletteEntry {
  /** `#rrggbb` */
  color: string;
  usages: ColorUsage[];
}

export type ColorNormalizer = (value: string) => string | null;

const DECLARATION = /([a-z-]+)(\s*:\s*)([^;}]+)/gi;

const isEditorPreview = (element: Element) => element.closest("[data-sg-preview]") !== null;

export function collectPalette(root: Element, normalize: ColorNormalizer = parseColor): PaletteEntry[] {
  const entries = new Map<string, ColorUsage[]>();
  const add = (value: string, usage: ColorUsage) => {
    const color = normalize(value);
    if (!color) return;
    const usages = entries.get(color) ?? [];
    usages.push(usage);
    entries.set(color, usages);
  };

  const rules = collectStyleRules(root);
  const elements = [root, ...Array.from(root.querySelectorAll("*"))].filter((e) => !isEditorPreview(e));
  for (const element of elements) {
    for (const property of COLOR_PROPERTIES) {
      const attribute = element.getAttribute(property);
      if (attribute) add(attribute, { kind: "attribute", element, property });
      const inline = (element as SVGElement).style?.getPropertyValue(property);
      if (inline) add(inline, { kind: "inline-style", element, property });
    }
    if (element.localName === "style") {
      for (const rule of parseStyleRules(element.textContent ?? "")) {
        for (const property of COLOR_PROPERTIES) {
          const value = rule.declarations.get(property);
          if (value) add(value, { kind: "stylesheet", style: element, selector: rule.selector, property });
        }
      }
    }
    if (FILLED_BY_DEFAULT.has(element.localName) && !element.closest("defs, clipPath, mask, symbol, marker, pattern")) {
      if (resolveProperty(element, "fill", rules, root).source.kind === "default") add("black", { kind: "default-fill", element });
    }
  }
  return [...entries]
    .map(([color, usages]) => ({ color, usages }))
    .sort((a, b) => b.usages.length - a.usages.length || a.color.localeCompare(b.color));
}

/**
 * The drawing elements painted with this colour: elements that set it, elements matched by
 * a CSS rule, and the shapes inside a group or root that inherit it.
 */
export function elementsUsing(entry: PaletteEntry, root: Element): Element[] {
  const found = new Set<Element>();
  const addPainted = (element: Element, property: string) => {
    if (element !== root && GRAPHICS.has(element.localName) && element.localName !== "g") {
      found.add(element);
      return;
    }
    // A group or the root passes the colour on to shapes that don't set it themselves.
    for (const child of Array.from(element.querySelectorAll("*"))) {
      if (GRAPHICS.has(child.localName) && child.localName !== "g" && !child.hasAttribute(property)) found.add(child);
    }
  };
  for (const usage of entry.usages) {
    if (usage.kind === "default-fill") found.add(usage.element);
    else if (usage.kind === "stylesheet") {
      try {
        root.querySelectorAll(usage.selector).forEach((element) => addPainted(element, usage.property));
      } catch {
        // Selectors the DOM cannot evaluate are skipped.
      }
    } else if (usage.element.localName !== "stop") addPainted(usage.element, usage.property);
  }
  return [...found];
}

/** Replaces colour values in CSS text (rules or a style attribute) that match `color`. */
function replaceInCss(css: string, color: string, replacement: string, normalize: ColorNormalizer): string {
  return css.replace(DECLARATION, (whole, property: string, colon: string, value: string) => {
    if (!COLOR_PROPERTIES.includes(property.toLowerCase())) return whole;
    const important = /\s*!important\s*$/i.exec(value)?.[0] ?? "";
    const bare = value.slice(0, value.length - important.length);
    const trailing = /\s*$/.exec(bare)![0];
    return normalize(bare) === color ? `${property}${colon}${replacement}${trailing}${important}` : whole;
  });
}

/** Replaces one colour by another everywhere it is used, as a single undoable step. */
export class ReplaceColorCommand implements Command {
  readonly label = "Farbe ersetzen";
  private readonly attributeSnapshots = new Map<Element, Map<string, string | null>>();
  private readonly textSnapshots = new Map<Element, string>();

  constructor(
    private readonly entry: PaletteEntry,
    private readonly replacement: string,
    private readonly normalize: ColorNormalizer = parseColor,
  ) {}

  private remember(element: Element, name: string): void {
    const snapshot = this.attributeSnapshots.get(element) ?? new Map<string, string | null>();
    if (!snapshot.has(name)) snapshot.set(name, element.getAttribute(name));
    this.attributeSnapshots.set(element, snapshot);
  }

  apply(): void {
    const { color } = this.entry;
    for (const usage of this.entry.usages) {
      switch (usage.kind) {
        case "attribute":
          this.remember(usage.element, usage.property);
          usage.element.setAttribute(usage.property, this.replacement);
          break;
        case "inline-style":
          this.remember(usage.element, "style");
          usage.element.setAttribute("style", replaceInCss(usage.element.getAttribute("style") ?? "", color, this.replacement, this.normalize));
          break;
        case "default-fill":
          this.remember(usage.element, "fill");
          usage.element.setAttribute("fill", this.replacement);
          break;
        case "stylesheet":
          if (!this.textSnapshots.has(usage.style)) {
            this.textSnapshots.set(usage.style, usage.style.textContent ?? "");
            usage.style.textContent = replaceInCss(usage.style.textContent ?? "", color, this.replacement, this.normalize);
          }
          break;
      }
    }
  }

  revert(): void {
    for (const [element, snapshot] of this.attributeSnapshots) {
      for (const [name, value] of snapshot) {
        if (value === null) element.removeAttribute(name);
        else element.setAttribute(name, value);
      }
    }
    for (const [style, text] of this.textSnapshots) style.textContent = text;
    this.attributeSnapshots.clear();
    this.textSnapshots.clear();
  }
}
