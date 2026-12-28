import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { consumeLimit } from "@/lib/lockout";
import { detectImageType, PhotoLimitError, storePhoto } from "@/lib/photos";
import { BodyTooLargeError, readLimitedForm } from "@/lib/requestLimits";

export const dynamic = "force-dynamic";

const MAX_BYTES = 2_500_000;

export async function POST(request: Request) {
  try {
    const session = await getSession();
    if (!session) return NextResponse.json({ error: "Sign in required" }, { status: 401 });

    const guest = session.role === "guest";
    const limit = await consumeLimit(`photo-upload:${session.id}`, guest ? 20 : 120, 15);
    if (!limit.allowed) {
      return NextResponse.json({ error: "Too many photo uploads. Try again later." }, { status: 429 });
    }
    if (guest) {
      const allGuests = await consumeLimit("photo-upload:all-guests", 100, 60);
      if (!allGuests.allowed) {
        return NextResponse.json({ error: "Too many photo uploads. Try again later." }, { status: 429 });
      }
    }

    const form = await readLimitedForm(request, MAX_BYTES + 100_000);
    const file = form.get("photo");
    if (!(file instanceof File)) {
      return NextResponse.json({ error: "photo required" }, { status: 400 });
    }
    if (file.size > MAX_BYTES) {
      return NextResponse.json({ error: "Photo too large (max ~2.5MB)" }, { status: 413 });
    }
    const buf = Buffer.from(await file.arrayBuffer());
    if (buf.length === 0) {
      return NextResponse.json({ error: "Empty file" }, { status: 400 });
    }
    const contentType = detectImageType(buf);
    if (!contentType) {
      return NextResponse.json(
        { error: "Upload a JPEG, PNG, GIF, WebP, HEIC, or AVIF photo" },
        { status: 400 },
      );
    }
    const id = await storePhoto(session, contentType, buf);
    return NextResponse.json({ id }, { headers: { "cache-control": "private, no-store" } });
  } catch (error) {
    if (error instanceof BodyTooLargeError) {
      return NextResponse.json({ error: "Photo too large (max ~2.5MB)" }, { status: 413 });
    }
    if (error instanceof PhotoLimitError) {
      return NextResponse.json({ error: error.message }, { status: 413 });
    }
    console.error(error);
    return NextResponse.json({ error: "Upload failed" }, { status: 500 });
  }
}
