import { NextResponse } from "next/server";
import { SESSION_COOKIE, createSessionToken, loginWithPin, sessionCookieOptions } from "./auth";
import { consumeLimit, hashKey, releaseLimit } from "./lockout";
import type { SessionUser } from "./users";

export async function verifyActionPin(
  session: SessionUser,
  raw: unknown,
): Promise<{ user: SessionUser; error?: never } | { user?: never; error: NextResponse }> {
  const headers = { "cache-control": "private, no-store" };
  const pin = typeof raw === "string" ? raw : "";
  if (!pin) {
    return {
      error: NextResponse.json(
        { error: "Enter your PIN to record this action.", pinRequired: true },
        { status: 428, headers },
      ),
    };
  }
  const key = `tracker-pin:${hashKey(session.id)}`;
  const globalKey = "tracker-pin:global";
  if (!(await consumeLimit(key, 5, 15, true)).allowed) {
    return { error: NextResponse.json({ error: "Too many wrong PINs. Try again in 15 minutes." }, { status: 429, headers }) };
  }
  if (!(await consumeLimit(globalKey, 30, 15)).allowed) {
    await releaseLimit(key);
    return { error: NextResponse.json({ error: "Too many PIN attempts. Try again later." }, { status: 429, headers }) };
  }
  const verified = /^\d{4}$/.test(pin) ? loginWithPin(pin) : null;
  if (!verified) {
    return { error: NextResponse.json({ error: "Wrong PIN.", pinRequired: true }, { status: 403, headers }) };
  }
  await releaseLimit(key);
  await releaseLimit(globalKey);
  return { user: verified };
}

export function withActorCookie(response: NextResponse, session: SessionUser, actor: SessionUser) {
  if (actor.id !== session.id) {
    response.cookies.set(SESSION_COOKIE, createSessionToken(actor), sessionCookieOptions());
  }
  return response;
}
