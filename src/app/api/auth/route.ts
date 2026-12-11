import { NextResponse } from "next/server";
import {
  SESSION_COOKIE,
  createSessionToken,
  getSession,
  loginAsGuest,
  loginWithPin,
  sessionCookieOptions,
} from "@/lib/auth";
import {
  GLOBAL_PIN_KEY,
  clearLockout,
  clientLockKey,
  getLockoutStatus,
  pinAttemptsRemaining,
  recordFailedPin,
  recordGuestLogin,
} from "@/lib/lockout";
import { writeAudit } from "@/lib/shop";
import { hasConfiguredPinUsers } from "@/lib/users";

export const dynamic = "force-dynamic";

function delay(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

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
      const guestKey = clientLockKey(request, "guest");
      const gate = await recordGuestLogin(guestKey);
      if (!gate.allowed) {
        const mins = Math.max(1, Math.ceil(gate.retryAfterSec / 60));
        return NextResponse.json(
          { error: `Guest entry limited. Try again in ~${mins} min.` },
          { status: 429 },
        );
      }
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

    const pinKey = clientLockKey(request, "pin");
    const lock = await getLockoutStatus(pinKey);
    const globalLock = await getLockoutStatus(GLOBAL_PIN_KEY);
    if (lock.locked || globalLock.locked) {
      const secs = Math.max(lock.retryAfterSec, globalLock.retryAfterSec);
      const mins = Math.max(1, Math.ceil(secs / 60));
      return NextResponse.json(
        { error: `Too many wrong PINs. Try again in ~${mins} min.` },
        { status: 429 },
      );
    }

    if (!hasConfiguredPinUsers()) {
      return NextResponse.json(
        {
          error:
            "Shop PINs are not configured. Set JARTEC_PIN_* secrets in Apps → App Secrets, then retry.",
        },
        { status: 503 },
      );
    }

    const pin = String(body.pin || "");
    // Small constant delay frustrates rapid guessing without hurting real use.
    await delay(250 + Math.floor(Math.random() * 200));
    const user = loginWithPin(pin);
    if (!user) {
      const next = await recordFailedPin(pinKey);
      const global = await recordFailedPin(GLOBAL_PIN_KEY);
      try {
        await writeAudit("unknown", "pin_fail", `fails=${next.fails}`);
      } catch {
        /* ignore */
      }
      if (next.locked || global.locked) {
        return NextResponse.json(
          { error: "Too many wrong PINs. Locked for 30 minutes." },
          { status: 429 },
        );
      }
      const left = pinAttemptsRemaining(next.fails);
      return NextResponse.json(
        { error: left ? `Wrong PIN (${left} tries left)` : "Wrong PIN" },
        { status: 401 },
      );
    }

    await clearLockout(pinKey);
    // Do not clear the global bucket on success — it still throttles distributed guessing.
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
