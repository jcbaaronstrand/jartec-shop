import { lockedTransaction, sql } from "./db";
import { ensureSecuritySchema } from "./securitySchema";
import { normalizeStatus, type GuestTicketRequest, type ShopState, type Ticket } from "./types";
import type { SessionUser } from "./users";

type Row = {
  id: string;
  guest_id: string;
  payload: Record<string, unknown> | string;
  tickets: Ticket[] | string;
  status: string;
  created_at: string | Date;
};

function parse<T>(value: T | string): T {
  return typeof value === "string" ? (JSON.parse(value) as T) : value;
}

export class GuestRequestLimitError extends Error {}

export async function createGuestRequest(
  id: string,
  guestId: string,
  payload: Record<string, unknown>,
  tickets: Ticket[],
) {
  await ensureSecuritySchema();
  await lockedTransaction(7272744, async (q) => {
    await q(
      `delete from guest_ticket_requests
       where created_at < now() - interval '30 days' and status <> 'approving'`,
    );
    const rows = await q<{ total: string; own: string }>(
      `select count(*)::text as total,
              count(*) filter (where guest_id = $1)::text as own
       from guest_ticket_requests where status in ('pending', 'approving')`,
      [guestId],
    );
    if (Number(rows[0]?.total || 0) >= 200 || Number(rows[0]?.own || 0) >= 20) {
      throw new GuestRequestLimitError("Too many guest tickets are waiting for staff approval");
    }
    await q(
      `insert into guest_ticket_requests (id, guest_id, payload, tickets)
       values ($1, $2, $3::jsonb, $4::jsonb)`,
      [id, guestId, JSON.stringify(payload), JSON.stringify(tickets)],
    );
  });
}

export async function listGuestRequests(guestId?: string): Promise<GuestTicketRequest[]> {
  await ensureSecuritySchema();
  const rows = guestId
    ? await sql<Row>(
        `select id, guest_id, payload, tickets, status, created_at
         from guest_ticket_requests where guest_id = $1
         order by created_at desc limit 40`,
        [guestId],
      )
    : await sql<Row>(
        `select id, guest_id, payload, tickets, status, created_at
         from guest_ticket_requests where status in ('pending', 'approving')
         order by created_at asc limit 200`,
      );
  return rows.map((r) => ({
    id: r.id,
    status: r.status,
    createdAt: new Date(r.created_at).toISOString(),
    tickets: parse<Ticket[]>(r.tickets),
    customer: String(parse<Record<string, unknown>>(r.payload).customer || ""),
  }));
}

export async function claimGuestRequest(id: string) {
  await ensureSecuritySchema();
  const rows = await sql<Row>(
    `update guest_ticket_requests set status = 'approving'
     where id = $1 and status = 'pending'
     returning *`,
    [id],
  );
  if (!rows[0]) return null;
  return parse<Record<string, unknown>>(rows[0].payload);
}

export async function finishGuestRequest(id: string, status: string, actor: string) {
  await sql(
    `update guest_ticket_requests
     set status = $2, resolved_by = $3,
         resolved_at = case when $2 = 'pending' then null else now() end
     where id = $1`,
    [id, status, actor],
  );
}

export async function rejectGuestRequest(id: string, actor: string) {
  await ensureSecuritySchema();
  const rows = await sql<{ id: string }>(
    `update guest_ticket_requests
     set status = 'rejected', resolved_by = $2, resolved_at = now()
     where id = $1 and status = 'pending'
     returning id`,
    [id, actor],
  );
  return rows.length > 0;
}

export async function guestShopState(session: SessionUser): Promise<ShopState> {
  const rows = await sql<{
    id: string;
    serial: string;
    jar_type: string;
    mechanism: string;
    status: string;
    location: string;
    bay: string;
    received_at: string | Date;
  }>(
    `select id, serial, jar_type, mechanism, status, location, bay, received_at
     from jars order by serial`,
  );
  const requests = await listGuestRequests(session.id);
  return {
    jars: rows.map((r) => ({
      id: r.id,
      serial: r.serial,
      jarType: r.jar_type,
      mechanism: r.mechanism,
      customer: "",
      status: normalizeStatus(r.status),
      location: r.location,
      bay: r.bay || "",
      receivedAt:
        typeof r.received_at === "string"
          ? r.received_at.slice(0, 10)
          : new Date(r.received_at).toISOString().slice(0, 10),
    })),
    tickets: requests.flatMap((r) => r.tickets),
    groups: [],
    audit: [],
    handoff: null,
    runs: [],
    documents: [],
    guestRequests: requests,
  };
}
