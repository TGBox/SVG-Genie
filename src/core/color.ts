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

/** Common CSS colour names (the full list is resolved by the browser via {@link normalizeWithCanvas}). */
const NAMED_COLORS: Record<string, string> = {
  black: "#000000", white: "#ffffff", red: "#ff0000", lime: "#00ff00", blue: "#0000ff", yellow: "#ffff00",
  cyan: "#00ffff", aqua: "#00ffff", magenta: "#ff00ff", fuchsia: "#ff00ff", silver: "#c0c0c0", gray: "#808080",
  grey: "#808080", maroon: "#800000", olive: "#808000", green: "#008000", purple: "#800080", teal: "#008080",
  navy: "#000080", orange: "#ffa500", pink: "#ffc0cb", brown: "#a52a2a", gold: "#ffd700", darkgray: "#a9a9a9",
  lightgray: "#d3d3d3", darkred: "#8b0000", darkgreen: "#006400", darkblue: "#00008b", transparent: "",
};

/** `#rrggbb` for hex, rgb() and common names; null for none, url(…), currentColor and unknown names. */
export function parseColor(value: string): string | null {
  const name = value.trim().toLowerCase();
  if (name in NAMED_COLORS) return NAMED_COLORS[name] || null;
  return toHexColor(value);
}
