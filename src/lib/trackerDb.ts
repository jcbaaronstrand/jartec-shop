import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { lockedTransaction, sql, type Query } from "./db";
import { ensureSeeded } from "./shop";
import { listGuestRequests } from "./guestTickets";
import type { SessionUser } from "./users";
import {
  HOME_SHOP,
  ROUTE_LOCATIONS,
  today,
} from "./types";
import {
  BOARD_KINDS,
  PHASES,
  PHASE_STATUS,
  TOOL_CODES,
  TOOL_LOCATIONS,
  baseSerial,
  findAsset,
  parseSerial,
  phaseOf,
  validateSpec,
  type Approval,
  type Asset,
  type BoardEntry,
  type Phase,
  type ToolSpec,
  type TrackerData,
  type TrackerTicket,
  EMPTY_TEST,
  isNitrogenAccelerator,
  type TestRecord,
} from "./tracker";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Row = Record<string, any>;

export class TrackerError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
  }
}

function fail(message: string, status = 400): never {
  throw new TrackerError(message, status);
}

const LOCK = 7272750;
const globalSchema = globalThis as unknown as { jartecTrackerSchema?: Promise<void> };

export function ensureTrackerSchema(): Promise<void> {
  globalSchema.jartecTrackerSchema ??= (async () => {
    await ensureSeeded();
    const file = await readFile(path.join(process.cwd(), "migrations", "007_tracker_pages.sql"), "utf8");
    await lockedTransaction(LOCK, async (q) => {
      for (const statement of file.split(";").map((s) => s.trim()).filter(Boolean)) {
        await q(statement);
      }
    });
  })().catch((e) => {
    globalSchema.jartecTrackerSchema = undefined;
    throw e;
  });
  return globalSchema.jartecTrackerSchema;
}

function iso(v: unknown): string {
  if (!v) return "";
  if (v instanceof Date) return v.toISOString();
  return String(v);
}

function dateOnly(v: unknown): string {
  if (!v) return "";
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  return String(v).slice(0, 10);
}

function obj(v: unknown): Row {
  if (!v) return {};
  if (typeof v === "string") {
    try {
      return JSON.parse(v) as Row;
    } catch {
      return {};
    }
  }
  return v as Row;
}

function text(v: unknown, max = 200): string {
  const s = v == null ? "" : String(v).trim();
  if (s.length > max) fail(`Text is too long (maximum ${max} characters).`);
  return s;
}

function validDate(v: unknown): string {
  const s = text(v, 10);
  if (!s) return "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(Date.parse(`${s}T00:00:00Z`))) {
    fail("Enter a valid date.");
  }
  return s;
}

function mapAsset(r: Row): Asset {
  const t = obj(r.tracker);
  const phase = phaseOf(r.status);
  const location = String(t.location || "");
  return {
    id: r.id,
    serial: r.serial,
    code: t.code || parseSerial(r.serial)?.code || "",
    kind: t.kind || "",
    size: t.size || "",
    condition: t.condition || (phase === "BREAKDOWN" ? "Dirty" : "Clean"),
    thread: t.thread || "",
    category: r.jar_type,
    mechanism: r.mechanism,
    customer: r.customer || "",
    jobNumber: r.job_number || "",
    phase,
    location,
    legacyLocation: location ? "" : r.bay || "",
    route: t.route || "",
    receivedAt: dateOnly(r.received_at),
    returnExpected: dateOnly(r.return_expected),
    lastMovedBy: r.last_moved_by || "",
    lastMovedAt: iso(r.last_moved_at),
    updatedAt: iso(r.updated_at),
    isSample: !!r.is_sample,
    urgent: !!t.urgent,
    neededDate: t.neededDate || "",
    neededLocation: t.neededLocation || "",
    supplier: t.supplier || "",
    purchaseOrder: t.purchaseOrder || "",
    purchaseDate: t.purchaseDate || "",
    purchaseCost: t.purchaseCost || "",
    test: { ...EMPTY_TEST, ...(t.test && typeof t.test === "object" ? t.test : {}) },
  };
}

async function readAssets(q: Query = sql): Promise<Asset[]> {
  return (await q<Row>("select * from jars order by serial")).map(mapAsset);
}

async function audit(q: Query, user: SessionUser, action: string, detail: string, serial = "") {
  await q(
    "insert into audit_log (id, actor, action, detail, serial, actor_role) values ($1,$2,$3,$4,$5,$6)",
    [`aud_${randomUUID()}`, user.name, action, detail, serial, user.role],
  );
}

async function saveAsset(q: Query, a: Asset, user: SessionUser) {
  const tracker = {
    code: a.code,
    kind: a.kind,
    size: a.size,
    condition: a.condition,
    thread: a.thread,
    location: a.location,
    route: a.route,
    urgent: a.urgent,
    neededDate: a.neededDate,
    neededLocation: a.neededLocation,
    supplier: a.supplier,
    purchaseOrder: a.purchaseOrder,
    purchaseDate: a.purchaseDate,
    purchaseCost: a.purchaseCost,
    test: a.test || { ...EMPTY_TEST },
  };
  await q(
    `insert into jars
      (id, serial, jar_type, mechanism, customer, status, location, bay, received_at, is_sample,
       last_moved_by, last_moved_at, job_number, return_expected, updated_at, tracker)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,now(),$12,$13,now(),$14::jsonb)
     on conflict (id) do update set
       serial=excluded.serial, jar_type=excluded.jar_type, mechanism=excluded.mechanism,
       customer=excluded.customer, status=excluded.status, bay=excluded.bay,
       received_at=excluded.received_at, last_moved_by=excluded.last_moved_by,
       last_moved_at=now(), job_number=excluded.job_number,
       return_expected=excluded.return_expected, updated_at=now(), tracker=excluded.tracker`,
    [
      a.id,
      a.serial,
      a.category,
      a.mechanism || "Hydraulic",
      a.customer,
      PHASE_STATUS[a.phase],
      HOME_SHOP,
      a.location || a.legacyLocation,
      a.receivedAt || today(),
      a.isSample,
      user.name,
      a.jobNumber,
      a.returnExpected || null,
      JSON.stringify(tracker),
    ],
  );
}

function newAsset(spec: ToolSpec): Asset {
  const code = TOOL_CODES.find((c) => c.code === spec.code);
  return {
    ...spec,
    id: `jar_${randomUUID()}`,
    category: code?.category || "Drilling",
    mechanism: "Hydraulic",
    customer: "",
    jobNumber: "",
    phase: spec.condition === "Dirty" ? "BREAKDOWN" : "INSPECT",
    location: spec.condition === "Dirty" ? "DIRTY RACK A" : "RE-DRESS IN PROGRESS",
    legacyLocation: "",
    route: "",
    receivedAt: today(),
    returnExpected: "",
    lastMovedBy: "",
    lastMovedAt: "",
    updatedAt: "",
    isSample: false,
    urgent: false,
    neededDate: "",
    neededLocation: "",
    supplier: "",
    purchaseOrder: "",
    purchaseDate: "",
    purchaseCost: "",
    test: { ...EMPTY_TEST },
  };
}

function specFrom(raw: unknown, assets: Asset[]): { spec: ToolSpec; existing?: Asset } {
  const r = obj(raw);
  const input = text(r.serial, 100).toUpperCase();
  const existing = findAsset(assets, input);
  const parsed = parseSerial(input);
  const code = text(r.code, 10).toUpperCase() || parsed?.code || "";
  const legacy = !!existing && existing.serial.toUpperCase() === input && !parseSerial(input);
  let serial = parsed ? `${parsed.base}-${code}` : input;
  if (existing) {
    if (parsed?.code && parsed.code !== code) fail(`${input}: the abbreviation does not match the asset number.`);
    if (existing.code && code !== existing.code) {
      fail(`${existing.serial} is registered as ${existing.code}. An admin can change its tool type in ASSETRAK.`);
    }
    // Keep existing identifiers so historical runs, documents, and parts remain linked.
    serial = existing.serial;
  }
  const spec: ToolSpec = {
    serial,
    code,
    kind: text(r.kind, 100),
    size: text(r.size, 100),
    condition: r.condition === "Clean" ? "Clean" : r.condition === "Dirty" ? "Dirty" : ("" as "Dirty"),
    thread: text(r.thread, 100),
  };
  const error = validateSpec(spec, legacy || (!!existing && !parseSerial(existing.serial)));
  if (error) fail(`${input || "Tool"}: ${error}`);
  return { spec, existing };
}

type TicketMeta = {
  batchId: string;
  direction: "Incoming" | "Outgoing";
  route: string;
  customer: string;
  jobNumber: string;
  notes: string;
  returnExpected: string;
  photoId: string | null;
};

type TicketItem = { spec: ToolSpec; location: string };

function metaFrom(body: Row): TicketMeta {
  if (body.direction !== "Incoming" && body.direction !== "Outgoing") fail("Choose incoming or outgoing.");
  const route = text(body.route, 200);
  if (!route) fail(body.direction === "Incoming" ? "Choose where the tools are coming from." : "Choose where the tools are going.");
  return {
    batchId: `batch_${randomUUID()}`,
    direction: body.direction,
    route,
    customer: text(body.customer, 300),
    jobNumber: text(body.jobNumber, 200),
    notes: text(body.notes, 5000),
    returnExpected: validDate(body.returnExpected),
    photoId: text(body.photoId, 100) || null,
  };
}

function itemsFrom(body: Row, assets: Asset[], direction: "Incoming" | "Outgoing"): TicketItem[] {
  if (!Array.isArray(body.tools) || body.tools.length === 0) fail("Add at least one tool.");
  if (body.tools.length > 100) fail("A ticket can contain up to 100 tools.");
  const seen = new Set<string>();
  return body.tools.map((raw: unknown) => {
    const { spec, existing } = specFrom(raw, assets);
    const key = baseSerial(spec.serial);
    if (seen.has(key)) fail(`${spec.serial} is listed more than once.`);
    seen.add(key);
    const r = obj(raw);
    let location = text(r.location, 100);
    if (direction === "Outgoing") location = "IN-FIELD";
    else if (!location) location = spec.condition === "Dirty" ? "DIRTY RACK A" : "RE-DRESS IN PROGRESS";
    if (!(TOOL_LOCATIONS as readonly string[]).includes(location)) fail("Choose a valid tool location.");
    if (direction === "Incoming" && location === "IN-FIELD") fail("Choose a shop location for incoming tools.");
    if (direction === "Outgoing" && existing?.location === "IN-FIELD") {
      fail(`${existing.serial} is already in the field.`);
    }
    return { spec, location };
  });
}

async function openRun(q: Query, a: Asset) {
  const rows = await q("select id from tool_runs where serial=$1 and status='open' limit 1", [a.serial]);
  if (!rows.length) {
    await q(
      `insert into tool_runs (id,jar_id,serial,customer,job_number,started_at,status)
       values ($1,$2,$3,$4,$5,$6,'open')`,
      [`run_${randomUUID()}`, a.id, a.serial, a.customer, a.jobNumber, today()],
    );
  }
}

async function applyTicketItem(q: Query, item: TicketItem, meta: TicketMeta, user: SessionUser) {
  const assets = await readAssets(q);
  const existing = findAsset(assets, item.spec.serial);
  const a: Asset = existing ? { ...existing } : newAsset(item.spec);
  const before = existing ? existing.location || existing.legacyLocation || "Unassigned" : "New asset";
  Object.assign(a, {
    code: item.spec.code,
    kind: item.spec.kind,
    size: item.spec.size,
    condition: item.spec.condition,
    thread: item.spec.thread,
    category: TOOL_CODES.find((c) => c.code === item.spec.code)?.category || a.category,
    customer: meta.customer || a.customer,
    jobNumber: meta.jobNumber || a.jobNumber,
    route: meta.route,
    location: item.location,
    legacyLocation: "",
  });

  if (meta.direction === "Outgoing") {
    if (existing?.location === "IN-FIELD") fail(`${a.serial} is already in the field.`, 409);
    a.returnExpected = meta.returnExpected;
    a.urgent = false;
    await q("update tool_runs set status='closed', ended_at=$2 where serial=$1 and status='open'", [
      a.serial,
      today(),
    ]);
  } else {
    a.receivedAt = today();
    a.returnExpected = "";
    if (item.spec.condition === "Dirty") a.phase = "BREAKDOWN";
    else if (item.location.startsWith("READY RACK") || item.location === "F&R READY RACK") a.phase = "FIELD READY";
    else a.phase = "INSPECT";
  }
  await saveAsset(q, a, user);
  if (meta.direction === "Incoming") await openRun(q, a);

  const details = `${meta.direction} ${a.condition}: ${a.serial} · ${before} → ${a.location} · ${
    meta.direction === "Incoming" ? "From" : "To"
  } ${meta.route}`;
  await q(
    `insert into tickets (id,serial,direction,condition,location,notes,created_at,created_by,jar_id,photo_id,job_number,return_expected,tracker,batch_id)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb,$14)`,
    [
      `tk_${randomUUID()}`,
      a.serial,
      meta.direction,
      a.condition,
      meta.route,
      meta.notes,
      today(),
      user.name,
      a.id,
      meta.photoId,
      meta.jobNumber,
      meta.returnExpected || null,
      JSON.stringify(item.spec),
      meta.batchId,
    ],
  );
  await audit(q, user, meta.direction === "Incoming" ? "incoming_ticket" : "outgoing_ticket", details, a.serial);
}

async function addApproval(
  q: Query,
  kind: Approval["kind"],
  serial: string,
  payload: Row,
  user: SessionUser,
) {
  if (kind === "new_asset") {
    const pending = await q<Row>(
      "select serial from tracker_approvals where kind='new_asset' and status='pending'",
    );
    if (pending.some((p) => baseSerial(p.serial) === baseSerial(serial))) {
      fail(`${serial} is already waiting for admin approval.`, 409);
    }
  }
  const counts = await q<Row>("select count(*)::int as c from tracker_approvals where status='pending'");
  if (Number(counts[0]?.c || 0) >= 500) fail("Too many requests are waiting for approval.", 429);
  await q(
    `insert into tracker_approvals (id,kind,serial,payload,requested_by,requested_id)
     values ($1,$2,$3,$4::jsonb,$5,$6)`,
    [`ap_${randomUUID()}`, kind, serial, JSON.stringify(payload), user.name, user.id],
  );
}

function requireStaff(user: SessionUser) {
  if (user.role !== "admin" && user.role !== "tech") fail("Staff only.", 403);
}
function requireAdmin(user: SessionUser) {
  if (user.role !== "admin") fail("Admin login required.", 403);
}

async function getAsset(q: Query, id: unknown): Promise<Asset> {
  const rows = await q<Row>("select * from jars where id=$1", [text(id, 100)]);
  if (!rows[0]) fail("Tool not found.", 404);
  return mapAsset(rows[0]);
}

function phaseInput(v: unknown): Phase {
  if (!(PHASES as readonly string[]).includes(String(v))) fail("Choose a valid redress phase.");
  return v as Phase;
}

function locationInput(v: unknown): string {
  const s = text(v, 100);
  if (!(TOOL_LOCATIONS as readonly string[]).includes(s)) fail("Choose a valid tool location.");
  return s;
}

async function submitTicket(q: Query, body: Row, user: SessionUser) {
  if (body.confirmed !== true) fail("Review and confirm the tool information before submitting.");
  const meta = metaFrom(body);
  const assets = await readAssets(q);
  const items = itemsFrom(body, assets, meta.direction);

  if (meta.photoId) {
    const photos = await q<Row>("select uploader_id from ticket_photos where id=$1", [meta.photoId]);
    if (!photos[0] || photos[0].uploader_id !== user.id) fail("Photo not found. Upload the photo again.");
  }

  if (user.role === "guest") {
    const own = await q<Row>(
      "select count(*)::int as c from tracker_approvals where status='pending' and requested_id=$1",
      [user.id],
    );
    if (Number(own[0]?.c || 0) >= 20) fail("Too many guest tickets are waiting for approval.", 429);
    await addApproval(q, "guest_ticket", items.map((i) => i.spec.serial).join(", "), { meta, items }, user);
    await audit(q, user, "request_ticket", `${meta.direction}: ${items.map((i) => i.spec.serial).join(", ")}`);
    return { message: "Ticket submitted and waiting for staff approval.", pending: items.map((i) => i.spec.serial) };
  }

  const pending: string[] = [];
  let applied = 0;
  for (const item of items) {
    const existing = findAsset(assets, item.spec.serial);
    if (!existing && user.role !== "admin") {
      await addApproval(q, "new_asset", item.spec.serial, { meta, items: [item] }, user);
      await audit(
        q,
        user,
        "request_new_asset",
        `${item.spec.serial} on ${meta.direction.toLowerCase()} ticket is waiting for admin approval`,
        item.spec.serial,
      );
      pending.push(item.spec.serial);
    } else {
      await applyTicketItem(q, item, meta, user);
      applied++;
    }
  }
  const message =
    `${applied} tool${applied === 1 ? "" : "s"} recorded.` +
    (pending.length ? ` Waiting for admin approval: ${pending.join(", ")}.` : "");
  return { message, pending };
}

function adminAsset(body: Row, assets: Asset[], existing?: Asset): Asset {
  const raw = obj(body.asset);
  const input = text(raw.serial, 100).toUpperCase();
  const code = text(raw.code, 10).toUpperCase();
  const parsed = parseSerial(input);
  const keepLegacy = !!existing && existing.serial === input;
  if (!parsed && !keepLegacy) fail("Enter A or J followed by 4 or 5 numbers.");
  const serial = keepLegacy ? existing!.serial : `${parsed!.base}-${code}`;
  const duplicate = assets.find(
    (a) => a.id !== existing?.id && baseSerial(a.serial) === baseSerial(serial),
  );
  if (duplicate) fail(`${duplicate.serial} is already in inventory.`, 409);

  const spec: ToolSpec = {
    serial,
    code,
    kind: text(raw.kind, 100),
    size: text(raw.size, 100),
    condition: raw.condition === "Clean" ? "Clean" : "Dirty",
    thread: text(raw.thread, 100),
  };
  const error = validateSpec(spec, keepLegacy);
  if (error) fail(error);

  const a = existing ? { ...existing } : newAsset(spec);
  Object.assign(a, spec, {
    category: TOOL_CODES.find((c) => c.code === code)!.category,
    customer: text(raw.customer, 300),
    jobNumber: text(raw.jobNumber, 200),
    phase: phaseInput(raw.phase),
    location: locationInput(raw.location),
    legacyLocation: "",
    urgent: !!raw.urgent,
    neededDate: validDate(raw.neededDate),
    neededLocation: text(raw.neededLocation, 200),
    supplier: text(raw.supplier, 200),
    purchaseOrder: text(raw.purchaseOrder, 200),
    purchaseDate: validDate(raw.purchaseDate),
    purchaseCost: text(raw.purchaseCost, 50),
    isSample: false,
  });
  if (a.purchaseCost && (!Number.isFinite(Number(a.purchaseCost)) || Number(a.purchaseCost) < 0)) {
    fail("Enter a valid purchase cost.");
  }
  return a;
}

export async function trackerAction(user: SessionUser, body: Row): Promise<Row> {
  await ensureTrackerSchema();
  const action = String(body.action || "");
  return lockedTransaction(LOCK, async (q) => {
    if (action === "ticket") return submitTicket(q, body, user);

    if (action === "resolve_approval") {
      requireStaff(user);
      const rows = await q<Row>("select * from tracker_approvals where id=$1", [text(body.id, 100)]);
      const r = rows[0];
      if (!r || r.status !== "pending") fail("This request is no longer pending.", 409);
      if (r.kind === "new_asset") requireAdmin(user);
      const payload = obj(r.payload);
      const approve = body.decision === "approve";
      if (!approve && body.decision !== "reject") fail("Choose approve or reject.");
      if (approve) {
        for (const item of payload.items as TicketItem[]) {
          const assets = await readAssets(q);
          const existing = findAsset(assets, item.spec.serial);
          if (r.kind === "new_asset" && existing) {
            fail(`${existing.serial} already exists in inventory. Reject this request or review the existing asset.`, 409);
          }
          if (!existing && user.role !== "admin") {
            await addApproval(q, "new_asset", item.spec.serial, { meta: payload.meta, items: [item] }, {
              id: r.requested_id,
              name: r.requested_by,
              role: "guest",
            });
          } else {
            const resolved = existing ? { ...item, spec: { ...item.spec, serial: existing.serial } } : item;
            if (existing?.code && existing.code !== item.spec.code) {
              fail(`${existing.serial} has a different tool abbreviation in inventory.`, 409);
            }
            await applyTicketItem(q, resolved, payload.meta as TicketMeta, user);
          }
        }
      }
      await q(
        "update tracker_approvals set status=$2, resolved_by=$3, resolved_at=now() where id=$1",
        [r.id, approve ? "approved" : "rejected", user.name],
      );
      await audit(q, user, approve ? "approve_request" : "reject_request", `${r.serial} · requested by ${r.requested_by}`, r.serial);
      return { message: approve ? "Request approved." : "Request rejected." };
    }

    if (action === "move") {
      requireStaff(user);
      const a = await getAsset(q, body.id);
      const changes: string[] = [];
      if (body.phase !== undefined) {
        const next = phaseInput(body.phase);
        if (a.location === "IN-FIELD") fail("Create an incoming ticket before changing the phase of a tool in the field.");
        if (next !== a.phase) {
          changes.push(`${a.phase} → ${next}`);
          a.phase = next;
          if (next === "FIELD READY") {
            a.condition = "Clean";
          }
        }
      }
      if (body.location !== undefined) {
        const next = locationInput(body.location);
        if (next !== a.location) {
          changes.push(`${a.location || a.legacyLocation || "Unassigned"} → ${next}`);
          a.location = next;
          a.legacyLocation = "";
        }
      } else if (body.phase !== undefined) {
        const p = a.phase;
        if ((p === "INSPECT" || p === "BUILD" || p === "TEST") && a.location !== "RE-DRESS IN PROGRESS") {
          changes.push(`${a.location || a.legacyLocation || "Unassigned"} → RE-DRESS IN PROGRESS`);
          a.location = "RE-DRESS IN PROGRESS";
          a.legacyLocation = "";
        }
      }
      if (!changes.length) return { message: "No changes." };
      await saveAsset(q, a, user);
      await audit(q, user, "move_tool", `${a.serial}: ${changes.join("; ")}`, a.serial);
      return { message: `${a.serial} updated.` };
    }


    if (action === "save_test") {
      requireStaff(user);
      const a = await getAsset(q, body.id);
      if (a.location === "IN-FIELD") fail("This tool is in the field. Create an incoming ticket before recording test results.");
      const raw = obj(body.test);
      const test: TestRecord = {
        issues: text(raw.issues, 2000),
        viscosity: text(raw.viscosity, 500),
        results: text(raw.results, 2000),
        nitrogenResult: text(raw.nitrogenResult, 200),
        nitrogenUsed: text(raw.nitrogenUsed, 100),
        recordedBy: user.name,
        recordedAt: new Date().toISOString(),
      };
      if (!test.issues && !test.viscosity && !test.results && !test.nitrogenResult && !test.nitrogenUsed) {
        fail("Enter a test result, redress issue, or viscosity note.");
      }
      if (test.nitrogenUsed && (!Number.isFinite(Number(test.nitrogenUsed)) || Number(test.nitrogenUsed) < 0)) {
        fail("Enter the estimated nitrogen used as a number.");
      }
      if (!isNitrogenAccelerator(a.code)) {
        test.nitrogenResult = "";
        test.nitrogenUsed = "";
      }
      a.test = test;
      await saveAsset(q, a, user);
      const nitrogen = isNitrogenAccelerator(a.code)
        ? ` · nitrogen ${test.nitrogenResult || "—"} · estimated use ${test.nitrogenUsed || "—"}`
        : "";
      await audit(q, user, "save_test", `${a.serial}: test results recorded${nitrogen}`, a.serial);
      return { message: `${a.serial} test results saved.` };
    }

    if (action === "priority") {
      requireStaff(user);
      const a = await getAsset(q, body.id);
      a.urgent = !!body.urgent;
      a.neededDate = validDate(body.neededDate);
      a.neededLocation = text(body.neededLocation, 200);
      await saveAsset(q, a, user);
      await audit(
        q,
        user,
        "set_priority",
        `${a.serial}: ${a.urgent ? "Urgent" : "Normal"}${a.neededDate ? ` · needed ${a.neededDate}` : ""}${
          a.neededLocation ? ` · ${a.neededLocation}` : ""
        }`,
        a.serial,
      );
      return { message: `${a.serial} schedule updated.` };
    }

    if (action === "save_asset") {
      requireAdmin(user);
      const assets = await readAssets(q);
      const id = text(body.id, 100);
      const existing = id ? assets.find((a) => a.id === id) : undefined;
      if (id && !existing) fail("Tool not found.", 404);
      const a = adminAsset(body, assets, existing);
      await saveAsset(q, a, user);
      if (existing && existing.serial !== a.serial) {
        await q("update tickets set serial=$2 where jar_id=$1", [a.id, a.serial]);
        await q("update tool_runs set serial=$2 where serial=$1", [existing.serial, a.serial]);
        await q("update run_documents set serial=$2 where serial=$1", [existing.serial, a.serial]);
        await q("update part_picks set serial=$2 where serial=$1", [existing.serial, a.serial]);
      }
      if (!existing) await openRun(q, a);
      const changes: string[] = [];
      if (existing) {
        const fields: (keyof Asset)[] = [
          "serial", "code", "kind", "size", "condition", "thread", "customer", "jobNumber",
          "phase", "location", "urgent", "neededDate", "neededLocation",
          "supplier", "purchaseOrder", "purchaseDate", "purchaseCost",
        ];
        for (const f of fields) {
          if (existing[f] !== a[f]) {
            // Procurement details are recorded without exposing their values to other staff.
            if (f === "supplier" || f === "purchaseOrder" || f === "purchaseDate" || f === "purchaseCost") {
              changes.push(`${f} updated`);
            } else {
              changes.push(`${f}: ${String(existing[f] || "—")} → ${String(a[f] || "—")}`);
            }
          }
        }
      }
      await audit(
        q,
        user,
        existing ? "edit_asset" : "create_asset",
        existing
          ? `${a.serial} · ${changes.length ? changes.join("; ") : "No changes"}`
          : `${a.serial} · ${a.phase} · ${a.location}`,
        a.serial,
      );
      return { message: `${a.serial} saved.` };
    }

    if (action === "delete_asset") {
      requireAdmin(user);
      const a = await getAsset(q, body.id);
      await q("delete from jars where id=$1", [a.id]);
      await audit(q, user, "delete_asset", `${a.serial} deleted from inventory`, a.serial);
      return { message: `${a.serial} deleted.` };
    }

    if (action === "clear_samples") {
      requireAdmin(user);
      const rows = await q<Row>("delete from jars where is_sample=true returning serial");
      await audit(q, user, "clear_samples", rows.map((r) => r.serial).join(", "));
      return { message: "Sample tools cleared." };
    }

    if (action === "review_activity") {
      requireAdmin(user);
      const id = text(body.id, 100);
      const rows = await q("select id from audit_log where id=$1", [id]);
      if (!rows.length) fail("Activity not found.", 404);
      await q(
        "insert into tracker_reviews (audit_id,reviewed_by) values ($1,$2) on conflict (audit_id) do nothing",
        [id, user.name],
      );
      await audit(q, user, "review_activity", `Verified activity ${id}`);
      return { message: "Activity verified." };
    }

    if (action === "board_add") {
      requireStaff(user);
      const kind = text(body.kind, 30);
      if (!(BOARD_KINDS as readonly string[]).includes(kind)) fail("Choose a whiteboard entry type.");
      const content = text(body.text, 2000);
      if (!content) fail("Write a message first.");
      await q(
        "insert into tracker_board (id,kind,text,date,created_by) values ($1,$2,$3,$4,$5)",
        [`bd_${randomUUID()}`, kind, content, validDate(body.date), user.name],
      );
      await audit(q, user, "board_add", `${kind}: ${content.slice(0, 160)}`);
      return { message: "Posted to the whiteboard." };
    }

    if (action === "board_toggle" || action === "board_delete") {
      requireStaff(user);
      const id = text(body.id, 100);
      const rows = await q<Row>("select * from tracker_board where id=$1", [id]);
      if (!rows[0]) fail("Whiteboard entry not found.", 404);
      if (action === "board_delete") {
        if (user.role !== "admin" && rows[0].created_by !== user.name) {
          fail("Only the author or an admin can delete this entry.", 403);
        }
        await q("delete from tracker_board where id=$1", [id]);
      } else {
        await q("update tracker_board set done=not done where id=$1", [id]);
      }
      await audit(q, user, action, `${rows[0].kind}: ${String(rows[0].text).slice(0, 160)}`);
      return { message: "Whiteboard updated." };
    }

    return fail("Unknown action.");
  });
}

function approvalSummary(payload: Row): string {
  const meta = obj(payload.meta);
  const items = Array.isArray(payload.items) ? (payload.items as TicketItem[]) : [];
  return [
    `${meta.direction || ""} · ${meta.route || ""}`,
    ...items.map(
      (i) =>
        `${i.spec.serial}: ${[i.spec.kind, i.spec.size, i.spec.condition, i.spec.thread, i.location]
          .filter(Boolean)
          .join(" · ")}`,
    ),
  ].join(" | ");
}

export async function trackerData(user: SessionUser): Promise<TrackerData> {
  await ensureTrackerSchema();
  const guest = user.role === "guest";
  const admin = user.role === "admin";
  let assets = await readAssets();

  if (guest) {
    assets = assets.map((a) => ({
      ...a,
      customer: "",
      jobNumber: "",
      lastMovedBy: "",
      route: "",
      supplier: "",
      purchaseOrder: "",
      purchaseDate: "",
      purchaseCost: "",
    }));
  } else if (!admin) {
    assets = assets.map((a) => ({
      ...a,
      supplier: "",
      purchaseOrder: "",
      purchaseDate: "",
      purchaseCost: "",
    }));
  }

  const ticketRows = guest
    ? []
    : await sql<Row>("select * from tickets order by created_ts desc limit 500");
  const tickets: TrackerTicket[] = ticketRows.map((r) => ({
    id: r.id,
    batchId: r.batch_id || r.id,
    serial: r.serial,
    direction: r.direction,
    condition: r.condition,
    location: r.location,
    notes: r.notes,
    createdAt: iso(r.created_ts) || dateOnly(r.created_at),
    createdBy: r.created_by,
    jobNumber: r.job_number || "",
    photoId: r.photo_id || null,
    details: obj(r.tracker),
  }));

  const approvalRows = guest
    ? await sql<Row>("select * from tracker_approvals where requested_id=$1 order by created_at desc limit 50", [user.id])
    : await sql<Row>(
        `select * from tracker_approvals
         where status='pending' or created_at > now() - interval '30 days'
         order by created_at desc limit 500`,
      );
  const approvals: Approval[] =
    user.role === "yard"
      ? []
      : approvalRows.map((r) => ({
          id: r.id,
          kind: r.kind,
          serial: r.serial,
          summary: approvalSummary(obj(r.payload)),
          requestedBy: r.requested_by,
          createdAt: iso(r.created_at),
          status: r.status,
          resolvedBy: r.resolved_by,
          resolvedAt: iso(r.resolved_at),
        }));

  const boardRows = await sql<Row>("select * from tracker_board order by created_at desc limit 200");
  let board: BoardEntry[] = boardRows.map((r) => ({
    id: r.id,
    kind: r.kind,
    text: r.text,
    date: r.date,
    done: !!r.done,
    createdBy: r.created_by,
    createdAt: iso(r.created_at),
  }));
  if (!guest) {
    const handoff = await sql<Row>("select * from handoff_notes where active=true order by created_at desc limit 1");
    if (handoff[0]) {
      board.push({
        id: handoff[0].id,
        kind: "Note",
        text: handoff[0].note,
        date: "",
        done: false,
        createdBy: handoff[0].created_by,
        createdAt: iso(handoff[0].created_at),
      });
    }
  }
  if (guest) {
    // The shop TV shows announcements and meetings; internal shift notes stay with staff.
    board = board
      .filter((b) => b.kind === "Announcement" || b.kind === "Meeting" || b.kind === "Schedule")
      .map((b) => ({ ...b, createdBy: "" }));
  }

  let activity: TrackerData["activity"] = [];
  if (admin) {
    const rows = await sql<Row>(
      `select a.*, r.reviewed_by, r.reviewed_at
       from audit_log a left join tracker_reviews r on r.audit_id=a.id
       order by a.at desc`,
    );
    activity = rows.map((r) => ({
      id: r.id,
      at: iso(r.at),
      actor: r.actor,
      action: r.action,
      detail: r.detail || "",
      serial: r.serial || "",
      reviewedBy: r.reviewed_by || "",
      reviewedAt: iso(r.reviewed_at),
    }));
  } else {
    const rows = await sql<Row>(
      `select id, at, actor, action, detail, serial from audit_log
       where action in ('incoming_ticket','outgoing_ticket','move_tool','set_priority','create_asset','edit_asset','delete_asset','save_ticket','move_jars','advance_jars','set_bay','ship_ready','update_jar_status','save_test','attach_pdf')
       order by at desc limit 200`,
    );
    activity = rows.map((r) => ({
      id: r.id,
      at: iso(r.at),
      actor: guest ? "" : r.actor,
      action: r.action,
      detail: guest ? r.serial || "" : r.detail || "",
      serial: r.serial || "",
      reviewedBy: "",
      reviewedAt: "",
    }));
  }

  const legacyGuestRequests =
    user.role === "yard"
      ? []
      : (await listGuestRequests(guest ? user.id : undefined)).map((r) => ({
          id: r.id,
          status: r.status,
          createdAt: r.createdAt,
          customer: r.customer,
          tickets: r.tickets.map((t) => ({
            serial: t.serial,
            direction: t.direction,
            condition: t.condition,
            location: t.location,
          })),
        }));

  return { assets, tickets, approvals, board, activity, legacyGuestRequests };
}

export const TRACKER_ROUTES = ROUTE_LOCATIONS;

export async function applyLegacyGuestTicket(user: SessionUser, payload: Row): Promise<void> {
  requireStaff(user);
  await ensureTrackerSchema();
  await lockedTransaction(LOCK, async (q) => {
    const direction = payload.direction === "Outgoing" ? "Outgoing" : "Incoming";
    const condition = payload.condition === "Clean" ? "Clean" : "Dirty";
    const meta: TicketMeta = {
      batchId: `batch_${randomUUID()}`,
      direction,
      route: text(payload.location, 200),
      customer: text(payload.customer, 300),
      jobNumber: text(payload.jobNumber, 200),
      notes: text(payload.notes, 5000),
      returnExpected: validDate(payload.returnExpected),
      photoId: payload.photoId ? String(payload.photoId) : null,
    };
    const tools = Array.isArray(payload.tools) ? (payload.tools as Row[]) : [];
    for (const tool of tools) {
      const assets = await readAssets(q);
      const serial = text(tool.serial, 100).toUpperCase();
      const existing = findAsset(assets, serial);
      if (!existing) {
        // Legacy guest tickets did not collect the new tool specifications.
        // Keep unknown tools pending until an admin registers them.
        fail(`${serial} is not registered. Add it in ASSETRAK before approving this earlier guest ticket.`, 409);
      }
      const item: TicketItem = {
        spec: {
          serial: existing.serial,
          code: existing.code,
          kind: existing.kind,
          size: existing.size,
          condition,
          thread: existing.thread,
        },
        location: direction === "Outgoing" ? "IN-FIELD" : condition === "Dirty" ? "DIRTY RACK A" : "RE-DRESS IN PROGRESS",
      };
      await applyTicketItem(q, item, meta, user);
    }
  });
}
