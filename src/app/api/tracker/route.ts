import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { verifyActionPin, withActorCookie } from "@/lib/actionPin";
import { BodyTooLargeError, readLimitedJson } from "@/lib/requestLimits";
import { TrackerError, trackerAction, trackerData } from "@/lib/trackerDb";
import type { SessionUser } from "@/lib/users";
import { sql } from "@/lib/db";

export const dynamic = "force-dynamic";

const headers = { "cache-control": "private, no-store" };

export async function GET() {
  try {
    const session = await getSession();
    if (!session) return NextResponse.json({ error: "Sign in required" }, { status: 401, headers });
    return NextResponse.json(await trackerData(session), { headers });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Failed to load shop data." }, { status: 500, headers });
  }
}

export async function POST(request: Request) {
  try {
    const session = await getSession();
    if (!session) return NextResponse.json({ error: "Sign in required" }, { status: 401, headers });
    const body = (await readLimitedJson(request)) as Record<string, unknown>;
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return NextResponse.json({ error: "Bad request" }, { status: 400, headers });
    }

    let actor: SessionUser = session;
    if (session.role !== "guest") {
      const verified = await verifyActionPin(session, body.pin);
      if (verified.error) return verified.error;
      actor = verified.user;
    }

    delete body.pin;
    if (body.action === "ticket" && body.photoId && actor.id !== session.id) {
      const photos = await sql<{ uploader_id: string }>(
        "select uploader_id from ticket_photos where id=$1",
        [String(body.photoId)],
      );
      if (photos[0]?.uploader_id === session.id) {
        await sql("update ticket_photos set uploader_id=$2, uploader_role=$3 where id=$1", [
          String(body.photoId),
          actor.id,
          actor.role,
        ]);
      }
    }

    const result = await trackerAction(actor, body);
    const data = await trackerData(actor);
    const response = NextResponse.json({ ...result, data, user: actor }, { headers });
    return withActorCookie(response, session, actor);
  } catch (e) {
    if (e instanceof TrackerError) {
      return NextResponse.json({ error: e.message }, { status: e.status, headers });
    }
    if (e instanceof BodyTooLargeError) {
      return NextResponse.json({ error: "Request too large" }, { status: 413, headers });
    }
    if (e instanceof SyntaxError) {
      return NextResponse.json({ error: "Bad request" }, { status: 400, headers });
    }
    console.error(e);
    return NextResponse.json({ error: "Could not save the change." }, { status: 500, headers });
  }
}
