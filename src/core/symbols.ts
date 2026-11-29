/** Built-in symbols, each drawn on a 24×24 grid as a single path. */

export interface SymbolDefinition {
  id: string;
  /** German name shown in the UI. */
  name: string;
  path: string;
}

export const SYMBOL_GRID = 24;

function starPath(points: number, outer: number, inner: number): string {
  const corners: string[] = [];
  for (let i = 0; i < points * 2; i++) {
    const radius = i % 2 === 0 ? outer : inner;
    const angle = (Math.PI / points) * i - Math.PI / 2;
    const x = Math.round((12 + radius * Math.cos(angle)) * 100) / 100;
    const y = Math.round((12.5 + radius * Math.sin(angle)) * 100) / 100;
    corners.push(`${x} ${y}`);
  }
  return `M${corners.join("L")}Z`;
}

export const SYMBOLS: readonly SymbolDefinition[] = [
  { id: "star", name: "Stern", path: starPath(5, 10.5, 4.4) },
  { id: "heart", name: "Herz", path: "M12 21s-7.5-4.6-9.5-9.2C1.2 8.6 3.4 5 7 5c2 0 3.5 1.1 5 3 1.5-1.9 3-3 5-3 3.6 0 5.8 3.6 4.5 6.8C19.5 16.4 12 21 12 21z" },
  { id: "check", name: "Häkchen", path: "M9 16.2 4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4z" },
  { id: "cross", name: "Kreuz", path: "M6.4 5 5 6.4l5.6 5.6L5 17.6 6.4 19l5.6-5.6 5.6 5.6 1.4-1.4-5.6-5.6L19 6.4 17.6 5 12 10.6z" },
  { id: "plus", name: "Plus", path: "M11 5h2v6h6v2h-6v6h-2v-6H5v-2h6z" },
  { id: "arrow", name: "Pfeil", path: "M4 11h12.2l-4.6-4.6L13 5l7 7-7 7-1.4-1.4 4.6-4.6H4z" },
  { id: "warning", name: "Warnung", path: "M12 2 1 21h22zm-1 6h2v7h-2zm0 9h2v2h-2z" },
  { id: "home", name: "Haus", path: "M12 3 2 12h3v8h5v-6h4v6h5v-8h3z" },
  { id: "bolt", name: "Blitz", path: "M13 2 4 14h6l-1 8 9-12h-6z" },
  { id: "speech", name: "Sprechblase", path: "M4 3h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H10l-5 4v-4H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z" },
  { id: "circle", name: "Kreis", path: "M12 2a10 10 0 1 0 0 20 10 10 0 1 0 0-20z" },
  { id: "pin", name: "Ortsmarke", path: "M12 2a7 7 0 0 0-7 7c0 5.2 7 13 7 13s7-7.8 7-13a7 7 0 0 0-7-7zm0 4.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5z" },
];

/** Transform that places a symbol of `size` user units centred on (cx, cy). */
export function symbolTransform(cx: number, cy: number, size: number): string {
  const round = (n: number) => Math.round(n * 1000) / 1000;
  const scale = size / SYMBOL_GRID;
  return `translate(${round(cx - size / 2)} ${round(cy - size / 2)}) scale(${round(scale)})`;
}
