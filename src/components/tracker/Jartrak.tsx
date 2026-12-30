"use client";

import { useMemo, useState } from "react";
import { ROUTE_LOCATIONS } from "@/lib/types";
import {
  TOOL_CODES,
  baseSerial,
  chicagoDate,
  findAsset,
  formatTime,
  locationLabel,
  parseSerial,
  validateSpec,
  type Asset,
  type ToolSpec,
} from "@/lib/tracker";
import { AssetList, Empty, LocationSelect, SpecFields, actionLabel, api, emptySpec, specOf, useTracker } from "./common";

export type TicketDraftItem = ToolSpec & { location: string };

export function Jartrak({ initialTicket }: { initialTicket?: { asset?: Asset; direction?: "Incoming" | "Outgoing"; key: number } | null }) {
  const [view, setView] = useState<"search" | "ticket">(initialTicket ? "ticket" : "search");
  return (
    <>
      <div className="jt-subnav" role="tablist" aria-label="JARTRAK">
        <button type="button" role="tab" aria-selected={view === "search"} className={view === "search" ? "active" : ""} onClick={() => setView("search")}>
          Search tools
        </button>
        <button type="button" role="tab" aria-selected={view === "ticket"} className={view === "ticket" ? "active" : ""} onClick={() => setView("ticket")}>
          Create ticket
        </button>
      </div>
      <div hidden={view !== "search"}><Search /></div>
      <div hidden={view !== "ticket"}><TicketForm initial={initialTicket || undefined} /></div>
    </>
  );
}

function Search() {
  const { data, admin, user } = useTracker();
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("");
  const [code, setCode] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [tech, setTech] = useState("");

  const techs = useMemo(
    () => Array.from(new Set(data.activity.map((a) => a.actor).filter(Boolean))).sort(),
    [data.activity],
  );

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    return data.assets.filter((a) => {
      const relatedTickets = data.tickets.filter((t) => t.serial === a.serial);
      const relatedActivity = data.activity.filter(
        (e) => e.serial === a.serial || (!e.serial && e.detail.includes(a.serial)),
      );
      if (q) {
        const codeLabel = TOOL_CODES.find((c) => c.code === a.code)?.label || "";
        const hay = [
          a.serial,
          a.jobNumber,
          a.category,
          a.code,
          codeLabel,
          a.kind,
          a.size,
          a.customer,
          ...relatedTickets.map((t) => t.jobNumber),
        ].join(" ").toLowerCase();
        const compact = q.replace(/-/g, "");
        if (!hay.includes(q) && !a.serial.toLowerCase().replace(/-/g, "").includes(compact)) return false;
      }
      if (category && a.category !== category) return false;
      if (code && a.code !== code) return false;

      const dated = [
        { at: a.updatedAt, actor: a.lastMovedBy },
        ...relatedTickets.map((t) => ({ at: t.createdAt, actor: t.createdBy })),
        ...relatedActivity.map((e) => ({ at: e.at, actor: e.actor })),
      ];
      if (from || to || (admin && tech)) {
        return dated.some((d) => {
          if (!d.at) return false;
          const day = chicagoDate(d.at);
          if (from && day < from) return false;
          if (to && day > to) return false;
          if (admin && tech && d.actor !== tech) return false;
          return true;
        });
      }
      return true;
    });
  }, [data, query, category, code, from, to, tech, admin]);

  const techActivity = admin && tech
    ? data.activity.filter((e) => {
        const day = chicagoDate(e.at);
        return e.actor === tech && (!from || day >= from) && (!to || day <= to);
      })
    : [];

  return (
    <>
      <section className="jt-card">
        <label className="jt-search">
          Search JARTEC
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="A#, job #, or type of tool"
            autoCapitalize="characters"
          />
        </label>
        <details className="jt-details">
          <summary>Filters by tool, date, {admin ? "or technician" : "and time"}</summary>
          <div className="jt-fields">
            <label>
              Category
              <select value={category} onChange={(e) => setCategory(e.target.value)}>
                <option value="">All categories</option>
                <option>Drilling</option>
                <option>Fishing</option>
              </select>
            </label>
            <label>
              Tool abbreviation
              <select value={code} onChange={(e) => setCode(e.target.value)}>
                <option value="">All tools</option>
                {TOOL_CODES.map((c) => <option key={c.code} value={c.code}>{c.code} — {c.label}</option>)}
              </select>
            </label>
            <label>From date<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
            <label>To date<input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
            {admin ? (
              <label>
                Technician actions
                <select value={tech} onChange={(e) => setTech(e.target.value)}>
                  <option value="">All technicians</option>
                  {techs.map((t) => <option key={t}>{t}</option>)}
                </select>
              </label>
            ) : null}
            <div className="jt-row jt-end">
              <button type="button" className="jt-btn" onClick={() => {
                setQuery(""); setCategory(""); setCode(""); setFrom(""); setTo(""); setTech("");
              }}>Clear filters</button>
            </div>
          </div>
        </details>
      </section>
      <section className="jt-section">
        <div className="jt-row between"><h2>Tools</h2><span className="jt-muted">{results.length} tools</span></div>
        <AssetList assets={results} />
      </section>
      {admin && tech ? (
        <section className="jt-card">
          <h2>Actions by {tech}</h2>
          {techActivity.length ? (
            <ul className="jt-feed">
              {techActivity.slice(0, 100).map((e) => (
                <li key={e.id}><strong>{actionLabel(e.action)}</strong><span>{e.detail}</span><small>{formatTime(e.at)}</small></li>
              ))}
            </ul>
          ) : <Empty>No actions found.</Empty>}
        </section>
      ) : null}
      {user.role !== "guest" ? <RecentTickets /> : null}
    </>
  );
}

function RecentTickets() {
  const { data } = useTracker();
  return (
    <details className="jt-card">
      <summary>Recent tickets ({data.tickets.length})</summary>
      {data.tickets.length ? (
        <ul className="jt-feed">
          {data.tickets.slice(0, 50).map((t) => (
            <li key={t.id}>
              <strong>{t.serial} · {t.direction} · {t.condition}</strong>
              <span>{[t.location, t.jobNumber, t.notes].filter(Boolean).join(" · ")}</span>
              <small>{t.createdBy} · {formatTime(t.createdAt)}</small>
              {t.photoId ? <a href={`/api/photos/${t.photoId}`} target="_blank" rel="noreferrer">View photo</a> : null}
            </li>
          ))}
        </ul>
      ) : <Empty>No tickets yet.</Empty>}
    </details>
  );
}

function TicketForm({ initial }: { initial?: { asset?: Asset; direction?: "Incoming" | "Outgoing" } }) {
  const { data, user, act } = useTracker();
  const [direction, setDirection] = useState<"Incoming" | "Outgoing">(initial?.direction || "Incoming");
  const [route, setRoute] = useState<string>(ROUTE_LOCATIONS[0]);
  const [customer, setCustomer] = useState(initial?.asset?.customer || "");
  const [jobNumber, setJobNumber] = useState(initial?.asset?.jobNumber || "");
  const [returnExpected, setReturnExpected] = useState("");
  const [notes, setNotes] = useState("");
  const [photo, setPhoto] = useState<File | null>(null);
  const [uploaded, setUploaded] = useState<{ file: File; id: string } | null>(null);
  const [items, setItems] = useState<TicketDraftItem[]>(() =>
    initial?.asset ? [{ ...specOf(initial.asset), location: "" }] : [],
  );
  const [draft, setDraft] = useState<TicketDraftItem>({ ...emptySpec(), location: "" });
  const [editing, setEditing] = useState<number | null>(null);
  const [review, setReview] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [fileKey, setFileKey] = useState(0);

  function defaultLocation(item: TicketDraftItem) {
    if (direction === "Outgoing") return "IN-FIELD";
    return item.location && item.location !== "IN-FIELD"
      ? item.location
      : item.condition === "Dirty" ? "DIRTY RACK A" : "RE-DRESS IN PROGRESS";
  }

  function check(item: TicketDraftItem, ignore: number | null = null): string | null {
    const existing = findAsset(data.assets, item.serial);
    const legacy = !!existing && !parseSerial(existing.serial);
    const err = validateSpec(item, legacy);
    if (err) return err;
    if (existing?.code && existing.code !== item.code) {
      return `${existing.serial} is registered as ${existing.code}.`;
    }
    if (items.some((i, n) => n !== ignore && baseSerial(i.serial) === baseSerial(item.serial))) {
      return `${item.serial} is already on this ticket.`;
    }
    return null;
  }

  function addItem() {
    const err = check(draft, editing);
    if (err) {
      setError(err);
      return;
    }
    const parsed = parseSerial(draft.serial);
    const existing = findAsset(data.assets, draft.serial);
    const item = {
      ...draft,
      serial: existing ? existing.serial : parsed ? `${parsed.base}-${draft.code}` : draft.serial,
      location: defaultLocation(draft),
    };
    setItems((prev) => editing === null ? [...prev, item] : prev.map((p, n) => n === editing ? item : p));
    setDraft({ ...emptySpec(), location: "" });
    setEditing(null);
    setError("");
  }

  function startReview() {
    if (!items.length) {
      setError("Add at least one tool to the ticket.");
      return;
    }
    if (draft.serial || editing !== null) {
      setError("Add or clear the tool you are currently entering before reviewing the ticket.");
      return;
    }
    setError("");
    setConfirmed(false);
    setReview(true);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function submit() {
    if (!confirmed || busy) return;
    setBusy(true);
    setError("");
    try {
      let photoId: string | null = null;
      if (photo) {
        if (uploaded?.file === photo) photoId = uploaded.id;
        else {
          const form = new FormData();
          form.append("photo", photo);
          const result = await api<{ id: string }>("/api/photos", { method: "POST", body: form });
          photoId = result.id;
          setUploaded({ file: photo, id: photoId });
        }
      }
      const ok = await act({
        action: "ticket",
        direction,
        route,
        customer,
        jobNumber,
        returnExpected: direction === "Outgoing" ? returnExpected : "",
        notes,
        photoId,
        confirmed: true,
        tools: items.map((i) => ({ ...i, location: defaultLocation(i) })),
      });
      if (ok) {
        setItems([]);
        setDraft({ ...emptySpec(), location: "" });
        setCustomer("");
        setJobNumber("");
        setReturnExpected("");
        setNotes("");
        setPhoto(null);
        setUploaded(null);
        setFileKey((k) => k + 1);
        setReview(false);
        setConfirmed(false);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not submit ticket.");
    } finally {
      setBusy(false);
    }
  }

  if (review) {
    return (
      <section className="jt-card">
        <h2>Review ticket</h2>
        <p className="jt-muted">Check every tool before submitting.</p>
        <dl className="jt-dl">
          <dt>Direction</dt><dd>{direction}</dd>
          <dt>{direction === "Incoming" ? "Coming from" : "Going to"}</dt><dd>{route}</dd>
          {customer ? <><dt>Customer</dt><dd>{customer}</dd></> : null}
          {jobNumber ? <><dt>Job #</dt><dd>{jobNumber}</dd></> : null}
          {direction === "Outgoing" && returnExpected ? <><dt>Expected return</dt><dd>{returnExpected}</dd></> : null}
          <dt>Photo</dt><dd>{photo ? photo.name : "No photo"}</dd>
          {notes ? <><dt>Notes</dt><dd>{notes}</dd></> : null}
        </dl>
        {items.map((i) => {
          const existing = findAsset(data.assets, i.serial);
          return (
            <div className="jt-inner" key={i.serial}>
              <strong>{i.serial}</strong>
              <p>{[TOOL_CODES.find((c) => c.code === i.code)?.label, i.kind, i.size].filter(Boolean).join(" · ")}</p>
              <p>{i.condition} · Thread: {i.thread || "Not specified"} · {locationLabel(defaultLocation(i))}</p>
              {!existing && user.role !== "admin" ? <p className="jt-hot">New asset — requires admin approval</p> : null}
            </div>
          );
        })}
        {user.role === "guest" ? <p className="jt-muted">Staff must approve this ticket before it changes inventory.</p> : null}
        <label className="jt-check">
          <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
          I have checked the asset numbers and tool information.
        </label>
        {error ? <p className="error" role="alert">{error}</p> : null}
        <div className="jt-row">
          <button type="button" className="jt-btn" disabled={busy} onClick={() => setReview(false)}>Back to edit</button>
          <button type="button" className="jt-btn primary" disabled={!confirmed || busy} onClick={() => void submit()}>
            {busy ? "Submitting…" : "Submit ticket"}
          </button>
        </div>
      </section>
    );
  }

  return (
    <section className="jt-card">
      <h2>Create ticket</h2>
      <div className="jt-segment" role="group" aria-label="Ticket direction">
        {(["Incoming", "Outgoing"] as const).map((d) => (
          <button type="button" key={d} aria-pressed={direction === d} className={direction === d ? "active" : ""} onClick={() => {
            setDirection(d);
            setItems((prev) => prev.map((i) => ({ ...i, location: "" })));
          }}>{d}</button>
        ))}
      </div>
      <div className="jt-fields">
        <label>
          {direction === "Incoming" ? "Coming from" : "Going to"}
          <select value={route} onChange={(e) => setRoute(e.target.value)}>
            {ROUTE_LOCATIONS.map((l) => <option key={l}>{l}</option>)}
          </select>
        </label>
        <label>Customer<input value={customer} onChange={(e) => setCustomer(e.target.value)} /></label>
        <label>Job #<input value={jobNumber} onChange={(e) => setJobNumber(e.target.value)} /></label>
        {direction === "Outgoing" ? (
          <label>Expected return<input type="date" value={returnExpected} onChange={(e) => setReturnExpected(e.target.value)} /></label>
        ) : null}
      </div>

      {items.length ? (
        <div className="jt-section">
          <h3>Tools on this ticket ({items.length})</h3>
          {items.map((i, n) => (
            <div className="jt-inner jt-row between" key={i.serial}>
              <div>
                <strong>{i.serial}</strong>
                <p>{[i.code, i.kind, i.size, i.condition, i.thread, locationLabel(defaultLocation(i))].filter(Boolean).join(" · ")}</p>
                {!findAsset(data.assets, i.serial) && user.role !== "admin" ? <small className="jt-hot">Requires admin approval</small> : null}
              </div>
              <div className="jt-row">
                <button type="button" className="jt-btn" onClick={() => { setDraft(i); setEditing(n); setError(""); }}>Edit</button>
                <button type="button" className="jt-btn" onClick={() => {
                  setItems((prev) => prev.filter((_, k) => k !== n));
                  if (editing !== null) { setEditing(null); setDraft({ ...emptySpec(), location: "" }); }
                }}>Remove</button>
              </div>
            </div>
          ))}
        </div>
      ) : null}

      <div className="jt-inner">
        <h3>{editing === null ? "Add a tool" : "Edit tool"}</h3>
        <SpecFields value={draft} onChange={(v) => setDraft((d) => ({ ...d, ...v }))} />
        {direction === "Incoming" ? (
          <label className="jt-top">
            Shop location
            <LocationSelect
              incoming
              allowEmpty
              value={draft.location === "IN-FIELD" ? "" : draft.location}
              onChange={(location) => setDraft((d) => ({ ...d, location }))}
            />
            <small>If left blank: dirty tools go to DIRTY RACK A; clean tools go to RE-DRESS IN PROGRESS.</small>
          </label>
        ) : <p className="jt-muted jt-top">Outgoing tools will be recorded as IN-FIELD (on job/rent).</p>}
        {error ? <p className="error" role="alert">{error}</p> : null}
        <div className="jt-row jt-top">
          <button type="button" className="jt-btn primary" onClick={addItem}>{editing === null ? "Add tool to ticket" : "Save tool changes"}</button>
          {draft.serial || editing !== null ? (
            <button type="button" className="jt-btn" onClick={() => {
              setDraft({ ...emptySpec(), location: "" }); setEditing(null); setError("");
            }}>Clear tool entry</button>
          ) : null}
        </div>
      </div>

      <label>Notes<textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} /></label>
      <label>
        Photo (optional)
        <input key={fileKey} type="file" accept="image/jpeg,image/png,image/gif,image/webp,image/heic,image/avif" onChange={(e) => setPhoto(e.target.files?.[0] || null)} />
      </label>
      <button type="button" className="jt-btn primary" onClick={startReview}>Review ticket</button>
    </section>
  );
}
