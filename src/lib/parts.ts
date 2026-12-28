import { sql } from "./db";
import {
  PART_CATEGORIES,
  type Part,
  type PartCategory,
  type PartPick,
} from "./partsTypes";
import { uid } from "./types";

export type { Part, PartCategory, PartPick } from "./partsTypes";
export { PART_CATEGORIES } from "./partsTypes";

type PartRow = {
  id: string;
  sku: string;
  name: string;
  category: string;
  jar_type: string;
  mechanism: string;
  bin_location: string;
  qty_on_hand: number;
  reorder_at: number;
  unit: string;
};

const SAMPLE_PARTS: Omit<Part, "id">[] = [
  {
    sku: "SL-MND-90",
    name: "Mandrel seal",
    category: "Seals",
    jarType: "Any",
    mechanism: "Any",
    binLocation: "Bin A1",
    qtyOnHand: 24,
    reorderAt: 8,
    unit: "ea",
  },
  {
    sku: "SL-PIS-110",
    name: "Piston seal",
    category: "Seals",
    jarType: "Drilling",
    mechanism: "Hydraulic",
    binLocation: "Bin A2",
    qtyOnHand: 18,
    reorderAt: 6,
    unit: "ea",
  },
  {
    sku: "SL-ROD-75",
    name: "Rod seal",
    category: "Seals",
    jarType: "Any",
    mechanism: "Hydraulic",
    binLocation: "Bin A3",
    qtyOnHand: 30,
    reorderAt: 10,
    unit: "ea",
  },
  {
    sku: "OR-214",
    name: "O-ring 214 NBR",
    category: "O-rings",
    jarType: "Any",
    mechanism: "Any",
    binLocation: "Bin B1",
    qtyOnHand: 120,
    reorderAt: 40,
    unit: "ea",
  },
  {
    sku: "OR-218",
    name: "O-ring 218 NBR",
    category: "O-rings",
    jarType: "Any",
    mechanism: "Any",
    binLocation: "Bin B1",
    qtyOnHand: 96,
    reorderAt: 30,
    unit: "ea",
  },
  {
    sku: "OR-325",
    name: "O-ring 325 Viton",
    category: "O-rings",
    jarType: "Fishing",
    mechanism: "Any",
    binLocation: "Bin B2",
    qtyOnHand: 40,
    reorderAt: 12,
    unit: "ea",
  },
  {
    sku: "BK-090",
    name: "Backup ring 090",
    category: "Backup rings",
    jarType: "Any",
    mechanism: "Any",
    binLocation: "Bin C1",
    qtyOnHand: 50,
    reorderAt: 15,
    unit: "ea",
  },
  {
    sku: "BK-110",
    name: "Backup ring 110",
    category: "Backup rings",
    jarType: "Drilling",
    mechanism: "Hydraulic",
    binLocation: "Bin C1",
    qtyOnHand: 36,
    reorderAt: 12,
    unit: "ea",
  },
  {
    sku: "KIT-HYD-DR",
    name: "Hydraulic drilling seal kit",
    category: "Kits",
    jarType: "Drilling",
    mechanism: "Hydraulic",
    binLocation: "Rack K1",
    qtyOnHand: 8,
    reorderAt: 3,
    unit: "kit",
  },
  {
    sku: "KIT-MEC-FS",
    name: "Mechanical fishing seal kit",
    category: "Kits",
    jarType: "Fishing",
    mechanism: "Mechanical",
    binLocation: "Rack K2",
    qtyOnHand: 6,
    reorderAt: 2,
    unit: "kit",
  },
  {
    sku: "KIT-HM-DR",
    name: "Hydro-mech drilling seal kit",
    category: "Kits",
    jarType: "Drilling",
    mechanism: "Hydro-mechanical",
    binLocation: "Rack K3",
    qtyOnHand: 5,
    reorderAt: 2,
    unit: "kit",
  },
  {
    sku: "HW-SNAP-150",
    name: "Snap ring 150",
    category: "Hardware",
    jarType: "Any",
    mechanism: "Any",
    binLocation: "Bin D1",
    qtyOnHand: 40,
    reorderAt: 10,
    unit: "ea",
  },
  {
    sku: "HW-WASHER-SET",
    name: "Washer set (pack)",
    category: "Hardware",
    jarType: "Any",
    mechanism: "Any",
    binLocation: "Bin D2",
    qtyOnHand: 22,
    reorderAt: 6,
    unit: "pk",
  },
];

function mapPart(r: PartRow): Part {
  const category = (PART_CATEGORIES as string[]).includes(r.category)
    ? (r.category as PartCategory)
    : "Seals";
  return {
    id: r.id,
    sku: r.sku,
    name: r.name,
    category,
    jarType: r.jar_type || "Any",
    mechanism: r.mechanism || "Any",
    binLocation: r.bin_location || "",
    qtyOnHand: Number(r.qty_on_hand) || 0,
    reorderAt: Number(r.reorder_at) || 0,
    unit: r.unit || "ea",
  };
}

async function ensurePartsSchema() {
  await sql(`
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
    )
  `);
  await sql(`create index if not exists parts_category_idx on parts (category)`);
  await sql(`
    create table if not exists part_picks (
      id text primary key,
      part_id text not null,
      jar_id text not null default '',
      serial text not null default '',
      qty integer not null,
      actor text not null,
      note text not null default '',
      created_at timestamptz not null default now()
    )
  `);
  await sql(`create index if not exists part_picks_created_idx on part_picks (created_at desc)`);
  await sql(`create index if not exists part_picks_serial_idx on part_picks (serial, created_at desc)`);
}

async function ensurePartsSeeded() {
  await ensurePartsSchema();
  const rows = await sql<{ c: string }>("select count(*)::text as c from parts");
  if (Number(rows[0]?.c || 0) > 0) return;
  for (const p of SAMPLE_PARTS) {
    await sql(
      `insert into parts (id, sku, name, category, jar_type, mechanism, bin_location, qty_on_hand, reorder_at, unit)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
       on conflict (sku) do nothing`,
      [
        uid("prt"),
        p.sku,
        p.name,
        p.category,
        p.jarType,
        p.mechanism,
        p.binLocation,
        p.qtyOnHand,
        p.reorderAt,
        p.unit,
      ],
    );
  }
}

export async function listParts(): Promise<Part[]> {
  await ensurePartsSeeded();
  const rows = await sql<PartRow>(
    `select * from parts
     order by category asc, name asc`,
  );
  return rows.map(mapPart);
}

export async function listRecentPicks(limit = 40, serial?: string): Promise<PartPick[]> {
  await ensurePartsSeeded();
  const rows = serial
    ? await sql<{
        id: string;
        part_id: string;
        sku: string;
        name: string;
        jar_id: string;
        serial: string;
        qty: number;
        actor: string;
        note: string;
        created_at: string | Date;
      }>(
        `select pk.id, pk.part_id, p.sku, p.name, pk.jar_id, pk.serial, pk.qty, pk.actor, pk.note, pk.created_at
         from part_picks pk
         join parts p on p.id = pk.part_id
         where upper(pk.serial) = upper($1)
         order by pk.created_at desc
         limit $2`,
        [serial, limit],
      )
    : await sql<{
        id: string;
        part_id: string;
        sku: string;
        name: string;
        jar_id: string;
        serial: string;
        qty: number;
        actor: string;
        note: string;
        created_at: string | Date;
      }>(
        `select pk.id, pk.part_id, p.sku, p.name, pk.jar_id, pk.serial, pk.qty, pk.actor, pk.note, pk.created_at
         from part_picks pk
         join parts p on p.id = pk.part_id
         order by pk.created_at desc
         limit $1`,
        [limit],
      );
  return rows.map((r) => ({
    id: r.id,
    partId: r.part_id,
    sku: r.sku,
    name: r.name,
    jarId: r.jar_id || "",
    serial: r.serial || "",
    qty: Number(r.qty) || 0,
    actor: r.actor,
    note: r.note || "",
    createdAt: typeof r.created_at === "string" ? r.created_at : new Date(r.created_at).toISOString(),
  }));
}

export async function pickPart(input: {
  partId: string;
  qty: number;
  jarId?: string;
  serial?: string;
  actor: string;
  note?: string;
}): Promise<Part> {
  await ensurePartsSeeded();
  const qty = Math.max(1, Math.floor(input.qty));
  const rows = await sql<PartRow>("select * from parts where id = $1", [input.partId]);
  const part = rows[0];
  if (!part) throw new Error("Part not found");
  const next = await sql<PartRow>(
    `with updated as (
       update parts set qty_on_hand = qty_on_hand - $1, updated_at = now()
       where id = $2 and qty_on_hand >= $1
       returning *
     ), recorded as (
       insert into part_picks (id, part_id, jar_id, serial, qty, actor, note)
       select $3, id, $4, $5, $1, $6, $7 from updated
       returning id
     )
     select * from updated`,
    [
      qty,
      input.partId,
      uid("pk"),
      input.jarId || "",
      (input.serial || "").trim().toUpperCase(),
      input.actor,
      input.note || "",
    ],
  );
  if (!next[0]) throw new Error("Not enough stock on hand");
  return mapPart(next[0]);
}

export async function receivePart(input: {
  partId: string;
  qty: number;
  actor: string;
}): Promise<Part> {
  await ensurePartsSeeded();
  const qty = Math.max(1, Math.floor(input.qty));
  const rows = await sql<PartRow>("select * from parts where id = $1", [input.partId]);
  if (!rows[0]) throw new Error("Part not found");
  await sql(
    `update parts set qty_on_hand = qty_on_hand + $1, updated_at = now() where id = $2`,
    [qty, input.partId],
  );
  await sql(
    `insert into part_picks (id, part_id, jar_id, serial, qty, actor, note)
     values ($1,$2,'','',$3,$4,$5)`,
    [uid("pk"), input.partId, qty, input.actor, "receive"],
  );
  const next = await sql<PartRow>("select * from parts where id = $1", [input.partId]);
  return mapPart(next[0]!);
}

export async function setPartQty(input: {
  partId: string;
  qty: number;
  actor: string;
}): Promise<Part> {
  await ensurePartsSeeded();
  const qty = Math.max(0, Math.floor(input.qty));
  const rows = await sql<PartRow>("select * from parts where id = $1", [input.partId]);
  if (!rows[0]) throw new Error("Part not found");
  await sql(`update parts set qty_on_hand = $1, updated_at = now() where id = $2`, [
    qty,
    input.partId,
  ]);
  await sql(
    `insert into part_picks (id, part_id, jar_id, serial, qty, actor, note)
     values ($1,$2,'','',$3,$4,$5)`,
    [uid("pk"), input.partId, qty, input.actor, "set"],
  );
  const next = await sql<PartRow>("select * from parts where id = $1", [input.partId]);
  return mapPart(next[0]!);
}
