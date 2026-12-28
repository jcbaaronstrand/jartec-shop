alter table jars add column if not exists tracker jsonb not null default '{}';
alter table tickets add column if not exists tracker jsonb not null default '{}';
alter table tickets add column if not exists batch_id text not null default '';

create table if not exists tracker_approvals (
  id text primary key,
  kind text not null,
  serial text not null default '',
  payload jsonb not null,
  requested_by text not null,
  requested_id text not null default '',
  status text not null default 'pending',
  created_at timestamptz not null default now(),
  resolved_by text not null default '',
  resolved_at timestamptz
);
create index if not exists tracker_approvals_status_idx on tracker_approvals (status, created_at);

create table if not exists tracker_board (
  id text primary key,
  kind text not null,
  text text not null,
  date text not null default '',
  done boolean not null default false,
  created_by text not null,
  created_at timestamptz not null default now()
);

create table if not exists tracker_reviews (
  audit_id text primary key,
  reviewed_by text not null,
  reviewed_at timestamptz not null default now()
);

alter table audit_log add column if not exists serial text not null default '';
alter table audit_log add column if not exists actor_role text not null default '';
