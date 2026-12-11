#!/usr/bin/env node
/** Smoke-check NOV LM2 text → structured fields (no Next runtime). */
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const pdf = process.argv[2] || path.join(root, "forms", "testreportjar.pdf");
const extract = spawnSync("python3", [path.join(root, "scripts", "extract-pdf-text.py"), pdf], {
  encoding: "utf8",
  maxBuffer: 8 * 1024 * 1024,
});
if (extract.status !== 0) {
  console.error(extract.stderr || "extract failed");
  process.exit(1);
}

const { parseNovPdfText } = await import(path.join(root, "src/lib/novParse.ts"));
const parsed = parseNovPdfText(extract.stdout);
if (!parsed) {
  console.error("parse failed");
  process.exit(1);
}
console.log(JSON.stringify(parsed, null, 2));
if (parsed.kind === "hydraulic_test") {
  const need = ["operator", "toolSerial", "pushForceHighLbf", "pullForceHighLbf"];
  for (const k of need) {
    if (!parsed[k]) {
      console.error(`missing ${k}`);
      process.exit(1);
    }
  }
}
console.log("ok");
