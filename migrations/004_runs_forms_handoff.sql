alter table jars add column if not exists job_number text not null default '';
alter table jars add column if not exists return_expected date;
alter table tickets add column if not exists job_number text not null default '';
alter table tickets add column if not exists return_expected date;

create table if not exists tool_runs (
  id text primary key,
  jar_id text not null,
  serial text not null,
  customer text not null default '',
  job_number text not null default '',
  started_at date not null,
  ended_at date,
  status text not null default 'open',
  created_at timestamptz not null default now()
);

create index if not exists tool_runs_serial_idx on tool_runs (serial, created_at desc);

create table if not exists run_documents (
  id text primary key,
  run_id text not null,
  jar_id text not null,
  serial text not null,
  form_kind text not null,
  title text not null,
  form_data jsonb not null default '{}',
  pdf_bytes bytea,
  content_type text not null default 'application/pdf',
  sharefile_url text not null default '',
  sharefile_id text not null default '',
  created_by text not null,
  created_at timestamptz not null default now()
);

create index if not exists run_documents_serial_idx on run_documents (serial, created_at desc);
create index if not exists run_documents_run_idx on run_documents (run_id);

create table if not exists handoff_notes (
  id text primary key,
  note text not null,
  created_by text not null,
  created_at timestamptz not null default now(),
  active boolean not null default true
);
