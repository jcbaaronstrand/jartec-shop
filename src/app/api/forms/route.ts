import { NextResponse } from "next/server";
import { readLimitedJson } from "@/lib/requestLimits";
import { getSession } from "@/lib/auth";
import { verifyActionPin, withActorCookie } from "@/lib/actionPin";
import { FORM_LABELS, defaultFormFields, isFormKind } from "@/lib/forms";
import { docFileName, FORM_SUFFIX } from "@/lib/docNames";
import { generateFormPdf } from "@/lib/pdfForms";
import { shareFileStatus, uploadPdfToShareFile } from "@/lib/sharefile";
import {
  ensureOpenRun,
  findJarById,
  findJarBySerial,
  stateFor,
  saveRunDocument,
  writeAudit,
} from "@/lib/shop";

export const dynamic = "force-dynamic";

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Sign in required" }, { status: 401 });
  if (session.role !== "admin" && session.role !== "tech") {
    return NextResponse.json({ error: "Staff only" }, { status: 403 });
  }
  return NextResponse.json({
    forms: Object.entries(FORM_LABELS).map(([kind, label]) => ({
      kind,
      label,
      fields: defaultFormFields(kind as keyof typeof FORM_LABELS),
    })),
    sharefile: shareFileStatus(),
  });
}

export async function POST(request: Request) {
  try {
    let session = await getSession();
    if (!session) return NextResponse.json({ error: "Sign in required" }, { status: 401 });
    if (session.role !== "admin" && session.role !== "tech") {
      return NextResponse.json({ error: "Staff only" }, { status: 403 });
    }

    const body = (await readLimitedJson(request)) as {
      jarId?: string;
      serial?: string;
      formKind?: string;
      fields?: Record<string, string>;
      uploadShareFile?: boolean;
      pin?: string;
    };

    const originalSession = session;
    const verified = await verifyActionPin(session, body.pin);
    if (verified.error) return verified.error;
    session = verified.user;
    if (session.role !== "admin" && session.role !== "tech") {
      return NextResponse.json({ error: "Staff only" }, { status: 403 });
    }

    const kindRaw = String(body.formKind || "");
    if (!isFormKind(kindRaw)) {
      return NextResponse.json({ error: "Unknown form kind" }, { status: 400 });
    }

    let jar = body.jarId ? await findJarById(String(body.jarId)) : null;
    if (!jar && body.serial) jar = await findJarBySerial(String(body.serial).trim().toUpperCase());
    if (!jar) return NextResponse.json({ error: "Tool not found" }, { status: 404 });

    const fields = {
      ...defaultFormFields(kindRaw),
      ...(body.fields || {}),
    };
    const run = await ensureOpenRun(jar);
    const pdf = await generateFormPdf({
      kind: kindRaw,
      tool: {
        serial: jar.serial,
        jarType: jar.jarType,
        mechanism: jar.mechanism,
        customer: jar.customer,
        jobNumber: jar.jobNumber,
        bay: jar.bay,
        status: jar.status,
      },
      fields,
      createdBy: session.name,
    });

    let sharefileUrl = "";
    let sharefileId = "";
    let sharefileNote = "";
    if (body.uploadShareFile !== false) {
      const up = await uploadPdfToShareFile({
        filename: `${docFileName(jar.serial, new Date(), FORM_SUFFIX[kindRaw])}.pdf`,
        bytes: pdf,
      });
      if (up.ok) {
        sharefileUrl = up.url || "";
        sharefileId = up.id || "";
        if (up.skipped) sharefileNote = up.error || "ShareFile skipped";
      } else {
        sharefileNote = up.error || "ShareFile upload failed";
      }
    }

    const docId = await saveRunDocument({
      runId: run.id,
      jarId: jar.id,
      serial: jar.serial,
      formKind: kindRaw,
      title: docFileName(jar.serial, new Date(), FORM_SUFFIX[kindRaw]),
      formData: fields,
      pdfBytes: pdf,
      createdBy: session.name,
      sharefileUrl,
      sharefileId,
    });

    await writeAudit(
      session.name,
      "generate_form",
      `${jar.serial} ${kindRaw}${sharefileUrl ? " → ShareFile" : ""}`,
    );

    return withActorCookie(NextResponse.json({
      ok: true,
      documentId: docId,
      runId: run.id,
      sharefileUrl,
      sharefileNote,
      downloadPath: `/api/forms/${docId}`,
      state: await stateFor(session.role),
      user: session,
    }), originalSession, session);
  } catch (error) {
    console.error(error);
    return NextResponse.json({ error: "Form generate failed" }, { status: 500 });
  }
}
