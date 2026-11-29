/** Short, human-readable name for an element, e.g. `path #logo` or `g .cls-1`. */
export function elementLabel(element: Element): string {
  const id = element.getAttribute("id");
  if (id) return `${element.localName} #${id}`;
  const className = element.getAttribute("class")?.trim().split(/\s+/)[0];
  if (className) return `${element.localName} .${className}`;
  return element.localName;
}
