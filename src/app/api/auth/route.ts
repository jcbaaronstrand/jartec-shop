import { randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import {
  DEVICE_COOKIE,
  SESSION_COOKIE,
  createDeviceToken,
  createSessionToken,
  getSession,
  loginAsGuest,
  loginWithPin,
  sessionCookieOptions,
  verifyDeviceToken,
  type Device,
} from "@/lib/auth";
import {
  cleanupLimits,
  clearLimit,
  clientNetwork,
  consumeLimit,
  releaseLimit,
} from "@/lib/lockout";
import { sql } from "@/lib/db";
import { writeAudit } from "@/lib/shop";

export const dynamic = "force-dynamic";

const MAX_FAILS = 5;

async function currentDevice(): Promise<{ device: Device; fresh: boolean }> {
  const jar = await cookies();
  const existing = verifyDeviceToken(jar.get(DEVICE_COOKIE)?.value);
  if (existing) return { device: existing, fresh: false };
  return {
    device: { id: randomBytes(16).toString("hex"), trusted: false },
    fresh: true,
  };
}

function setDevice(res: NextResponse, device: Device) {
  res.cookies.set(DEVICE_COOKIE, createDeviceToken(device), {
    ...sessionCookieOptions(90 * 24 * 60 * 60),
    path: "/api/auth",
  });
}

function locked(retryAfterSec: number) {
  const mins = Math.max(1, Math.ceil(retryAfterSec / 60));
  return NextResponse.json(
    { error: `Too many wrong PINs. Try again in ~${mins} min.` },
    { status: 429, headers: { "retry-after": String(retryAfterSec) } },
  );
}

export async function GET() {
  const session = await getSession();
  const res = NextResponse.json(
    { user: session },
    { headers: { "cache-control": "private, no-store" } },
  );
  const { device, fresh } = await currentDevice();
  if (fresh) setDevice(res, device);
  return res;
}

export async function POST(request: Request) {
  const { device } = await currentDevice();
  let res: NextResponse;
  let nextDevice = device;
  try {
    const body = (await request.json()) as { action?: string; pin?: string } | null;
    if (!body || typeof body !== "object") {
      return NextResponse.json({ error: "Bad request" }, { status: 400 });
    }
    await cleanupLimits();

    if (body.action === "logout") {
      const session = await getSession();
      if (session && session.role !== "guest") {
        try {
          await writeAudit(session.name, "logout", session.role);
        } catch {
          /* ignore */
        }
      }
      res = NextResponse.json({ ok: true });
      res.cookies.set(SESSION_COOKIE, "", { ...sessionCookieOptions(0), maxAge: 0 });
      setDevice(res, device);
      return res;
    }

    const network = clientNetwork(request);

    if (body.action === "guest") {
      const limit = await consumeLimit(`guest-login:${network}`, 60, 15);
      if (!limit.allowed) {
        res = NextResponse.json(
          { error: "Too many guest sign-ins. Try again later." },
          { status: 429 },
        );
      } else {
        const user = loginAsGuest();
        try {
          const audit = await consumeLimit("guest-login-audit", 100, 60);
          if (audit.allowed) await writeAudit(user.name, "login", "guest");
        } catch {
          /* ignore */
        }
        res = NextResponse.json({ ok: true, user });
        res.cookies.set(SESSION_COOKIE, createSessionToken(user), sessionCookieOptions());
      }
      setDevice(res, device);
      return res;
    }

    // A browser that has previously signed in with a PIN has its own limit,
    // so failed attempts from other visitors cannot lock that browser out.
    const deviceKey = `${device.trusted ? "trusted" : "browser"}:${device.id}`;
    const checks: { key: string; max: number; minutes: number; lock: boolean }[] = [
      { key: deviceKey, max: MAX_FAILS, minutes: 15, lock: true },
    ];
    if (device.trusted) {
      checks.push({ key: `trusted-day:${device.id}`, max: 20, minutes: 24 * 60, lock: false });
    } else {
      checks.push(
        { key: `network:${network}`, max: 15, minutes: 15, lock: true },
        { key: "global:hour", max: 30, minutes: 60, lock: false },
        { key: "global:day", max: 100, minutes: 24 * 60, lock: false },
      );
    }

    const reserved: typeof checks = [];
    let denied: NextResponse | null = null;
    for (const check of checks) {
      const result = await consumeLimit(check.key, check.max, check.minutes, check.lock);
      if (!result.allowed) {
        denied = locked(result.retryAfterSec);
        break;
      }
      reserved.push(check);
    }

    if (denied) {
      for (const check of reserved) await releaseLimit(check.key);
      res = denied;
    } else {
      const pin = typeof body.pin === "string" ? body.pin : "";
      const user = /^\d{4}$/.test(pin) ? loginWithPin(pin) : null;
      if (!user) {
        const rows = await sql<{ count: number }>(
          "select count from request_limits where key = $1",
          [deviceKey],
        );
        const fails = Number(rows[0]?.count || MAX_FAILS);
        try {
          await writeAudit("unknown", "pin_fail", `fails=${fails}`);
        } catch {
          /* ignore */
        }
        if (fails >= MAX_FAILS) {
          res = NextResponse.json(
            { error: "Too many wrong PINs. Locked for 15 minutes." },
            { status: 429 },
          );
        } else {
          const left = MAX_FAILS - fails;
          res = NextResponse.json(
            { error: `Wrong PIN (${left} ${left === 1 ? "try" : "tries"} left)` },
            { status: 401 },
          );
        }
      } else {
        for (const check of reserved) {
          if (check.key === deviceKey) await clearLimit(check.key);
          else await releaseLimit(check.key);
        }
        try {
          await writeAudit(user.name, "login", user.role);
        } catch {
          /* ignore */
        }
        nextDevice = device.trusted
          ? device
          : { id: randomBytes(16).toString("hex"), trusted: true };
        res = NextResponse.json({ ok: true, user });
        res.cookies.set(SESSION_COOKIE, createSessionToken(user), sessionCookieOptions());
      }
    }
    setDevice(res, nextDevice);
    return res;
  } catch (error) {
    console.error(error);
    return NextResponse.json({ error: "Auth failed" }, { status: 500 });
  }
}
