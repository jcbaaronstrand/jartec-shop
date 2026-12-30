import { sql } from "./db";
import { listGuestRequests } from "./guestTickets";
import {
  type AuditEvent,
  type HandoffNote,
  type HomeTab,
  type Jar,
  type RunDocument,
  type ShopState,
  type Ticket,
  type ToolGroup,
  type ToolRun,
  HOME_SHOP,
  SAMPLE_JARS,
  normalizeStatus,
  today,
  uid,
} from "./types";

type JarRow = {
  id: string;
  serial: string;
  jar_type: string;
  mechanism: string;
  customer: string;
  job_number?: string | null;
  status: string;
  location: string;
  bay: string;
  received_at: string;
  return_expected?: string | Date | null;
  is_sample: boolean;
  last_moved_by?: string | null;
  last_moved_at?: string | Date | null;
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
  job_number?: string | null;
  return_expected?: string | Date | null;
};

function asDate(v: string | Date | null | undefined): string | null {
  if (!v) return null;
  if (typeof v === "string") return v.slice(0, 10);
  return new Date(v).toISOString().slice(0, 10);
}

function mapJar(r: JarRow): Jar {
  const status = normalizeStatus(r.status);
  const received =
    typeof r.received_at === "string"
      ? r.received_at.slice(0, 10)
      : new Date(r.received_at).toISOString().slice(0, 10);
  const movedAt = r.last_moved_at
    ? typeof r.last_moved_at === "string"
      ? r.last_moved_at
      : new Date(r.last_moved_at).toISOString()
    : undefined;
  return {
    id: r.id,
    serial: r.serial,
    jarType: r.jar_type,
    mechanism: r.mechanism,
    customer: r.customer,
    jobNumber: r.job_number || "",
    status,
    location: r.location,
    bay: r.bay || "",
    receivedAt: received,
    returnExpected: asDate(r.return_expected),
    lastMovedBy: r.last_moved_by || undefined,
    lastMovedAt: movedAt,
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
    jobNumber: r.job_number || "",
    returnExpected: asDate(r.return_expected),
  };
}

async function ensureSchema() {
  await sql(`alter table jars add column if not exists last_moved_by text not null default ''`);
  await sql(`alter table jars add column if not exists last_moved_at timestamptz`);
  await sql(`alter table jars add column if not exists job_number text not null default ''`);
  await sql(`alter table jars add column if not exists return_expected date`);
  await sql(`alter table tickets add column if not exists job_number text not null default ''`);
  await sql(`alter table tickets add column if not exists return_expected date`);
  await sql(`
    create table if not exists audit_log (
      id text primary key,
      at timestamptz not null default now(),
      actor text not null,
      action text not null,
      detail text not null default ''
    )
  `);
  await sql(`create index if not exists audit_log_at_idx on audit_log (at desc)`);
  await sql(`alter table audit_log add column if not exists serial text not null default ''`);
  await sql(`alter table audit_log add column if not exists actor_role text not null default ''`);
  await sql(`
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
    )
  `);
  await sql(`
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
    )
  `);
  await sql(`
    create table if not exists handoff_notes (
      id text primary key,
      note text not null,
      created_by text not null,
      created_at timestamptz not null default now(),
      active boolean not null default true
    )
  `);
  await sql(`update jars set location = $1 where location is distinct from $1`, [HOME_SHOP]);
}

export async function writeAudit(actor: string, action: string, detail = "", serial = "") {
  await ensureSchema();
  await sql(
    `insert into audit_log (id, actor, action, detail, serial) values ($1,$2,$3,$4,$5)`,
    [uid("aud"), actor, action, detail, serial],
  );
}

export async function listAudit(limit = 40): Promise<AuditEvent[]> {
  await ensureSchema();
  const rows = await sql<{
    id: string;
    at: string | Date;
    actor: string;
    action: string;
    detail: string;
  }>("select id, at, actor, action, detail from audit_log order by at desc limit $1", [limit]);
  return rows.map((r) => ({
    id: r.id,
    at: typeof r.at === "string" ? r.at : new Date(r.at).toISOString(),
    actor: r.actor,
    action: r.action,
    detail: r.detail || "",
  }));
}

export async function ensureSeeded() {
  await ensureSchema();
  const rows = await sql<{ c: string }>("select count(*)::text as c from jars");
  if (Number(rows[0]?.c || 0) > 0) return;
  for (const j of SAMPLE_JARS) {
    await sql(
      `insert into jars (id, serial, jar_type, mechanism, customer, status, location, bay, received_at, is_sample, last_moved_by, last_moved_at, job_number, return_expected)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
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
        j.lastMovedBy || "",
        j.lastMovedAt || null,
        j.jobNumber || "",
        j.returnExpected || null,
      ],
    );
  }
}

export async function listRuns(limit = 80): Promise<ToolRun[]> {
  await ensureSchema();
  const rows = await sql<{
    id: string;
    jar_id: string;
    serial: string;
    customer: string;
    job_number: string;
    started_at: string | Date;
    ended_at: string | Date | null;
    status: string;
  }>("select * from tool_runs order by created_at desc limit $1", [limit]);
  return rows.map((r) => ({
    id: r.id,
    jarId: r.jar_id,
    serial: r.serial,
    customer: r.customer,
    jobNumber: r.job_number || "",
    startedAt: asDate(r.started_at) || today(),
    endedAt: asDate(r.ended_at),
    status: r.status === "closed" ? "closed" : "open",
  }));
}

export async function listDocuments(limit = 100): Promise<RunDocument[]> {
  await ensureSchema();
  const rows = await sql<{
    id: string;
    run_id: string;
    jar_id: string;
    serial: string;
    form_kind: string;
    title: string;
    form_data: Record<string, string> | string;
    sharefile_url: string;
    created_by: string;
    created_at: string | Date;
    has_pdf: boolean;
  }>(
    `select id, run_id, jar_id, serial, form_kind, title, form_data, sharefile_url, created_by, created_at,
            coalesce(octet_length(pdf_bytes), 0) > 0 as has_pdf
     from run_documents order by created_at desc limit $1`,
    [limit],
  );
  return rows.map((r) => ({
    id: r.id,
    runId: r.run_id,
    jarId: r.jar_id,
    serial: r.serial,
    formKind: r.form_kind,
    title: r.title,
    formData:
      typeof r.form_data === "string"
        ? (JSON.parse(r.form_data || "{}") as Record<string, string>)
        : r.form_data || {},
    sharefileUrl: r.sharefile_url || "",
    createdBy: r.created_by,
    createdAt:
      typeof r.created_at === "string" ? r.created_at : new Date(r.created_at).toISOString(),
    hasPdf: Boolean(r.has_pdf),
  }));
}

export async function getActiveHandoff(): Promise<HandoffNote | null> {
  await ensureSchema();
  const rows = await sql<{
    id: string;
    note: string;
    created_by: string;
    created_at: string | Date;
    active: boolean;
  }>("select * from handoff_notes where active = true order by created_at desc limit 1");
  const r = rows[0];
  if (!r) return null;
  return {
    id: r.id,
    note: r.note,
    createdBy: r.created_by,
    createdAt:
      typeof r.created_at === "string" ? r.created_at : new Date(r.created_at).toISOString(),
    active: true,
  };
}

export async function setHandoff(note: string, createdBy: string): Promise<HandoffNote> {
  await ensureSchema();
  await sql(`update handoff_notes set active = false where active = true`);
  const id = uid("ho");
  await sql(
    `insert into handoff_notes (id, note, created_by, active) values ($1,$2,$3,true)`,
    [id, note.trim(), createdBy],
  );
  return {
    id,
    note: note.trim(),
    createdBy,
    createdAt: new Date().toISOString(),
    active: true,
  };
}

export async function clearHandoff() {
  await ensureSchema();
  await sql(`update handoff_notes set active = false where active = true`);
}

export async function ensureOpenRun(jar: Jar): Promise<ToolRun> {
  await ensureSchema();
  const open = await sql<{ id: string }>(
    `select id from tool_runs where serial = $1 and status = 'open' order by created_at desc limit 1`,
    [jar.serial],
  );
  if (open[0]) {
    return {
      id: open[0].id,
      jarId: jar.id,
      serial: jar.serial,
      customer: jar.customer,
      jobNumber: jar.jobNumber || "",
      startedAt: jar.receivedAt,
      status: "open",
    };
  }
  const id = uid("run");
  await sql(
    `insert into tool_runs (id, jar_id, serial, customer, job_number, started_at, status)
     values ($1,$2,$3,$4,$5,$6,'open')`,
    [id, jar.id, jar.serial, jar.customer, jar.jobNumber || "", jar.receivedAt || today()],
  );
  return {
    id,
    jarId: jar.id,
    serial: jar.serial,
    customer: jar.customer,
    jobNumber: jar.jobNumber || "",
    startedAt: jar.receivedAt || today(),
    status: "open",
  };
}

export async function closeOpenRunsForSerial(serial: string) {
  await ensureSchema();
  await sql(
    `update tool_runs set status = 'closed', ended_at = $2 where serial = $1 and status = 'open'`,
    [serial, today()],
  );
}

export async function saveRunDocument(doc: {
  runId: string;
  jarId: string;
  serial: string;
  formKind: string;
  title: string;
  formData: Record<string, string>;
  pdfBytes: Buffer;
  createdBy: string;
  sharefileUrl?: string;
  sharefileId?: string;
}): Promise<string> {
  await ensureSchema();
  if (doc.pdfBytes.length > 12_000_000 || JSON.stringify(doc.formData || {}).length > 100_000) {
    throw new Error("Document is too large");
  }
  const usage = await sql<{ total: string }>(
    "select coalesce(sum(octet_length(pdf_bytes)), 0)::text as total from run_documents",
  );
  if (Number(usage[0]?.total || 0) + doc.pdfBytes.length > 1000000000) {
    throw new Error("Document storage is full");
  }
  const id = uid("doc");
  await sql(
    `insert into run_documents
      (id, run_id, jar_id, serial, form_kind, title, form_data, pdf_bytes, sharefile_url, sharefile_id, created_by)
     values ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10,$11)`,
    [
      id,
      doc.runId,
      doc.jarId,
      doc.serial,
      doc.formKind,
      doc.title,
      JSON.stringify(doc.formData || {}),
      doc.pdfBytes,
      doc.sharefileUrl || "",
      doc.sharefileId || "",
      doc.createdBy,
    ],
  );
  return id;
}

export async function getRunDocumentPdf(id: string) {
  await ensureSchema();
  const rows = await sql<{
    content_type: string;
    pdf_bytes: Buffer | Uint8Array | null;
    title: string;
    serial: string;
  }>("select content_type, pdf_bytes, title, serial from run_documents where id = $1", [id]);
  return rows[0] || null;
}

export async function getShopState(): Promise<ShopState> {
  await ensureSeeded();
  const jarRows = await sql<JarRow>("select * from jars order by serial");
  const ticketRows = await sql<TicketRow>(
    "select * from tickets order by created_ts desc limit 80",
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
    audit: await listAudit(40),
    handoff: await getActiveHandoff(),
    runs: await listRuns(80),
    documents: await listDocuments(100),
    guestRequests: await listGuestRequests(),
  };
}

export async function upsertJar(jar: Jar) {
  await ensureSchema();
  await sql(
    `insert into jars (id, serial, jar_type, mechanism, customer, status, location, bay, received_at, is_sample, last_moved_by, last_moved_at, job_number, return_expected, updated_at)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14, now())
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
       last_moved_by = excluded.last_moved_by,
       last_moved_at = excluded.last_moved_at,
       job_number = excluded.job_number,
       return_expected = excluded.return_expected,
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
      jar.lastMovedBy || "",
      jar.lastMovedAt || null,
      jar.jobNumber || "",
      jar.returnExpected || null,
    ],
  );
}

export async function deleteJar(id: string) {
  await sql("delete from jars where id = $1", [id]);
}

export async function insertTicket(ticket: Ticket) {
  await ensureSchema();
  await sql(
    `insert into tickets (id, serial, direction, condition, location, notes, created_at, created_by, jar_id, photo_id, job_number, return_expected)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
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
      ticket.jobNumber || "",
      ticket.returnExpected || null,
    ],
  );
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
  patch: { status?: HomeTab; bay?: string; movedBy?: string },
) {
  if (ids.length === 0) return;
  await ensureSchema();
  const movedBy = patch.movedBy?.trim() || "";
  if (patch.status) {
    if (movedBy) {
      await sql(
        `update jars set status = $1, last_moved_by = $2, last_moved_at = now(), updated_at = now() where id = any($3::text[])`,
        [patch.status, movedBy, ids],
      );
    } else {
      await sql(
        `update jars set status = $1, updated_at = now() where id = any($2::text[])`,
        [patch.status, ids],
      );
    }
  }
  if (patch.bay !== undefined) {
    if (movedBy) {
      await sql(
        `update jars set bay = $1, last_moved_by = $2, last_moved_at = now(), updated_at = now() where id = any($3::text[])`,
        [patch.bay, movedBy, ids],
      );
    } else {
      await sql(
        `update jars set bay = $1, updated_at = now() where id = any($2::text[])`,
        [patch.bay, ids],
      );
    }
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

export async function findJarById(id: string) {
  const rows = await sql<JarRow>("select * from jars where id = $1 limit 1", [id]);
  return rows[0] ? mapJar(rows[0]) : null;
}

export { today, uid };

export async function stateFor(role: string): Promise<ShopState> {
  const state = await getShopState();
  return role === "admin" ? state : { ...state, audit: [] };
}
