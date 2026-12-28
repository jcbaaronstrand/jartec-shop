"use client";

import type { GuestTicketRequest } from "@/lib/types";

export default function GuestTicketRequests({
  requests,
  canReview,
  busy,
  onReview,
}: {
  requests: GuestTicketRequest[];
  canReview: boolean;
  busy: boolean;
  onReview: (action: "approve_guest_ticket" | "reject_guest_ticket", id: string) => void;
}) {
  if (!requests.length) return null;
  return (
    <section className="guest-requests" aria-label="Guest tickets">
      <p className="section-label">
        {canReview ? `Guest tickets awaiting approval (${requests.length})` : "Your submitted tickets"}
      </p>
      <ul>
        {requests.map((r) => (
          <li key={r.id}>
            {r.tickets.map((t) => (
              <div key={t.id}>
                <strong>{t.serial}</strong> · {t.direction} {t.condition}
                <div className="muted">{t.notes}</div>
              </div>
            ))}
            {r.customer ? <div className="muted">Customer: {r.customer}</div> : null}
            {r.tickets[0]?.photoId ? (
              <a
                className="link"
                href={`/api/photos/${encodeURIComponent(r.tickets[0].photoId)}`}
                target="_blank"
                rel="noreferrer"
              >
                View photo
              </a>
            ) : null}
            {canReview ? (
              <div className="bulk-row">
                <button
                  type="button"
                  disabled={busy || r.status !== "pending"}
                  onClick={() => onReview("approve_guest_ticket", r.id)}
                >
                  Approve
                </button>
                <button
                  type="button"
                  className="ghost"
                  disabled={busy || r.status !== "pending"}
                  onClick={() => onReview("reject_guest_ticket", r.id)}
                >
                  Reject
                </button>
              </div>
            ) : (
              <div className="muted">
                {r.status === "pending" || r.status === "approving"
                  ? "Waiting for staff approval"
                  : r.status === "approved"
                    ? "Approved"
                    : "Rejected"}
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
