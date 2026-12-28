import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { detectImageType, photoOwner } from "@/lib/photos";
import { getPhoto } from "@/lib/shop";

export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const session = await getSession();
    if (!session) return NextResponse.json({ error: "Sign in required" }, { status: 401 });

    const { id } = await context.params;
    if (!/^[a-zA-Z0-9_-]+$/.test(id)) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }
    if (session.role === "guest") {
      const owner = await photoOwner(id);
      if (!owner || owner.uploader_role !== "guest" || owner.uploader_id !== session.id) {
        return NextResponse.json({ error: "Not found" }, { status: 404 });
      }
    }
    const photo = await getPhoto(id);
    if (!photo) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const body = Buffer.from(photo.bytes);
    const contentType = detectImageType(body);
    const headers: Record<string, string> = {
      "content-type": contentType || "application/octet-stream",
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; sandbox",
      "cross-origin-resource-policy": "same-origin",
    };
    if (!contentType) headers["content-disposition"] = "attachment";
    return new NextResponse(body, { headers });
  } catch (error) {
    console.error(error);
    return NextResponse.json({ error: "Failed" }, { status: 500 });
  }
}
