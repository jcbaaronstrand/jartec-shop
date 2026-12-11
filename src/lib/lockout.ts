import { createHash } from "node:crypto";
import { sql } from "./db";

const MAX_FAILS = 5;
const GLOBAL_MAX_FAILS = 25;
const LOCK_MINUTES = 30;
const GUEST_MAX_PER_WINDOW = 10;
const GUEST_WINDOW_MINUTES = 60;

async function ensureLockoutTable() {
  await sql(`
    create table if not exists auth_lockout (
      key text primary key,
      fails int not null default 0,
      locked_until timestamptz
    )
  `);
}

/** Stable lockout key from client IP (never log the raw IP). */
export const GLOBAL_PIN_KEY = "pin:global";

export function clientLockKey(request: Request, kind: "pin" | "guest"): string {
  const forwarded = request.headers.get("x-forwarded-for") || "";
  const ip =
    forwarded.split(",")[0]?.trim() ||
    request.headers.get("x-real-ip")?.trim() ||
    request.headers.get("cf-connecting-ip")?.trim() ||
    "unknown";
  const hash = createHash("sha256").update(`${kind}:${ip}`).digest("hex").slice(0, 24);
  return `${kind}:${hash}`;
}

export async function getLockoutStatus(key: string): Promise<{
  locked: boolean;
  fails: number;
  retryAfterSec: number;
}> {
  await ensureLockoutTable();
  const rows = await sql<{ fails: number; locked_until: string | Date | null }>(
    "select fails, locked_until from auth_lockout where key = $1",
    [key],
  );
  const row = rows[0];
  if (!row) return { locked: false, fails: 0, retryAfterSec: 0 };
  const until = row.locked_until ? new Date(row.locked_until).getTime() : 0;
  const now = Date.now();
  if (until > now) {
    return {
      locked: true,
      fails: row.fails,
      retryAfterSec: Math.ceil((until - now) / 1000),
    };
  }
  if (until && until <= now && row.fails >= MAX_FAILS) {
    await sql("update auth_lockout set fails = 0, locked_until = null where key = $1", [key]);
    return { locked: false, fails: 0, retryAfterSec: 0 };
  }
  return { locked: false, fails: row.fails, retryAfterSec: 0 };
}

export async function recordFailedPin(
  key: string,
  maxFails = key === GLOBAL_PIN_KEY ? GLOBAL_MAX_FAILS : MAX_FAILS,
): Promise<{
  locked: boolean;
  fails: number;
  retryAfterSec: number;
}> {
  await ensureLockoutTable();
  const current = await getLockoutStatus(key);
  if (current.locked) return current;
  const fails = current.fails + 1;
  if (fails >= maxFails) {
    await sql(
      `insert into auth_lockout (key, fails, locked_until)
       values ($1, $2, now() + make_interval(mins => $3))
       on conflict (key) do update set fails = excluded.fails, locked_until = excluded.locked_until`,
      [key, fails, LOCK_MINUTES],
    );
    return { locked: true, fails, retryAfterSec: LOCK_MINUTES * 60 };
  }
  await sql(
    `insert into auth_lockout (key, fails, locked_until)
     values ($1, $2, null)
     on conflict (key) do update set fails = excluded.fails, locked_until = null`,
    [key, fails],
  );
  return { locked: false, fails, retryAfterSec: 0 };
}

export async function clearLockout(key: string) {
  await ensureLockoutTable();
  await sql("delete from auth_lockout where key = $1", [key]);
}

/** Rate-limit guest entry per client (counts successful guest logins in a window). */
export async function recordGuestLogin(key: string): Promise<{
  allowed: boolean;
  retryAfterSec: number;
}> {
  await ensureLockoutTable();
  const status = await getLockoutStatus(key);
  if (status.locked) {
    return { allowed: false, retryAfterSec: status.retryAfterSec };
  }
  const fails = status.fails + 1;
  if (fails > GUEST_MAX_PER_WINDOW) {
    await sql(
      `insert into auth_lockout (key, fails, locked_until)
       values ($1, $2, now() + make_interval(mins => $3))
       on conflict (key) do update set fails = excluded.fails, locked_until = excluded.locked_until`,
      [key, fails, GUEST_WINDOW_MINUTES],
    );
    return { allowed: false, retryAfterSec: GUEST_WINDOW_MINUTES * 60 };
  }
  await sql(
    `insert into auth_lockout (key, fails, locked_until)
     values ($1, $2, null)
     on conflict (key) do update set fails = excluded.fails, locked_until = null`,
    [key, fails],
  );
  return { allowed: true, retryAfterSec: 0 };
}

export function pinAttemptsRemaining(fails: number): number {
  return Math.max(0, MAX_FAILS - fails);
}
