import { randomUUID } from "node:crypto";
import { lockedTransaction, sql } from "./db";
import { ensureSecuritySchema } from "./securitySchema";
import type { SessionUser } from "./users";

/** Identify supported raster images by their file signature. */
export function detectImageType(bytes: Buffer): string | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  if (
    bytes.length >= 8 &&
    bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  ) {
    return "image/png";
  }
  if (bytes.length >= 6) {
    const head = bytes.subarray(0, 6).toString("ascii");
    if (head === "GIF87a" || head === "GIF89a") return "image/gif";
  }
  if (
    bytes.length >= 12 &&
    bytes.subarray(0, 4).toString("ascii") === "RIFF" &&
    bytes.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "image/webp";
  }
  if (bytes.length >= 12 && bytes.subarray(4, 8).toString("ascii") === "ftyp") {
    const brand = bytes.subarray(8, 12).toString("ascii");
    if (["heic", "heix", "hevc", "hevx", "heim", "heis"].includes(brand)) return "image/heic";
    if (["mif1", "msf1", "heif"].includes(brand)) return "image/heif";
    if (["avif", "avis"].includes(brand)) return "image/avif";
  }
  return null;
}

export class PhotoLimitError extends Error {}

const MB = 1_000_000;

export async function storePhoto(session: SessionUser, contentType: string, bytes: Buffer) {
  await ensureSecuritySchema();
  const { ensureTrackerSchema } = await import("./trackerDb");
  await ensureTrackerSchema();
  return lockedTransaction(7272743, async (q) => {
    // Remove uploads that were never attached to a ticket.
    await q(
      `delete from ticket_photos p
       where p.created_at < now() - interval '1 day'
         and not exists (select 1 from tickets t where t.photo_id = p.id)
         and not exists (
           select 1 from guest_ticket_requests g
           where g.status in ('pending', 'approving')
             and g.payload ->> 'photoId' = p.id
         )
         and not exists (
           select 1 from tracker_approvals ta
           where ta.status = 'pending'
             and ta.payload -> 'meta' ->> 'photoId' = p.id
         )`,
    );

    const usage = await q<{ total: string; guest: string; own: string }>(
      `select
         coalesce(sum(octet_length(bytes)), 0)::text as total,
         coalesce(sum(octet_length(bytes)) filter (where uploader_role = 'guest'), 0)::text as guest,
         coalesce(sum(octet_length(bytes)) filter (where uploader_id = $1), 0)::text as own
       from ticket_photos`,
      [session.id],
    );
    const total = Number(usage[0]?.total || 0);
    if (total + bytes.length > 1000 * MB) {
      throw new PhotoLimitError("Photo storage is full");
    }
    if (session.role === "guest") {
      if (Number(usage[0]?.guest || 0) + bytes.length > 100 * MB) {
        throw new PhotoLimitError("Guest photo storage is full");
      }
      if (Number(usage[0]?.own || 0) + bytes.length > 25 * MB) {
        throw new PhotoLimitError("Guest photo limit reached");
      }
    }
    const id = `ph_${randomUUID()}`;
    await q(
      `insert into ticket_photos (id, content_type, bytes, uploader_role, uploader_id)
       values ($1, $2, $3, $4, $5)`,
      [id, contentType, bytes, session.role, session.id],
    );
    return id;
  });
}

export async function photoOwner(id: string) {
  await ensureSecuritySchema();
  const rows = await sql<{ uploader_role: string; uploader_id: string }>(
    "select uploader_role, uploader_id from ticket_photos where id = $1",
    [id],
  );
  return rows[0] || null;
}
