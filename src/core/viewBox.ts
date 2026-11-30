/** Size of the drawing in its own user units (viewBox, else width/height). */
export interface DrawingSize {
  width: number;
  height: number;
}

export const DEFAULT_STAGE_SIZE: DrawingSize = { width: 300, height: 150 };

function parseAbsoluteLength(value: string | null): number {
  const trimmed = value?.trim() ?? "";
  if (!trimmed || trimmed.endsWith("%")) return Number.NaN;
  return Number.parseFloat(trimmed);
}

export function drawingSize(root: Element): DrawingSize | null {
  const viewBox = root.getAttribute("viewBox")?.trim().split(/[\s,]+/).map(Number);
  if (
    viewBox &&
    viewBox.length === 4 &&
    Number.isFinite(viewBox[2]) &&
    Number.isFinite(viewBox[3]) &&
    viewBox[2] > 0 &&
    viewBox[3] > 0
  ) {
    return { width: viewBox[2], height: viewBox[3] };
  }
  const width = parseAbsoluteLength(root.getAttribute("width"));
  const height = parseAbsoluteLength(root.getAttribute("height"));
  return Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0 ? { width, height } : null;
}

/**
 * Pixel size for the stage wrapper when an <svg> without intrinsic dimensions
 * collapses to 0x0 inside a shrink-to-fit container. Scales sub-pixel viewBoxes
 * up proportionally so the wrapper never rounds down to 0px.
 */
export function stageFallbackSize(root: Element): DrawingSize {
  const size = drawingSize(root) ?? DEFAULT_STAGE_SIZE;
  const minSide = Math.min(size.width, size.height);
  if (minSide >= 1) return size;
  const scale = 1 / minSide;
  return { width: size.width * scale, height: size.height * scale };
}
