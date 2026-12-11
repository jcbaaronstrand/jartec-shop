import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import {
  bulkUpdateJars,
  clearSamples,
  createGroup,
  deleteGroup,
  deleteJar,
  findJarBySerial,
  getShopState,
  insertTicket,
  today,
  uid,
  upsertJar,
} from "@/lib/shop";
import {
  HOME_SHOP,
  HOME_TABS,
  NEXT_TAB,
  normalizeStatus,
  type HomeTab,
  type Jar,
  type Ticket,
} from "@/lib/types";

export const dynamic = "force-dynamic";

async function requireSession() {
  const session = await getSession();
  if (!session) return null;
  return session;
}

export async function GET() {
  try {
    const session = await requireSession();
    if (!session) return NextResponse.json({ error: "Sign in required" }, { status: 401 });
    const state = await getShopState();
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

    const body = (await request.json()) as ActionBody;
    const action = body.action;

    // Guests are view-only except creating incoming/outgoing dirty/clean tickets.
    if (session.role === "guest" && action !== "save_ticket") {
      return NextResponse.json(
        { error: "Guest can only create tickets (view + ticket)" },
        { status: 403 },
      );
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
        jarType: String(body.jarType || "Drilling"),
        mechanism: String(body.mechanism || "Hydraulic"),
        customer: String(body.customer || "—"),
        status: "Dirty incoming",
        location: HOME_SHOP,
        bay: String(body.bay || ""),
        receivedAt: today(),
        lastMovedBy: session.name,
        lastMovedAt: new Date().toISOString(),
      };
      await upsertJar(jar);
      return NextResponse.json({ ok: true, jar, state: await getShopState() });
    }

    if (action === "save_ticket") {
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
      const direction = body.direction === "Outgoing" ? "Outgoing" : "Incoming";
      const condition = body.condition === "Clean" ? "Clean" : "Dirty";
      // Counterparty site: where incoming tools came FROM, or where outgoing tools go TO.
      const routeLocation = String(body.location || "").trim();
      const bay = String(body.bay || "").trim();
      const notes = String(body.notes || "").trim();
      const photoId = body.photoId ? String(body.photoId) : null;
      const actorName = session.name;
      if (serials.length === 0) {
        return NextResponse.json({ error: "Add at least one A#" }, { status: 400 });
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
      // Staff outgoing stays Clean-only; guests may log Dirty or Clean outbounds.
      if (direction === "Outgoing" && condition !== "Clean" && session.role !== "guest") {
        return NextResponse.json({ error: "Outgoing must be Clean" }, { status: 400 });
      }

      const nextStatus: HomeTab | "OUT" =
        direction === "Outgoing"
          ? "OUT"
          : condition === "Dirty"
            ? "Dirty incoming"
            : "Inspection";

      const tickets: Ticket[] = [];
      const blocked: string[] = [];
      // Create Ticket (not Asset) is the intake path — any signed-in role can add new A#s.
      const canRegisterUnknown = true;
      const routeNote =
        direction === "Incoming" ? `From: ${routeLocation}` : `To: ${routeLocation}`;

      for (const serial of serials) {
        const existing = await findJarBySerial(serial);
        let jarId = "";

        if (nextStatus === "OUT") {
          if (existing) {
            jarId = existing.id;
            await deleteJar(existing.id);
          } else {
            jarId = uid("jar");
          }
        } else if (existing) {
          jarId = existing.id;
          await upsertJar({
            ...existing,
            status: nextStatus,
            location: HOME_SHOP,
            bay: bay || existing.bay,
            receivedAt: today(),
            lastMovedBy: actorName,
            lastMovedAt: new Date().toISOString(),
          });
        } else if (!canRegisterUnknown) {
          blocked.push(serial);
          continue;
        } else {
          jarId = uid("jar");
          await upsertJar({
            id: jarId,
            serial,
            jarType: "Drilling",
            mechanism: "Hydraulic",
            customer: notes || "Ticket intake",
            status: nextStatus,
            location: HOME_SHOP,
            bay,
            receivedAt: today(),
            lastMovedBy: actorName,
            lastMovedAt: new Date().toISOString(),
          });
        }

        const ticket: Ticket = {
          id: uid("tk"),
          serial,
          direction,
          condition,
          location: routeLocation,
          notes: [routeNote, bay ? `Bay: ${bay}` : "", notes].filter(Boolean).join(" · "),
          createdAt: today(),
          createdBy: actorName,
          jarId,
          photoId,
        };
        await insertTicket(ticket);
        tickets.push(ticket);
      }

      if (tickets.length === 0) {
        return NextResponse.json(
          {
            error: blocked.length
              ? `A# not on register: ${blocked.join(", ")}. Ask Admin to add first.`
              : "Nothing saved",
          },
          { status: 403 },
        );
      }

      return NextResponse.json({
        ok: true,
        tickets,
        ticket: tickets[0],
        blocked,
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
      return NextResponse.json({ ok: true, state: await getShopState() });
    }

    if (action === "advance_jars") {
      const ids = Array.isArray(body.ids) ? (body.ids as string[]) : [];
      if (!ids.length) return NextResponse.json({ error: "No jars" }, { status: 400 });
      const state = await getShopState();
      const byId = new Map(state.jars.map((j) => [j.id, j]));
      for (const id of ids) {
        const j = byId.get(id);
        if (!j) continue;
        const next = NEXT_TAB[j.status];
        if (next) await bulkUpdateJars([id], { status: next, movedBy: session.name });
      }
      return NextResponse.json({ ok: true, state: await getShopState() });
    }

    if (action === "set_bay") {
      const ids = Array.isArray(body.ids) ? (body.ids as string[]) : [];
      const bay = String(body.bay || "").trim();
      if (!ids.length || !bay) {
        return NextResponse.json({ error: "Bay and jars required" }, { status: 400 });
      }
      await bulkUpdateJars(ids, { bay, movedBy: session.name });
      return NextResponse.json({ ok: true, state: await getShopState() });
    }

    if (action === "ship_ready") {
      const location = String(body.location || "").trim();
      const ids = Array.isArray(body.ids) ? (body.ids as string[]) : [];
      const state = await getShopState();
      const ready = state.jars.filter((j) => {
        if (j.status !== "Redressed/field ready") return false;
        if (ids.length && !ids.includes(j.id)) return false;
        if (location && j.location !== location) return false;
        return true;
      });
      if (!ready.length) {
        return NextResponse.json({ error: "No Ready tools to ship" }, { status: 400 });
      }
      const tickets: Ticket[] = [];
      for (const jar of ready) {
        await deleteJar(jar.id);
        const ticket: Ticket = {
          id: uid("tk"),
          serial: jar.serial,
          direction: "Outgoing",
          condition: "Clean",
          location: location || jar.location,
          notes: "Ship from Ready",
          createdAt: today(),
          createdBy: session.name,
          jarId: jar.id,
        };
        await insertTicket(ticket);
        tickets.push(ticket);
      }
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
      return NextResponse.json({ ok: true, group, state: await getShopState() });
    }

    if (action === "delete_group") {
      const id = String(body.id || "");
      if (!id) return NextResponse.json({ error: "Missing id" }, { status: 400 });
      await deleteGroup(id);
      return NextResponse.json({ ok: true, state: await getShopState() });
    }

    if (action === "clear_samples") {
      if (session.role !== "admin") {
        return NextResponse.json({ error: "Admin only" }, { status: 403 });
      }
      await clearSamples();
      return NextResponse.json({ ok: true, state: await getShopState() });
    }

    if (action === "update_jar_status") {
      const id = String(body.id || "");
      const status = normalizeStatus(String(body.status || ""));
      if (!id || !(HOME_TABS as string[]).includes(status)) {
        return NextResponse.json({ error: "Bad request" }, { status: 400 });
      }
      await bulkUpdateJars([id], { status, movedBy: session.name });
      return NextResponse.json({ ok: true, state: await getShopState() });
    }

    return NextResponse.json({ error: "Unknown action" }, { status: 400 });
  } catch (error) {
    console.error(error);
    return NextResponse.json({ error: "Shop action failed" }, { status: 500 });
  }
}
