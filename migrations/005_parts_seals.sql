create table if not exists parts (
  id text primary key,
  sku text not null unique,
  name text not null,
  category text not null default 'Seals',
  jar_type text not null default 'Any',
  mechanism text not null default 'Any',
  bin_location text not null default '',
  qty_on_hand integer not null default 0,
  reorder_at integer not null default 5,
  unit text not null default 'ea',
  updated_at timestamptz not null default now()
);

create index if not exists parts_category_idx on parts (category);
create index if not exists parts_sku_idx on parts (sku);

create table if not exists part_picks (
  id text primary key,
  part_id text not null references parts(id),
  jar_id text not null default '',
  serial text not null default '',
  qty integer not null,
  actor text not null,
  note text not null default '',
  created_at timestamptz not null default now()
);

create index if not exists part_picks_created_idx on part_picks (created_at desc);
create index if not exists part_picks_serial_idx on part_picks (serial, created_at desc);
