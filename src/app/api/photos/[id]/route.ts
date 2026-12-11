import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { getPhoto } from "@/lib/shop";

export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const session = await getSession();
    if (!session) return NextResponse.json({ error: "Sign in required" }, { status: 401 });
    if (session.role === "guest") {
      return NextResponse.json({ error: "Staff only" }, { status: 403 });
    }

    const { id } = await context.params;
    if (!/^[a-zA-Z0-9_-]+$/.test(id)) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }
    const photo = await getPhoto(id);
    if (!photo) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const ctype = (photo.content_type || "").toLowerCase();
    if (ctype.includes("svg") || !ctype.startsWith("image/")) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }
    const body = Buffer.from(photo.bytes);
    return new NextResponse(body, {
      headers: {
        "content-type": ctype,
        "content-disposition": "inline",
        "x-content-type-options": "nosniff",
        "content-security-policy": "default-src 'none'; style-src 'none'; script-src 'none'",
        "cache-control": "private, max-age=3600",
      },
    });
  } catch (error) {
    console.error(error);
    return NextResponse.json({ error: "Failed" }, { status: 500 });
  }
}
