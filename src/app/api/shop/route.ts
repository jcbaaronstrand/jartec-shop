import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { verifyActionPin, withActorCookie } from "@/lib/actionPin";
import { applyLegacyGuestTicket, TrackerError } from "@/lib/trackerDb";
import {
  claimGuestRequest,
  finishGuestRequest,
  guestShopState,
  rejectGuestRequest,
} from "@/lib/guestTickets";
import { BodyTooLargeError, readLimitedJson } from "@/lib/requestLimits";
import type { SessionUser } from "@/lib/users";
import { ensureSeeded, getShopState, writeAudit } from "@/lib/shop";
import type { ShopState } from "@/lib/types";

export const dynamic = "force-dynamic";

async function requireSession() {
  const session = await getSession();
  if (!session) return null;
  return session;
}

export async function GET() {
  try {
    const session = await requireSession();
    if (!session) return NextResponse.json({ error: "Sign in required" }, { status: 401 });
    let state: ShopState;
    if (session.role === "guest") {
      await ensureSeeded();
      state = await guestShopState(session);
    } else {
      state = await getShopState();
      if (session.role !== "admin") state = { ...state, audit: [] };
      if (session.role === "yard") state = { ...state, documents: [], guestRequests: [] };
    }
    return NextResponse.json(state, {
      headers: { "cache-control": "private, no-store" },
    });
  } catch (error) {
    console.error(error);
    return NextResponse.json({ error: "Failed to load shop" }, { status: 500 });
  }
}

type ActionBody = {
  action: string;
  [key: string]: unknown;
};

export async function POST(request: Request) {
  try {
    const original = await requireSession();
    if (!original) return NextResponse.json({ error: "Sign in required" }, { status: 401 });

    const body = (await readLimitedJson(request)) as ActionBody;
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return NextResponse.json({ error: "Bad request" }, { status: 400 });
    }
    if (original.role !== "admin" && original.role !== "tech") {
      return NextResponse.json({ error: "Staff only" }, { status: 403 });
    }
    const verified = await verifyActionPin(original, body.pin);
    if (verified.error) return verified.error;
    const session = verified.user;
    delete body.pin;
    const response = await handleAction(session, body);
    const data = (await response.clone().json()) as { state?: ShopState };
    if (data.state && session.role !== "admin") {
      data.state = { ...data.state, audit: [] };
      if (session.role === "yard") {
        data.state = { ...data.state, documents: [], guestRequests: [] };
      }
    }
    return withActorCookie(
      NextResponse.json(data, {
        status: response.status,
        headers: { "cache-control": "private, no-store" },
      }),
      original,
      session,
    );
  } catch (error) {
    if (error instanceof BodyTooLargeError) {
      return NextResponse.json({ error: "Request too large" }, { status: 413 });
    }
    if (error instanceof SyntaxError) {
      return NextResponse.json({ error: "Bad request" }, { status: 400 });
    }
    console.error(error);
    return NextResponse.json({ error: "Shop action failed" }, { status: 500 });
  }
}

async function handleAction(session: SessionUser, body: ActionBody): Promise<Response> {
  try {
    const action = body.action;

    if ((action as string) !== "approve_guest_ticket" && (action as string) !== "reject_guest_ticket") {
      return NextResponse.json(
        { error: "The app has been updated. Reload the page and use the new JARTEC pages." },
        { status: 409 },
      );
    }

    if (action === "approve_guest_ticket" || action === "reject_guest_ticket") {
      if (session.role !== "admin" && session.role !== "tech") {
        return NextResponse.json({ error: "Staff only" }, { status: 403 });
      }
      const id = String(body.id || "");
      if (action === "reject_guest_ticket") {
        if (!(await rejectGuestRequest(id, session.name))) {
          return NextResponse.json({ error: "Guest ticket is no longer pending" }, { status: 409 });
        }
        await writeAudit(session.name, "reject_guest_ticket", id);
        return NextResponse.json({ ok: true, state: await getShopState() });
      }
      const payload = await claimGuestRequest(id);
      if (!payload) {
        return NextResponse.json({ error: "Guest ticket is no longer pending" }, { status: 409 });
      }
      let result: Response;
      try {
        await applyLegacyGuestTicket(session, payload);
        result = NextResponse.json({ ok: true });
      } catch (error) {
        result = NextResponse.json(
          { error: error instanceof Error ? error.message : "Could not approve guest ticket" },
          { status: error instanceof TrackerError ? error.status : 500 },
        );
      }
      if (!result.ok) {
        await finishGuestRequest(id, "pending", "");
        return result;
      }
      await finishGuestRequest(id, "approved", session.name);
      await writeAudit(session.name, "approve_guest_ticket", id);
      return NextResponse.json({ ok: true, state: await getShopState() });
    }

    return NextResponse.json({ error: "Unknown action" }, { status: 400 });
  } catch (error) {
    console.error(error);
    return NextResponse.json({ error: "Shop action failed" }, { status: 500 });
  }
}
