import { sql } from "./db";

const MAX_FAILS = 5;
const LOCK_MINUTES = 15;

async function ensureLockoutTable() {
  await sql(`
    create table if not exists auth_lockout (
      key text primary key,
      fails int not null default 0,
      locked_until timestamptz
    )
  `);
}

export async function getLockoutStatus(key = "shop-pin"): Promise<{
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

export async function recordFailedPin(key = "shop-pin"): Promise<{
  locked: boolean;
  fails: number;
  retryAfterSec: number;
}> {
  await ensureLockoutTable();
  const current = await getLockoutStatus(key);
  if (current.locked) return current;
  const fails = current.fails + 1;
  if (fails >= MAX_FAILS) {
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

export async function clearLockout(key = "shop-pin") {
  await ensureLockoutTable();
  await sql("delete from auth_lockout where key = $1", [key]);
}
