import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import type { SessionUser } from "./users";
import { GUEST_USER, findUserByPin } from "./users";

export const SESSION_COOKIE = "jartec_session";

let localDevSecret: string | undefined;

function sessionSecret(): string {
  const fromEnv =
    process.env.SESSION_SECRET?.trim() || process.env.DATABASE_URL?.trim();
  if (fromEnv) return fromEnv;
  // Ephemeral local-only key; never ship a fixed fallback secret.
  if (!localDevSecret) localDevSecret = randomBytes(32).toString("hex");
  return localDevSecret;
}

function sign(body: string): string {
  return createHmac("sha256", sessionSecret()).update(body).digest("base64url");
}

export function createSessionToken(user: SessionUser): string {
  const body = Buffer.from(
    JSON.stringify({ id: user.id, name: user.name, role: user.role }),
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
    const parsed = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as SessionUser;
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
  return { ...GUEST_USER };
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
