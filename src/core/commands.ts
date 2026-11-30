/** Reversible edits on the live SVG tree. */

import type { Command } from "./history";
import type { PaintProperty, WriteTarget } from "./styleResolver";

/** Raw snapshot of the attributes a style edit can touch, so revert restores them byte for byte. */
interface AttributeSnapshot {
  property: string | null;
  style: string | null;
}

function snapshot(element: Element, property: string): AttributeSnapshot {
  return { property: element.getAttribute(property), style: element.getAttribute("style") };
}

function restoreAttribute(element: Element, name: string, value: string | null): void {
  if (value === null) element.removeAttribute(name);
  else element.setAttribute(name, value);
}

const PROPERTY_LABELS: Record<PaintProperty, string> = {
  fill: "Füllfarbe ändern",
  stroke: "Strichfarbe ändern",
  "stroke-width": "Strichdicke ändern",
  "stroke-dasharray": "Strichart ändern",
  "stroke-linecap": "Linienenden ändern",
  "stroke-linejoin": "Linienecken ändern",
  opacity: "Deckkraft ändern",
  "font-size": "Schriftgröße ändern",
  "font-family": "Schriftart ändern",
  "font-weight": "Schriftstärke ändern",
};

export class SetPropertyCommand implements Command {
  readonly label: string;
  private before: AttributeSnapshot | null = null;

  constructor(
    private readonly element: Element,
    private readonly property: PaintProperty,
    /** New value; `null` removes the property so the element inherits again. */
    private readonly value: string | null,
    private readonly target: WriteTarget,
  ) {
    this.label = PROPERTY_LABELS[property];
  }

  apply(): void {
    this.before ??= snapshot(this.element, this.property);
    if (this.target === "attribute") {
      restoreAttribute(this.element, this.property, this.value);
    } else {
      const style = (this.element as SVGElement).style;
      if (this.value === null) style.removeProperty(this.property);
      else style.setProperty(this.property, this.value);
      if (this.element.getAttribute("style") === "") this.element.removeAttribute("style");
    }
  }

  revert(): void {
    if (!this.before) return;
    restoreAttribute(this.element, this.property, this.before.property);
    restoreAttribute(this.element, "style", this.before.style);
  }
}

export class DeleteElementCommand implements Command {
  readonly label = "Element löschen";
  private parent: Node | null = null;
  private nextSibling: Node | null = null;

  constructor(private readonly element: Element) {}

  apply(): void {
    this.parent = this.element.parentNode;
    this.nextSibling = this.element.nextSibling;
    this.element.remove();
  }

  revert(): void {
    this.parent?.insertBefore(this.element, this.nextSibling);
  }
}

/** Sets or removes several attributes at once (geometry, transform, font…). */
export class SetAttributesCommand implements Command {
  private before = new Map<string, string | null>();

  constructor(
    private readonly element: Element,
    private readonly changes: ReadonlyMap<string, string | null>,
    readonly label: string,
  ) {}

  apply(): void {
    for (const [name, value] of this.changes) {
      if (!this.before.has(name)) this.before.set(name, this.element.getAttribute(name));
      restoreAttribute(this.element, name, value);
    }
  }

  revert(): void {
    for (const [name, value] of this.before) restoreAttribute(this.element, name, value);
  }
}

/** Replaces the text of an element that contains only text (e.g. <text>). */
export class SetTextCommand implements Command {
  readonly label = "Text ändern";
  private before: string | null = null;

  constructor(
    private readonly element: Element,
    private readonly text: string,
  ) {}

  apply(): void {
    this.before ??= this.element.textContent ?? "";
    this.element.textContent = this.text;
  }

  revert(): void {
    if (this.before !== null) this.element.textContent = this.before;
  }
}

export class InsertElementCommand implements Command {
  constructor(
    private readonly parent: Element,
    private readonly element: Element,
    /** Inserted before this node; null appends (= drawn on top). */
    private readonly before: Node | null,
    readonly label: string,
  ) {}

  apply(): void {
    this.parent.insertBefore(this.element, this.before);
  }

  revert(): void {
    this.element.remove();
  }
}

/** Moves an element to another place in the tree (reordering layers, regrouping). */
export class MoveElementCommand implements Command {
  private oldParent: Node | null = null;
  private oldNext: Node | null = null;

  constructor(
    private readonly element: Element,
    private readonly parent: Element,
    /** Inserted before this node; null appends (= on top). */
    private readonly before: Node | null,
    readonly label = "Ebene verschieben",
  ) {}

  apply(): void {
    this.oldParent = this.element.parentNode;
    this.oldNext = this.element.nextSibling;
    this.parent.insertBefore(this.element, this.before);
  }

  revert(): void {
    this.oldParent?.insertBefore(this.element, this.oldNext);
  }
}

/** Whether `element` may be moved into `parent` (not into itself or its own descendants). */
export function canMoveInto(element: Element, parent: Element): boolean {
  return element !== parent && !element.contains(parent);
}

/** Swaps an element for another one at the same place (e.g. a shape for an equivalent path). */
export class ReplaceElementCommand implements Command {
  constructor(
    private readonly oldElement: Element,
    private readonly newElement: Element,
    readonly label: string,
  ) {}

  apply(): void {
    this.oldElement.replaceWith(this.newElement);
  }

  revert(): void {
    this.newElement.replaceWith(this.oldElement);
  }
}

/** Several commands that are undone and redone as one step. */
export class CompositeCommand implements Command {
  constructor(
    private readonly commands: readonly Command[],
    readonly label: string,
  ) {}

  apply(): void {
    this.commands.forEach((command) => command.apply());
  }

  revert(): void {
    [...this.commands].reverse().forEach((command) => command.revert());
  }
}
