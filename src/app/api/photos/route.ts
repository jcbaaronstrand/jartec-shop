import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { consumePhotoQuota } from "@/lib/quotas";
import { savePhoto } from "@/lib/shop";

export const dynamic = "force-dynamic";

const MAX_BYTES = 2_500_000;
const ALLOWED = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);

function sniffImageType(buf: Buffer): string | null {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return "image/jpeg";
  }
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47
  ) {
    return "image/png";
  }
  if (
    buf.length >= 6 &&
    buf[0] === 0x47 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x38
  ) {
    return "image/gif";
  }
  if (
    buf.length >= 12 &&
    buf.toString("ascii", 0, 4) === "RIFF" &&
    buf.toString("ascii", 8, 12) === "WEBP"
  ) {
    return "image/webp";
  }
  return null;
}

export async function POST(request: Request) {
  try {
    const session = await getSession();
    if (!session) return NextResponse.json({ error: "Sign in required" }, { status: 401 });
    if (session.role === "guest") {
      return NextResponse.json({ error: "Staff only" }, { status: 403 });
    }
    const quota = await consumePhotoQuota(request);
    if (!quota.ok) {
      const mins = Math.max(1, Math.ceil(quota.retryAfterSec / 60));
      return NextResponse.json(
        { error: `Photo upload limit reached. Try again in ~${mins} min.` },
        { status: 429 },
      );
    }

    const form = await request.formData();
    const file = form.get("photo");
    if (!(file instanceof File)) {
      return NextResponse.json({ error: "photo required" }, { status: 400 });
    }
    const declared = (file.type || "").toLowerCase();
    if (declared.includes("svg") || !ALLOWED.has(declared)) {
      return NextResponse.json(
        { error: "Photos must be JPEG, PNG, WebP, or GIF (no SVG)" },
        { status: 400 },
      );
    }
    const buf = Buffer.from(await file.arrayBuffer());
    if (buf.length === 0) {
      return NextResponse.json({ error: "Empty file" }, { status: 400 });
    }
    if (buf.length > MAX_BYTES) {
      return NextResponse.json({ error: "Photo too large (max ~2.5MB)" }, { status: 413 });
    }
    const sniffed = sniffImageType(buf);
    if (!sniffed || !ALLOWED.has(sniffed)) {
      return NextResponse.json({ error: "File is not a supported image" }, { status: 400 });
    }
    const id = await savePhoto(sniffed, buf);
    return NextResponse.json({ id }, { headers: { "cache-control": "private, no-store" } });
  } catch (error) {
    console.error(error);
    return NextResponse.json({ error: "Upload failed" }, { status: 500 });
  }
}
