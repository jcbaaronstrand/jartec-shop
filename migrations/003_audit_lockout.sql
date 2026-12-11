create table if not exists audit_log (
  id text primary key,
  at timestamptz not null default now(),
  actor text not null,
  action text not null,
  detail text not null default ''
);

create index if not exists audit_log_at_idx on audit_log (at desc);

create table if not exists auth_lockout (
  key text primary key,
  fails int not null default 0,
  locked_until timestamptz
);
