# SVG-Genie

Ein schneller, schlanker SVG-Editor für die alltäglichen Handgriffe: Farben ändern, Strichdicke und Strichart anpassen, Teile löschen. Ohne Ladezeiten, ohne Werbung.

## Funktionen

## **Bearbeiten (Stufe 1)**

- SVG öffnen (Dialog, Drag & Drop, „Öffnen mit…“), neue Datei mit Größen-Vorlagen
- Zoomen (Mausrad) und Verschieben (Leertaste oder mittlere Maustaste + Ziehen), `0` passt ein
- Auswahl per Klick im Bild oder im Ebenenbaum, Umschalt+Klick für mehrere, Rahmen aufziehen wählt alle vollständig umschlossenen Formen; „↑“ wählt das übergeordnete Element
- Farbe, Strich, Verschieben, Pfeiltasten, Duplizieren und Löschen wirken auf alle ausgewählten Elemente
- Kopieren, Ausschneiden, Einfügen (Strg+C/X/V) als SVG-Text: funktioniert zwischen Dateien und mit anderen Programmen; Position, Gruppen-Transformationen und benutzte Verläufe kommen mit
- Gruppieren (Strg+G) und Gruppierung aufheben (Strg+Umschalt+G), dabei bleiben Aussehen, Transformation und geerbter Stil erhalten
- Drehen mit dem Drehgriff über der Auswahl (Umschalt: 15°-Schritte) oder um 90°, horizontal und vertikal spiegeln
- Ausrichten (links, Mitte, rechts, oben, Mitte, unten) und gleichmäßig verteilen bei Mehrfachauswahl
- Zoom: 1 = 100 %, 3 = auf die Auswahl, 0 = ganze Zeichnung
- Füllung, Strich, Strichdicke, Strichart, Linienenden, Linienecken, Deckkraft; Herkunft jedes Werts sichtbar (Attribut, Inline-Stil, CSS-Regel, geerbt von …)
- Verschieben per Ziehen oder Pfeiltasten (Umschalt: 10×), Duplizieren, Löschen, Ebenen nur in der Ansicht ausblenden
- Größe ändern über 8 Ziehpunkte (Umschalt: Seitenverhältnis halten); Rechteck, Ellipse, Kreis, Linie und Bild bekommen direkt neue Maße, andere Elemente eine Skalierung
- Ebenen per Drag & Drop umsortieren oder in Gruppen verschieben; Anordnen nach vorne/hinten
- Rückgängig/Wiederholen

## **Farben**

- **Farben im Dokument** (links unten): alle verwendeten Farben mit Anzahl – aus Attributen, Inline-Stilen, CSS-Regeln und Verlaufsstopps, dazu Formen ohne Füllung („Standard“-Schwarz)
- Klick auf das Farbfeld: Farbe **überall ersetzen** (ein Rückgängig-Schritt, auch in `<style>`-Regeln)
- Klick auf die Zeile: alle Elemente mit dieser Farbe auswählen
- **Pipette (D):** Klick auf ein Element überträgt seine Füllfarbe auf die Auswahl und auf neue Formen (Umschalt: Strichfarbe)
- **Bildschirm-Pipette** (⌖ neben Füllung und Strich): Farbe von irgendwo auf dem Bildschirm aufnehmen, auch aus anderen Programmen

## **Zeichnen (Stufe 2)**

- Werkzeuge Rechteck (R), Ellipse (E), Linie (L), Text (T); Umschalt erzeugt Quadrat, Kreis oder 45°-Linien
- Neue Formen landen in der ausgewählten Gruppe bzw. direkt über dem ausgewählten Element, auch in transformierten Gruppen an der richtigen Stelle
- Stil neuer Formen (Füllung, Strich, Dicke) in der Werkzeugleiste
- Symbol-Bibliothek (★) mit 12 eingebauten Symbolen
- Text: Inhalt, Schriftgröße, Schriftart, Schriftstärke; Positions- und Größenfelder für Rechteck, Kreis, Ellipse, Linie, Text

## **Pfade (Stufe 3)**

- Zeichenstift (P): Klicken setzt Ecken, Ziehen erzeugt Kurven mit Griffen; Klick auf den Startpunkt schließt den Pfad, Enter oder Doppelklick beendet ihn offen, Rücktaste nimmt den letzten Punkt zurück, Esc bricht ab
- Freihand (F): Striche werden automatisch vereinfacht und geglättet
- Knotenwerkzeug (N, oder Doppelklick auf einen Pfad): Knoten und Bézier-Griffe ziehen, glatte Knoten bleiben glatt (Alt: Ecke), Doppelklick auf den Umriss fügt Knoten ein, Entf löscht den gewählten Knoten, „Glatt“/„Ecke“ ändern den Knotentyp
- „In Pfad umwandeln“ für Rechteck, Kreis, Ellipse, Linie, Polygon und Polylinie
- Pfaddaten werden vollständig gelesen (alle SVG-Befehle, auch kompakte Schreibweisen) und beim Bearbeiten absolut geschrieben

## **Geometrie (Stufe 4)**

- Vereinigen, Differenz (unterste Form minus die übrigen), Schnittmenge, Ausschluss
- „Striche verbinden“: Striche werden zu Flächen, alles Berührende wird ein einziger Pfad (auch einzeln nutzbar als „Strich in Pfad umwandeln“)
- Farbeimer (K): füllt den geschlossenen Bereich unter dem Mauszeiger, der von Flächen und Strichen begrenzt wird, mit der Füllfarbe für neue Formen; die neue Fläche landet unter den begrenzenden Linien
- Kurven werden für diese Operationen fein in Geradenstücke zerlegt; die Ergebnisse bestehen aus Geraden

## **Speichern und Export**

- **Minimaler Diff:** geänderte Attribute, geänderter Text, gelöschte, neue und verschobene Elemente werden gezielt im Quelltext geändert, alles andere bleibt Byte für Byte erhalten (inkl. Kodierung UTF-8, UTF-8 mit BOM, ISO-8859-1). Verschobene Elemente behalten ihre ursprüngliche Schreibweise. Abgesichert durch einen Zufallstest mit 30 Szenarien.
- **ICO-Export** (Rust/resvg) mit wählbaren Größen von 16 bis 256 px und Vorschau

## Tech-Stack

- **Frontend:** TypeScript (strict), [Solid](https://www.solidjs.com/), Vite
- **Backend:** Rust, [Tauri 2](https://tauri.app/) (Datei-I/O, Kodierung, Dialoge)
- **Tests:** Vitest (jsdom), Playwright (Oberfläche in Chromium) und `cargo test`
- **CI/CD:** GitHub Actions

## Voraussetzungen (Windows)

- Node.js ≥ 22
- Rust (stable) über [rustup](https://rustup.rs/)
- Microsoft C++ Build Tools und WebView2 (unter Windows 10/11 meist vorhanden), siehe [Tauri-Voraussetzungen](https://tauri.app/start/prerequisites/)

## Setup & Ausführung

```bash
npm install
npm run app        # Desktop-App im Entwicklungsmodus (Tauri)
npm run dev        # Nur die Oberfläche im Browser (ohne Dateisystem, Speichern = Download)
npm test           # Frontend-Tests (Vitest)
npm run e2e        # Oberflächentests im Browser (Playwright; beim ersten Mal: npx playwright install chromium)
npm run typecheck
npm run app:build  # Installer bauen (NSIS/MSI) inkl. Dateizuordnung für .svg
```

Rust-Tests: `cd src-tauri && cargo test`

## Release

Jeder Versions-Tag (`v*`, legen die Git-Hooks beim Commit an) startet nach `git push --follow-tags` den Workflow **Release**: Er baut auf Windows den Installer (`.msi` und `-setup.exe`) und legt einen Release-Entwurf auf GitHub an. Den Entwurf prüfen und veröffentlichen. Ein Testbuild ohne Tag lässt sich im Tab *Actions* über „Run workflow“ starten; die Installer liegen dann als Artefakt am Lauf.

## Tastenkürzel

| Kürzel | Aktion |
| --- | --- |
| Strg+N | Neue Datei |
| Strg+O | Öffnen |
| Strg+S / Strg+Umschalt+S | Speichern / Speichern unter |
| Strg+Z / Strg+Y | Rückgängig / Wiederholen |
| V, R, E, L, T | Auswählen, Rechteck, Ellipse, Linie, Text |
| P, F, N, K, D | Zeichenstift, Freihand, Knoten, Farbeimer, Pipette |
| Umschalt+Klick | Element zur Auswahl hinzufügen/entfernen |
| Pfeiltasten (Umschalt) | Element um 1 (10) Einheiten verschieben |
| Strg+C / Strg+X / Strg+V | Kopieren / Ausschneiden / Einfügen |
| Strg+D | Duplizieren |
| Strg+G / Strg+Umschalt+G | Gruppieren / Gruppierung aufheben |
| Bild auf / Bild ab | Eine Ebene nach vorne / hinten |
| Ende / Pos1 | Ganz nach vorne / hinten |
| Entf | Ausgewähltes Element löschen |
| Esc | Werkzeug beenden bzw. Auswahl aufheben |
| 0 / 1 / 3 | Einpassen / 100 % / Auswahl |

## Aufbau

```text
src/core/        Logik ohne UI: Quelltext-Map, Attribut-Patches, Dokument, Style-Resolver, Befehle, Verlauf, Pfade, Geometrie (Clipper)
src/ui/          Solid-Komponenten: Canvas, Ebenenbaum, Eigenschaften, Dialoge, Symbole
src/platform/    Dateizugriff (Tauri bzw. Browser-Fallback)
src-tauri/       Rust-Backend: Datei-I/O mit Kodierung, ICO-Export
tests/fixtures/  Echte SVG-Dateien als Testkorpus
e2e/             Oberflächentests (Playwright)
```

Das Projekt-Konzept steht im One-Pager; alle vier Stufen der Roadmap sind umgesetzt, dazu das Farb-Paket.
