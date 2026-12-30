import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { verifyActionPin, withActorCookie } from "@/lib/actionPin";
import { DOC_SUFFIX_LABELS, docFileName, serialFromFileName, suffixFromFileName, type DocSuffix } from "@/lib/docNames";
import { BodyTooLargeError, readLimitedForm } from "@/lib/requestLimits";
import { downloadShareFilePdf, listShareFilePdfs, shareFileStatus, uploadPdfToShareFile } from "@/lib/sharefile";
import { ensureOpenRun, findJarById, findJarBySerial, saveRunDocument, stateFor, writeAudit } from "@/lib/shop";
import { baseSerial, findAsset } from "@/lib/tracker";
import { trackerData } from "@/lib/trackerDb";

export const dynamic = "force-dynamic";

const MAX_BYTES = 12_000_000;

async function attachPdf(opts: {
  bytes: Buffer;
  sourceName: string;
  jarId?: string;
  actor: { name: string };
  sharefileId?: string;
  sharefileUrl?: string;
}) {
  if (opts.bytes.length > MAX_BYTES) throw new Error("PDF too large (max ~12MB)");
  if (opts.bytes.subarray(0, 4).toString("ascii") !== "%PDF") throw new Error("Upload a PDF file.");

  let jar = opts.jarId ? await findJarById(opts.jarId) : null;
  if (!jar) {
    const parsed = serialFromFileName(opts.sourceName);
    if (!parsed) throw new Error(`${opts.sourceName}: file name must start with the asset number.`);
    const data = await trackerData({ id: "system", name: "system", role: "admin" });
    const asset = findAsset(data.assets, parsed.code ? `${parsed.base}-${parsed.code}` : parsed.base);
    if (!asset) throw new Error(`${opts.sourceName}: no tool matches that asset number.`);
    if (parsed.code && asset.code && parsed.code !== asset.code) {
      throw new Error(`${opts.sourceName}: abbreviation does not match ${asset.serial}.`);
    }
    jar = await findJarBySerial(asset.serial);
  }
  if (!jar) throw new Error("Tool not found.");

  const suffix = suffixFromFileName(opts.sourceName) || "JT";
  const title = docFileName(jar.serial, new Date(), suffix);
  const run = await ensureOpenRun(jar);
  const docId = await saveRunDocument({
    runId: run.id,
    jarId: jar.id,
    serial: jar.serial,
    formKind: suffix,
    title,
    formData: {
      source: opts.sharefileId ? "sharefile" : "upload",
      sourceFile: opts.sourceName,
      documentType: DOC_SUFFIX_LABELS[suffix as DocSuffix] || suffix,
    },
    pdfBytes: opts.bytes,
    createdBy: opts.actor.name,
    sharefileUrl: opts.sharefileUrl,
    sharefileId: opts.sharefileId,
  });
  await writeAudit(opts.actor.name, "attach_pdf", `${opts.sourceName} → ${title}`, jar.serial);
  return { docId, title, serial: jar.serial, base: baseSerial(jar.serial) };
}

export async function POST(request: Request) {
  try {
    const original = await getSession();
    if (!original) return NextResponse.json({ error: "Sign in required" }, { status: 401 });
    if (original.role !== "admin" && original.role !== "tech") {
      return NextResponse.json({ error: "Staff only" }, { status: 403 });
    }

    const contentType = request.headers.get("content-type") || "";
    let pin = "";
    let files: File[] = [];
    let jarId = "";
    let sync = false;

    if (contentType.includes("multipart/form-data")) {
      const form = await readLimitedForm(request, MAX_BYTES * 8 + 200_000);
      pin = String(form.get("pin") || "");
      jarId = String(form.get("jarId") || "");
      sync = String(form.get("action") || "") === "sync";
      files = form.getAll("files").filter((f): f is File => f instanceof File);
      const single = form.get("file");
      if (single instanceof File) files.push(single);
    } else {
      const body = (await request.json()) as { pin?: string; action?: string };
      pin = String(body.pin || "");
      sync = body.action === "sync";
    }

    const verified = await verifyActionPin(original, pin);
    if (verified.error) return verified.error;
    const actor = verified.user;
    if (actor.role !== "admin" && actor.role !== "tech") {
      return NextResponse.json({ error: "Staff only" }, { status: 403 });
    }

    const saved: { title: string; serial: string }[] = [];
    const skipped: string[] = [];

    if (sync) {
      if (!shareFileStatus().configured) {
        return NextResponse.json(
          { error: "ShareFile is not connected yet. Add the ShareFile credentials to pull PDFs automatically." },
          { status: 409 },
        );
      }
      const remote = await listShareFilePdfs();
      const existing = await stateFor(actor.role);
      const known = new Set((existing.documents || []).map((d) => d.sharefileUrl || d.title));
      for (const item of remote) {
        try {
          const bytes = await downloadShareFilePdf(item.id);
          const result = await attachPdf({
            bytes,
            sourceName: item.name,
            actor,
            sharefileId: item.id,
            sharefileUrl: `https://${shareFileStatus().subdomain}.sharefile.com`,
          });
          if (known.has(result.title)) {
            skipped.push(`${item.name} (already saved)`);
            continue;
          }
          saved.push({ title: result.title, serial: result.serial });
        } catch (e) {
          skipped.push(e instanceof Error ? e.message : item.name);
        }
      }
    } else {
      if (!files.length) return NextResponse.json({ error: "Choose at least one PDF." }, { status: 400 });
      for (const file of files) {
        try {
          const bytes = Buffer.from(await file.arrayBuffer());
          const result = await attachPdf({ bytes, sourceName: file.name, jarId: jarId || undefined, actor });
          let sharefileNote = "";
          const up = await uploadPdfToShareFile({ filename: `${result.title}.pdf`, bytes });
          if (!up.ok) sharefileNote = up.error || "ShareFile upload failed";
          saved.push({ title: result.title, serial: result.serial });
          if (sharefileNote && !up.skipped) skipped.push(sharefileNote);
        } catch (e) {
          skipped.push(e instanceof Error ? e.message : file.name);
        }
      }
    }

    return withActorCookie(
      NextResponse.json({
        ok: true,
        user: actor,
        saved,
        skipped,
        message: saved.length
          ? `Saved ${saved.length} PDF${saved.length === 1 ? "" : "s"} under the matching asset numbers.`
          : "No PDFs were saved.",
        state: await stateFor(actor.role),
      }),
      original,
      actor,
    );
  } catch (error) {
    if (error instanceof BodyTooLargeError) {
      return NextResponse.json({ error: "PDF too large (max ~12MB)" }, { status: 413 });
    }
    console.error(error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Could not save PDFs." },
      { status: 400 },
    );
  }
}
