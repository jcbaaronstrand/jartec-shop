import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";
import { BodyTooLargeError, readLimitedForm } from "@/lib/requestLimits";
import { getSession } from "@/lib/auth";
import { FORM_LABELS, defaultFormFields } from "@/lib/forms";
import { novResultToFormFields, parseNovPdfText } from "@/lib/novParse";
import { generateFormPdf } from "@/lib/pdfForms";
import { shareFileStatus, uploadPdfToShareFile } from "@/lib/sharefile";
import {
  ensureOpenRun,
  findJarById,
  findJarBySerial,
  stateFor,
  saveRunDocument,
  uid,
  upsertJar,
  writeAudit,
  today,
} from "@/lib/shop";
import { HOME_SHOP } from "@/lib/types";

export const dynamic = "force-dynamic";

function extractPdfText(bytes: Buffer): string {
  const tmp = path.join("/tmp", `nov_${randomBytes(8).toString("hex")}.pdf`);
  writeFileSync(tmp, bytes);
  try {
    const script = path.join(process.cwd(), "scripts", "extract-pdf-text.py");
    const result = spawnSync("python3", [script, tmp], {
      encoding: "utf8",
      maxBuffer: 8 * 1024 * 1024,
      timeout: 15_000,
    });
    if (result.status !== 0) {
      throw new Error(result.stderr || "PDF text extract failed");
    }
    return result.stdout || "";
  } finally {
    try {
      unlinkSync(tmp);
    } catch {
      /* ignore */
    }
  }
}

export async function POST(request: Request) {
  try {
    const session = await getSession();
    if (!session) return NextResponse.json({ error: "Sign in required" }, { status: 401 });
    if (session.role !== "admin" && session.role !== "tech") {
      return NextResponse.json({ error: "Staff only" }, { status: 403 });
    }

    const form = await readLimitedForm(request, 12_100_000);
    const file = form.get("file");
    const jarId = String(form.get("jarId") || "");
    if (!(file instanceof File)) {
      return NextResponse.json({ error: "NOV PDF file required" }, { status: 400 });
    }
    if (!file.name.toLowerCase().endsWith(".pdf") && file.type !== "application/pdf") {
      return NextResponse.json({ error: "Upload a PDF from the NOV tester" }, { status: 400 });
    }

    const bytes = Buffer.from(await file.arrayBuffer());
    if (!bytes.length) return NextResponse.json({ error: "Empty PDF" }, { status: 400 });
    if (bytes.length > 12_000_000) {
      return NextResponse.json({ error: "PDF too large (max ~12MB)" }, { status: 413 });
    }

    const text = extractPdfText(bytes);
    const parsed = parseNovPdfText(text);
    if (!parsed) {
      return NextResponse.json(
        {
          error:
            "Could not read NOV LM2 fields. For scanned torque charts, ensure the summary page has text, or enter metrics manually.",
          preview: text.slice(0, 400),
        },
        { status: 422 },
      );
    }

    let jar = jarId ? await findJarById(jarId) : null;
    if (!jar && parsed.toolSerial) {
      jar = await findJarBySerial(parsed.toolSerial);
    }
    // Auto-register tool from NOV sheet onto McLoud board if missing.
    if (!jar && parsed.toolSerial) {
      const id = uid("jar");
      jar = {
        id,
        serial: parsed.toolSerial.toUpperCase(),
        jarType: /FISH/i.test(parsed.toolDescription || "") ? "Fishing" : "Drilling",
        mechanism: /HYDRO/i.test(parsed.toolDescription || "")
          ? "Hydro-mechanical"
          : /MECH/i.test(parsed.toolDescription || "")
            ? "Mechanical"
            : "Hydraulic",
        customer: "—",
        jobNumber: parsed.jobNo || "",
        status: "Test & quality",
        location: HOME_SHOP,
        bay: "",
        receivedAt: today(),
        lastMovedBy: session.name,
        lastMovedAt: new Date().toISOString(),
      };
      await upsertJar(jar);
    }
    if (!jar) {
      return NextResponse.json(
        { error: "No tool S/N found in PDF and no jar selected" },
        { status: 400 },
      );
    }

    const fields = {
      ...defaultFormFields(parsed.kind),
      ...novResultToFormFields(parsed),
    };

    const pdf = await generateFormPdf({
      kind: parsed.kind,
      brand: "yellowjacket",
      tool: {
        serial: jar.serial,
        jarType: jar.jarType,
        mechanism: jar.mechanism,
        customer: jar.customer,
        jobNumber: jar.jobNumber || fields.jobNo,
        bay: jar.bay,
        status: jar.status,
      },
      fields,
      createdBy: session.name,
    });

    const run = await ensureOpenRun(jar);
    let sharefileUrl = "";
    let sharefileId = "";
    let sharefileNote = "";
    const up = await uploadPdfToShareFile({
      filename: `${jar.serial}_${parsed.kind}_yellowjacket.pdf`,
      bytes: pdf,
    });
    if (up.ok) {
      sharefileUrl = up.url || "";
      sharefileId = up.id || "";
      if (up.skipped) sharefileNote = up.error || "ShareFile skipped";
    } else {
      sharefileNote = up.error || "ShareFile upload failed";
    }

    const docId = await saveRunDocument({
      runId: run.id,
      jarId: jar.id,
      serial: jar.serial,
      formKind: parsed.kind,
      title: `${FORM_LABELS[parsed.kind]} · Yellowjacket`,
      formData: { ...fields, source: "nov_lm2_ingest", sourceFile: file.name },
      pdfBytes: pdf,
      createdBy: session.name,
      sharefileUrl,
      sharefileId,
    });

    await writeAudit(
      session.name,
      "ingest_nov_pdf",
      `${file.name} → ${jar.serial} ${parsed.kind} Yellowjacket PDF`,
    );

    return NextResponse.json({
      ok: true,
      documentId: docId,
      kind: parsed.kind,
      serial: jar.serial,
      parsed,
      brand: "yellowjacket",
      sharefile: shareFileStatus(),
      sharefileUrl,
      sharefileNote,
      downloadPath: `/api/forms/${docId}`,
      state: await stateFor(session.role),
    });
  } catch (error) {
    if (error instanceof BodyTooLargeError) {
      return NextResponse.json({ error: "PDF too large (max ~12MB)" }, { status: 413 });
    }
    console.error(error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Ingest failed" },
      { status: 500 },
    );
  }
}
