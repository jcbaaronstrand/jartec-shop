import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { getRunDocumentPdf } from "@/lib/shop";

export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Sign in required" }, { status: 401 });
  if (session.role !== "admin" && session.role !== "tech") {
    return NextResponse.json({ error: "Staff only" }, { status: 403 });
  }
  const { id } = await context.params;
  const doc = await getRunDocumentPdf(id);
  if (!doc?.pdf_bytes) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const bytes = Buffer.from(doc.pdf_bytes);
  const filename = doc.title.toLowerCase().endsWith(".pdf")
    ? doc.title.replace(/[^a-zA-Z0-9._-]/g, "_")
    : `${doc.title.replace(/[^a-zA-Z0-9._-]/g, "_")}.pdf`;
  return new NextResponse(bytes, {
    headers: {
      "content-type": "application/pdf",
      "content-disposition": `attachment; filename="${filename}"`,
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
    },
  });
}
