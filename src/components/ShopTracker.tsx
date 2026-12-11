"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  HOME_TABS,
  LOCATIONS,
  type HomeTab,
  type Jar,
  type ShopState,
  type TicketCondition,
  type TicketDirection,
} from "@/lib/types";

type SessionUser = { id: string; name: string; role: "admin" | "tech" };

const emptyState: ShopState = { jars: [], tickets: [], groups: [] };

async function apiJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      ...(init?.body instanceof FormData ? {} : { "content-type": "application/json" }),
      ...(init?.headers || {}),
    },
    credentials: "same-origin",
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

export default function ShopTracker() {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [boot, setBoot] = useState(true);
  const [pin, setPin] = useState("");
  const [authError, setAuthError] = useState("");
  const [state, setState] = useState<ShopState>(emptyState);
  const [tab, setTab] = useState<HomeTab>("Dirty incoming");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [groupFilter, setGroupFilter] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [screen, setScreen] = useState<"home" | "ticket" | "asset">("home");

  const [ticketDir, setTicketDir] = useState<TicketDirection>("Incoming");
  const [ticketCond, setTicketCond] = useState<TicketCondition>("Dirty");
  const [ticketSerials, setTicketSerials] = useState<string[]>([]);
  const [ticketSerialDraft, setTicketSerialDraft] = useState("");
  const [ticketLoc, setTicketLoc] = useState<string>(LOCATIONS[0]);
  const [ticketBay, setTicketBay] = useState("");
  const [ticketNotes, setTicketNotes] = useState("");
  const [ticketPhoto, setTicketPhoto] = useState<File | null>(null);

  const [assetSerial, setAssetSerial] = useState("");
  const [assetBay, setAssetBay] = useState("");
  const [assetLoc, setAssetLoc] = useState<string>(LOCATIONS[0]);
  const [bulkBay, setBulkBay] = useState("");
  const [groupName, setGroupName] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);

  const refresh = useCallback(async () => {
    const next = await apiJson<ShopState>("/api/shop");
    setState(next);
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const me = await apiJson<{ user: SessionUser | null }>("/api/auth");
        if (cancelled) return;
        setUser(me.user);
        if (me.user) await refresh();
      } catch {
        /* signed out */
      } finally {
        if (!cancelled) setBoot(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [refresh]);

  useEffect(() => {
    if (!user) return;
    const id = window.setInterval(() => {
      refresh().catch(() => undefined);
    }, 8000);
    return () => window.clearInterval(id);
  }, [user, refresh]);

  const counts = useMemo(() => {
    const map: Record<string, number> = {};
    for (const t of HOME_TABS) map[t] = 0;
    for (const j of state.jars) map[j.status] = (map[j.status] || 0) + 1;
    return map;
  }, [state.jars]);

  const visibleJars = useMemo(() => {
    const q = search.trim().toUpperCase();
    const list = state.jars;
    if (q) {
      return list.filter(
        (j) =>
          j.serial.toUpperCase().includes(q) ||
          j.customer.toUpperCase().includes(q) ||
          j.bay.toUpperCase().includes(q),
      );
    }
    if (groupFilter) {
      const g = state.groups.find((x) => x.id === groupFilter);
      if (g) {
        const ids = new Set(g.jarIds);
        return list.filter((j) => ids.has(j.id));
      }
    }
    return list.filter((j) => j.status === tab);
  }, [state, tab, search, groupFilter]);

  function toggleSelect(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function selectVisible() {
    setSelected(new Set(visibleJars.map((j) => j.id)));
  }

  async function signIn() {
    setAuthError("");
    setBusy(true);
    try {
      const res = await apiJson<{ user: SessionUser }>("/api/auth", {
        method: "POST",
        body: JSON.stringify({ pin }),
      });
      setUser(res.user);
      setPin("");
      await refresh();
    } catch (e) {
      setAuthError(e instanceof Error ? e.message : "Wrong PIN");
      setPin("");
    } finally {
      setBusy(false);
    }
  }

  async function signOut() {
    await apiJson("/api/auth", { method: "POST", body: JSON.stringify({ action: "logout" }) });
    setUser(null);
    setState(emptyState);
    setSelected(new Set());
  }

  async function runAction(body: Record<string, unknown>) {
    setBusy(true);
    setNotice("");
    try {
      const res = await apiJson<{ state?: ShopState; error?: string }>("/api/shop", {
        method: "POST",
        body: JSON.stringify(body),
      });
      if (res.state) setState(res.state);
      else await refresh();
      setSelected(new Set());
      return true;
    } catch (e) {
      setNotice(e instanceof Error ? e.message : "Action failed");
      return false;
    } finally {
      setBusy(false);
    }
  }

  function pressDigit(d: string) {
    setPin((p) => (p.length >= 4 ? p : p + d));
    setAuthError("");
  }

  function parseSerials(raw: string): string[] {
    return raw
      .toUpperCase()
      .split(/[\s,;]+/)
      .map((s) => s.trim())
      .filter(Boolean);
  }

  function addTicketSerials(raw: string) {
    const next = parseSerials(raw);
    if (!next.length) return;
    setTicketSerials((prev) => {
      const seen = new Set(prev);
      const merged = prev.slice();
      for (const s of next) {
        if (!seen.has(s)) {
          seen.add(s);
          merged.push(s);
        }
      }
      return merged;
    });
    setTicketSerialDraft("");
    setNotice("");
  }

  useEffect(() => {
    if (pin.length === 4 && !busy && !user) {
      void signIn();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pin]);

  if (boot) {
    return (
      <main className="shell">
        <p className="muted">Loading shop…</p>
      </main>
    );
  }

  if (!user) {
    return (
      <main className="shell signin">
        <div className="signin-card">
          <p className="brand">JARTEC</p>
          <h1>Jar Tracker</h1>
          <p className="muted">Shop PIN — digits stay hidden</p>
          <div className="pin-dots" aria-hidden>
            {[0, 1, 2, 3].map((i) => (
              <span key={i} className={pin.length > i ? "on" : ""} />
            ))}
          </div>
          {authError ? <p className="error">{authError}</p> : null}
          <div className="keypad">
            {["1", "2", "3", "4", "5", "6", "7", "8", "9", "C", "0", "⌫"].map((k) => (
              <button
                key={k}
                type="button"
                disabled={busy}
                onClick={() => {
                  if (k === "C") setPin("");
                  else if (k === "⌫") setPin((p) => p.slice(0, -1));
                  else pressDigit(k);
                }}
              >
                {k}
              </button>
            ))}
          </div>
        </div>
      </main>
    );
  }

  const tabShort: Record<HomeTab, string> = {
    "Dirty incoming": "Dirty",
    Inspection: "Inspect",
    "Build/redress": "Build",
    "Test & quality": "Test",
    "Redressed/field ready": "Ready",
  };

  return (
    <main className="shell">
      <header className="app-bar">
        <div>
          <p className="brand">JARTEC</p>
          <p className="muted">
            {user.name.split(" ")[0]} · {user.role === "admin" ? "Admin" : "Tech"}
          </p>
        </div>
        <div className="app-bar-actions">
          {user.role === "admin" ? (
            <button type="button" className="ghost desk-only" onClick={() => setScreen("asset")}>
              Asset
            </button>
          ) : null}
          <button
            type="button"
            className="ghost desk-only"
            onClick={() => void refresh()}
            disabled={busy}
          >
            Sync
          </button>
          <button type="button" className="ghost" onClick={() => void signOut()}>
            Out
          </button>
        </div>
      </header>

      <div className="search-row">
        <input
          ref={searchRef}
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setGroupFilter(null);
          }}
          placeholder="Find A# / customer / bay"
          aria-label="Search A numbers"
          enterKeyHint="search"
          autoCapitalize="characters"
          autoCorrect="off"
        />
      </div>

      <nav className="tabs" aria-label="Workflow status">
        {HOME_TABS.map((t) => (
          <button
            key={t}
            type="button"
            className={tab === t && !groupFilter && !search ? "active" : ""}
            onClick={() => {
              setTab(t);
              setGroupFilter(null);
              setSearch("");
              setSelected(new Set());
            }}
          >
            <span>{tabShort[t]}</span>
            <strong>{counts[t] || 0}</strong>
          </button>
        ))}
      </nav>

      {state.groups.length > 0 ? (
        <section className="groups">
          <p className="section-label">Saved groups</p>
          <div className="chip-row">
            {state.groups.map((g) => (
              <button
                key={g.id}
                type="button"
                className={groupFilter === g.id ? "chip on" : "chip"}
                onClick={() => {
                  setGroupFilter(g.id);
                  setSearch("");
                  setSelected(new Set(g.jarIds));
                }}
              >
                {g.name} ({g.jarIds.length})
              </button>
            ))}
            {groupFilter ? (
              <button
                type="button"
                className="chip"
                onClick={() => {
                  void runAction({ action: "delete_group", id: groupFilter });
                  setGroupFilter(null);
                }}
              >
                Delete group
              </button>
            ) : null}
          </div>
        </section>
      ) : null}

      {selected.size > 0 ? (
        <section className="bulk">
          <p>
            {selected.size} selected{" "}
            <button type="button" className="link" onClick={selectVisible}>
              select visible
            </button>{" "}
            <button type="button" className="link" onClick={() => setSelected(new Set())}>
              clear
            </button>
          </p>
          <div className="bulk-row">
            <button
              type="button"
              disabled={busy}
              onClick={() => void runAction({ action: "advance_jars", ids: [...selected] })}
            >
              Advance
            </button>
            <select
              defaultValue=""
              onChange={(e) => {
                const status = e.target.value as HomeTab;
                if (!status) return;
                void runAction({ action: "move_jars", ids: [...selected], status });
                e.target.value = "";
              }}
            >
              <option value="">Move to…</option>
              {HOME_TABS.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
            <input
              value={bulkBay}
              onChange={(e) => setBulkBay(e.target.value)}
              placeholder="Set bay"
            />
            <button
              type="button"
              disabled={busy || !bulkBay.trim()}
              onClick={() => {
                void runAction({ action: "set_bay", ids: [...selected], bay: bulkBay.trim() });
                setBulkBay("");
              }}
            >
              Set bay
            </button>
          </div>
          <div className="bulk-row">
            <input
              value={groupName}
              onChange={(e) => setGroupName(e.target.value)}
              placeholder='Save group (e.g. "Midland truck")'
            />
            <button
              type="button"
              disabled={busy || !groupName.trim()}
              onClick={() => {
                void runAction({
                  action: "save_group",
                  name: groupName.trim(),
                  jarIds: [...selected],
                }).then((ok) => {
                  if (ok) setGroupName("");
                });
              }}
            >
              Save group
            </button>
          </div>
        </section>
      ) : null}

      {notice ? <p className="error">{notice}</p> : null}

      <section className="queue">
        <div className="queue-head">
          <h2>{search ? `Search “${search}”` : groupFilter ? "Group tools" : tab}</h2>
          <span className="muted">{visibleJars.length} tools</span>
        </div>
        {visibleJars.length === 0 ? (
          <p className="muted empty">No jars in this view.</p>
        ) : (
          <ul className="jar-list">
            {visibleJars.map((j) => (
              <JarRow
                key={j.id}
                jar={j}
                checked={selected.has(j.id)}
                onToggle={() => toggleSelect(j.id)}
                onAdvance={() => void runAction({ action: "advance_jars", ids: [j.id] })}
              />
            ))}
          </ul>
        )}
      </section>

      {user.role === "admin" ? (
        <section className="admin-foot">
          <button
            type="button"
            className="ghost"
            disabled={busy}
            onClick={() => void runAction({ action: "clear_samples" })}
          >
            Clear sample tools
          </button>
        </section>
      ) : null}

      <nav className="quick-access" aria-label="Quick access">
        <button
          type="button"
          onClick={() => {
            setScreen("home");
            setSearch("");
            setGroupFilter(null);
            setSelected(new Set());
            setTab("Dirty incoming");
            window.scrollTo({ top: 0, behavior: "smooth" });
          }}
        >
          <strong>Home</strong>
          <span>Queue</span>
        </button>
        <button
          type="button"
          onClick={() => {
            setScreen("home");
            searchRef.current?.focus();
            searchRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
          }}
        >
          <strong>Find</strong>
          <span>A#</span>
        </button>
        <button type="button" className="primary" onClick={() => setScreen("ticket")}>
          <strong>Ticket</strong>
          <span>New</span>
        </button>
        <button
          type="button"
          disabled={busy || selected.size === 0}
          onClick={() => void runAction({ action: "advance_jars", ids: [...selected] })}
        >
          <strong>Advance</strong>
          <span>{selected.size ? `${selected.size}` : "—"}</span>
        </button>
        <button
          type="button"
          className={tab === "Redressed/field ready" && !groupFilter && !search ? "on" : ""}
          onClick={() => {
            setScreen("home");
            setTab("Redressed/field ready");
            setGroupFilter(null);
            setSearch("");
            setSelected(new Set());
            window.scrollTo({ top: 0, behavior: "smooth" });
          }}
        >
          <strong>Ready</strong>
          <span>{counts["Redressed/field ready"] || 0}</span>
        </button>
      </nav>

      {screen !== "home" ? (
        <div className="modal" role="dialog" aria-modal>
          <div className="modal-card">
            <button type="button" className="ghost close" onClick={() => setScreen("home")}>
              Close
            </button>
            {screen === "ticket" ? (
              <>
                <h2>New ticket</h2>
                <label>
                  Direction
                  <select
                    value={ticketDir}
                    onChange={(e) => {
                      const v = e.target.value as TicketDirection;
                      setTicketDir(v);
                      if (v === "Outgoing") setTicketCond("Clean");
                    }}
                  >
                    <option>Incoming</option>
                    <option>Outgoing</option>
                  </select>
                </label>
                <label>
                  Condition
                  <select
                    value={ticketCond}
                    disabled={ticketDir === "Outgoing"}
                    onChange={(e) => setTicketCond(e.target.value as TicketCondition)}
                  >
                    <option>Dirty</option>
                    <option>Clean</option>
                  </select>
                </label>
                <div>
                  <p className="section-label">A# / serials</p>
                  <p className="muted">Add one or paste several (comma / space / new line).</p>
                  {ticketSerials.length > 0 ? (
                    <div className="chip-row">
                      {ticketSerials.map((s) => (
                        <button
                          key={s}
                          type="button"
                          className="chip on"
                          onClick={() => setTicketSerials((prev) => prev.filter((x) => x !== s))}
                        >
                          {s} ×
                        </button>
                      ))}
                    </div>
                  ) : null}
                  <div className="bulk-row">
                    <input
                      value={ticketSerialDraft}
                      onChange={(e) => setTicketSerialDraft(e.target.value.toUpperCase())}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          addTicketSerials(ticketSerialDraft);
                        }
                      }}
                      placeholder="e.g. A-6501, A-6502"
                    />
                    <button type="button" onClick={() => addTicketSerials(ticketSerialDraft)}>
                      Add A#
                    </button>
                  </div>
                </div>
                <label>
                  Location
                  <select value={ticketLoc} onChange={(e) => setTicketLoc(e.target.value)}>
                    {LOCATIONS.map((l) => (
                      <option key={l}>{l}</option>
                    ))}
                  </select>
                </label>
                <label>
                  Bay / stand
                  <input value={ticketBay} onChange={(e) => setTicketBay(e.target.value)} />
                </label>
                <label>
                  Notes
                  <textarea value={ticketNotes} onChange={(e) => setTicketNotes(e.target.value)} />
                </label>
                <label>
                  Photo (optional)
                  <input
                    type="file"
                    accept="image/*"
                    capture="environment"
                    onChange={(e) => setTicketPhoto(e.target.files?.[0] || null)}
                  />
                </label>
                <button
                  type="button"
                  disabled={
                    busy ||
                    (ticketSerials.length === 0 && !parseSerials(ticketSerialDraft).length)
                  }
                  onClick={async () => {
                    setBusy(true);
                    setNotice("");
                    try {
                      const serials = Array.from(
                        new Set([...ticketSerials, ...parseSerials(ticketSerialDraft)]),
                      );
                      if (!serials.length) {
                        setNotice("Add at least one A#");
                        return;
                      }
                      let photoId: string | null = null;
                      if (ticketPhoto) {
                        const form = new FormData();
                        form.append("photo", ticketPhoto);
                        const up = await apiJson<{ id: string }>("/api/photos", {
                          method: "POST",
                          body: form,
                        });
                        photoId = up.id;
                      }
                      const ok = await runAction({
                        action: "save_ticket",
                        serials,
                        direction: ticketDir,
                        condition: ticketCond,
                        location: ticketLoc,
                        bay: ticketBay,
                        notes: ticketNotes,
                        photoId,
                      });
                      if (ok) {
                        setTicketSerials([]);
                        setTicketSerialDraft("");
                        setTicketBay("");
                        setTicketNotes("");
                        setTicketPhoto(null);
                        setScreen("home");
                      }
                    } catch (e) {
                      setNotice(e instanceof Error ? e.message : "Ticket failed");
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  Save ticket
                </button>
              </>
            ) : null}

            {screen === "asset" ? (
              <>
                <h2>New asset (Admin)</h2>
                <label>
                  A#
                  <input
                    value={assetSerial}
                    onChange={(e) => setAssetSerial(e.target.value.toUpperCase())}
                  />
                </label>
                <label>
                  Location
                  <select value={assetLoc} onChange={(e) => setAssetLoc(e.target.value)}>
                    {LOCATIONS.map((l) => (
                      <option key={l}>{l}</option>
                    ))}
                  </select>
                </label>
                <label>
                  Bay
                  <input value={assetBay} onChange={(e) => setAssetBay(e.target.value)} />
                </label>
                <button
                  type="button"
                  disabled={busy || !assetSerial.trim()}
                  onClick={async () => {
                    const ok = await runAction({
                      action: "create_asset",
                      serial: assetSerial.trim(),
                      location: assetLoc,
                      bay: assetBay,
                    });
                    if (ok) {
                      setAssetSerial("");
                      setAssetBay("");
                      setScreen("home");
                    }
                  }}
                >
                  Create asset
                </button>
              </>
            ) : null}
          </div>
        </div>
      ) : null}
    </main>
  );
}

function JarRow({
  jar,
  checked,
  onToggle,
  onAdvance,
}: {
  jar: Jar;
  checked: boolean;
  onToggle: () => void;
  onAdvance: () => void;
}) {
  return (
    <li className={checked ? "jar on" : "jar"}>
      <label className="check">
        <input type="checkbox" checked={checked} onChange={onToggle} />
        <span />
      </label>
      <div className="jar-body">
        <div className="jar-top">
          <strong>{jar.serial}</strong>
          <span className="muted">{jar.status}</span>
        </div>
        <p>
          {jar.jarType} · {jar.mechanism}
        </p>
        <p className="muted">
          {jar.customer} · {jar.location}
          {jar.bay ? ` · ${jar.bay}` : ""}
        </p>
      </div>
      <button type="button" className="ghost" onClick={onAdvance}>
        Advance
      </button>
    </li>
  );
}
