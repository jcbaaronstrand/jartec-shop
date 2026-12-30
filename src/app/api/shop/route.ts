import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { getSession } from "@/lib/auth";
import {
  claimGuestRequest,
  createGuestRequest,
  finishGuestRequest,
  GuestRequestLimitError,
  guestShopState,
  rejectGuestRequest,
} from "@/lib/guestTickets";
import { consumeLimit } from "@/lib/lockout";
import { photoOwner } from "@/lib/photos";
import { BodyTooLargeError, readLimitedJson } from "@/lib/requestLimits";
import type { SessionUser } from "@/lib/users";
import {
  bulkUpdateJars,
  clearHandoff,
  clearSamples,
  closeOpenRunsForSerial,
  createGroup,
  deleteGroup,
  deleteJar,
  ensureOpenRun,
  ensureSeeded,
  findJarBySerial,
  getShopState,
  insertTicket,
  setHandoff,
  today,
  uid,
  upsertJar,
  writeAudit,
} from "@/lib/shop";
import {
  HOME_SHOP,
  HOME_TABS,
  JAR_TYPES,
  MECHANISMS,
  NEXT_TAB,
  normalizeStatus,
  type HomeTab,
  type Jar,
  type ShopState,
  type Ticket,
  type TicketToolInput,
} from "@/lib/types";

export const dynamic = "force-dynamic";

async function requireSession() {
  const session = await getSession();
  if (!session) return null;
  return session;
}

function normalizeJarType(raw: unknown): string {
  const v = String(raw || "Drilling");
  return (JAR_TYPES as readonly string[]).includes(v) ? v : "Drilling";
}

function normalizeMechanism(raw: unknown): string {
  const v = String(raw || "Hydraulic");
  return (MECHANISMS as readonly string[]).includes(v) ? v : "Hydraulic";
}

function parseTools(body: Record<string, unknown>): TicketToolInput[] {
  const defaultType = normalizeJarType(body.jarType);
  const defaultMech = normalizeMechanism(body.mechanism);
  const fromTools = Array.isArray(body.tools) ? (body.tools as unknown[]) : [];
  const mapped: TicketToolInput[] = [];
  for (const item of fromTools) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    const serial = String(row.serial || "")
      .trim()
      .toUpperCase();
    if (!serial) continue;
    mapped.push({
      serial,
      jarType: normalizeJarType(row.jarType || defaultType),
      mechanism: normalizeMechanism(row.mechanism || defaultMech),
    });
  }
  if (mapped.length) {
    const seen = new Set<string>();
    return mapped.filter((t) => {
      if (seen.has(t.serial)) return false;
      seen.add(t.serial);
      return true;
    });
  }

  const fromList = Array.isArray(body.serials)
    ? (body.serials as unknown[]).map((s) => String(s || "").trim().toUpperCase())
    : [];
  const single = String(body.serial || "")
    .trim()
    .toUpperCase();
  const serials = Array.from(
    new Set(
      [...fromList, ...(single ? [single] : [])]
        .flatMap((s) => s.split(/[\s,;]+/))
        .map((s) => s.trim().toUpperCase())
        .filter(Boolean),
    ),
  );
  return serials.map((serial) => ({
    serial,
    jarType: defaultType,
    mechanism: defaultMech,
  }));
}

export async function GET() {
  try {
    const session = await requireSession();
    if (!session) return NextResponse.json({ error: "Sign in required" }, { status: 401 });
    let state: ShopState;
    if (session.role === "guest") {
      await ensureSeeded();
      state = await guestShopState(session);
    } else {
      state = await getShopState();
      if (session.role !== "admin") state = { ...state, audit: [] };
      if (session.role === "yard") state = { ...state, documents: [], guestRequests: [] };
    }
    return NextResponse.json(state, {
      headers: { "cache-control": "private, no-store" },
    });
  } catch (error) {
    console.error(error);
    return NextResponse.json({ error: "Failed to load shop" }, { status: 500 });
  }
}

type ActionBody = {
  action: string;
  [key: string]: unknown;
};

export async function POST(request: Request) {
  try {
    const session = await requireSession();
    if (!session) return NextResponse.json({ error: "Sign in required" }, { status: 401 });

    const body = (await readLimitedJson(request)) as ActionBody;
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return NextResponse.json({ error: "Bad request" }, { status: 400 });
    }
    const response = await handleAction(session, body);
    if (session.role === "admin" || session.role === "guest" || !response.ok) return response;
    const data = (await response.clone().json()) as { state?: ShopState };
    if (!data.state) return response;
    data.state = { ...data.state, audit: [] };
    if (session.role === "yard") {
      data.state = { ...data.state, documents: [], guestRequests: [] };
    }
    return NextResponse.json(data, {
      status: response.status,
      headers: { "cache-control": "private, no-store" },
    });
  } catch (error) {
    if (error instanceof BodyTooLargeError) {
      return NextResponse.json({ error: "Request too large" }, { status: 413 });
    }
    if (error instanceof SyntaxError) {
      return NextResponse.json({ error: "Bad request" }, { status: 400 });
    }
    console.error(error);
    return NextResponse.json({ error: "Shop action failed" }, { status: 500 });
  }
}

async function handleAction(session: SessionUser, body: ActionBody): Promise<Response> {
  try {
    const action = body.action;

    if (session.role === "guest" && action !== "save_ticket") {
      return NextResponse.json(
        { error: "Guest can only create tickets (view + ticket)" },
        { status: 403 },
      );
    }

    if (session.role === "yard" && action !== "save_ticket") {
      return NextResponse.json(
        { error: "Yard can only create Logistics tickets" },
        { status: 403 },
      );
    }

    if (action === "approve_guest_ticket" || action === "reject_guest_ticket") {
      if (session.role !== "admin" && session.role !== "tech") {
        return NextResponse.json({ error: "Staff only" }, { status: 403 });
      }
      const id = String(body.id || "");
      if (action === "reject_guest_ticket") {
        if (!(await rejectGuestRequest(id, session.name))) {
          return NextResponse.json({ error: "Guest ticket is no longer pending" }, { status: 409 });
        }
        await writeAudit(session.name, "reject_guest_ticket", id);
        return NextResponse.json({ ok: true, state: await getShopState() });
      }
      const payload = await claimGuestRequest(id);
      if (!payload) {
        return NextResponse.json({ error: "Guest ticket is no longer pending" }, { status: 409 });
      }
      const result = await handleAction(session, { ...payload, action: "save_ticket" });
      if (!result.ok) {
        await finishGuestRequest(id, "pending", "");
        return result;
      }
      await finishGuestRequest(id, "approved", session.name);
      await writeAudit(session.name, "approve_guest_ticket", id);
      return NextResponse.json({ ok: true, state: await getShopState() });
    }

    if (action === "create_asset") {
      if (session.role !== "admin") {
        return NextResponse.json({ error: "Admin only" }, { status: 403 });
      }
      const serial = String(body.serial || "")
        .trim()
        .toUpperCase();
      if (!serial) return NextResponse.json({ error: "Serial required" }, { status: 400 });
      const existing = await findJarBySerial(serial);
      if (existing) {
        return NextResponse.json({ error: "A# already on register" }, { status: 409 });
      }
      const jar: Jar = {
        id: uid("jar"),
        serial,
        jarType: normalizeJarType(body.jarType),
        mechanism: normalizeMechanism(body.mechanism),
        customer: String(body.customer || "—"),
        status: "Dirty incoming",
        location: HOME_SHOP,
        bay: String(body.bay || ""),
        receivedAt: today(),
        lastMovedBy: session.name,
        lastMovedAt: new Date().toISOString(),
      };
      await upsertJar(jar);
      await writeAudit(session.name, "create_asset", serial);
      return NextResponse.json({ ok: true, jar, state: await getShopState() });
    }

    if (action === "save_ticket") {
      const tools = parseTools(body);
      const direction = body.direction === "Outgoing" ? "Outgoing" : "Incoming";
      const condition = body.condition === "Clean" ? "Clean" : "Dirty";
      const routeLocation = String(body.location || "").trim();
      const bay = String(body.bay || "").trim();
      const notes = String(body.notes || "").trim();
      const jobNumber = String(body.jobNumber || "").trim();
      const customer = String(body.customer || "").trim();
      const returnExpected = String(body.returnExpected || "").trim() || null;
      const photoId = body.photoId ? String(body.photoId) : null;
      const actorName = session.name;
      if (tools.length === 0) {
        return NextResponse.json({ error: "Add at least one A#" }, { status: 400 });
      }
      if (
        tools.length > 100 ||
        tools.some((t) => t.serial.length > 100) ||
        routeLocation.length > 200 ||
        bay.length > 200 ||
        customer.length > 300 ||
        jobNumber.length > 200 ||
        notes.length > 5000
      ) {
        return NextResponse.json({ error: "Ticket is too large" }, { status: 400 });
      }
      if (!routeLocation) {
        return NextResponse.json(
          {
            error:
              direction === "Incoming"
                ? "Choose where these tools are coming from"
                : "Choose where these tools are going",
          },
          { status: 400 },
        );
      }
      if (direction === "Incoming" && condition === "Dirty" && !photoId) {
        return NextResponse.json(
          { error: "Photo required for Dirty incoming tickets" },
          { status: 400 },
        );
      }

      const nextStatus: HomeTab | "OUT" =
        direction === "Outgoing"
          ? "OUT"
          : condition === "Dirty"
            ? "Dirty incoming"
            : "Inspection";

      const tickets: Ticket[] = [];
      const routeNote =
        direction === "Incoming" ? `From: ${routeLocation}` : `To: ${routeLocation}`;

      if (session.role === "guest") {
        if (photoId) {
          const owner = await photoOwner(photoId);
          if (!owner || owner.uploader_role !== "guest" || owner.uploader_id !== session.id) {
            return NextResponse.json({ error: "Photo not found" }, { status: 400 });
          }
        }
        const limit = await consumeLimit("guest-tickets", 100, 60);
        const ownLimit = await consumeLimit(`guest-tickets:${session.id}`, 20, 60);
        if (!limit.allowed || !ownLimit.allowed) {
          return NextResponse.json(
            { error: "Too many guest tickets. Try again later." },
            { status: 429 },
          );
        }
        const id = `gr_${randomUUID()}`;
        const requested: Ticket[] = tools.map((tool) => ({
          id: `tk_${randomUUID()}`,
          serial: tool.serial,
          direction,
          condition,
          location: routeLocation,
          notes: [
            routeNote,
            `${tool.jarType || "Drilling"}/${tool.mechanism || "Hydraulic"}`,
            jobNumber ? `Job: ${jobNumber}` : "",
            returnExpected ? `Return expected: ${returnExpected}` : "",
            bay ? `Bay: ${bay}` : "",
            notes,
          ]
            .filter(Boolean)
            .join(" · "),
          createdAt: today(),
          createdBy: "Guest",
          jarId: "",
          photoId,
          jobNumber,
          returnExpected,
        }));
        try {
          await createGuestRequest(
            id,
            session.id,
            {
              action: "save_ticket",
              tools,
              direction,
              condition,
              location: routeLocation,
              bay,
              notes,
              jobNumber,
              customer,
              returnExpected,
              photoId,
            },
            requested,
          );
        } catch (error) {
          if (error instanceof GuestRequestLimitError) {
            return NextResponse.json({ error: error.message }, { status: 429 });
          }
          throw error;
        }
        await writeAudit(
          "Guest",
          "request_ticket",
          `${direction} ${condition} → ${routeLocation}: ${tools.map((t) => t.serial).join(", ")}`,
        );
        return NextResponse.json({
          ok: true,
          pending: true,
          tickets: requested,
          ticket: requested[0],
          blocked: [],
          state: await guestShopState(session),
        });
      }

      for (const tool of tools) {
        const existing = await findJarBySerial(tool.serial);
        let jarId = "";
        const jarType = tool.jarType || "Drilling";
        const mechanism = tool.mechanism || "Hydraulic";

        if (nextStatus === "OUT") {
          if (existing) {
            jarId = existing.id;
            await closeOpenRunsForSerial(tool.serial);
            await deleteJar(existing.id);
          } else {
            jarId = uid("jar");
          }
        } else if (existing) {
          jarId = existing.id;
          await upsertJar({
            ...existing,
            jarType: tool.jarType || existing.jarType,
            mechanism: tool.mechanism || existing.mechanism,
            customer: customer || tool.customer || existing.customer,
            jobNumber: jobNumber || existing.jobNumber || "",
            status: nextStatus,
            location: HOME_SHOP,
            bay: bay || existing.bay,
            receivedAt: today(),
            returnExpected: direction === "Outgoing" ? returnExpected : existing.returnExpected,
            lastMovedBy: actorName,
            lastMovedAt: new Date().toISOString(),
          });
          const jar = await findJarBySerial(tool.serial);
          if (jar) await ensureOpenRun(jar);
        } else {
          jarId = uid("jar");
          const created = {
            id: jarId,
            serial: tool.serial,
            jarType,
            mechanism,
            customer: customer || tool.customer || notes || "Ticket intake",
            jobNumber,
            status: nextStatus as typeof nextStatus & string,
            location: HOME_SHOP,
            bay,
            receivedAt: today(),
            returnExpected: direction === "Outgoing" ? returnExpected : null,
            lastMovedBy: actorName,
            lastMovedAt: new Date().toISOString(),
          };
          await upsertJar(created as never);
          await ensureOpenRun(created as never);
        }

        if (nextStatus === "OUT") {
          await closeOpenRunsForSerial(tool.serial);
        }

        const ticket: Ticket = {
          id: uid("tk"),
          serial: tool.serial,
          direction,
          condition,
          location: routeLocation,
          notes: [
            routeNote,
            `${jarType}/${mechanism}`,
            jobNumber ? `Job: ${jobNumber}` : "",
            returnExpected ? `Return expected: ${returnExpected}` : "",
            bay ? `Bay: ${bay}` : "",
            notes,
          ]
            .filter(Boolean)
            .join(" · "),
          createdAt: today(),
          createdBy: actorName,
          jarId,
          photoId,
          jobNumber,
          returnExpected,
        };
        await insertTicket(ticket);
        tickets.push(ticket);
      }

      await writeAudit(
        actorName,
        "save_ticket",
        `${direction} ${condition} → ${routeLocation}: ${tools.map((t) => t.serial).join(", ")}`,
      );

      return NextResponse.json({
        ok: true,
        tickets,
        ticket: tickets[0],
        blocked: [],
        nextStatus,
        state: await getShopState(),
      });
    }

    if (action === "move_jars") {
      const ids = Array.isArray(body.ids) ? (body.ids as string[]) : [];
      const status = normalizeStatus(String(body.status || ""));
      if (!ids.length || !(HOME_TABS as string[]).includes(status)) {
        return NextResponse.json({ error: "Bad request" }, { status: 400 });
      }
      await bulkUpdateJars(ids, { status, movedBy: session.name });
      await writeAudit(session.name, "move_jars", `${ids.length} → ${status}`);
      return NextResponse.json({ ok: true, state: await getShopState() });
    }

    if (action === "advance_jars") {
      const ids = Array.isArray(body.ids) ? (body.ids as string[]) : [];
      if (!ids.length) return NextResponse.json({ error: "No jars" }, { status: 400 });
      const state = await getShopState();
      const byId = new Map(state.jars.map((j) => [j.id, j]));
      let moved = 0;
      for (const id of ids) {
        const j = byId.get(id);
        if (!j) continue;
        const next = NEXT_TAB[j.status];
        if (next) {
          await bulkUpdateJars([id], { status: next, movedBy: session.name });
          moved += 1;
        }
      }
      await writeAudit(session.name, "advance_jars", `${moved} of ${ids.length}`);
      return NextResponse.json({ ok: true, state: await getShopState() });
    }

    if (action === "set_bay") {
      const ids = Array.isArray(body.ids) ? (body.ids as string[]) : [];
      const bay = String(body.bay || "").trim();
      if (!ids.length || !bay) {
        return NextResponse.json({ error: "Bay and jars required" }, { status: 400 });
      }
      await bulkUpdateJars(ids, { bay, movedBy: session.name });
      await writeAudit(session.name, "set_bay", `${ids.length} → ${bay}`);
      return NextResponse.json({ ok: true, state: await getShopState() });
    }

    if (action === "ship_ready") {
      const destination = String(body.location || body.destination || "").trim();
      const ids = Array.isArray(body.ids) ? (body.ids as string[]) : [];
      const state = await getShopState();
      const ready = state.jars.filter((j) => {
        if (j.status !== "Redressed/field ready") return false;
        if (ids.length && !ids.includes(j.id)) return false;
        return true;
      });
      if (!ready.length) {
        return NextResponse.json({ error: "No Ready tools to ship" }, { status: 400 });
      }
      if (!destination) {
        return NextResponse.json({ error: "Choose where Ready tools are going" }, { status: 400 });
      }
      const tickets: Ticket[] = [];
      for (const jar of ready) {
        await deleteJar(jar.id);
        const ticket: Ticket = {
          id: uid("tk"),
          serial: jar.serial,
          direction: "Outgoing",
          condition: "Clean",
          location: destination,
          notes: `To: ${destination} · Ship from Ready`,
          createdAt: today(),
          createdBy: session.name,
          jarId: jar.id,
        };
        await insertTicket(ticket);
        tickets.push(ticket);
      }
      await writeAudit(
        session.name,
        "ship_ready",
        `${tickets.length} → ${destination}: ${tickets.map((t) => t.serial).join(", ")}`,
      );
      return NextResponse.json({
        ok: true,
        shipped: tickets.length,
        tickets,
        state: await getShopState(),
      });
    }

    if (action === "save_group") {
      const name = String(body.name || "").trim();
      const jarIds = Array.isArray(body.jarIds) ? (body.jarIds as string[]) : [];
      if (!name || !jarIds.length) {
        return NextResponse.json({ error: "Name and jars required" }, { status: 400 });
      }
      const group = await createGroup(name, jarIds);
      await writeAudit(session.name, "save_group", `${name} (${jarIds.length})`);
      return NextResponse.json({ ok: true, group, state: await getShopState() });
    }

    if (action === "delete_group") {
      const id = String(body.id || "");
      if (!id) return NextResponse.json({ error: "Missing id" }, { status: 400 });
      await deleteGroup(id);
      await writeAudit(session.name, "delete_group", id);
      return NextResponse.json({ ok: true, state: await getShopState() });
    }

    if (action === "clear_samples") {
      if (session.role !== "admin") {
        return NextResponse.json({ error: "Admin only" }, { status: 403 });
      }
      await clearSamples();
      await writeAudit(session.name, "clear_samples", "");
      return NextResponse.json({ ok: true, state: await getShopState() });
    }

    if (action === "update_jar_status") {
      const id = String(body.id || "");
      const status = normalizeStatus(String(body.status || ""));
      if (!id || !(HOME_TABS as string[]).includes(status)) {
        return NextResponse.json({ error: "Bad request" }, { status: 400 });
      }
      await bulkUpdateJars([id], { status, movedBy: session.name });
      await writeAudit(session.name, "update_jar_status", `${id} → ${status}`);
      return NextResponse.json({ ok: true, state: await getShopState() });
    }

    if (action === "save_handoff") {
      if (session.role !== "admin" && session.role !== "tech") {
        return NextResponse.json({ error: "Staff only" }, { status: 403 });
      }
      const note = String(body.note || "").trim();
      if (!note) return NextResponse.json({ error: "Handoff note required" }, { status: 400 });
      const handoff = await setHandoff(note, session.name);
      await writeAudit(session.name, "save_handoff", note.slice(0, 120));
      return NextResponse.json({ ok: true, handoff, state: await getShopState() });
    }

    if (action === "clear_handoff") {
      if (session.role !== "admin" && session.role !== "tech") {
        return NextResponse.json({ error: "Staff only" }, { status: 403 });
      }
      await clearHandoff();
      await writeAudit(session.name, "clear_handoff", "");
      return NextResponse.json({ ok: true, state: await getShopState() });
    }

    return NextResponse.json({ error: "Unknown action" }, { status: 400 });
  } catch (error) {
    console.error(error);
    return NextResponse.json({ error: "Shop action failed" }, { status: 500 });
  }
}
