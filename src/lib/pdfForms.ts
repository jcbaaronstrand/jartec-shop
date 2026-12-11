import { readFile } from "node:fs/promises";
import path from "node:path";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import {
  FORM_LABELS,
  FORM_TEMPLATE_FILES,
  parseTorqueConnections,
  type FormKind,
} from "./forms";
import { HOME_SHOP } from "./types";

export type PdfBrand = "jartec" | "yellowjacket";

export type PdfToolContext = {
  serial: string;
  jarType: string;
  mechanism: string;
  customer: string;
  jobNumber?: string;
  bay?: string;
  status?: string;
};

const YELLOW = rgb(0.957, 0.918, 0.11); // #f4ea1c Yellowjacket accent
const INK = rgb(0.04, 0.04, 0.04);
const MUTED = rgb(0.35, 0.35, 0.35);

function brandHeader(
  page: ReturnType<PDFDocument["addPage"]>,
  fonts: { bold: Awaited<ReturnType<PDFDocument["embedFont"]>>; regular: Awaited<ReturnType<PDFDocument["embedFont"]>> },
  brand: PdfBrand,
) {
  page.drawRectangle({ x: 0, y: 752, width: 612, height: 40, color: YELLOW });
  if (brand === "yellowjacket") {
    page.drawText("YELLOWJACKET", {
      x: 36,
      y: 768,
      size: 16,
      font: fonts.bold,
      color: INK,
    });
    page.drawText("Oilfield Services", {
      x: 190,
      y: 770,
      size: 10,
      font: fonts.regular,
      color: INK,
    });
  } else {
    page.drawText("JARTEC", { x: 36, y: 766, size: 18, font: fonts.bold, color: INK });
    page.drawText(HOME_SHOP, { x: 120, y: 768, size: 10, font: fonts.regular, color: INK });
  }
}

async function loadTemplateBytes(kind: FormKind): Promise<Buffer | null> {
  const file = FORM_TEMPLATE_FILES[kind];
  const full = path.join(process.cwd(), "forms", file);
  try {
    return await readFile(full);
  } catch {
    return null;
  }
}

export async function generateFormPdf(opts: {
  kind: FormKind;
  tool: PdfToolContext;
  fields: Record<string, string>;
  createdBy: string;
  brand?: PdfBrand;
}): Promise<Buffer> {
  const brand = opts.brand || "jartec";
  if (opts.kind === "hydraulic_test") return generateJarTestReportPdf({ ...opts, brand });
  if (opts.kind === "torque_log") return generateTorqueLogPdf({ ...opts, brand });
  return generateGenericPdf({ ...opts, brand });
}

function formatNum(v: string) {
  const n = Number(String(v || "").replace(/,/g, ""));
  if (!Number.isFinite(n) || String(v).trim() === "") return "—";
  return n.toLocaleString("en-US");
}

async function generateJarTestReportPdf(opts: {
  tool: PdfToolContext;
  fields: Record<string, string>;
  createdBy: string;
  brand: PdfBrand;
}): Promise<Buffer> {
  const hasJarTemplate = Boolean(await loadTemplateBytes("hydraulic_test"));
  const f = opts.fields;
  const serial = f.toolSerial || opts.tool.serial;
  const job = f.jobNo || opts.tool.jobNumber || "";
  const toolDesc =
    f.toolDescription || `${opts.tool.jarType} ${opts.tool.mechanism}`.toUpperCase();
  const operator = f.operator || opts.createdBy;
  const when =
    f.date ||
    new Date().toLocaleString("en-GB", {
      day: "2-digit",
      month: "short",
      year: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    });

  const doc = await PDFDocument.create();
  const page = doc.addPage([612, 792]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  brandHeader(page, { bold, regular: font }, opts.brand);

  page.drawText("JAR TEST REPORT", { x: 36, y: 720, size: 20, font: bold, color: INK });
  page.drawText(
    opts.brand === "yellowjacket"
      ? "Converted from NOV LM2 tester output · Yellowjacket customer copy"
      : "Hydraulic push / pull metrics",
    { x: 36, y: 702, size: 9, font, color: MUTED },
  );

  let y = 670;
  const meta: [string, string][] = [
    ["OPERATOR", operator],
    ["DATE", when],
    ["JOB NO.", job || "—"],
    ["TOOL", toolDesc],
    ["TOOL S/N", serial],
    ["CUSTOMER", opts.tool.customer || "—"],
    ["BAY", opts.tool.bay || "—"],
    ["LOG MASTER™ II S/N", f.logMasterSn || "—"],
    ["TORQUEMASTER™ S/N", f.torqueMasterSn || "DEFAULT"],
    ["CONSOLE S/N", f.consoleSn || "DEFAULT"],
  ];
  for (const [label, value] of meta) {
    page.drawText(label, { x: 36, y, size: 9, font: bold, color: MUTED });
    page.drawText(String(value).slice(0, 70), { x: 180, y, size: 11, font, color: INK });
    y -= 18;
  }

  y -= 8;
  page.drawText("JAR TEST METRICS", { x: 36, y, size: 13, font: bold, color: INK });
  y -= 22;
  page.drawText("High", { x: 280, y, size: 10, font: bold, color: INK });
  page.drawText("Low", { x: 400, y, size: 10, font: bold, color: INK });
  y -= 16;

  const rows: [string, string, string][] = [
    ["Push Force (lbf)", f.pushForceHighLbf, f.pushForceLowLbf],
    ["Push Time (s)", f.pushTimeHighS, f.pushTimeLowS],
    ["Pull Force (lbf)", f.pullForceHighLbf, f.pullForceLowLbf],
    ["Pull Time (s)", f.pullTimeHighS, f.pullTimeLowS],
  ];
  for (const [label, high, low] of rows) {
    page.drawText(label, { x: 36, y, size: 11, font, color: INK });
    page.drawText(formatNum(high), { x: 280, y, size: 11, font: bold, color: INK });
    page.drawText(formatNum(low), { x: 400, y, size: 11, font: bold, color: INK });
    y -= 20;
  }

  page.drawRectangle({ x: 36, y: 70, width: 540, height: 28, color: YELLOW });
  page.drawText(
    opts.brand === "yellowjacket"
      ? "YELLOWJACKET OILFIELD SERVICES · Customer test report"
      : `Prepared in JARTEC Jar Tracker · ${opts.createdBy}`,
    { x: 48, y: 80, size: 10, font: bold, color: INK },
  );
  page.drawText(
    opts.brand === "yellowjacket"
      ? `Prepared by JARTEC · ${HOME_SHOP} · ${opts.createdBy}`
      : hasJarTemplate
        ? "Source layout: NOV LM2 Jar Test Report"
        : `Prepared in JARTEC Jar Tracker · ${opts.createdBy}`,
    {
      x: 36,
      y: 48,
      size: 8,
      font,
      color: MUTED,
    },
  );

  return Buffer.from(await doc.save());
}

async function generateTorqueLogPdf(opts: {
  tool: PdfToolContext;
  fields: Record<string, string>;
  createdBy: string;
  brand: PdfBrand;
}): Promise<Buffer> {
  const template = await loadTemplateBytes("torque_log");
  const f = opts.fields;
  const connections = parseTorqueConnections(f.connectionsJson);
  const serial = f.toolSerial || opts.tool.serial;
  const job = f.jobNo || opts.tool.jobNumber || "";
  const toolDesc = f.toolDescription || `(${opts.tool.jarType.toUpperCase()} JAR)`;
  const operator = f.operator || opts.createdBy;
  const when = f.date || new Date().toLocaleString("en-GB");

  const doc = await PDFDocument.create();
  const page = doc.addPage([612, 792]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  brandHeader(page, { bold, regular: font }, opts.brand);

  page.drawText("TORQUE LOG SUMMARY", { x: 36, y: 720, size: 18, font: bold, color: INK });
  page.drawText(
    opts.brand === "yellowjacket"
      ? "Converted from NOV LM2 tester output · Yellowjacket customer copy"
      : "Breakout / makeup connections",
    { x: 36, y: 704, size: 9, font, color: MUTED },
  );

  let y = 678;
  const meta: [string, string][] = [
    ["OPERATOR", operator],
    ["DATE", when],
    ["TOOL DESC.", toolDesc],
    ["TOOL S/N", serial],
    ["JOB NO.", job || "—"],
    ["CUSTOMER", opts.tool.customer || "—"],
    ["LOG MASTER™ II S/N", f.logMasterSn || "—"],
    ["TORQUEMASTER™ S/N", f.torqueMasterSn || "—"],
    ["CONSOLE S/N", f.consoleSn || "—"],
  ];
  for (const [label, value] of meta) {
    page.drawText(label, { x: 36, y, size: 8, font: bold, color: MUTED });
    page.drawText(String(value).slice(0, 70), { x: 170, y, size: 10, font, color: INK });
    y -= 14;
  }

  y -= 8;
  page.drawText("#", { x: 36, y, size: 9, font: bold, color: INK });
  page.drawText("Connection Name", { x: 56, y, size: 9, font: bold, color: INK });
  page.drawText("Target (lb-ft)", { x: 360, y, size: 9, font: bold, color: INK });
  page.drawText("Logged (lb-ft)", { x: 470, y, size: 9, font: bold, color: INK });
  y -= 12;
  page.drawLine({ start: { x: 36, y }, end: { x: 576, y }, thickness: 0.8, color: INK });
  y -= 12;

  connections.slice(0, 16).forEach((c, idx) => {
    if (y < 70) return;
    page.drawText(String(idx + 1), { x: 36, y, size: 9, font, color: INK });
    page.drawText(String(c.name || "—").slice(0, 42), { x: 56, y, size: 8, font, color: INK });
    page.drawText(formatNum(c.targetLbFt), { x: 370, y, size: 9, font: bold, color: INK });
    page.drawText(formatNum(c.loggedLbFt), { x: 480, y, size: 9, font: bold, color: INK });
    y -= 13;
  });

  page.drawRectangle({ x: 36, y: 36, width: 540, height: 24, color: YELLOW });
  page.drawText(
    opts.brand === "yellowjacket"
      ? "YELLOWJACKET OILFIELD SERVICES · Customer torque log"
      : `Prepared in JARTEC · ${opts.createdBy}`,
    { x: 48, y: 44, size: 9, font: bold, color: INK },
  );
  if (template) {
    page.drawText("Source layout: NOV LM2 Torque Log", {
      x: 36,
      y: 22,
      size: 7,
      font,
      color: MUTED,
    });
  }

  return Buffer.from(await doc.save());
}

async function generateGenericPdf(opts: {
  kind: FormKind;
  tool: PdfToolContext;
  fields: Record<string, string>;
  createdBy: string;
  brand: PdfBrand;
}): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([612, 792]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  brandHeader(page, { bold, regular: font }, opts.brand);

  let y = 730;
  page.drawText(FORM_LABELS[opts.kind], { x: 36, y, size: 18, font: bold, color: INK });
  y -= 28;
  const meta = [
    `A#: ${opts.tool.serial}`,
    `Type: ${opts.tool.jarType} · ${opts.tool.mechanism}`,
    `Customer: ${opts.tool.customer || "—"}`,
    `Job #: ${opts.tool.jobNumber || "—"}`,
    `Prepared by: ${opts.createdBy}`,
  ];
  for (const line of meta) {
    page.drawText(line, { x: 36, y, size: 11, font, color: INK });
    y -= 16;
  }
  y -= 10;
  for (const [key, value] of Object.entries(opts.fields)) {
    if (key === "connectionsJson" || y < 72) continue;
    page.drawText(`${key}: ${String(value || "—").slice(0, 80)}`, {
      x: 36,
      y,
      size: 10,
      font,
      color: INK,
    });
    y -= 14;
  }
  return Buffer.from(await doc.save());
}
