import { lockedTransaction, sql } from "./db";

let ready: Promise<void> | undefined;

export function ensureSecuritySchema(): Promise<void> {
  ready ??= (async () => {
    const existing = await sql<{ ok: boolean }>(
      `select to_regclass('request_limits') is not null
          and to_regclass('guest_ticket_requests') is not null
          and exists (
            select 1 from information_schema.columns
            where table_schema = current_schema()
              and table_name = 'ticket_photos'
              and column_name = 'uploader_id'
          ) as ok`,
    );
    if (existing[0]?.ok) return;
    await lockedTransaction(7272742, async (q) => {
      await q(`create table if not exists request_limits (
        key text primary key,
        count integer not null default 0,
        expires_at timestamptz not null
      )`);
      await q(`create index if not exists request_limits_expires_idx on request_limits (expires_at)`);
      await q(`alter table ticket_photos add column if not exists uploader_role text not null default ''`);
      await q(`alter table ticket_photos add column if not exists uploader_id text not null default ''`);
      await q(`create table if not exists guest_ticket_requests (
        id text primary key,
        guest_id text not null,
        payload jsonb not null,
        tickets jsonb not null,
        status text not null default 'pending',
        created_at timestamptz not null default now(),
        resolved_at timestamptz,
        resolved_by text not null default ''
      )`);
      await q(`create index if not exists guest_ticket_requests_status_idx on guest_ticket_requests (status, created_at)`);
      await q(`create index if not exists guest_ticket_requests_guest_idx on guest_ticket_requests (guest_id, created_at)`);
    });
  })().catch((error: unknown) => {
    ready = undefined;
    throw error;
  });
  return ready;
}
