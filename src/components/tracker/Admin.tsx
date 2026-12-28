"use client";

import { useState } from "react";
import { ROUTE_LOCATIONS } from "@/lib/types";
import { describeTool, formatTime, locationLabel, type Asset, type Phase } from "@/lib/tracker";
import { ApiError, Empty, LocationSelect, Modal, PhaseSelect, SpecFields, actionLabel, api, emptySpec, post, useTracker } from "./common";
import type { TrackerUser } from "@/lib/tracker";

export function Admin() {
  const { admin, data } = useTracker();
  const [view, setView] = useState<"assets" | "audit">("assets");
  if (!admin) return <section className="jt-card"><h2>Admin login required</h2></section>;
  const pending = data.approvals.filter((a) => a.status === "pending").length +
    data.legacyGuestRequests.filter((a) => a.status === "pending").length;
  return (
    <>
      <div className="jt-subnav" role="tablist" aria-label="ADMIN ASSET">
        <button type="button" role="tab" aria-selected={view === "assets"} className={view === "assets" ? "active" : ""} onClick={() => setView("assets")}>
          ASSETRAK{pending ? ` (${pending})` : ""}
        </button>
        <button type="button" role="tab" aria-selected={view === "audit"} className={view === "audit" ? "active" : ""} onClick={() => setView("audit")}>
          Audit log
        </button>
      </div>
      {view === "assets" ? <Assetrak /> : <AuditLog />}
    </>
  );
}

export function Approvals() {
  const { data, user, admin, staff, act, notify, refresh, withPin, syncUser } = useTracker();
  const pending = data.approvals.filter((a) => a.status === "pending");
  const legacy = data.legacyGuestRequests.filter((a) => a.status === "pending");

  async function legacyAction(action: string, id: string) {
    try {
      await withPin((pin) => post("/api/shop", { action, id, pin }));
      const me = await api<{ user: TrackerUser | null }>("/api/auth");
      if (me.user) syncUser(me.user);
      await refresh();
      notify("Guest ticket updated.");
    } catch (e) {
      if (e instanceof ApiError && e.status === 0) return;
      notify(e instanceof Error ? e.message : "Could not update guest ticket.", true);
    }
  }

  return (
    <section className="jt-card">
      <h2>Pending approvals ({pending.length + legacy.length})</h2>
      {pending.length || legacy.length ? (
        <ul className="jt-feed">
          {pending.map((p) => {
            const canReview = admin || (staff && p.kind === "guest_ticket");
            return (
              <li key={p.id}>
                <strong>{p.kind === "new_asset" ? "New asset" : "Guest ticket"} · {p.serial}</strong>
                <span>{p.summary}</span>
                <small>{p.requestedBy} · {formatTime(p.createdAt)}</small>
                {canReview ? (
                  <div className="jt-row">
                    <button type="button" className="jt-btn small primary" onClick={() => void act({ action: "resolve_approval", id: p.id, decision: "approve" })}>Approve</button>
                    <button type="button" className="jt-btn small" onClick={() => void act({ action: "resolve_approval", id: p.id, decision: "reject" })}>Reject</button>
                  </div>
                ) : null}
              </li>
            );
          })}
          {legacy.map((p) => (
            <li key={p.id}>
              <strong>Guest ticket · {p.tickets.map((t) => t.serial).join(", ")}</strong>
              <span>{p.tickets.map((t) => `${t.direction} ${t.condition} · ${t.location}`).join("; ")}</span>
              <small>{formatTime(p.createdAt)}</small>
              {user.role === "admin" || user.role === "tech" ? (
                <div className="jt-row">
                  <button type="button" className="jt-btn small primary" onClick={() => void legacyAction("approve_guest_ticket", p.id)}>Approve</button>
                  <button type="button" className="jt-btn small" onClick={() => void legacyAction("reject_guest_ticket", p.id)}>Reject</button>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      ) : <Empty>No requests waiting for approval.</Empty>}
    </section>
  );
}

function Assetrak() {
  const { data, act } = useTracker();
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState<Asset | "new" | null>(null);
  const [limit, setLimit] = useState(100);

  const assets = data.assets.filter((a) =>
    `${a.serial} ${describeTool(a)} ${a.customer} ${a.jobNumber} ${a.supplier} ${a.purchaseOrder}`
      .toLowerCase().includes(query.toLowerCase()),
  );
  const resolved = data.approvals.filter((a) => a.status !== "pending");
  const reviews = data.activity.filter(
    (e) => !["login", "logout", "pin_fail", "review_activity"].includes(e.action) && !e.reviewedBy,
  );

  return (
    <>
      <Approvals />
      <section className="jt-card">
        <div className="jt-row between">
          <h2>ASSETRAK</h2>
          <div className="jt-row">
            <a className="jt-btn" href="/api/export">Export CSV</a>
            <button type="button" className="jt-btn primary" onClick={() => setEditing("new")}>Add asset</button>
          </div>
        </div>
        <label className="jt-top">Search assets
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="A#, tool, customer, supplier, or purchase order" />
        </label>
        <div className="jt-table-wrap jt-top">
          <table className="jt-table">
            <thead>
              <tr><th>Asset</th><th>Tool</th><th>Phase / location</th><th>Procurement</th><th>Actions</th></tr>
            </thead>
            <tbody>
              {assets.map((a) => (
                <tr key={a.id}>
                  <td><strong>{a.serial}</strong>{a.isSample ? <small className="jt-block">Sample</small> : null}</td>
                  <td>{describeTool(a)}<small className="jt-block">{a.condition}{a.thread ? ` · ${a.thread}` : ""}</small></td>
                  <td>{a.phase}<small className="jt-block">{a.location ? locationLabel(a.location) : a.legacyLocation || "Unassigned"}</small></td>
                  <td>
                    {a.supplier || a.purchaseOrder || a.purchaseCost ? (
                      <>
                        {a.supplier}
                        <small className="jt-block">{[a.purchaseOrder && `PO ${a.purchaseOrder}`, a.purchaseDate, a.purchaseCost && `$${a.purchaseCost}`].filter(Boolean).join(" · ")}</small>
                      </>
                    ) : <span className="jt-muted">—</span>}
                  </td>
                  <td>
                    <div className="jt-row">
                      <button type="button" className="jt-btn small" onClick={() => setEditing(a)}>Edit</button>
                      <button type="button" className="jt-btn small danger" onClick={() => {
                        if (window.confirm(`Delete ${a.serial} from inventory?`)) void act({ action: "delete_asset", id: a.id });
                      }}>Delete</button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!assets.length ? <Empty>No assets found.</Empty> : null}
      </section>

      <section className="jt-card">
        <h2>Review shift activity</h2>
        <p className="jt-muted">Verify work recorded by personnel. Verified entries remain in the audit log.</p>
        {reviews.length ? (
          <ul className="jt-feed">
            {reviews.slice(0, limit).map((e) => (
              <li key={e.id}>
                <div className="jt-row between">
                  <div>
                    <strong>{actionLabel(e.action)}</strong>
                    <span className="jt-block">{e.detail}</span>
                    <small>{e.actor} · {formatTime(e.at)}</small>
                  </div>
                  <button type="button" className="jt-btn small" onClick={() => void act({ action: "review_activity", id: e.id })}>Verify</button>
                </div>
              </li>
            ))}
          </ul>
        ) : <Empty>All recorded activity has been reviewed.</Empty>}
        {reviews.length > limit ? <button type="button" className="jt-btn" onClick={() => setLimit((n) => n + 100)}>Show more</button> : null}
      </section>

      <details className="jt-card">
        <summary>Approval history ({resolved.length})</summary>
        <ul className="jt-feed">
          {resolved.map((p) => (
            <li key={p.id}>
              <strong>{p.serial} · {p.status}</strong>
              <span>{p.summary}</span>
              <small>Requested by {p.requestedBy} · {p.resolvedBy} · {formatTime(p.resolvedAt)}</small>
            </li>
          ))}
        </ul>
      </details>
      {data.assets.some((a) => a.isSample) ? (
        <div className="jt-section">
          <button type="button" className="jt-btn danger" onClick={() => {
            if (window.confirm("Delete all sample tools?")) void act({ action: "clear_samples" });
          }}>Clear sample tools</button>
        </div>
      ) : null}
      {editing ? <AssetEditor asset={editing === "new" ? null : editing} onClose={() => setEditing(null)} /> : null}
    </>
  );
}

function AssetEditor({ asset, onClose }: { asset: Asset | null; onClose: () => void }) {
  const { act } = useTracker();
  const [spec, setSpec] = useState(() => asset ? {
    serial: asset.serial, code: asset.code, kind: asset.kind, size: asset.size,
    condition: asset.condition, thread: asset.thread,
  } : emptySpec());
  const [phase, setPhase] = useState<Phase>(asset?.phase || "BREAKDOWN");
  const [location, setLocation] = useState(asset?.location || "DIRTY RACK A");
  const [customer, setCustomer] = useState(asset?.customer || "");
  const [jobNumber, setJobNumber] = useState(asset?.jobNumber || "");
  const [urgent, setUrgent] = useState(asset?.urgent || false);
  const [neededDate, setNeededDate] = useState(asset?.neededDate || "");
  const [neededLocation, setNeededLocation] = useState(asset?.neededLocation || "");
  const [supplier, setSupplier] = useState(asset?.supplier || "");
  const [purchaseOrder, setPurchaseOrder] = useState(asset?.purchaseOrder || "");
  const [purchaseDate, setPurchaseDate] = useState(asset?.purchaseDate || "");
  const [purchaseCost, setPurchaseCost] = useState(asset?.purchaseCost || "");
  const [busy, setBusy] = useState(false);

  return (
    <Modal title={asset ? `Edit ${asset.serial}` : "Add asset"} onClose={onClose} wide>
      <form className="jt-stack" onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        const ok = await act({
          action: "save_asset",
          id: asset?.id || "",
          asset: { ...spec, phase, location, customer, jobNumber, urgent, neededDate, neededLocation, supplier, purchaseOrder, purchaseDate, purchaseCost },
        });
        setBusy(false);
        if (ok) onClose();
      }}>
        <SpecFields value={spec} onChange={setSpec} autofill={false} />
        <div className="jt-fields">
          <label>Redress phase<PhaseSelect value={phase} onChange={setPhase} /></label>
          <label>Location<LocationSelect value={location} onChange={setLocation} /></label>
          <label>Customer<input value={customer} onChange={(e) => setCustomer(e.target.value)} /></label>
          <label>Job #<input value={jobNumber} onChange={(e) => setJobNumber(e.target.value)} /></label>
        </div>
        <h3>Schedule</h3>
        <label className="jt-check"><input type="checkbox" checked={urgent} onChange={(e) => setUrgent(e.target.checked)} />Urgent</label>
        <div className="jt-fields">
          <label>Date needed<input type="date" value={neededDate} onChange={(e) => setNeededDate(e.target.value)} /></label>
          <label>Needed at
            <input list="jt-admin-routes" value={neededLocation} onChange={(e) => setNeededLocation(e.target.value)} />
            <datalist id="jt-admin-routes">{ROUTE_LOCATIONS.map((r) => <option key={r} value={r} />)}</datalist>
          </label>
        </div>
        <h3>Procurement</h3>
        <div className="jt-fields">
          <label>Supplier<input value={supplier} onChange={(e) => setSupplier(e.target.value)} /></label>
          <label>Purchase order<input value={purchaseOrder} onChange={(e) => setPurchaseOrder(e.target.value)} /></label>
          <label>Purchase date<input type="date" value={purchaseDate} onChange={(e) => setPurchaseDate(e.target.value)} /></label>
          <label>Purchase cost ($)<input type="number" min="0" step="0.01" value={purchaseCost} onChange={(e) => setPurchaseCost(e.target.value)} /></label>
        </div>
        <div className="jt-row">
          <button type="button" className="jt-btn" onClick={onClose}>Cancel</button>
          <button type="submit" className="jt-btn primary" disabled={busy}>Save asset</button>
        </div>
      </form>
    </Modal>
  );
}

function AuditLog() {
  const { data } = useTracker();
  const [query, setQuery] = useState("");
  const [actor, setActor] = useState("");
  const [limit, setLimit] = useState(100);
  const actors = Array.from(new Set(data.activity.map((a) => a.actor))).sort();
  const rows = data.activity.filter((e) =>
    (!actor || e.actor === actor) &&
    `${e.action} ${actionLabel(e.action)} ${e.detail} ${e.serial} ${e.actor}`.toLowerCase().includes(query.toLowerCase()),
  );
  return (
    <section className="jt-card">
      <h2>Audit log</h2>
      <div className="jt-fields jt-top">
        <label>Search audit log<input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="A#, action, or details" /></label>
        <label>Person
          <select value={actor} onChange={(e) => setActor(e.target.value)}>
            <option value="">Everyone</option>
            {actors.map((a) => <option key={a}>{a}</option>)}
          </select>
        </label>
      </div>
      <ul className="jt-feed jt-top">
        {rows.slice(0, limit).map((e) => (
          <li key={e.id}>
            <strong>{actionLabel(e.action)}</strong>
            <span>{e.detail}</span>
            <small>{e.actor} · {formatTime(e.at)}{e.reviewedBy ? ` · Verified by ${e.reviewedBy}` : ""}</small>
          </li>
        ))}
      </ul>
      {!rows.length ? <Empty>No audit entries found.</Empty> : null}
      {rows.length > limit ? <button type="button" className="jt-btn" onClick={() => setLimit((n) => n + 100)}>Show more</button> : null}
    </section>
  );
}
