import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import type { SessionUser } from "@/lib/users";
import { verifyActionPin, withActorCookie } from "@/lib/actionPin";
import {
  listParts,
  listRecentPicks,
  pickPart,
  receivePart,
  setPartQty,
} from "@/lib/parts";
import { findJarBySerial, writeAudit } from "@/lib/shop";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Sign in required" }, { status: 401 });
  if (session.role === "guest") {
    return NextResponse.json({ parts: [], picks: [] }, { headers: { "cache-control": "private, no-store" } });
  }
  const url = new URL(req.url);
  const serial = url.searchParams.get("serial")?.trim() || undefined;
  const [parts, picks] = await Promise.all([
    listParts(),
    listRecentPicks(40, serial),
  ]);
  return NextResponse.json({ parts, picks });
}

async function handlePost(req: Request, actorOut: { actor?: SessionUser }) {
  let session = await getSession();
  if (!session) return NextResponse.json({ error: "Sign in required" }, { status: 401 });
  if (session.role !== "admin" && session.role !== "tech") {
    return NextResponse.json({ error: "Staff only" }, { status: 403 });
  }

  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const verified = await verifyActionPin(session, body.pin);
  if (verified.error) return verified.error;
  session = verified.user;
  actorOut.actor = session;
  if (session.role !== "admin" && session.role !== "tech") {
    return NextResponse.json({ error: "Staff only" }, { status: 403 });
  }

  const action = String(body.action || "");
  const partId = String(body.partId || "").trim();
  const qty = Number(body.qty);

  try {
    if (action === "pick") {
      if (!partId) return NextResponse.json({ error: "Part required" }, { status: 400 });
      if (!Number.isFinite(qty) || qty < 1) {
        return NextResponse.json({ error: "Qty must be at least 1" }, { status: 400 });
      }
      const serial = String(body.serial || "")
        .trim()
        .toUpperCase();
      let jarId = "";
      if (serial) {
        const jar = await findJarBySerial(serial);
        if (!jar) return NextResponse.json({ error: `Tool ${serial} not on board` }, { status: 404 });
        jarId = jar.id;
      }
      const part = await pickPart({
        partId,
        qty,
        jarId,
        serial,
        actor: session.name,
        note: String(body.note || ""),
      });
      await writeAudit(
        session.name,
        "pick_part",
        `${part.sku} ×${qty}${serial ? ` → ${serial}` : ""}`,
      );
      const [parts, picks] = await Promise.all([
        listParts(),
        listRecentPicks(40, serial || undefined),
      ]);
      return NextResponse.json({ part, parts, picks });
    }

    if (action === "receive") {
      if (session.role !== "admin" && session.role !== "tech") {
        return NextResponse.json({ error: "Staff only" }, { status: 403 });
      }
      if (!partId) return NextResponse.json({ error: "Part required" }, { status: 400 });
      if (!Number.isFinite(qty) || qty < 1) {
        return NextResponse.json({ error: "Qty must be at least 1" }, { status: 400 });
      }
      const part = await receivePart({ partId, qty, actor: session.name });
      await writeAudit(session.name, "receive_part", `${part.sku} +${qty}`);
      const parts = await listParts();
      return NextResponse.json({ part, parts });
    }

    if (action === "set_qty") {
      if (session.role !== "admin") {
        return NextResponse.json({ error: "Admin only" }, { status: 403 });
      }
      if (!partId) return NextResponse.json({ error: "Part required" }, { status: 400 });
      if (!Number.isFinite(qty) || qty < 0) {
        return NextResponse.json({ error: "Qty must be 0 or more" }, { status: 400 });
      }
      const part = await setPartQty({ partId, qty, actor: session.name });
      await writeAudit(session.name, "set_part_qty", `${part.sku} = ${qty}`);
      const parts = await listParts();
      return NextResponse.json({ part, parts });
    }

    return NextResponse.json({ error: "Unknown action" }, { status: 400 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Parts request failed";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}

export async function POST(req: Request) {
  const original = await getSession();
  const out: { actor?: SessionUser } = {};
  const response = await handlePost(req, out);
  if (!original || !out.actor) return response;
  const data = await response.json();
  return withActorCookie(
    NextResponse.json({ ...data, user: out.actor }, { status: response.status }),
    original,
    out.actor,
  );
}
