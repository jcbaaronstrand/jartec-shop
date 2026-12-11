import { sql } from "./db";
import { clientLockKey } from "./lockout";

const GUEST_TICKETS_MAX = 5;
const GUEST_TICKETS_WINDOW_MIN = 60;
const PHOTO_MAX_PER_WINDOW = 20;
const PHOTO_WINDOW_MIN = 60;

async function ensure() {
  await sql(`
    create table if not exists auth_lockout (
      key text primary key,
      fails int not null default 0,
      locked_until timestamptz
    )
  `);
}

async function bump(
  key: string,
  max: number,
  windowMins: number,
): Promise<{ ok: boolean; retryAfterSec: number }> {
  await ensure();
  const rows = await sql<{ fails: number; locked_until: string | Date | null }>(
    "select fails, locked_until from auth_lockout where key = $1",
    [key],
  );
  const row = rows[0];
  const now = Date.now();
  if (row?.locked_until && new Date(row.locked_until).getTime() > now) {
    return {
      ok: false,
      retryAfterSec: Math.ceil((new Date(row.locked_until).getTime() - now) / 1000),
    };
  }
  const fails = (row?.fails || 0) + 1;
  if (fails > max) {
    await sql(
      `insert into auth_lockout (key, fails, locked_until)
       values ($1, $2, now() + make_interval(mins => $3))
       on conflict (key) do update set fails = excluded.fails, locked_until = excluded.locked_until`,
      [key, fails, windowMins],
    );
    return { ok: false, retryAfterSec: windowMins * 60 };
  }
  await sql(
    `insert into auth_lockout (key, fails, locked_until)
     values ($1, $2, null)
     on conflict (key) do update set fails = excluded.fails, locked_until = null`,
    [key, fails],
  );
  return { ok: true, retryAfterSec: 0 };
}

export async function consumeGuestTicketQuota(request: Request) {
  return bump(clientLockKey(request, "guest") + ":ticket", GUEST_TICKETS_MAX, GUEST_TICKETS_WINDOW_MIN);
}

export async function consumePhotoQuota(request: Request) {
  return bump(clientLockKey(request, "pin") + ":photo", PHOTO_MAX_PER_WINDOW, PHOTO_WINDOW_MIN);
}
