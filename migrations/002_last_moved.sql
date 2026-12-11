alter table jars add column if not exists last_moved_by text not null default '';
alter table jars add column if not exists last_moved_at timestamptz;
