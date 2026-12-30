"use client";

import { useCallback, useEffect, useState } from "react";
import {
  BOARD_KINDS,
  PHASES,
  PHASE_NOTES,
  TOOL_LOCATIONS,
  chicagoDate,
  formatTime,
  isHot,
  locationLabel,
  neededThisWeek,
  weekRange,
  type BoardKind,
  type Phase,
} from "@/lib/tracker";
import { PART_CATEGORIES, type Part, type PartPick } from "@/lib/partsTypes";
import { AssetList, Empty, api, useTracker } from "./common";

export type ShopView = "whiteboard" | "yardview" | "parts";

export function ShopFloor({ view, setView, partsSerial }: {
  view: ShopView;
  setView: (v: ShopView) => void;
  partsSerial: string;
}) {
  const { staff } = useTracker();
  return (
    <>
      <div className="jt-subnav" role="tablist" aria-label="SHOP FLOOR">
        {([
          ["whiteboard", "WHITEBOARD"],
          ["yardview", "YARDVIEW"],
          ["parts", "PARTS / SEALS"],
        ] as const).map(([id, label]) => (
          <button type="button" role="tab" key={id} aria-selected={view === id} className={view === id ? "active" : ""} onClick={() => setView(id)}>
            {label}
          </button>
        ))}
      </div>
      {!staff && view === "whiteboard" ? (
        <p className="jt-muted">Sign in with a technician PIN to add whiteboard entries.</p>
      ) : null}
      {view === "whiteboard" ? <Whiteboard /> : view === "yardview" ? <Yardview /> : <Parts key={partsSerial} initialSerial={partsSerial} />}
    </>
  );
}

function Whiteboard() {
  const { data, staff, admin, user, act } = useTracker();
  const [kind, setKind] = useState<BoardKind>("Note");
  const [content, setContent] = useState("");
  const [date, setDate] = useState("");
  const [filter, setFilter] = useState("");
  const urgent = data.assets.filter((a) => a.urgent && a.location !== "IN-FIELD");
  const week = weekRange();
  const weekly = data.assets
    .filter((a) => a.neededDate && (neededThisWeek(a) || a.neededDate > week.end))
    .sort((a, b) => a.neededDate.localeCompare(b.neededDate));
  const overdue = data.assets.filter((a) => a.neededDate && a.neededDate < week.start && a.location !== "IN-FIELD");

  const entries = data.board.filter((b) => !filter || b.kind === filter);

  return (
    <>
      <div className="jt-grid two">
        <section className="jt-card">
          <h2>Urgent tools ({urgent.length})</h2>
          <AssetList assets={urgent} empty="No urgent tools." />
        </section>
        <section className="jt-card">
          <h2>Tools needed this week</h2>
          {data.assets.some(neededThisWeek) || overdue.length ? (
            <ul className="jt-feed">
              {[...overdue, ...weekly.filter(neededThisWeek)].map((a) => (
                <WeeklyTool key={a.id} id={a.id} />
              ))}
            </ul>
          ) : <Empty>No tools scheduled for this week.</Empty>}
          {weekly.some((a) => a.neededDate > week.end) ? (
            <details className="jt-details">
              <summary>Upcoming weeks</summary>
              <ul className="jt-feed">
                {weekly.filter((a) => a.neededDate > week.end).map((a) => <WeeklyTool key={a.id} id={a.id} />)}
              </ul>
            </details>
          ) : null}
        </section>
      </div>

      <section className="jt-card">
        <div className="jt-row between">
          <h2>Whiteboard</h2>
          <span className="jt-muted">{chicagoDate()}</span>
        </div>
        {staff ? (
          <form
            className="jt-stack"
            onSubmit={async (e) => {
              e.preventDefault();
              if (await act({ action: "board_add", kind, text: content, date })) {
                setContent("");
                setDate("");
              }
            }}
          >
            <div className="jt-fields">
              <label>Entry type
                <select value={kind} onChange={(e) => setKind(e.target.value as BoardKind)}>
                  {BOARD_KINDS.map((k) => <option key={k}>{k}</option>)}
                </select>
              </label>
              <label>Date (optional)<input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
            </div>
            <label>Message
              <textarea rows={3} value={content} onChange={(e) => setContent(e.target.value)} placeholder="Leave a note for the next shift…" required />
            </label>
            <div><button type="submit" className="jt-btn primary" disabled={!content.trim()}>Post to whiteboard</button></div>
          </form>
        ) : null}
        <label className="jt-top">Filter entries
          <select value={filter} onChange={(e) => setFilter(e.target.value)}>
            <option value="">All entries</option>
            {BOARD_KINDS.map((k) => <option key={k}>{k}</option>)}
          </select>
        </label>
        {entries.length ? (
          <ul className="jt-feed">
            {entries.map((b) => (
              <li key={b.id}>
                <div className="jt-row between">
                  <strong>{b.kind}{b.date ? ` · ${b.date}` : ""}</strong>
                  <small>{[b.createdBy, formatTime(b.createdAt)].filter(Boolean).join(" · ")}</small>
                </div>
                <span className={b.done ? "jt-done jt-pre" : "jt-pre"}>{b.text}</span>
                {staff && b.id.startsWith("bd_") ? (
                  <div className="jt-row">
                    {b.kind === "To-do" ? (
                      <button type="button" className="jt-btn small" onClick={() => void act({ action: "board_toggle", id: b.id })}>
                        {b.done ? "Reopen" : "Mark done"}
                      </button>
                    ) : null}
                    {admin || b.createdBy === user.name ? (
                      <button type="button" className="jt-btn small" onClick={() => {
                        if (window.confirm("Delete this whiteboard entry?")) void act({ action: "board_delete", id: b.id });
                      }}>Delete</button>
                    ) : null}
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        ) : <Empty>No whiteboard entries yet.</Empty>}
      </section>
    </>
  );
}

function WeeklyTool({ id }: { id: string }) {
  const { data, openTool } = useTracker();
  const a = data.assets.find((x) => x.id === id);
  if (!a) return null;
  return (
    <li>
      <button type="button" className="jt-link" onClick={() => openTool(a.id)}>{a.serial}</button>
      <span>{a.neededDate}{a.neededLocation ? ` · ${a.neededLocation}` : ""}</span>
      <small>{a.phase} · {a.location ? locationLabel(a.location) : a.legacyLocation || "Unassigned"}{a.urgent ? " · URGENT" : ""}</small>
    </li>
  );
}

export function PhaseBoxes({ selected, onSelect }: { selected: Phase | ""; onSelect: (p: Phase | "") => void }) {
  const { data } = useTracker();
  return (
    <div className="jt-phases">
      <button type="button" className={!selected ? "active" : ""} aria-pressed={!selected} onClick={() => onSelect("")}>
        <span>ALL TOOLS</span><strong>{data.assets.length}</strong>
      </button>
      {PHASES.map((p) => (
        <button type="button" key={p} className={!selected ? "" : selected === p ? "active" : ""} aria-pressed={selected === p} onClick={() => onSelect(selected === p ? "" : p)}>
          <span>{p}</span>
          <strong>{data.assets.filter((a) => a.phase === p && a.location !== "IN-FIELD").length}</strong>
        </button>
      ))}
    </div>
  );
}

function Yardview() {
  const { data } = useTracker();
  const [phase, setPhase] = useState<Phase | "">("");
  const [location, setLocation] = useState("");
  const [query, setQuery] = useState("");
  const [hotOnly, setHotOnly] = useState(false);

  const assets = data.assets.filter((a) => {
    if (phase && (a.phase !== phase || a.location === "IN-FIELD")) return false;
    if (location === "__unassigned" && a.location) return false;
    if (location && location !== "__unassigned" && a.location !== location) return false;
    if (hotOnly && !isHot(a)) return false;
    if (query && !`${a.serial} ${a.code} ${a.kind} ${a.category} ${a.jobNumber}`.toLowerCase().includes(query.toLowerCase())) return false;
    return true;
  });

  return (
    <>
      <PhaseBoxes selected={phase} onSelect={setPhase} />
      <section className="jt-card">
        <div className="jt-fields">
          <label>Search inventory<input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="A# or tool type" /></label>
          <label>Location
            <select value={location} onChange={(e) => setLocation(e.target.value)}>
              <option value="">All locations</option>
              {TOOL_LOCATIONS.map((l) => <option key={l} value={l}>{locationLabel(l)}</option>)}
              <option value="__unassigned">Previous / unassigned location</option>
            </select>
          </label>
        </div>
        <label className="jt-check jt-top">
          <input type="checkbox" checked={hotOnly} onChange={(e) => setHotOnly(e.target.checked)} />
          Show only urgent tools and tools needed this week
        </label>
      </section>
      <section className="jt-section">
        <div className="jt-row between"><h2>{phase || "All inventory"}</h2><span className="jt-muted">{assets.length} tools</span></div>
        {phase ? <p className="jt-muted">{PHASE_NOTES[phase]}</p> : null}
        <AssetList assets={assets} />
      </section>
    </>
  );
}

function Parts({ initialSerial }: { initialSerial: string }) {
  const { data, staff, user, notify, refresh, partsAction } = useTracker();
  const [parts, setParts] = useState<Part[]>([]);
  const [picks, setPicks] = useState<PartPick[]>([]);
  const [serial, setSerial] = useState(initialSerial);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      const r = await api<{ parts: Part[]; picks: PartPick[] }>("/api/parts");
      setParts(r.parts);
      setPicks(r.picks);
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load parts.");
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const tool = data.assets.find((a) => a.serial.toUpperCase() === serial.trim().toUpperCase());
  const visible = parts.filter((p) => {
    if (category && p.category !== category) return false;
    if (query && !`${p.name} ${p.sku} ${p.binLocation}`.toLowerCase().includes(query.toLowerCase())) return false;
    if (tool) {
      if (p.jarType !== "Any" && p.jarType !== tool.category) return false;
      if (p.mechanism !== "Any" && p.mechanism !== tool.mechanism) return false;
    }
    return true;
  });

  async function change(action: "pick" | "receive", part: Part) {
    setBusy(true);
    try {
      const r = await partsAction({ action, partId: part.id, qty: 1, serial: serial.trim() });
      setParts(r.parts);
      setPicks(r.picks);
      notify(action === "pick" ? `Picked ${part.name}.` : `Received ${part.name}.`);
      await refresh();
      await load();
    } catch (e) {
      notify(e instanceof Error ? e.message : "Could not update parts.", true);
    } finally {
      setBusy(false);
    }
  }

  if (user.role === "guest") return <section className="jt-card"><Empty>Sign in with a staff PIN to view parts and seals.</Empty></section>;

  return (
    <section className="jt-card">
      <h2>Parts / Seals</h2>
      <div className="jt-fields">
        <label>Tool A#
          <input list="jt-part-tools" value={serial} onChange={(e) => setSerial(e.target.value.toUpperCase())} placeholder="Select or enter A#" />
          <datalist id="jt-part-tools">{data.assets.map((a) => <option key={a.id} value={a.serial} />)}</datalist>
        </label>
        <label>Search parts<input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="SKU, name, or bin" /></label>
        <label>Category
          <select value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="">All categories</option>
            {PART_CATEGORIES.map((c) => <option key={c}>{c}</option>)}
          </select>
        </label>
      </div>
      {error ? <p className="error">{error}</p> : null}
      <ul className="jt-feed jt-top">
        {visible.map((p) => (
          <li key={p.id} className={p.qtyOnHand <= p.reorderAt ? "jt-low" : ""}>
            <div className="jt-row between">
              <div>
                <strong>{p.name}</strong>
                <small className="jt-block">{p.sku} · {p.category} · {p.binLocation}</small>
              </div>
              <strong>{p.qtyOnHand} {p.unit}{p.qtyOnHand <= p.reorderAt ? " · Low" : ""}</strong>
            </div>
            {staff ? (
              <div className="jt-row">
                <button type="button" className="jt-btn small primary" disabled={busy || p.qtyOnHand < 1} onClick={() => void change("pick", p)}>Pick 1</button>
                <button type="button" className="jt-btn small" disabled={busy} onClick={() => void change("receive", p)}>+1 stock</button>
              </div>
            ) : null}
          </li>
        ))}
      </ul>
      {!visible.length && !error ? <Empty>No parts match this filter.</Empty> : null}
      <h3 className="jt-top">Recent picks</h3>
      {picks.length ? (
        <ul className="jt-feed">
          {picks.filter((p) => !serial || p.serial === serial).slice(0, 15).map((p) => (
            <li key={p.id}><strong>{p.sku} ×{p.qty}</strong><small>{[p.serial, p.actor, formatTime(p.createdAt), p.note].filter(Boolean).join(" · ")}</small></li>
          ))}
        </ul>
      ) : <Empty>No parts picked yet.</Empty>}
    </section>
  );
}

