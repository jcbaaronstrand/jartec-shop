import { sql } from "./db";
import {
  type HomeTab,
  type Jar,
  type ShopState,
  type Ticket,
  type ToolGroup,
  HOME_TABS,
  SAMPLE_JARS,
  today,
  uid,
} from "./types";

type JarRow = {
  id: string;
  serial: string;
  jar_type: string;
  mechanism: string;
  customer: string;
  status: string;
  location: string;
  bay: string;
  received_at: string;
  is_sample: boolean;
};

type TicketRow = {
  id: string;
  serial: string;
  direction: string;
  condition: string;
  location: string;
  notes: string;
  created_at: string;
  created_by: string;
  jar_id: string;
  photo_id: string | null;
};

function mapJar(r: JarRow): Jar {
  const status = (HOME_TABS as string[]).includes(r.status)
    ? (r.status as HomeTab)
    : "DIRTY incoming";
  const received =
    typeof r.received_at === "string"
      ? r.received_at.slice(0, 10)
      : new Date(r.received_at).toISOString().slice(0, 10);
  return {
    id: r.id,
    serial: r.serial,
    jarType: r.jar_type,
    mechanism: r.mechanism,
    customer: r.customer,
    status,
    location: r.location,
    bay: r.bay || "",
    receivedAt: received,
    isSample: !!r.is_sample,
  };
}

function mapTicket(r: TicketRow): Ticket {
  const created =
    typeof r.created_at === "string"
      ? r.created_at.slice(0, 10)
      : new Date(r.created_at).toISOString().slice(0, 10);
  return {
    id: r.id,
    serial: r.serial,
    direction: r.direction as Ticket["direction"],
    condition: r.condition as Ticket["condition"],
    location: r.location,
    notes: r.notes,
    createdAt: created,
    createdBy: r.created_by,
    jarId: r.jar_id,
    photoId: r.photo_id,
  };
}

async function ensureSeeded() {
  const rows = await sql<{ c: string }>("select count(*)::text as c from jars");
  if (Number(rows[0]?.c || 0) > 0) return;
  for (const j of SAMPLE_JARS) {
    await sql(
      `insert into jars (id, serial, jar_type, mechanism, customer, status, location, bay, received_at, is_sample)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
       on conflict (serial) do nothing`,
      [
        j.id,
        j.serial,
        j.jarType,
        j.mechanism,
        j.customer,
        j.status,
        j.location,
        j.bay,
        j.receivedAt,
        j.isSample ?? false,
      ],
    );
  }
}

export async function getShopState(): Promise<ShopState> {
  await ensureSeeded();
  const jarRows = await sql<JarRow>("select * from jars order by serial");
  const ticketRows = await sql<TicketRow>(
    "select * from tickets order by created_ts desc limit 50",
  );
  const groupRows = await sql<{ id: string; name: string }>(
    "select id, name from tool_groups order by created_at desc",
  );
  const memberRows = await sql<{ group_id: string; jar_id: string }>(
    "select group_id, jar_id from tool_group_jars",
  );
  const membersByGroup: Record<string, string[]> = {};
  for (const m of memberRows) {
    (membersByGroup[m.group_id] ??= []).push(m.jar_id);
  }
  const groups: ToolGroup[] = groupRows.map((g) => ({
    id: g.id,
    name: g.name,
    jarIds: membersByGroup[g.id] || [],
  }));
  return {
    jars: jarRows.map(mapJar),
    tickets: ticketRows.map(mapTicket),
    groups,
  };
}

export async function upsertJar(jar: Jar) {
  await sql(
    `insert into jars (id, serial, jar_type, mechanism, customer, status, location, bay, received_at, is_sample, updated_at)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10, now())
     on conflict (id) do update set
       serial = excluded.serial,
       jar_type = excluded.jar_type,
       mechanism = excluded.mechanism,
       customer = excluded.customer,
       status = excluded.status,
       location = excluded.location,
       bay = excluded.bay,
       received_at = excluded.received_at,
       is_sample = excluded.is_sample,
       updated_at = now()`,
    [
      jar.id,
      jar.serial,
      jar.jarType,
      jar.mechanism,
      jar.customer,
      jar.status,
      jar.location,
      jar.bay,
      jar.receivedAt,
      jar.isSample ?? false,
    ],
  );
}

export async function deleteJar(id: string) {
  await sql("delete from jars where id = $1", [id]);
}

export async function insertTicket(ticket: Ticket) {
  await sql(
    `insert into tickets (id, serial, direction, condition, location, notes, created_at, created_by, jar_id, photo_id)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [
      ticket.id,
      ticket.serial,
      ticket.direction,
      ticket.condition,
      ticket.location,
      ticket.notes,
      ticket.createdAt,
      ticket.createdBy,
      ticket.jarId,
      ticket.photoId || null,
    ],
  );
}

export async function savePhoto(contentType: string, bytes: Buffer): Promise<string> {
  const id = uid("ph");
  await sql(
    `insert into ticket_photos (id, content_type, bytes) values ($1,$2,$3)`,
    [id, contentType, bytes],
  );
  return id;
}

export async function getPhoto(id: string) {
  const rows = await sql<{ content_type: string; bytes: Buffer | Uint8Array }>(
    "select content_type, bytes from ticket_photos where id = $1",
    [id],
  );
  return rows[0] || null;
}

export async function bulkUpdateJars(
  ids: string[],
  patch: { status?: HomeTab; bay?: string },
) {
  if (ids.length === 0) return;
  if (patch.status) {
    await sql(
      `update jars set status = $1, updated_at = now() where id = any($2::text[])`,
      [patch.status, ids],
    );
  }
  if (patch.bay !== undefined) {
    await sql(
      `update jars set bay = $1, updated_at = now() where id = any($2::text[])`,
      [patch.bay, ids],
    );
  }
}

export async function createGroup(name: string, jarIds: string[]): Promise<ToolGroup> {
  const id = uid("grp");
  await sql(`insert into tool_groups (id, name) values ($1,$2)`, [id, name]);
  for (const jarId of jarIds) {
    await sql(
      `insert into tool_group_jars (group_id, jar_id) values ($1,$2) on conflict do nothing`,
      [id, jarId],
    );
  }
  return { id, name, jarIds };
}

export async function deleteGroup(id: string) {
  await sql("delete from tool_groups where id = $1", [id]);
}

export async function clearSamples() {
  await sql("delete from jars where is_sample = true");
}

export async function findJarBySerial(serial: string) {
  const rows = await sql<JarRow>(
    "select * from jars where lower(serial) = lower($1) limit 1",
    [serial],
  );
  return rows[0] ? mapJar(rows[0]) : null;
}

export { today, uid };
