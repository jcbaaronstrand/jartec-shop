create table if not exists jars (
  id text primary key,
  serial text not null unique,
  jar_type text not null default 'Drilling',
  mechanism text not null default 'Hydraulic',
  customer text not null default '',
  status text not null,
  location text not null default '',
  bay text not null default '',
  received_at date not null,
  is_sample boolean not null default false,
  updated_at timestamptz not null default now()
);

create table if not exists tickets (
  id text primary key,
  serial text not null,
  direction text not null,
  condition text not null,
  location text not null default '',
  notes text not null default '',
  created_at date not null,
  created_by text not null,
  jar_id text not null,
  photo_id text,
  created_ts timestamptz not null default now()
);

create table if not exists tool_groups (
  id text primary key,
  name text not null,
  created_at timestamptz not null default now()
);

create table if not exists tool_group_jars (
  group_id text not null references tool_groups(id) on delete cascade,
  jar_id text not null references jars(id) on delete cascade,
  primary key (group_id, jar_id)
);

create table if not exists ticket_photos (
  id text primary key,
  content_type text not null,
  bytes bytea not null,
  created_at timestamptz not null default now()
);

create index if not exists jars_status_idx on jars (status);
create index if not exists jars_serial_idx on jars (serial);
create index if not exists tickets_created_idx on tickets (created_ts desc);
