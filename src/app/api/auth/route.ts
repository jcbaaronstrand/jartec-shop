import { NextResponse } from "next/server";
import {
  SESSION_COOKIE,
  createSessionToken,
  getSession,
  loginAsGuest,
  loginWithPin,
  sessionCookieOptions,
} from "@/lib/auth";

export const dynamic = "force-dynamic";

export async function GET() {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ user: null }, { headers: { "cache-control": "private, no-store" } });
  }
  return NextResponse.json(
    { user: session },
    { headers: { "cache-control": "private, no-store" } },
  );
}

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as { action?: string; pin?: string };
    if (body.action === "logout") {
      const res = NextResponse.json({ ok: true });
      res.cookies.set(SESSION_COOKIE, "", { ...sessionCookieOptions(0), maxAge: 0 });
      return res;
    }

    if (body.action === "guest") {
      const user = loginAsGuest();
      const res = NextResponse.json({ ok: true, user });
      res.cookies.set(SESSION_COOKIE, createSessionToken(user), sessionCookieOptions());
      return res;
    }

    const pin = String(body.pin || "");
    const user = loginWithPin(pin);
    if (!user) {
      return NextResponse.json({ error: "Wrong PIN" }, { status: 401 });
    }
    const res = NextResponse.json({ ok: true, user });
    res.cookies.set(SESSION_COOKIE, createSessionToken(user), sessionCookieOptions());
    return res;
  } catch (error) {
    console.error(error);
    return NextResponse.json({ error: "Auth failed" }, { status: 500 });
  }
}
