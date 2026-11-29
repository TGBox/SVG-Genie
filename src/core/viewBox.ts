/** Size of the drawing in its own user units (viewBox, else width/height). */
export interface DrawingSize {
  width: number;
  height: number;
}

export function drawingSize(root: Element): DrawingSize | null {
  const viewBox = root.getAttribute("viewBox")?.trim().split(/[\s,]+/).map(Number);
  if (viewBox && viewBox.length === 4 && viewBox[2] > 0 && viewBox[3] > 0) {
    return { width: viewBox[2], height: viewBox[3] };
  }
  const width = Number.parseFloat(root.getAttribute("width") ?? "");
  const height = Number.parseFloat(root.getAttribute("height") ?? "");
  return width > 0 && height > 0 ? { width, height } : null;
}
