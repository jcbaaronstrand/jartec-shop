create table if not exists request_limits (
  key text primary key,
  count integer not null default 0,
  expires_at timestamptz not null
);
create index if not exists request_limits_expires_idx on request_limits (expires_at);

alter table ticket_photos add column if not exists uploader_role text not null default '';
alter table ticket_photos add column if not exists uploader_id text not null default '';

create table if not exists guest_ticket_requests (
  id text primary key,
  guest_id text not null,
  payload jsonb not null,
  tickets jsonb not null,
  status text not null default 'pending',
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by text not null default ''
);
create index if not exists guest_ticket_requests_status_idx on guest_ticket_requests (status, created_at);
create index if not exists guest_ticket_requests_guest_idx on guest_ticket_requests (guest_id, created_at);
