import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { savePhoto } from "@/lib/shop";

export const dynamic = "force-dynamic";

const MAX_BYTES = 2_500_000;

export async function POST(request: Request) {
  try {
    const session = await getSession();
    if (!session) return NextResponse.json({ error: "Sign in required" }, { status: 401 });

    const form = await request.formData();
    const file = form.get("photo");
    if (!(file instanceof File)) {
      return NextResponse.json({ error: "photo required" }, { status: 400 });
    }
    if (!file.type.startsWith("image/")) {
      return NextResponse.json({ error: "Images only" }, { status: 400 });
    }
    const buf = Buffer.from(await file.arrayBuffer());
    if (buf.length === 0) {
      return NextResponse.json({ error: "Empty file" }, { status: 400 });
    }
    if (buf.length > MAX_BYTES) {
      return NextResponse.json({ error: "Photo too large (max ~2.5MB)" }, { status: 413 });
    }
    const id = await savePhoto(file.type || "image/jpeg", buf);
    return NextResponse.json({ id }, { headers: { "cache-control": "private, no-store" } });
  } catch (error) {
    console.error(error);
    return NextResponse.json({ error: "Upload failed" }, { status: 500 });
  }
}
