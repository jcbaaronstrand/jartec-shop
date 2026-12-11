import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { sql } from "./db";
import type { SessionUser } from "./users";
import { GUEST_USER, findUserByPin } from "./users";

export const SESSION_COOKIE = "jartec_session";

let cachedSecret: string | undefined;

async function sessionSecret(): Promise<string> {
  if (cachedSecret) return cachedSecret;
  // Prefer a persisted secret so cookies survive restarts without a user-supplied env.
  try {
    const rows = await sql<{ value: string }>(
      "select value from app_settings where key = $1",
      ["session_secret"],
    );
    if (rows[0]?.value) {
      cachedSecret = rows[0].value;
      return cachedSecret;
    }
    const generated = randomBytes(32).toString("base64url");
    await sql(
      `insert into app_settings (key, value) values ($1,$2)
       on conflict (key) do nothing`,
      ["session_secret", generated],
    );
    const again = await sql<{ value: string }>(
      "select value from app_settings where key = $1",
      ["session_secret"],
    );
    cachedSecret = again[0]?.value || generated;
    return cachedSecret;
  } catch {
    // Schema not ready yet (first boot / build): local-only ephemeral.
    cachedSecret = randomBytes(32).toString("base64url");
    return cachedSecret;
  }
}

async function sign(body: string): Promise<string> {
  return createHmac("sha256", await sessionSecret()).update(body).digest("base64url");
}

export async function createSessionToken(user: SessionUser): Promise<string> {
  const body = Buffer.from(
    JSON.stringify({ id: user.id, name: user.name, role: user.role }),
  ).toString("base64url");
  return `${body}.${await sign(body)}`;
}

export async function verifySessionToken(
  token: string | undefined | null,
): Promise<SessionUser | null> {
  if (!token) return null;
  const [body, sig] = token.split(".");
  if (!body || !sig) return null;
  const expected = await sign(body);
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
