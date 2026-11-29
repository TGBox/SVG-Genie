/** Helpers for the `transform` attribute. */

const round = (n: number) => Math.round(n * 1000) / 1000;

const LEADING_TRANSLATE = /^\s*translate\(\s*(-?[\d.eE+-]+)(?:[\s,]+(-?[\d.eE+-]+))?\s*\)\s*/;

/**
 * Returns `transform` moved by (dx, dy) in the parent's coordinate system.
 * A leading translate() is updated in place so repeated moves don't pile up.
 */
export function translateTransform(transform: string | null, dx: number, dy: number): string | null {
  const existing = transform ?? "";
  const match = LEADING_TRANSLATE.exec(existing);
  const rest = match ? existing.slice(match[0].length) : existing.trim();
  const x = round((match ? Number(match[1]) : 0) + dx);
  const y = round((match ? Number(match[2] ?? 0) : 0) + dy);
  const translate = x === 0 && y === 0 ? "" : `translate(${x} ${y})`;
  const result = [translate, rest].filter(Boolean).join(" ");
  return result === "" ? null : result;
}
