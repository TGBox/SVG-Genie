import { createMemo, For, onMount, Show, type JSX } from "solid-js";
import { normalizeWithCanvas } from "../core/color";
import { CompositeCommand, SetAttributesCommand, SetPropertyCommand, SetTextCommand } from "../core/commands";
import type { Command } from "../core/history";
import {
  effectiveValue,
  resolveProperty,
  type PaintProperty,
  type Resolution,
  type StyleRule,
} from "../core/styleResolver";
import { elementLabel } from "./labels";

export type ArrangeDirection = "front" | "forward" | "backward" | "back";

interface PropertiesPanelProps {
  element: Element;
  /** All selected elements (including `element`); style changes apply to each of them. */
  targets: readonly Element[];
  root: Element;
  rules: readonly StyleRule[];
  revision: number;
  onCommand: (command: Command) => void;
  onSelect: (element: Element) => void;
  onDelete: () => void;
  onDuplicate: () => void;
  onArrange: (direction: ArrangeDirection) => void;
  /** Focus the text field, e.g. right after a text element was created. */
  focusText: boolean;
}

/** Editable geometry attributes per element type. */
const GEOMETRY: Record<string, readonly (readonly [string, string])[]> = {
  rect: [["x", "X"], ["y", "Y"], ["width", "Breite"], ["height", "Höhe"], ["rx", "Eckenradius"]],
  circle: [["cx", "Mitte X"], ["cy", "Mitte Y"], ["r", "Radius"]],
  ellipse: [["cx", "Mitte X"], ["cy", "Mitte Y"], ["rx", "Radius X"], ["ry", "Radius Y"]],
  line: [["x1", "Start X"], ["y1", "Start Y"], ["x2", "Ende X"], ["y2", "Ende Y"]],
  text: [["x", "X"], ["y", "Y"]],
  image: [["x", "X"], ["y", "Y"], ["width", "Breite"], ["height", "Höhe"]],
  use: [["x", "X"], ["y", "Y"]],
};

const FONT_FAMILIES = ["sans-serif", "serif", "monospace", "Segoe UI", "Arial", "Verdana", "Georgia", "Times New Roman", "Courier New"];

function describeSource(resolution: Resolution): string {
  const source = resolution.source;
  switch (source.kind) {
    case "default":
      return "Standardwert";
    case "inline-style":
      return resolution.inherited ? `geerbt von ${elementLabel(source.element)} (Inline-Stil)` : "Inline-Stil";
    case "stylesheet":
      return resolution.inherited ? `geerbt von ${elementLabel(source.element)} (CSS)` : `CSS-Regel „${source.selector}“`;
    case "attribute":
      return resolution.inherited ? `geerbt von ${elementLabel(source.element)}` : "Attribut";
  }
}

/** True when the element sets the value itself, so it can be reset to inherit again. */
function isOwnValue(resolution: Resolution): boolean {
  return !resolution.inherited && (resolution.source.kind === "attribute" || resolution.source.kind === "inline-style");
}

export function PropertiesPanel(props: PropertiesPanelProps) {
  const resolve = (property: PaintProperty) =>
    createMemo(() => {
      void props.revision;
      return resolveProperty(props.element, property, props.rules, props.root);
    });

  const fill = resolve("fill");
  const stroke = resolve("stroke");
  const strokeWidth = resolve("stroke-width");
  const dashArray = resolve("stroke-dasharray");
  const lineCap = resolve("stroke-linecap");
  const lineJoin = resolve("stroke-linejoin");
  const opacity = resolve("opacity");
  const fontSize = resolve("font-size");
  const fontFamily = resolve("font-family");
  const fontWeight = resolve("font-weight");

  const isText = () => props.element.localName === "text" || props.element.localName === "tspan";
  /** Text content, or null if the element has child elements (e.g. several tspans). */
  const textContent = createMemo(() => {
    void props.revision;
    return props.element.children.length === 0 ? (props.element.textContent ?? "") : null;
  });
  const attribute = (name: string) => {
    void props.revision;
    return props.element.getAttribute(name) ?? "";
  };
  const setAttribute = (name: string, value: string) =>
    props.onCommand(new SetAttributesCommand(props.element, new Map([[name, value.trim() === "" ? null : value.trim()]]), "Geometrie ändern"));

  /** Sets a property on every selected element, each written where it takes effect for that element. */
  const set = (property: PaintProperty, resolution: Resolution, value: string | null) => {
    const commands = props.targets.flatMap((element) => {
      const own = element === props.element ? resolution : resolveProperty(element, property, props.rules, props.root);
      if (value !== null && value === effectiveValue(own, property) && !own.inherited) return [];
      // Resetting removes the value where it is actually stored.
      const target = value === null && own.source.kind === "inline-style" ? "inline-style" : own.writeTarget;
      return [new SetPropertyCommand(element, property, value, target)];
    });
    if (commands.length === 1) props.onCommand(commands[0]);
    else if (commands.length > 1) props.onCommand(new CompositeCommand(commands, `${commands[0].label} (${commands.length} Elemente)`));
  };

  const width = () => Number.parseFloat(effectiveValue(strokeWidth(), "stroke-width")) || 1;

  const dashPresets = () => {
    const w = width();
    return [
      { label: "Durchgezogen", value: "none" },
      { label: "Gestrichelt", value: `${w * 4} ${w * 2}` },
      { label: "Gepunktet", value: `${w} ${w}` },
    ];
  };

  const parentElement = () => (props.element !== props.root ? props.element.parentElement : null);

  return (
    <div class="properties">
      <header class="panel-header">
        <span class="element-name">
          {elementLabel(props.element)}
          <Show when={props.targets.length > 1}>
            <span class="muted"> + {props.targets.length - 1} weitere</span>
          </Show>
        </span>
        <Show when={parentElement()}>
          {(parent) => (
            <button class="link" title="Übergeordnetes Element auswählen" onClick={() => props.onSelect(parent())}>
              ↑ {elementLabel(parent())}
            </button>
          )}
        </Show>
      </header>

      <Show when={isText() && textContent() !== null}>
        <TextContentRow
          value={textContent()!}
          focus={props.focusText}
          onSet={(text) => text !== textContent() && props.onCommand(new SetTextCommand(props.element, text))}
        />
      </Show>

      <Show when={GEOMETRY[props.element.localName]}>
        {(fields) => (
          <div class="prop-row">
            <label class="prop-label">Position und Größe</label>
            <div class="geometry-grid">
              <For each={fields()}>
                {([name, label]) => (
                  <label>
                    <span>{label}</span>
                    <input type="number" step="any" value={attribute(name)} onChange={(e) => setAttribute(name, e.currentTarget.value)} />
                  </label>
                )}
              </For>
            </div>
          </div>
        )}
      </Show>

      <Show when={isText()}>
        <Row label="Schriftgröße" resolution={fontSize()} onReset={() => set("font-size", fontSize(), null)}>
          <input
            type="number"
            min="0"
            step="any"
            value={Number.parseFloat(effectiveValue(fontSize(), "font-size")) || ""}
            onChange={(e) => e.currentTarget.value !== "" && set("font-size", fontSize(), e.currentTarget.value)}
          />
        </Row>
        <Row label="Schriftart" resolution={fontFamily()} onReset={() => set("font-family", fontFamily(), null)}>
          <input
            type="text"
            class="narrow"
            list="font-families"
            value={effectiveValue(fontFamily(), "font-family")}
            onChange={(e) => e.currentTarget.value.trim() && set("font-family", fontFamily(), e.currentTarget.value.trim())}
          />
          <datalist id="font-families">
            <For each={FONT_FAMILIES}>{(family) => <option value={family} />}</For>
          </datalist>
        </Row>
        <Row label="Schriftstärke" resolution={fontWeight()} onReset={() => set("font-weight", fontWeight(), null)}>
          <select value={effectiveValue(fontWeight(), "font-weight")} onChange={(e) => set("font-weight", fontWeight(), e.currentTarget.value)}>
            <option value="normal">Normal</option>
            <option value="bold">Fett</option>
            <option value="300">Leicht (300)</option>
            <option value="600">Halbfett (600)</option>
          </select>
        </Row>
      </Show>

      <PaintRow label="Füllung" property="fill" resolution={fill()} onSet={(v) => set("fill", fill(), v)} />
      <PaintRow label="Strich" property="stroke" resolution={stroke()} onSet={(v) => set("stroke", stroke(), v)} />

      <Row label="Strichdicke" resolution={strokeWidth()} onReset={() => set("stroke-width", strokeWidth(), null)}>
        <input
          type="number"
          min="0"
          step="0.5"
          value={effectiveValue(strokeWidth(), "stroke-width")}
          onChange={(e) => e.currentTarget.value !== "" && set("stroke-width", strokeWidth(), e.currentTarget.value)}
        />
      </Row>

      <Row label="Strichart" resolution={dashArray()} onReset={() => set("stroke-dasharray", dashArray(), null)}>
        <select
          value={dashPresets().find((p) => p.value === effectiveValue(dashArray(), "stroke-dasharray"))?.value ?? "custom"}
          onChange={(e) => e.currentTarget.value !== "custom" && set("stroke-dasharray", dashArray(), e.currentTarget.value)}
        >
          <For each={dashPresets()}>{(preset) => <option value={preset.value}>{preset.label}</option>}</For>
          <option value="custom" disabled>
            Benutzerdefiniert
          </option>
        </select>
        <input
          type="text"
          class="narrow"
          title="Muster: Strich- und Lückenlängen"
          value={effectiveValue(dashArray(), "stroke-dasharray")}
          onChange={(e) => set("stroke-dasharray", dashArray(), e.currentTarget.value.trim() || "none")}
        />
      </Row>

      <Row label="Linienenden" resolution={lineCap()} onReset={() => set("stroke-linecap", lineCap(), null)}>
        <select value={effectiveValue(lineCap(), "stroke-linecap")} onChange={(e) => set("stroke-linecap", lineCap(), e.currentTarget.value)}>
          <option value="butt">Flach</option>
          <option value="round">Rund</option>
          <option value="square">Eckig</option>
        </select>
      </Row>

      <Row label="Linienecken" resolution={lineJoin()} onReset={() => set("stroke-linejoin", lineJoin(), null)}>
        <select value={effectiveValue(lineJoin(), "stroke-linejoin")} onChange={(e) => set("stroke-linejoin", lineJoin(), e.currentTarget.value)}>
          <option value="miter">Spitz</option>
          <option value="round">Rund</option>
          <option value="bevel">Abgeschrägt</option>
        </select>
      </Row>

      <Row label="Deckkraft" resolution={opacity()} onReset={() => set("opacity", opacity(), null)}>
        <input
          type="range"
          min="0"
          max="1"
          step="0.05"
          value={effectiveValue(opacity(), "opacity")}
          onChange={(e) => set("opacity", opacity(), e.currentTarget.value)}
        />
        <span class="value">{Math.round(Number(effectiveValue(opacity(), "opacity")) * 100)} %</span>
      </Row>

      <Show when={props.element !== props.root}>
        <div class="prop-row">
          <label class="prop-label">Anordnen</label>
          <div class="arrange-row">
            <button title="Ganz nach hinten (Pos1)" onClick={() => props.onArrange("back")}>⤓</button>
            <button title="Eine Ebene nach hinten (Bild ab)" onClick={() => props.onArrange("backward")}>↓</button>
            <button title="Eine Ebene nach vorne (Bild auf)" onClick={() => props.onArrange("forward")}>↑</button>
            <button title="Ganz nach vorne (Ende)" onClick={() => props.onArrange("front")}>⤒</button>
          </div>
        </div>
      </Show>

      <div class="button-row">
        <button onClick={() => props.onDuplicate()}>
          Duplizieren <kbd>Strg+D</kbd>
        </button>
        <button class="danger" onClick={() => props.onDelete()}>
          Löschen <kbd>Entf</kbd>
        </button>
      </div>
    </div>
  );
}

function Row(props: { label: string; resolution: Resolution; onReset: () => void; children: JSX.Element }) {
  return (
    <div class="prop-row">
      <label class="prop-label">{props.label}</label>
      <div class="prop-controls">{props.children}</div>
      <div class="prop-source">
        <span>{describeSource(props.resolution)}</span>
        <Show when={isOwnValue(props.resolution)}>
          <button class="link" title="Eigenen Wert entfernen und wieder erben" onClick={() => props.onReset()}>
            zurücksetzen
          </button>
        </Show>
      </div>
    </div>
  );
}

/** The browser's screen colour picker (Chromium/WebView2), if available. */
interface EyeDropperApi {
  open(): Promise<{ sRGBHex: string }>;
}
const screenPipetteAvailable = "EyeDropper" in window;

export async function pickFromScreen(): Promise<string | null> {
  if (!screenPipetteAvailable) return null;
  const EyeDropper = (window as unknown as { EyeDropper: new () => EyeDropperApi }).EyeDropper;
  try {
    return (await new EyeDropper().open()).sRGBHex;
  } catch {
    return null; // cancelled with Escape
  }
}

function PaintRow(props: {
  label: string;
  property: "fill" | "stroke";
  resolution: Resolution;
  onSet: (value: string | null) => void;
}) {
  const value = () => effectiveValue(props.resolution, props.property);
  const hex = () => normalizeWithCanvas(value());
  const enabled = () => value() !== "none";
  // Remembers the last colour so that re-enabling restores it.
  let lastColor = "#000000";

  return (
    <Row label={props.label} resolution={props.resolution} onReset={() => props.onSet(null)}>
      <input
        type="checkbox"
        title={enabled() ? "Entfernen (none)" : "Aktivieren"}
        checked={enabled()}
        onChange={(e) => {
          if (!e.currentTarget.checked) lastColor = hex() ?? lastColor;
          props.onSet(e.currentTarget.checked ? lastColor : "none");
        }}
      />
      <input
        type="color"
        disabled={!enabled()}
        value={hex() ?? "#000000"}
        onChange={(e) => {
          lastColor = e.currentTarget.value;
          props.onSet(e.currentTarget.value);
        }}
      />
      <input
        type="text"
        class="narrow"
        value={value()}
        title="Beliebiger CSS-Wert, z. B. #ff0000, red, none, url(#verlauf)"
        onChange={(e) => e.currentTarget.value.trim() && props.onSet(e.currentTarget.value.trim())}
      />
      <Show when={screenPipetteAvailable}>
        <button class="pipette" title="Farbe vom Bildschirm aufnehmen (auch aus anderen Programmen)" onClick={() => pickFromScreen().then((c) => c && props.onSet(c))}>
          ⌖
        </button>
      </Show>
    </Row>
  );
}

function TextContentRow(props: { value: string; focus: boolean; onSet: (text: string) => void }) {
  let input!: HTMLInputElement;
  onMount(() => {
    if (props.focus) queueMicrotask(() => (input.focus(), input.select()));
  });
  return (
    <div class="prop-row">
      <label class="prop-label">Text</label>
      <div class="prop-controls">
        <input
          ref={input}
          type="text"
          class="narrow"
          value={props.value}
          onChange={(e) => props.onSet(e.currentTarget.value)}
          onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
        />
      </div>
    </div>
  );
}
