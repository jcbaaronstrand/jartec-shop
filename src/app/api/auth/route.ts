import { NextResponse } from "next/server";
import {
  SESSION_COOKIE,
  createSessionToken,
  getSession,
  loginAsGuest,
  loginWithPin,
  sessionCookieOptions,
} from "@/lib/auth";
import { clearLockout, getLockoutStatus, recordFailedPin } from "@/lib/lockout";
import { writeAudit } from "@/lib/shop";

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
      const session = await getSession();
      if (session) {
        try {
          await writeAudit(session.name, "logout", session.role);
        } catch {
          /* ignore */
        }
      }
      const res = NextResponse.json({ ok: true });
      res.cookies.set(SESSION_COOKIE, "", { ...sessionCookieOptions(0), maxAge: 0 });
      return res;
    }

    if (body.action === "guest") {
      const user = loginAsGuest();
      try {
        await writeAudit(user.name, "login", "guest");
      } catch {
        /* ignore */
      }
      const res = NextResponse.json({ ok: true, user });
      res.cookies.set(SESSION_COOKIE, await createSessionToken(user), sessionCookieOptions());
      return res;
    }

    const lock = await getLockoutStatus();
    if (lock.locked) {
      const mins = Math.max(1, Math.ceil(lock.retryAfterSec / 60));
      return NextResponse.json(
        { error: `Too many wrong PINs. Try again in ~${mins} min.` },
        { status: 429 },
      );
    }

    const pin = String(body.pin || "");
    const user = loginWithPin(pin);
    if (!user) {
      const next = await recordFailedPin();
      try {
        await writeAudit("unknown", "pin_fail", `fails=${next.fails}`);
      } catch {
        /* ignore */
      }
      if (next.locked) {
        return NextResponse.json(
          { error: "Too many wrong PINs. Locked for 15 minutes." },
          { status: 429 },
        );
      }
      const left = Math.max(0, 5 - next.fails);
      return NextResponse.json(
        { error: left ? `Wrong PIN (${left} tries left)` : "Wrong PIN" },
        { status: 401 },
      );
    }

    await clearLockout();
    try {
      await writeAudit(user.name, "login", user.role);
    } catch {
      /* ignore */
    }
    const res = NextResponse.json({ ok: true, user });
    res.cookies.set(SESSION_COOKIE, await createSessionToken(user), sessionCookieOptions());
    return res;
  } catch (error) {
    console.error(error);
    return NextResponse.json({ error: "Auth failed" }, { status: 500 });
  }
}
