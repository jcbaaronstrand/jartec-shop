import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import type { SessionUser } from "./users";
import { GUEST_USER, findUserByPin } from "./users";

export const SESSION_COOKIE = "jartec_session";

const secretCache = globalThis as unknown as { jartecLocalSecret?: string };

function sessionSecret(): string {
  const fromEnv =
    process.env.SESSION_SECRET?.trim() || process.env.DATABASE_URL?.trim();
  if (fromEnv) return fromEnv;
  // Ephemeral local-only key; never ship a fixed fallback secret.
  secretCache.jartecLocalSecret ??= randomBytes(32).toString("hex");
  return secretCache.jartecLocalSecret;
}

export const DEVICE_COOKIE = "jartec_device";
export type Device = { id: string; trusted: boolean };

function deviceSign(body: string): string {
  return createHmac("sha256", sessionSecret()).update(`device:${body}`).digest("base64url");
}

export function createDeviceToken(device: Device): string {
  const body = Buffer.from(
    JSON.stringify({ ...device, exp: Date.now() + 90 * 24 * 60 * 60 * 1000 }),
  ).toString("base64url");
  return `${body}.${deviceSign(body)}`;
}

export function verifyDeviceToken(token: string | undefined): Device | null {
  if (!token || token.length > 1000) return null;
  const [body, sig] = token.split(".");
  if (!body || !sig) return null;
  const a = Buffer.from(sig);
  const b = Buffer.from(deviceSign(body));
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as Device & {
      exp?: number;
    };
    if (typeof parsed.id !== "string" || typeof parsed.exp !== "number" || parsed.exp <= Date.now()) {
      return null;
    }
    return { id: parsed.id, trusted: parsed.trusted === true };
  } catch {
    return null;
  }
}

function sign(body: string): string {
  return createHmac("sha256", sessionSecret()).update(body).digest("base64url");
}

export function createSessionToken(user: SessionUser): string {
  const body = Buffer.from(
    JSON.stringify({
      id: user.id,
      name: user.name,
      role: user.role,
      exp: Date.now() + 14 * 24 * 60 * 60 * 1000,
    }),
  ).toString("base64url");
  return `${body}.${sign(body)}`;
}

export function verifySessionToken(token: string | undefined | null): SessionUser | null {
  if (!token) return null;
  const [body, sig] = token.split(".");
  if (!body || !sig) return null;
  const expected = sign(body);
  try {
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  } catch {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as SessionUser & {
      exp?: number;
    };
    if (typeof parsed.exp !== "number" || parsed.exp <= Date.now()) return null;
    if (
      !parsed?.id ||
      !parsed?.name ||
      (parsed.role !== "admin" &&
        parsed.role !== "tech" &&
        parsed.role !== "yard" &&
        parsed.role !== "guest")
    ) {
      return null;
    }
    return { id: parsed.id, name: parsed.name, role: parsed.role };
  } catch {
    return null;
  }
}

export async function getSession(): Promise<SessionUser | null> {
  const jar = await cookies();
  return verifySessionToken(jar.get(SESSION_COOKIE)?.value);
}

export function loginWithPin(pin: string): SessionUser | null {
  const user = findUserByPin(pin);
  if (!user) return null;
  return { id: user.id, name: user.name, role: user.role };
}

export function loginAsGuest(): SessionUser {
  return { ...GUEST_USER, id: `guest_${randomBytes(16).toString("hex")}` };
}

export function sessionCookieOptions(maxAgeSeconds = 60 * 60 * 24 * 14) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: maxAgeSeconds,
  };
}
