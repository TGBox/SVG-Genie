import { batch, createEffect, createMemo, createSignal, For, onCleanup, onMount, Show } from "solid-js";
import { normalizeWithCanvas } from "./core/color";
import {
  CompositeCommand,
  DeleteElementCommand,
  InsertElementCommand,
  MoveElementCommand,
  ReplaceElementCommand,
  SetAttributesCommand,
  SetPropertyCommand,
} from "./core/commands";
import { normalizeWithCanvas as normalizeColor } from "./core/color";
import { collectPalette, elementsUsing, ReplaceColorCommand, type PaletteEntry } from "./core/palette";
import { cornerNode, deleteNode, smoothNode, type NodeRef } from "./core/nodeEdit";
import { GEOMETRY_ATTRIBUTES, shapeToPathData } from "./core/pathBuild";
import { parsePath, serializePath, type Subpath } from "./core/pathData";
import type { BooleanOperation } from "./core/geometry";
import type { OperationResult } from "./core/operations";
import { alignOffsets, ArrangeError, distributeOffsets, groupElements, transformElements, ungroupElements, type Alignment } from "./core/arrange";
import { copyAsSvg, parseClipboard, placePasted } from "./core/clipboard";
import type { Matrix } from "./core/flatten";
import { screenMatrix } from "./core/outline";
import { mirror, rotation } from "./core/transform";

/** Geometry (Clipper) is loaded on first use so it does not slow down the start. */
const loadOperations = () => import("./core/operations");
import { History, type Command } from "./core/history";
import { niceNumber, type NewShapeStyle, type ShapeSpec, type Tool } from "./core/shapes";
import { collectStyleRules, effectiveValue, resolveProperty, type StyleRule } from "./core/styleResolver";
import { blankSvgSource, stripEditorAttributes, SVG_NAMESPACE, SvgDocument } from "./core/svgDocument";
import { symbolTransform, type SymbolDefinition } from "./core/symbols";
import { translateTransform } from "./core/transform";
import { drawingSize } from "./core/viewBox";
import {
  confirmDiscard,
  exportIco,
  guardWindowClose,
  isTauri,
  launchFile,
  onSvgDropped,
  openFileDialog,
  readFile,
  saveFileAs,
  setWindowTitle,
  writeFile,
  type FileEncoding,
  type OpenedFile,
} from "./platform/files";
import { Canvas, type CanvasApi, type InsertPosition } from "./ui/Canvas";
import { IcoExportDialog } from "./ui/IcoExportDialog";
import { ColorPalette } from "./ui/ColorPalette";
import { LayerTree } from "./ui/LayerTree";
import { NewFileDialog } from "./ui/NewFileDialog";
import { PropertiesPanel, type ArrangeDirection } from "./ui/PropertiesPanel";
import { Section } from "./ui/Section";
import { SymbolPicker } from "./ui/SymbolPicker";
import { isTextEntry } from "./ui/keyboard";

interface Session {
  doc: SvgDocument;
  history: History;
  path: string | null;
  name: string;
  encoding: FileEncoding;
}

interface Status {
  text: string;
  kind: "info" | "error";
}

const TOOLS: readonly { tool: Tool; icon: string; label: string; key: string }[] = [
  { tool: "select", icon: "↖", label: "Auswählen und verschieben", key: "V" },
  { tool: "rect", icon: "▭", label: "Rechteck (Umschalt: Quadrat)", key: "R" },
  { tool: "ellipse", icon: "◯", label: "Ellipse (Umschalt: Kreis)", key: "E" },
  { tool: "line", icon: "╱", label: "Linie (Umschalt: 45°-Schritte)", key: "L" },
  { tool: "text", icon: "T", label: "Text", key: "T" },
  { tool: "pen", icon: "✒", label: "Zeichenstift: Klicken = Ecke, Ziehen = Kurve, Enter/Doppelklick = fertig, Klick auf Startpunkt = schließen", key: "P" },
  { tool: "freehand", icon: "✎", label: "Freihand", key: "F" },
  { tool: "node", icon: "◇", label: "Knoten bearbeiten (Doppelklick auf Pfad: Knoten einfügen)", key: "N" },
  { tool: "fill", icon: "🪣", label: "Farbeimer: geschlossenen Bereich mit der Füllfarbe füllen", key: "K" },
  { tool: "picker", icon: "💧", label: "Pipette: Füllfarbe eines Elements auf die Auswahl übertragen (Umschalt: Strichfarbe)", key: "D" },
];

/** Elements that can hold drawn shapes. */
const CONTAINERS = new Set(["svg", "g", "a"]);
/** Subtrees that are not rendered directly; new shapes must not land there. */
const NON_RENDERED = "defs, clipPath, mask, pattern, symbol, marker";

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

export function App() {
  const [session, setSession] = createSignal<Session | null>(null);
  const [selected, setSelected] = createSignal<Element | null>(null);
  const [revision, setRevision] = createSignal(0);
  const [status, setStatus] = createSignal<Status | null>(null);
  const [tool, setTool] = createSignal<Tool>("select");
  const [shapeStyle, setShapeStyle] = createSignal<NewShapeStyle>({ fill: "#4f9dff", stroke: "none", strokeWidth: 2 });
  const [dialog, setDialog] = createSignal<"new" | "ico" | "symbols" | null>(null);
  /** The text element just created, whose text field should get the focus. */
  const [freshText, setFreshText] = createSignal<Element | null>(null);
  /** The node selected in node-editing mode. */
  const [activeNode, setActiveNode] = createSignal<NodeRef | null>(null);
  let canvas: CanvasApi | null = null;

  /** Further selected elements besides `selected` (Shift+click or selection frame). */
  const [extras, setExtras] = createSignal<Element[]>([]);

  /** Replaces the whole selection; the first element is the one shown in the properties panel. */
  function setSelection(elements: readonly Element[]) {
    batch(() => {
      if (elements[0] !== selected()) setActiveNode(null);
      setSelected(elements[0] ?? null);
      setExtras(elements.slice(1));
    });
  }

  /** Selects an element; with `additive`, toggles it in the multi-selection instead. */
  function select(element: Element | null, additive = false) {
    const primary = selected();
    if (!additive || !element || !primary) return setSelection(element ? [element] : []);
    if (element === session()?.doc.root) return;
    if (element === primary) return setSelection(extras());
    setExtras((list) => (list.includes(element) ? list.filter((e) => e !== element) : [...list, element]));
  }

  /** Adds elements from a selection frame (or replaces the selection). */
  function selectMany(elements: readonly Element[], additive: boolean) {
    const current = additive ? selection() : [];
    setSelection([...current, ...elements.filter((element) => !current.includes(element))]);
  }

  /** All selected elements that are still in the document. */
  const selection = () => {
    void revision();
    const primary = selected();
    return primary ? [primary, ...extras()].filter((element) => element.isConnected || session()?.doc.root.contains(element)) : [];
  };

  const bump = () => setRevision((r) => r + 1);
  const dirty = createMemo(() => {
    void revision();
    return session()?.history.isDirty ?? false;
  });
  const history = () => session()?.history ?? null;
  /** CSS rules of the document's <style> blocks; re-read after every change (colours may be replaced there). */
  const rules = createMemo<StyleRule[]>(() => {
    void revision();
    const root = session()?.doc.root;
    return root ? collectStyleRules(root) : [];
  });
  const showError = (error: unknown) => setStatus({ text: errorText(error), kind: "error" });
  const info = (text: string) => setStatus({ text, kind: "info" });

  /** A size in user units that looks reasonable for the drawing (about 1/100 of its edge). */
  function unit(): number {
    const root = session()?.doc.root;
    const size = root && drawingSize(root);
    return size ? niceNumber(Math.min(size.width, size.height) / 100) : 1;
  }

  async function load(file: OpenedFile) {
    if (dirty() && !(await confirmDiscard("Es gibt ungespeicherte Änderungen. Verwerfen und andere Datei öffnen?"))) return false;
    try {
      const doc = SvgDocument.parse(file.text);
      setSession({ doc, history: new History(), path: file.path, name: file.name, encoding: file.encoding });
      setSelection([]);
      setShapeStyle((s) => ({ ...s, strokeWidth: unit() }));
      bump();
      info(doc.preservesFormatting ? `${file.name} geöffnet` : "Hinweis: Diese Datei wird beim Speichern komplett neu formatiert.");
      return true;
    } catch (error) {
      showError(error);
      return false;
    }
  }

  const openPath = (path: string) => readFile(path).then(load, showError);
  const openDialog = () => openFileDialog().then((file) => file && load(file), showError);

  async function createNew(width: number, height: number) {
    setDialog(null);
    if (await load({ path: null, name: "Unbenannt.svg", text: blankSvgSource(width, height), encoding: "utf8" })) {
      info(`Neue Zeichenfläche ${width} × ${height}`);
    }
  }

  async function saveAs() {
    const s = session();
    if (!s) return;
    try {
      const path = await saveFileAs(s.name, s.doc.serialize(), s.encoding);
      if (path) setSession({ ...s, path, name: path.split(/[\\/]/).pop() ?? s.name });
      if (path || !isTauri) {
        s.history.markSaved();
        bump();
        info("Gespeichert");
      }
    } catch (error) {
      showError(error);
    }
  }

  async function save() {
    const s = session();
    if (!s) return;
    if (!s.path || !isTauri) return saveAs();
    try {
      await writeFile(s.path, s.doc.serialize(), s.encoding);
      s.history.markSaved();
      bump();
      info("Gespeichert");
    } catch (error) {
      showError(error);
    }
  }

  async function runIcoExport(sizes: number[]) {
    const s = session();
    if (!s) return;
    setDialog(null);
    try {
      const path = await exportIco(s.name.replace(/\.svg$/i, "") + ".ico", s.doc.serialize(), sizes);
      if (path) info(`Icon exportiert: ${path}`);
    } catch (error) {
      showError(error);
    }
  }

  function execute(command: Command) {
    history()?.execute(command);
    bump();
    info(command.label);
  }

  function afterHistoryStep(command: Command | null) {
    if (!command) return;
    // Elements removed by undo/redo leave the selection.
    setSelection(selection().filter((element) => element.isConnected));
    bump();
    info(command.label);
  }
  const undo = () => afterHistoryStep(history()?.undo() ?? null);
  const redo = () => afterHistoryStep(history()?.redo() ?? null);

  /** New elements go into the selected group, or right above the selected element. */
  function insertPosition(): InsertPosition | null {
    const root = session()?.doc.root;
    if (!root) return null;
    const element = selected();
    if (!element || element.closest(NON_RENDERED)) return { container: root, before: null };
    if (CONTAINERS.has(element.localName)) return { container: element, before: null };
    const parent = element.parentElement;
    if (parent && CONTAINERS.has(parent.localName)) return { container: parent, before: element.nextSibling };
    return { container: root, before: null };
  }

  function insert(element: Element, position: InsertPosition, label: string) {
    execute(new InsertElementCommand(position.container, element, position.before, label));
    setSelection([element]);
    info(label);
  }

  function createShape(spec: ShapeSpec, position: InsertPosition) {
    const element = document.createElementNS(SVG_NAMESPACE, spec.tag);
    for (const [name, value] of Object.entries(spec.attributes)) element.setAttribute(name, value);
    if (spec.text !== undefined) element.textContent = spec.text;
    if (spec.tag === "text") {
      // Set before selecting, so the properties panel focuses the text field when it opens.
      setFreshText(element);
      setTool("select");
    }
    insert(element, position, `${spec.tag === "text" ? "Text" : "Form"} eingefügt`);
  }

  /** Adds a pen or freehand path; open paths get a stroke so they stay visible. */
  function createPath(d: string, closed: boolean, position: InsertPosition) {
    const style = shapeStyle();
    const path = document.createElementNS(SVG_NAMESPACE, "path");
    path.setAttribute("d", d);
    const strokeColor = style.stroke !== "none" ? style.stroke : closed ? "none" : style.fill === "none" ? "#000000" : style.fill;
    path.setAttribute("fill", closed ? style.fill : "none");
    if (strokeColor !== "none") {
      path.setAttribute("stroke", strokeColor);
      path.setAttribute("stroke-width", String(style.strokeWidth));
      path.setAttribute("stroke-linecap", "round");
      path.setAttribute("stroke-linejoin", "round");
    }
    insert(path, position, "Pfad gezeichnet");
  }

  function editPath(path: Element, d: string, label: string) {
    execute(new SetAttributesCommand(path, new Map([["d", d]]), label));
  }

  /** Applies a node operation to the active node of the selected path. */
  function editActiveNode(operation: (subpaths: Subpath[], ref: NodeRef) => Subpath[], label: string) {
    const path = selected();
    const ref = activeNode();
    if (!path || !ref) return;
    try {
      editPath(path, serializePath(operation(parsePath(path.getAttribute("d") ?? ""), ref)), label);
    } catch (error) {
      showError(error);
    }
  }

  /** Replaces a basic shape by an equivalent path, keeping all other attributes. */
  function convertToPath() {
    const element = selected();
    const d = element && shapeToPathData(element);
    if (!element || !d) return;
    const path = document.createElementNS(SVG_NAMESPACE, "path");
    const geometry = GEOMETRY_ATTRIBUTES[element.localName] ?? [];
    for (const attribute of Array.from(element.attributes)) {
      if (!geometry.includes(attribute.name)) path.setAttribute(attribute.name, attribute.value);
    }
    path.setAttribute("d", d);
    execute(new ReplaceElementCommand(element, path, "In Pfad umgewandelt"));
    setSelection([path]);
  }

  const canConvert = () => {
    void revision();
    const element = selected();
    return element !== null && extras().length === 0 && element.localName in GEOMETRY_ATTRIBUTES;
  };

  /** Runs a geometry operation; the result replaces the sources and becomes the selection. */
  async function runOperation(operation: (ops: Awaited<ReturnType<typeof loadOperations>>) => OperationResult) {
    const ops = await loadOperations();
    try {
      const { path, command } = operation(ops);
      execute(command);
      setSelection([path]);
    } catch (error) {
      if (error instanceof ops.OperationError) setStatus({ text: error.message, kind: "error" });
      else showError(error);
    }
  }

  const combine = (operation: BooleanOperation) => runOperation((ops) => ops.combineShapes(operation, selection()));

  function fillAt(point: { x: number; y: number }) {
    const root = session()?.doc.root;
    if (!root) return;
    const fill = shapeStyle().fill === "none" ? "#000000" : shapeStyle().fill;
    void runOperation((ops) => ops.fillEnclosedArea(root, point, fill));
  }

  function insertSymbol(symbol: SymbolDefinition) {
    setDialog(null);
    const position = insertPosition();
    const root = session()?.doc.root;
    if (!position || !root || !canvas) return;
    const center = canvas.visibleCenterIn(position.container) ?? { x: 0, y: 0 };
    const visibleEdge = Math.min(root.getBoundingClientRect().width, root.getBoundingClientRect().height);
    const size = niceNumber((visibleEdge / 4) * canvas.pixelSizeIn(position.container));
    const path = document.createElementNS(SVG_NAMESPACE, "path");
    path.setAttribute("d", symbol.path);
    path.setAttribute("transform", symbolTransform(center.x, center.y, size));
    path.setAttribute("fill", shapeStyle().fill === "none" ? "#000000" : shapeStyle().fill);
    insert(path, position, `Symbol „${symbol.name}“ eingefügt`);
  }

  /** The selected elements that can be moved, copied or deleted: not the root, and not inside another selected element. */
  function outermostSelection(): Element[] {
    const root = session()?.doc.root;
    const list = selection().filter((element) => element !== root && element.parentElement);
    return list.filter((element) => !list.some((other) => other !== element && other.contains(element)));
  }

  /** Moves elements by offsets given in each element's parent coordinates, as one step. */
  function moveElements(moves: readonly { element: Element; dx: number; dy: number }[]) {
    if (moves.length === 0) return;
    const commands = moves.map(
      ({ element, dx, dy }) => new SetAttributesCommand(element, new Map([["transform", translateTransform(element.getAttribute("transform"), dx, dy)]]), "Verschieben"),
    );
    execute(commands.length === 1 ? commands[0] : new CompositeCommand(commands, "Verschieben"));
  }

  function duplicateSelected() {
    const originals = outermostSelection();
    if (originals.length === 0) return;
    const offset = unit() * 2;
    const copies = originals.map((element) => {
      const copy = element.cloneNode(true) as Element;
      stripEditorAttributes(copy);
      for (const withId of [copy, ...Array.from(copy.querySelectorAll("[id]"))]) withId.removeAttribute("id");
      const transform = translateTransform(copy.getAttribute("transform"), offset, offset);
      if (transform) copy.setAttribute("transform", transform);
      return { copy, command: new InsertElementCommand(element.parentElement!, copy, element.nextSibling, "Dupliziert") };
    });
    execute(copies.length === 1 ? copies[0].command : new CompositeCommand(copies.map((c) => c.command), "Dupliziert"));
    setSelection(copies.map((c) => c.copy));
  }

  function moveElement(element: Element, parent: Element, before: Node | null, label?: string) {
    execute(new MoveElementCommand(element, parent, before, label));
    setSelection([element]);
  }

  /** Changes the stacking order among siblings (later siblings are drawn on top). */
  function arrange(direction: ArrangeDirection) {
    const element = selected();
    const parent = element?.parentElement;
    if (!element || !parent || element === session()?.doc.root) return;
    const next = element.nextElementSibling;
    const previous = element.previousElementSibling;
    const target =
      direction === "front" ? (next ? { before: null } : null)
      : direction === "forward" ? (next ? { before: next.nextSibling } : null)
      : direction === "backward" ? (previous ? { before: previous } : null)
      : previous ? { before: parent.firstElementChild } : null;
    const labels = { front: "Ganz nach vorne", forward: "Nach vorne", backward: "Nach hinten", back: "Ganz nach hinten" };
    if (target) moveElement(element, parent, target.before, labels[direction]);
  }

  function deleteSelected() {
    const elements = outermostSelection();
    if (elements.length === 0) {
      if (selected()) setStatus({ text: "Das Wurzelelement kann nicht gelöscht werden.", kind: "error" });
      return;
    }
    setSelection([]);
    const commands = elements.map((element) => new DeleteElementCommand(element));
    execute(commands.length === 1 ? commands[0] : new CompositeCommand(commands, `${commands.length} Elemente gelöscht`));
  }

  /** Colours used in the document, most used first. */
  const palette = createMemo<PaletteEntry[]>(() => {
    void revision();
    const root = session()?.doc.root;
    return root ? collectPalette(root, normalizeColor) : [];
  });

  function replaceColor(entry: PaletteEntry, color: string) {
    if (color.toLowerCase() === entry.color) return;
    execute(new ReplaceColorCommand(entry, color, normalizeColor));
  }

  function selectColor(entry: PaletteEntry) {
    const root = session()?.doc.root;
    if (!root) return;
    const elements = elementsUsing(entry, root);
    setTool("select");
    setSelection(elements);
    info(elements.length > 0 ? `${elements.length} Elemente mit ${entry.color} ausgewählt` : `${entry.color} wird nur in Verläufen verwendet`);
  }

  /** Pipette: takes the fill (or stroke) of `source` and applies it to the selection and to new shapes. */
  function pickColor(source: Element | null, stroke: boolean) {
    if (!source) return;
    const root = session()?.doc.root;
    const property = stroke ? "stroke" : "fill";
    let value = effectiveValue(resolveProperty(source, property, rules(), root), property);
    // A shape without fill gives its stroke colour instead, and vice versa.
    if (value === "none") value = effectiveValue(resolveProperty(source, stroke ? "fill" : "stroke", rules(), root), stroke ? "fill" : "stroke");
    const color = normalizeColor(value);
    if (!color) {
      setStatus({ text: `Diese Farbe lässt sich nicht übernehmen (${value}).`, kind: "error" });
      return;
    }
    setShapeStyle((style) => (stroke ? { ...style, stroke: color } : { ...style, fill: color }));
    const targets = selection().filter((element) => element !== source && element !== root);
    if (targets.length === 0) {
      info(`${color} als ${stroke ? "Strich" : "Füllung"} für neue Formen übernommen`);
      return;
    }
    const commands = targets.map((element) => new SetPropertyCommand(element, property, color, resolveProperty(element, property, rules(), root).writeTarget));
    execute(new CompositeCommand(commands, `${stroke ? "Strich" : "Füllung"} ${color} übernommen`));
  }

  /** Point in client (screen) coordinates → user coordinates of `element`. */
  function clientToUser(element: Element, x: number, y: number) {
    const matrix = (element as SVGGraphicsElement).getScreenCTM?.();
    if (!matrix) return null;
    const p = new DOMPoint(x, y).matrixTransform(matrix.inverse());
    return { x: p.x, y: p.y };
  }

  /** Bounding box of elements on screen. */
  function screenBounds(elements: readonly Element[]) {
    const rects = elements.map((element) => element.getBoundingClientRect());
    const left = Math.min(...rects.map((r) => r.left));
    const top = Math.min(...rects.map((r) => r.top));
    return { x: left, y: top, width: Math.max(...rects.map((r) => r.right)) - left, height: Math.max(...rects.map((r) => r.bottom)) - top };
  }

  function arrangeAction(action: () => void) {
    try {
      action();
    } catch (error) {
      if (error instanceof ArrangeError) setStatus({ text: error.message, kind: "error" });
      else showError(error);
    }
  }

  const groupSelection = () =>
    arrangeAction(() => {
      const { group, command } = groupElements(outermostSelection());
      execute(command);
      setSelection([group]);
    });

  const ungroupSelection = () =>
    arrangeAction(() => {
      const { children, command } = ungroupElements(outermostSelection());
      execute(command);
      setSelection(children);
    });

  /** Rotates (degrees) or mirrors the selection around the centre of its bounding box. */
  function turnSelection(kind: "rotate-left" | "rotate-right" | "flip-horizontal" | "flip-vertical") {
    const elements = outermostSelection();
    if (elements.length === 0) return;
    const box = screenBounds(elements);
    const cx = box.x + box.width / 2;
    const cy = box.y + box.height / 2;
    const labels = { "rotate-left": "Gegen den Uhrzeigersinn drehen", "rotate-right": "Im Uhrzeigersinn drehen", "flip-horizontal": "Horizontal spiegeln", "flip-vertical": "Vertikal spiegeln" };
    execute(
      transformElements(
        elements,
        (element) => {
          const center = clientToUser(element.parentElement!, cx, cy);
          if (!center) return null;
          if (kind === "rotate-left") return rotation(-90, center.x, center.y);
          if (kind === "rotate-right") return rotation(90, center.x, center.y);
          return mirror(kind === "flip-horizontal", center.x, center.y);
        },
        labels[kind],
      ),
    );
  }

  /** Screen-pixel offsets → moves in each element's parent coordinates. */
  function moveByScreenOffsets(elements: readonly Element[], offsets: readonly { dx: number; dy: number }[], label: string) {
    const moves = elements.flatMap((element, i) => {
      const matrix = (element.parentElement as SVGGraphicsElement | null)?.getScreenCTM?.();
      if (!matrix) return [];
      const inverse = matrix.inverse();
      const { dx, dy } = offsets[i];
      // Only the linear part applies to a distance.
      return [{ element, dx: inverse.a * dx + inverse.c * dy, dy: inverse.b * dx + inverse.d * dy }];
    }).filter((move) => Math.abs(move.dx) + Math.abs(move.dy) > 1e-9);
    if (moves.length === 0) return;
    moveElements(moves);
    info(label);
  }

  function alignSelection(alignment: Alignment) {
    const elements = outermostSelection();
    if (elements.length < 2) return;
    const boxes = elements.map((element) => screenBounds([element]));
    moveByScreenOffsets(elements, alignOffsets(boxes, alignment), "Ausgerichtet");
  }

  function distributeSelection(horizontal: boolean) {
    const elements = outermostSelection();
    if (elements.length < 3) return;
    const boxes = elements.map((element) => screenBounds([element]));
    moveByScreenOffsets(elements, distributeOffsets(boxes, horizontal), "Verteilt");
  }

  // Clipboard: SVG text, so copies also work between files and with other programs.
  let lastCopy = "";
  let pasteCount = 0;

  function copySelection(event: ClipboardEvent, cut: boolean) {
    const root = session()?.doc.root;
    const elements = outermostSelection();
    if (!root || elements.length === 0 || isTextEntry(document.activeElement)) return;
    event.preventDefault();
    lastCopy = copyAsSvg(elements, root, (parent) => screenMatrix(parent, root));
    pasteCount = 0;
    event.clipboardData?.setData("text/plain", lastCopy);
    if (cut) deleteSelected();
    info(`${elements.length} ${elements.length === 1 ? "Element" : "Elemente"} ${cut ? "ausgeschnitten" : "kopiert"}`);
  }

  function paste(event: ClipboardEvent) {
    const root = session()?.doc.root;
    if (!root || isTextEntry(document.activeElement)) return;
    const text = event.clipboardData?.getData("text/plain") ?? "";
    const content = parseClipboard(text);
    if (!content) {
      setStatus({ text: "Die Zwischenablage enthält kein SVG.", kind: "error" });
      return;
    }
    event.preventDefault();
    const position = insertPosition()!;
    // Pasting the same copy again shifts it a bit each time, like Duplizieren.
    const offset = text === lastCopy ? ++pasteCount * unit() * 2 : 0;
    const containerToRoot: Matrix | null = position.container === root ? null : screenMatrix(position.container, root);
    const placed = placePasted(content, root, containerToRoot, offset);
    const commands = [];
    if (placed.definitions.length > 0) {
      let defs = Array.from(root.children).find((child) => child.localName === "defs") ?? null;
      if (!defs) {
        defs = document.createElementNS(SVG_NAMESPACE, "defs");
        commands.push(new InsertElementCommand(root, defs, root.firstChild, "Einfügen"));
      }
      for (const definition of placed.definitions) commands.push(new InsertElementCommand(defs, definition, null, "Einfügen"));
    }
    for (const element of placed.elements) commands.push(new InsertElementCommand(position.container, element, position.before, "Einfügen"));
    execute(new CompositeCommand(commands, `${placed.elements.length} ${placed.elements.length === 1 ? "Element" : "Elemente"} eingefügt`));
    setSelection(placed.elements);
  }

  function toggleHidden(element: Element) {
    element.toggleAttribute("data-sg-hidden");
    bump();
  }

  function onKeyDown(event: KeyboardEvent) {
    if (dialog() === "new" || dialog() === "ico") return;
    const typing =
      isTextEntry(event.target);
    const key = event.key.toLowerCase();
    if (event.ctrlKey || event.metaKey) {
      const action =
        key === "o" ? openDialog
        : key === "n" ? () => setDialog("new")
        : key === "s" && event.shiftKey ? saveAs
        : key === "s" ? save
        : !typing && key === "z" && event.shiftKey ? redo
        : !typing && key === "z" ? undo
        : !typing && key === "y" ? redo
        : !typing && key === "d" ? duplicateSelected
        : !typing && key === "g" && event.shiftKey ? ungroupSelection
        : !typing && key === "g" ? groupSelection
        : null;
      if (action) {
        event.preventDefault();
        void action();
      }
      return;
    }
    if (typing || event.altKey) return;

    const arrows: Record<string, [number, number]> = { arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, -1], arrowdown: [0, 1] };
    const toolForKey = TOOLS.find((t) => t.key.toLowerCase() === key);
    if (key in arrows && outermostSelection().length > 0) {
      event.preventDefault();
      const step = unit() * (event.shiftKey ? 10 : 1);
      const [dx, dy] = arrows[key];
      moveElements(outermostSelection().map((element) => ({ element, dx: dx * step, dy: dy * step })));
    } else if (event.key === "PageUp" || event.key === "PageDown" || event.key === "Home" || event.key === "End") {
      event.preventDefault();
      arrange(({ PageUp: "forward", PageDown: "backward", Home: "back", End: "front" } as const)[event.key]);
    } else if (event.key === "1" && session()) {
      canvas?.actualSize();
    } else if (event.key === "3" && session()) {
      if (selection().length > 0) canvas?.zoomToElements(selection());
    } else if (toolForKey && session()) {
      setTool(toolForKey.tool);
    } else if (event.key === "Delete" || event.key === "Backspace") {
      event.preventDefault();
      deleteSelected();
    } else if (event.key === "Escape") {
      if (tool() !== "select") setTool("select");
      else setSelection([]);
    }
  }

  // Registered synchronously: cleanups added after an await would have no owner.
  let unlistenDrop: (() => void) | null = null;
  onCleanup(() => unlistenDrop?.());

  onMount(async () => {
    window.addEventListener("keydown", onKeyDown);
    const onCopy = (event: ClipboardEvent) => copySelection(event, false);
    const onCut = (event: ClipboardEvent) => copySelection(event, true);
    document.addEventListener("copy", onCopy);
    document.addEventListener("cut", onCut);
    document.addEventListener("paste", paste);
    onCleanup(() => {
      window.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("copy", onCopy);
      document.removeEventListener("cut", onCut);
      document.removeEventListener("paste", paste);
    });
    try {
      await guardWindowClose(dirty);
      unlistenDrop = await onSvgDropped(openPath);
      const initial = await launchFile();
      if (initial) await openPath(initial);
    } catch (error) {
      showError(error);
    }
  });

  createEffect(() => {
    const s = session();
    void setWindowTitle(s ? `${dirty() ? "• " : ""}${s.name} – SVG-Genie` : "SVG-Genie");
  });

  // In the browser build, files arrive via HTML drag and drop instead of Tauri events.
  async function onBrowserDrop(event: DragEvent) {
    event.preventDefault();
    const file = event.dataTransfer?.files[0];
    if (!isTauri && file) await load({ path: null, name: file.name, text: await file.text(), encoding: "utf8" });
  }

  const updateStyle = (patch: Partial<NewShapeStyle>) => setShapeStyle((s) => ({ ...s, ...patch }));

  return (
    <div class="app" onDragOver={(e) => e.preventDefault()} onDrop={onBrowserDrop}>
      <header class="toolbar">
        <span class="brand">SVG-Genie</span>
        <button onClick={() => setDialog("new")} title="Neue Datei (Strg+N)">Neu</button>
        <button onClick={openDialog} title="Öffnen (Strg+O)">Öffnen</button>
        <button onClick={save} disabled={!session()} title="Speichern (Strg+S)">Speichern</button>
        <button onClick={saveAs} disabled={!session()} title="Speichern unter (Strg+Umschalt+S)">Speichern unter…</button>
        <button onClick={() => setDialog("ico")} disabled={!session() || !isTauri} title={isTauri ? "Als Windows-Icon exportieren" : "Nur in der Desktop-App"}>
          ICO-Export
        </button>
        <span class="separator" />
        <button
          onClick={undo}
          disabled={(void revision(), !history()?.canUndo)}
          title={`Rückgängig: ${(void revision(), history()?.nextUndo?.label ?? "")} (Strg+Z)`}
        >
          ↶
        </button>
        <button
          onClick={redo}
          disabled={(void revision(), !history()?.canRedo)}
          title={`Wiederholen: ${(void revision(), history()?.nextRedo?.label ?? "")} (Strg+Y)`}
        >
          ↷
        </button>
        <span class="file-name">
          {session()?.name ?? ""}
          <Show when={dirty()}> •</Show>
        </span>
      </header>

      <div class="toolstrip">
        <For each={TOOLS}>
          {(entry) => (
            <button
              class="tool"
              classList={{ active: tool() === entry.tool }}
              disabled={!session()}
              title={`${entry.label} (${entry.key})`}
              onClick={() => setTool(entry.tool)}
            >
              {entry.icon}
            </button>
          )}
        </For>
        <div class="symbol-anchor">
          <button class="tool" disabled={!session()} title="Symbol einfügen" onClick={() => setDialog(dialog() === "symbols" ? null : "symbols")}>
            ★
          </button>
          <Show when={dialog() === "symbols"}>
            <SymbolPicker onPick={insertSymbol} onClose={() => setDialog(null)} />
          </Show>
        </div>
        <span class="separator" />
        <span class="muted">Neue Formen:</span>
        <label class="style-option" title="Füllung neuer Formen">
          <input type="checkbox" checked={shapeStyle().fill !== "none"} onChange={(e) => updateStyle({ fill: e.currentTarget.checked ? "#4f9dff" : "none" })} />
          Füllung
          <input
            type="color"
            disabled={shapeStyle().fill === "none"}
            value={normalizeWithCanvas(shapeStyle().fill) ?? "#4f9dff"}
            onInput={(e) => updateStyle({ fill: e.currentTarget.value })}
          />
        </label>
        <label class="style-option" title="Strich neuer Formen">
          <input type="checkbox" checked={shapeStyle().stroke !== "none"} onChange={(e) => updateStyle({ stroke: e.currentTarget.checked ? "#000000" : "none" })} />
          Strich
          <input
            type="color"
            disabled={shapeStyle().stroke === "none"}
            value={normalizeWithCanvas(shapeStyle().stroke) ?? "#000000"}
            onInput={(e) => updateStyle({ stroke: e.currentTarget.value })}
          />
        </label>
        <label class="style-option" title="Strichdicke neuer Formen und Linien">
          Dicke
          <input
            type="number"
            min="0"
            step="any"
            value={shapeStyle().strokeWidth}
            onChange={(e) => updateStyle({ strokeWidth: Math.max(0, Number(e.currentTarget.value) || 0) })}
          />
        </label>
      </div>

      <aside class="sidebar left">
        <section class="sidebar-section layers">
          <h2>Ebenen</h2>
          <Show when={session()}>
            {(s) => (
              <LayerTree
                root={s().doc.root}
                selected={selected()}
                extraSelected={extras()}
                revision={revision()}
                onSelect={select}
                onToggleHidden={toggleHidden}
                onMove={(element, parent, before) => moveElement(element, parent, before)}
              />
            )}
          </Show>
        </section>
        <Show when={session()}>
          <section class="sidebar-section colors">
            <h2>Farben im Dokument</h2>
            <ColorPalette entries={palette()} onReplace={replaceColor} onSelect={selectColor} />
          </section>
        </Show>
      </aside>

      <main class="canvas-area">
        <Canvas
          root={session()?.doc.root ?? null}
          selected={selected()}
          revision={revision()}
          tool={tool()}
          newShapeStyle={shapeStyle()}
          insertPosition={insertPosition}
          defaultFontSize={() => unit() * 8}
          onSelect={select}
          extraSelected={extras()}
          onFillAt={fillAt}
          onMoved={moveElements}
          onSelectMany={selectMany}
          onPick={pickColor}
          onRotated={(rotations) => {
            const byElement = new Map(rotations.map((r) => [r.element, r.matrix]));
            execute(transformElements([...byElement.keys()], (element) => byElement.get(element) ?? null, "Drehen"));
          }}
          onResized={(element, changes) => execute(new SetAttributesCommand(element, changes, "Größe ändern"))}
          onCreate={createShape}
          onReady={(api) => (canvas = api)}
          onCreatePath={createPath}
          onPathEdited={editPath}
          onToolChange={setTool}
          activeNode={activeNode()}
          onActiveNode={setActiveNode}
        />
      </main>

      <aside class="sidebar right">
        <h2>Eigenschaften</h2>
        <Show when={tool() === "node" && selected()?.localName === "path"}>
          <div class="node-tools">
            <span class="prop-label">Knoten</span>
            <Show when={activeNode()} fallback={<p class="hint">Knoten anklicken und ziehen; Doppelklick auf den Umriss fügt einen ein. Alt beim Ziehen eines Griffs: Ecke.</p>}>
              <div class="arrange-row">
                <button onClick={() => editActiveNode(smoothNode, "Knoten glätten")} title="Knoten glätten">Glatt</button>
                <button onClick={() => editActiveNode(cornerNode, "Ecke")} title="Griffe einziehen: Ecke">Ecke</button>
                <button
                  class="danger"
                  title="Knoten löschen (Entf)"
                  onClick={() => {
                    editActiveNode(deleteNode, "Knoten löschen");
                    setActiveNode(null);
                  }}
                >
                  Löschen
                </button>
              </div>
            </Show>
          </div>
        </Show>
        <Show when={tool() === "node" && canConvert()}>
          <p class="hint">Nur Pfade haben Knoten.</p>
          <button class="wide-button" onClick={convertToPath}>
            In Pfad umwandeln
          </button>
        </Show>
        <Show when={outermostSelection().length > 0 && tool() === "select"}>
          <Section id="arrange" title="Anordnen">
            <div class="arrange-row">
              <button title="90° gegen den Uhrzeigersinn" onClick={() => turnSelection("rotate-left")}>⟲</button>
              <button title="90° im Uhrzeigersinn" onClick={() => turnSelection("rotate-right")}>⟳</button>
              <button title="Horizontal spiegeln" onClick={() => turnSelection("flip-horizontal")}>⇋</button>
              <button title="Vertikal spiegeln" onClick={() => turnSelection("flip-vertical")}>⇵</button>
              <button title="Gruppieren (Strg+G)" onClick={groupSelection}>▣</button>
              <button title="Gruppierung aufheben (Strg+Umschalt+G)" disabled={!outermostSelection().some((e) => e.localName === "g")} onClick={ungroupSelection}>
                ▢
              </button>
            </div>
            <Show when={outermostSelection().length > 1}>
              <div class="arrange-row">
                <button title="Links ausrichten" onClick={() => alignSelection("left")}>⇤</button>
                <button title="Horizontal zentrieren" onClick={() => alignSelection("center")}>↔</button>
                <button title="Rechts ausrichten" onClick={() => alignSelection("right")}>⇥</button>
                <button title="Oben ausrichten" onClick={() => alignSelection("top")}>⤒</button>
                <button title="Vertikal zentrieren" onClick={() => alignSelection("middle")}>↕</button>
                <button title="Unten ausrichten" onClick={() => alignSelection("bottom")}>⤓</button>
              </div>
            </Show>
            <Show when={outermostSelection().length > 2}>
              <div class="arrange-row">
                <button title="Horizontal gleichmäßig verteilen" onClick={() => distributeSelection(true)}>Horizontal verteilen</button>
                <button title="Vertikal gleichmäßig verteilen" onClick={() => distributeSelection(false)}>Vertikal verteilen</button>
              </div>
            </Show>
          </Section>
        </Show>
        <Show when={selection().length > 0 && tool() !== "node"}>
          <Section id="geometry" title={<>Geometrie <span class="muted">{selection().length > 1 ? `· ${selection().length} Elemente` : "· Umschalt+Klick für mehr"}</span></>}>
            <div class="arrange-row">
              <button disabled={selection().length < 2} title="Vereinigen: alle Flächen zu einer" onClick={() => combine("union")}>∪</button>
              <button disabled={selection().length < 2} title="Differenz: unterste Form minus die übrigen" onClick={() => combine("difference")}>∖</button>
              <button disabled={selection().length < 2} title="Schnittmenge: nur die gemeinsame Fläche" onClick={() => combine("intersection")}>∩</button>
              <button disabled={selection().length < 2} title="Ausschluss: nur Flächen, die sich nicht überlappen" onClick={() => combine("exclusion")}>⊻</button>
            </div>
            <div class="arrange-row">
              <button title="Striche in Flächen umwandeln und alles Berührende verbinden" onClick={() => runOperation((ops) => ops.joinStrokes(selection()))}>
                Striche verbinden
              </button>
              <Show when={canConvert()}>
                <button title="Für Knotenbearbeitung in einen Pfad umwandeln" onClick={convertToPath}>
                  In Pfad umwandeln
                </button>
              </Show>
            </div>
          </Section>
        </Show>
        <Show when={session() && selected()} keyed fallback={<p class="hint">Ein Element im Bild oder in den Ebenen anklicken.</p>}>
          <PropertiesPanel
            element={selected()!}
            targets={selection()}
            root={session()!.doc.root}
            rules={rules()}
            revision={revision()}
            focusText={freshText() === selected()}
            onCommand={execute}
            onSelect={(element) => select(element)}
            onDelete={deleteSelected}
            onDuplicate={duplicateSelected}
            onArrange={arrange}
          />
        </Show>
      </aside>

      <footer class="statusbar">
        <span classList={{ error: status()?.kind === "error" }}>{status()?.text ?? "Bereit"}</span>
        <span class="muted">Mausrad: Zoom · Leertaste + Ziehen: Verschieben · Pfeiltasten: Nudge · 0: Einpassen</span>
      </footer>

      <Show when={dialog() === "new"}>
        <NewFileDialog onCreate={createNew} onClose={() => setDialog(null)} />
      </Show>
      <Show when={dialog() === "ico" && session()}>
        {(s) => <IcoExportDialog svg={s().doc.serialize()} onExport={runIcoExport} onClose={() => setDialog(null)} />}
      </Show>
    </div>
  );
}
