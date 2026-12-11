/** Parse NOV LM2 computer-generated jar/torque PDFs into structured fields. */

export type NovJarTest = {
  kind: "hydraulic_test";
  operator: string;
  date: string;
  jobNo: string;
  toolDescription: string;
  toolSerial: string;
  logMasterSn: string;
  torqueMasterSn: string;
  consoleSn: string;
  pushForceHighLbf: string;
  pushForceLowLbf: string;
  pushTimeHighS: string;
  pushTimeLowS: string;
  pullForceHighLbf: string;
  pullForceLowLbf: string;
  pullTimeHighS: string;
  pullTimeLowS: string;
};

export type NovTorqueLog = {
  kind: "torque_log";
  operator: string;
  date: string;
  toolDescription: string;
  toolSerial: string;
  jobNo: string;
  logMasterSn: string;
  torqueMasterSn: string;
  consoleSn: string;
  connections: { name: string; targetLbFt: string; loggedLbFt: string }[];
};

export type NovParseResult = NovJarTest | NovTorqueLog;

function clean(s: string) {
  return s.replace(/\u0000/g, "").replace(/[ \t]+/g, " ").trim();
}

function linesOf(text: string) {
  return text
    .split(/\r?\n/)
    .map(clean)
    .filter(Boolean);
}

function normLabel(s: string) {
  return s
    .toUpperCase()
    .replace(/™/g, "")
    .replace(/[.:]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function isExactLabel(line: string, labels: string[]) {
  const up = normLabel(line);
  return labels.some((l) => normLabel(l) === up);
}

function afterLabelBlock(lines: string[], labels: string[]): string[] {
  // Exact label lines only (avoids matching "Date: 2026..." in digital signatures via startsWith).
  let last = -1;
  for (let i = 0; i < lines.length; i++) {
    if (/^(JAR TEST METRICS|TORQUE LOG|LOGGED TORQUE|DIGITALLY SIGNED)/i.test(lines[i])) break;
    if (isExactLabel(lines[i], labels)) last = i;
  }
  if (last < 0) return [];
  const values: string[] = [];
  for (let i = last + 1; i < lines.length; i++) {
    if (isExactLabel(lines[i], labels)) break;
    if (
      /^(JAR TEST|TORQUE LOG|LOGGED TORQUE|HIGH|LOW|CONNECTION|#|DIGITALLY SIGNED|LOG MASTER|TORQUEMASTER|CONSOLE S)/i.test(
        lines[i],
      )
    ) {
      break;
    }
    values.push(lines[i]);
    if (values.length >= labels.length + 4) break;
  }
  return values;
}

function pickOperator(values: string[]) {
  return (
    values.find(
      (v) =>
        /^[A-Za-z][A-Za-z .'-]{1,60}$/.test(v) &&
        !/JAR|HYDRAULIC|DRILL|TORQUE|DEFAULT|CONSOLE|MASTER/i.test(v),
    ) || ""
  );
}

function pickDate(values: string[]) {
  return (
    values.find((v) =>
      /\d{1,2}\s+[A-Za-z]{3}\s+\d{2}/.test(v) ||
      /\d{4}[./-]\d{1,2}[./-]\d{1,2}/.test(v),
    ) || ""
  );
}

function pickSerial(values: string[], text: string) {
  for (const v of values) {
    const m = v.match(/^\(([A-Z]\d{3,}[A-Z0-9\-]*)\)$/i) || v.match(/\(([A-Z]\d{3,}[A-Z0-9\-]*)\)/i);
    if (m) return m[1];
  }
  return text.match(/\(([A-Z]\d{3,}[A-Z0-9\-]*)\)/i)?.[1] || "";
}

function nums(text: string): string[] {
  return (text.match(/-?\d[\d,]*(?:\.\d+)?/g) || []).map((n) => n.replace(/,/g, ""));
}

export function detectNovReportKind(text: string): "hydraulic_test" | "torque_log" | null {
  const t = text.toUpperCase();
  if (t.includes("JAR TEST REPORT") || t.includes("JAR TEST METRICS")) return "hydraulic_test";
  if (t.includes("TORQUE LOG")) return "torque_log";
  return null;
}

export function parseNovJarTest(text: string): NovJarTest | null {
  const lines = linesOf(text);
  if (!lines.some((l) => /JAR TEST REPORT/i.test(l))) return null;

  // Header values appear as a block after label-only lines. Blank JOB NO. is omitted by LM2.
  const headerVals = afterLabelBlock(lines, [
    "OPERATOR",
    "DATE",
    "JOB NO",
    "JOB NO.",
    "TOOL",
    "TOOL S/N",
    "TOOL S/N.",
  ]);
  const operator = pickOperator(headerVals);
  const date = pickDate(headerVals);
  const toolLine =
    headerVals.find((v) => /\([A-Z]\d{3,}[A-Z0-9\-]*\)/i.test(v) && /JAR|DRILL|HYDRO/i.test(v)) ||
    "";
  const toolDescription =
    headerVals.find((v) => /HYDRAULIC-JAR|DRILLINGJAR|HYDRAULIC|MECHANICAL/i.test(v) && v !== toolLine) ||
    toolLine ||
    headerVals.find((v) => /JAR/i.test(v)) ||
    "";
  const toolSerial = pickSerial(headerVals, text);

  // Only treat a value as job no when it is not operator/date/tool/serial.
  const jobNo =
    headerVals.find((v) => {
      if (!v || v === operator || v === date || v === toolLine || v === toolDescription) return false;
      if (/^\([A-Z]\d/i.test(v)) return false;
      if (pickDate([v]) || pickOperator([v])) return false;
      if (/HYDRAULIC|DRILLING|JAR|DEFAULT|LM2-/i.test(v)) return false;
      return /^[A-Z0-9][A-Z0-9\-_/ ]{1,40}$/i.test(v);
    }) || "";

  const equipVals = afterLabelBlock(lines, [
    "LOG MASTER",
    "LOG MASTER II S/N",
    "LOG MASTER™ II S/N",
    "TORQUEMASTER",
    "TORQUEMASTER S/N",
    "CONSOLE S/N",
  ]);
  const lm = text.match(/LM2-\d+/i)?.[0] || equipVals.find((v) => /LM2-/i.test(v)) || "";
  const torqueMasterSn =
    equipVals.find((v) => !/LM2-/i.test(v) && v !== lm) || "DEFAULT";
  const consoleSn =
    equipVals.filter((v) => v !== lm && v !== torqueMasterSn).pop() || "DEFAULT";

  // Metrics: after "Push Force" collect number pairs
  const allNums = nums(
    text.slice(Math.max(0, text.toUpperCase().indexOf("JAR TEST METRICS"))),
  );
  // Expect push force h/l, push time h/l, pull force h/l, pull time h/l
  const [
    pushForceHighLbf = "",
    pushForceLowLbf = "",
    pushTimeHighS = "",
    pushTimeLowS = "",
    pullForceHighLbf = "",
    pullForceLowLbf = "",
    pullTimeHighS = "",
    pullTimeLowS = "",
  ] = allNums;

  if (!toolSerial && !pushForceHighLbf) return null;

  return {
    kind: "hydraulic_test",
    operator,
    date,
    jobNo,
    toolDescription,
    toolSerial: toolSerial.replace(/[()]/g, "").trim(),
    logMasterSn: lm,
    torqueMasterSn,
    consoleSn,
    pushForceHighLbf,
    pushForceLowLbf,
    pushTimeHighS,
    pushTimeLowS,
    pullForceHighLbf,
    pullForceLowLbf,
    pullTimeHighS,
    pullTimeLowS,
  };
}

export function parseNovTorqueLog(text: string): NovTorqueLog | null {
  const lines = linesOf(text);
  if (!lines.some((l) => /TORQUE LOG/i.test(l))) return null;

  const headerVals = afterLabelBlock(lines, [
    "OPERATOR",
    "DATE",
    "TOOL DESC",
    "TOOL DESC.",
    "TOOL S/N",
    "TOOL S/N.",
    "JOB NO",
    "JOB NO.",
  ]);
  const operator = pickOperator(headerVals);
  const date = pickDate(headerVals);
  const toolDescription =
    headerVals.find((v) => /JAR|HYDRA|DRILL|MECH/i.test(v)) || "(HYDRA JAR)";
  let toolSerial = pickSerial(headerVals, text).replace(/[()]/g, "").trim();
  if (!toolSerial) {
    const any = text.match(/\bA\d{3,}[A-Z0-9\-]*/i);
    if (any) toolSerial = any[0];
  }
  const jobNo =
    headerVals.find((v) => {
      if (!v || v === operator || v === date || v === toolDescription) return false;
      if (/^\(?[A-Z]\d/i.test(v) || /JAR|HYDRA|DEFAULT|LM2-/i.test(v)) return false;
      if (pickDate([v]) || pickOperator([v])) return false;
      return true;
    }) || "";

  const equipVals = afterLabelBlock(lines, [
    "LOG MASTER",
    "TORQUEMASTER",
    "CONSOLE S/N",
  ]);
  const lm = text.match(/LM2-\d+/i)?.[0] || equipVals[0] || "";

  // Connection rows: NAME  target  logged  — scanned PDFs may lack text; best-effort from digit lines
  const connections: NovTorqueLog["connections"] = [];
  for (const line of lines) {
    // e.g. "DRIVE CYLINDER - DPRS 30,000 31,544"
    const m = line.match(/^(\d+\s+)?([A-Z0-9][A-Z0-9 .\/\-]+?)\s+(\d[\d,]*)\s+(\d[\d,]*)$/i);
    if (!m) continue;
    const name = m[2].trim();
    if (/target|logged|connection|page|operator|date/i.test(name)) continue;
    connections.push({
      name,
      targetLbFt: m[3].replace(/,/g, ""),
      loggedLbFt: m[4].replace(/,/g, ""),
    });
  }

  return {
    kind: "torque_log",
    operator,
    date,
    toolDescription,
    toolSerial,
    jobNo,
    logMasterSn: lm,
    torqueMasterSn: equipVals[1] || "",
    consoleSn: equipVals[2] || "",
    connections,
  };
}

export function parseNovPdfText(text: string): NovParseResult | null {
  const kind = detectNovReportKind(text);
  if (kind === "hydraulic_test") return parseNovJarTest(text);
  if (kind === "torque_log") return parseNovTorqueLog(text);
  // Try jar test first as default for LM2 sheets
  return parseNovJarTest(text) || parseNovTorqueLog(text);
}

export function novResultToFormFields(result: NovParseResult): Record<string, string> {
  if (result.kind === "hydraulic_test") {
    const { kind: _k, ...rest } = result;
    return { ...rest };
  }
  const { kind: _k, connections, ...rest } = result;
  return {
    ...rest,
    connectionsJson: JSON.stringify(
      connections.length
        ? connections
        : [],
    ),
  };
}
