/** Colour helpers for the colour pickers, which only understand `#rrggbb`. */

const hex2 = (n: number) => Math.round(Math.min(255, Math.max(0, n))).toString(16).padStart(2, "0");

/**
 * Converts `#rgb`, `#rrggbb`, `#rrggbbaa` and `rgb()/rgba()` to `#rrggbb`.
 * Returns null for anything else (`none`, `url(#gradient)`, named colours…);
 * callers may use {@link normalizeWithCanvas} for named colours.
 */
export function toHexColor(value: string): string | null {
  const v = value.trim().toLowerCase();
  let m = /^#([0-9a-f]{3})$/.exec(v);
  if (m) return "#" + [...m[1]].map((c) => c + c).join("");
  m = /^#([0-9a-f]{6})([0-9a-f]{2})?$/.exec(v);
  if (m) return "#" + m[1];
  m = /^rgba?\(\s*(\d+(?:\.\d+)?)[\s,]+(\d+(?:\.\d+)?)[\s,]+(\d+(?:\.\d+)?)/.exec(v);
  if (m) return "#" + hex2(Number(m[1])) + hex2(Number(m[2])) + hex2(Number(m[3]));
  return null;
}

/** Normalizes any CSS colour (including names like `teal`) via a canvas; returns null if not a colour. */
export function normalizeWithCanvas(value: string): string | null {
  const direct = toHexColor(value);
  if (direct) return direct;
  const context = document.createElement("canvas").getContext("2d");
  if (!context) return null;
  context.fillStyle = "#010203";
  context.fillStyle = value;
  const result = String(context.fillStyle);
  return result === "#010203" && value.trim().toLowerCase() !== "#010203" ? null : toHexColor(result);
}
