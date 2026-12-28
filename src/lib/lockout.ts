import { createHash } from "node:crypto";
import { isIP } from "node:net";
import { sql } from "./db";
import { ensureSecuritySchema } from "./securitySchema";

export type Limit = {
  allowed: boolean;
  count: number;
  retryAfterSec: number;
};

/** Atomically reserve one attempt before doing the limited work. */
export async function consumeLimit(
  key: string,
  max: number,
  minutes: number,
  lockOnLast = false,
): Promise<Limit> {
  await ensureSecuritySchema();
  const rows = await sql<{ count: number; expires_at: string | Date }>(
    `insert into request_limits as r (key, count, expires_at)
     values ($1, 1, now() + make_interval(mins => $3::int))
     on conflict (key) do update set
       count = case when r.expires_at <= now() then 1 else r.count + 1 end,
       expires_at = case
         when r.expires_at <= now() then now() + make_interval(mins => $3::int)
         when $4::boolean and r.count + 1 >= $2::int then now() + make_interval(mins => $3::int)
         else r.expires_at
       end
     where r.expires_at <= now() or r.count < $2::int
     returning count, expires_at`,
    [key, max, minutes, lockOnLast],
  );
  if (rows[0]) {
    return {
      allowed: true,
      count: Number(rows[0].count),
      retryAfterSec: remaining(rows[0].expires_at),
    };
  }
  const current = await sql<{ count: number; expires_at: string | Date }>(
    "select count, expires_at from request_limits where key = $1",
    [key],
  );
  return {
    allowed: false,
    count: Number(current[0]?.count || max),
    retryAfterSec: current[0] ? remaining(current[0].expires_at) : 60,
  };
}

function remaining(value: string | Date): number {
  return Math.max(1, Math.ceil((new Date(value).getTime() - Date.now()) / 1000));
}

/** Return a reserved attempt, for example after a successful sign-in. */
export async function releaseLimit(key: string) {
  await sql(
    `update request_limits set
       count = greatest(count - 1, 0)
     where key = $1 and expires_at > now()`,
    [key],
  );
}

export async function clearLimit(key: string) {
  await sql("delete from request_limits where key = $1", [key]);
}

let lastCleanup = 0;
export async function cleanupLimits() {
  if (Date.now() - lastCleanup < 10 * 60 * 1000) return;
  lastCleanup = Date.now();
  await ensureSecuritySchema();
  await sql("delete from request_limits where expires_at < now() - interval '1 day'");
}

export function hashKey(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

/**
 * Identify the client network for per-client limits. Forwarded headers can be
 * spoofed on some hosts, so these limits are always combined with global limits.
 */
export function clientNetwork(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for") || "";
  const parts = forwarded.split(",").map((p) => p.trim()).filter(Boolean);
  const candidates = [
    request.headers.get("cf-connecting-ip")?.trim() || "",
    parts[parts.length - 1] || "",
    request.headers.get("x-real-ip")?.trim() || "",
  ];
  const ip = candidates.find((c) => isIP(c) !== 0);
  if (!ip) return "unknown";
  // Group IPv6 addresses by their /64 prefix.
  if (isIP(ip) === 6) {
    return hashKey(ipv6Prefix(ip));
  }
  return hashKey(ip);
}

function ipv6Prefix(ip: string): string {
  const [left, right = ""] = ip.toLowerCase().split("::");
  const a = left ? left.split(":") : [];
  const b = right ? right.split(":") : [];
  const full = ip.includes("::")
    ? [...a, ...Array(Math.max(0, 8 - a.length - b.length)).fill("0"), ...b]
    : a;
  return full.slice(0, 4).map((p) => p.replace(/^0+(?=.)/, "")).join(":");
}
