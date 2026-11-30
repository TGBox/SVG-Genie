import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/** Reads a real-world SVG from tests/fixtures (paths are relative to the project root). */
export const fixture = (name: string): string => readFileSync(resolve("tests/fixtures", name), "utf8");
