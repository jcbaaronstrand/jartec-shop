"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  HOME_SHOP,
  HOME_TABS,
  LOCATIONS,
  ROUTE_LOCATIONS,
  agingFlag,
  daysInShop,
  type HomeTab,
  type Jar,
  type ShopState,
  type TicketCondition,
  type TicketDirection,
} from "@/lib/types";

type SessionUser = { id: string; name: string; role: "admin" | "tech" | "guest" };

const emptyState: ShopState = { jars: [], tickets: [], groups: [] };

const tabShort: Record<HomeTab, string> = {
  "Dirty incoming": "Dirty",
  Inspection: "Inspect",
  "Build/redress": "Build",
  "Test & quality": "Test",
  "Redressed/field ready": "Ready",
};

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

function formatMoved(j: Jar) {
  if (!j.lastMovedBy) return "";
  const when = j.lastMovedAt ? new Date(j.lastMovedAt) : null;
  const stamp =
    when && Number.isFinite(when.getTime())
      ? when.toLocaleString("en-US", {
          month: "short",
          day: "numeric",
          hour: "numeric",
          minute: "2-digit",
        })
      : "";
  return stamp ? `${j.lastMovedBy} · ${stamp}` : j.lastMovedBy;
}

export default function ShopTracker() {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [boot, setBoot] = useState(true);
  const [pin, setPin] = useState("");
  const [authError, setAuthError] = useState("");
  const [state, setState] = useState<ShopState>(emptyState);
  const [tab, setTab] = useState<HomeTab>("Dirty incoming");
  const [search, setSearch] = useState("");
  const [shopFilter, setShopFilter] = useState<string>("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [groupFilter, setGroupFilter] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [screen, setScreen] = useState<"home" | "logistics" | "scan">("home");

  const [ticketDir, setTicketDir] = useState<TicketDirection>("Incoming");
  const [ticketCond, setTicketCond] = useState<TicketCondition>("Dirty");
  const [ticketSerials, setTicketSerials] = useState<string[]>([]);
  const [ticketSerialDraft, setTicketSerialDraft] = useState("");
  const [ticketLoc, setTicketLoc] = useState<string>(ROUTE_LOCATIONS[0]);
  const [ticketBay, setTicketBay] = useState("");
  const [ticketNotes, setTicketNotes] = useState("");
  const [ticketPhoto, setTicketPhoto] = useState<File | null>(null);

  const [bulkBay, setBulkBay] = useState("");
  const [groupName, setGroupName] = useState("");
  const [scanTarget, setScanTarget] = useState<"find" | "logistics">("find");
  const [scanError, setScanError] = useState("");

  const searchRef = useRef<HTMLInputElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const scanLoopRef = useRef<number | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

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

  useEffect(() => {
    try {
      const saved = localStorage.getItem("jartec-shop-filter");
      if (saved && (LOCATIONS as readonly string[]).includes(saved)) setShopFilter(saved);
    } catch {
      /* ignore */
    }
  }, []);

  const scopedJars = useMemo(() => {
    if (!shopFilter) return state.jars;
    return state.jars.filter((j) => j.location === shopFilter);
  }, [state.jars, shopFilter]);

  const counts = useMemo(() => {
    const map: Record<string, number> = {};
    for (const t of HOME_TABS) map[t] = 0;
    for (const j of scopedJars) map[j.status] = (map[j.status] || 0) + 1;
    return map;
  }, [scopedJars]);

  const aging = useMemo(() => {
    let agingCount = 0;
    let overdueCount = 0;
    for (const j of scopedJars) {
      const flag = agingFlag(j.receivedAt);
      if (flag === "Overdue") overdueCount += 1;
      else if (flag === "Aging") agingCount += 1;
    }
    return { agingCount, overdueCount };
  }, [scopedJars]);

  const visibleJars = useMemo(() => {
    const q = search.trim().toUpperCase();
    let list = scopedJars;
    if (q) {
      return list.filter(
        (j) =>
          j.serial.toUpperCase().includes(q) ||
          j.customer.toUpperCase().includes(q) ||
          j.bay.toUpperCase().includes(q) ||
          j.location.toUpperCase().includes(q),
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
  }, [scopedJars, state.groups, tab, search, groupFilter]);

  const readyCount = useMemo(
    () => scopedJars.filter((j) => j.status === "Redressed/field ready").length,
    [scopedJars],
  );

  function stopScan() {
    if (scanLoopRef.current != null) {
      window.cancelAnimationFrame(scanLoopRef.current);
      scanLoopRef.current = null;
    }
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
  }

  useEffect(() => () => stopScan(), []);

  function applyScan(raw: string) {
    const serial = raw.trim().toUpperCase();
    if (!serial) return;
    if (scanTarget === "logistics") {
      addTicketSerials(serial);
      setScreen("logistics");
      setNotice(`Scanned ${serial}`);
    } else {
      setSearch(serial);
      setGroupFilter(null);
      setScreen("home");
      setNotice(`Find ${serial}`);
      window.setTimeout(() => searchRef.current?.focus(), 50);
    }
    stopScan();
  }

  async function startScan(target: "find" | "logistics") {
    setScanTarget(target);
    setScanError("");
    setScreen("scan");
    stopScan();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: "environment" } },
        audio: false,
      });
      streamRef.current = stream;
      const video = videoRef.current;
      if (!video) return;
      video.srcObject = stream;
      await video.play();

      const Detector = (window as unknown as { BarcodeDetector?: new (opts: { formats: string[] }) => {
        detect: (source: HTMLVideoElement) => Promise<Array<{ rawValue: string }>>;
      } }).BarcodeDetector;

      if (!Detector) {
        setScanError("Live scan needs Chrome/Edge. Type or paste the A# below, or use a wedge scanner.");
        return;
      }

      const detector = new Detector({
        formats: ["code_128", "code_39", "ean_13", "ean_8", "qr_code", "upc_a", "upc_e"],
      });

      const tick = async () => {
        if (!videoRef.current || videoRef.current.readyState < 2) {
          scanLoopRef.current = window.requestAnimationFrame(() => {
            void tick();
          });
          return;
        }
        try {
          const codes = await detector.detect(videoRef.current);
          if (codes[0]?.rawValue) {
            applyScan(codes[0].rawValue);
            return;
          }
        } catch {
          /* keep looping */
        }
        scanLoopRef.current = window.requestAnimationFrame(() => {
          void tick();
        });
      };
      void tick();
    } catch {
      setScanError("Camera blocked. Allow camera, or type the A#.");
    }
  }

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

  async function signInGuest() {
    setAuthError("");
    setBusy(true);
    try {
      const res = await apiJson<{ user: SessionUser }>("/api/auth", {
        method: "POST",
        body: JSON.stringify({ action: "guest" }),
      });
      setUser(res.user);
      setPin("");
      setSelected(new Set());
      await refresh();
    } catch (e) {
      setAuthError(e instanceof Error ? e.message : "Guest sign-in failed");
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
      const res = await apiJson<{ state?: ShopState; shipped?: number; error?: string }>("/api/shop", {
        method: "POST",
        body: JSON.stringify(body),
      });
      if (res.state) setState(res.state);
      else await refresh();
      setSelected(new Set());
      if (typeof res.shipped === "number") setNotice(`Shipped ${res.shipped} Ready tool(s)`);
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

  const isGuest = user?.role === "guest";
  const isAdmin = user?.role === "admin";
  const canMutateBoard = Boolean(user && user.role !== "guest");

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
          <button
            type="button"
            className="guest-enter"
            disabled={busy}
            onClick={() => void signInGuest()}
          >
            Continue as Guest
          </button>
          <p className="muted guest-hint">View board · Logistics tickets (Incoming/Outgoing Dirty or Clean) only</p>
        </div>
      </main>
    );
  }

  return (
    <main className="shell">
      <header className="app-bar">
        <div>
          <p className="brand">JARTEC</p>
          <p className="muted">
            {user.name.split(" ")[0]} ·{" "}
            {user.role === "admin" ? "Admin" : user.role === "guest" ? "Guest (view + tickets)" : "Tech"}
          </p>
        </div>
        <div className="app-bar-actions">
          <button type="button" className="ghost desk-only" onClick={() => void refresh()} disabled={busy}>
            Sync
          </button>
          <button type="button" className="ghost" onClick={() => void signOut()}>
            Out
          </button>
        </div>
      </header>

      <div className="shop-filter">
        <label>
          <span className="section-label">Shop</span>
          <select
            value={shopFilter}
            onChange={(e) => {
              const v = e.target.value;
              setShopFilter(v);
              try {
                if (v) localStorage.setItem("jartec-shop-filter", v);
                else localStorage.removeItem("jartec-shop-filter");
              } catch {
                /* ignore */
              }
              setSelected(new Set());
            }}
            aria-label="Shop location filter"
          >
            <option value="">All shops</option>
            {LOCATIONS.map((l) => (
              <option key={l} value={l}>
                {l}
              </option>
            ))}
          </select>
        </label>
      </div>

      {(aging.agingCount > 0 || aging.overdueCount > 0) && (
        <section className="aging-strip" aria-live="polite">
          {aging.overdueCount > 0 ? (
            <button
              type="button"
              className="aging overdue"
              onClick={() => {
                setSearch("");
                setGroupFilter(null);
                setNotice(`${aging.overdueCount} overdue (21+ days)`);
              }}
            >
              <strong>{aging.overdueCount}</strong>
              <span>Overdue 21d+</span>
            </button>
          ) : null}
          {aging.agingCount > 0 ? (
            <button
              type="button"
              className="aging warn"
              onClick={() => {
                setSearch("");
                setGroupFilter(null);
                setNotice(`${aging.agingCount} aging (14–20 days)`);
              }}
            >
              <strong>{aging.agingCount}</strong>
              <span>Aging 14d+</span>
            </button>
          ) : null}
        </section>
      )}

      <div className="search-row with-scan">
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
        <button type="button" className="scan-btn" onClick={() => void startScan("find")}>
          Scan
        </button>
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

      {canMutateBoard && tab === "Redressed/field ready" && !search && !groupFilter ? (
        <section className="ship-ready">
          <button
            type="button"
            disabled={busy || readyCount === 0}
            onClick={() =>
              void runAction({
                action: "ship_ready",
                location: shopFilter || undefined,
                ids: selected.size
                  ? [...selected]
                  : scopedJars.filter((j) => j.status === "Redressed/field ready").map((j) => j.id),
              })
            }
          >
            Ship Ready list{readyCount ? ` (${selected.size || readyCount})` : ""}
          </button>
          <p className="muted">Creates outgoing clean tickets and clears those tools from the board.</p>
        </section>
      ) : null}

      {isGuest ? (
        <p className="muted guest-banner">Guest mode — view only. Use Logistics to create Incoming/Outgoing Dirty or Clean tickets.</p>
      ) : null}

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
                  if (canMutateBoard) setSelected(new Set(g.jarIds));
                }}
              >
                {g.name} ({g.jarIds.length})
              </button>
            ))}
            {canMutateBoard && groupFilter ? (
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

      {canMutateBoard && selected.size > 0 ? (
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
            <input value={bulkBay} onChange={(e) => setBulkBay(e.target.value)} placeholder="Set bay" />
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

      {notice ? <p className="notice">{notice}</p> : null}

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
                selectable={canMutateBoard}
                onToggle={() => toggleSelect(j.id)}
                onAdvance={
                  canMutateBoard
                    ? () => void runAction({ action: "advance_jars", ids: [j.id] })
                    : undefined
                }
              />
            ))}
          </ul>
        )}
      </section>

      {isAdmin ? (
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
        <button type="button" className="primary" onClick={() => setScreen("logistics")}>
          <strong>Logistics</strong>
          <span>Ticket</span>
        </button>
        {canMutateBoard ? (
          <button
            type="button"
            disabled={busy || selected.size === 0}
            onClick={() => void runAction({ action: "advance_jars", ids: [...selected] })}
          >
            <strong>Advance</strong>
            <span>{selected.size ? `${selected.size}` : "—"}</span>
          </button>
        ) : (
          <button type="button" disabled title="Staff only">
            <strong>Advance</strong>
            <span>Guest</span>
          </button>
        )}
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
            <button
              type="button"
              className="ghost close"
              onClick={() => {
                stopScan();
                setScreen("home");
              }}
            >
              Close
            </button>

            {screen === "scan" ? (
              <>
                <h2>Scan A#</h2>
                <p className="muted">Point at the nameplate barcode / QR. Or type below.</p>
                <video ref={videoRef} className="scan-video" muted playsInline />
                {scanError ? <p className="error">{scanError}</p> : null}
                <label>
                  Manual / wedge scanner
                  <input
                    autoFocus
                    placeholder="Scan or type A#"
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        applyScan((e.target as HTMLInputElement).value);
                        (e.target as HTMLInputElement).value = "";
                      }
                    }}
                  />
                </label>
              </>
            ) : null}

            {screen === "logistics" ? (
              <>
                <h2>Logistics</h2>
                <p className="muted">
                  Create an incoming or outgoing ticket. Add multiple tools (A#) on one ticket.
                </p>
                {isGuest ? (
                  <p className="muted">Guest: Incoming or Outgoing, Dirty or Clean only.</p>
                ) : null}
                <label>
                  Direction
                  <select
                    value={ticketDir}
                    onChange={(e) => {
                      const v = e.target.value as TicketDirection;
                      setTicketDir(v);
                      if (v === "Outgoing" && !isGuest) setTicketCond("Clean");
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
                    disabled={ticketDir === "Outgoing" && !isGuest}
                    onChange={(e) => setTicketCond(e.target.value as TicketCondition)}
                  >
                    <option>Dirty</option>
                    <option>Clean</option>
                  </select>
                </label>
                <div className="ticket-tools">
                  <p className="section-label">Tools on this ticket</p>
                  <p className="muted">
                    Add as many A#s as you need — type one and tap Add, paste a list, or scan.
                  </p>
                  {ticketSerials.length > 0 ? (
                    <>
                      <p className="ticket-tools-count">
                        <strong>{ticketSerials.length}</strong> tool{ticketSerials.length === 1 ? "" : "s"} added
                      </p>
                      <div className="chip-row">
                        {ticketSerials.map((s) => (
                          <button
                            key={s}
                            type="button"
                            className="chip on"
                            onClick={() => setTicketSerials((prev) => prev.filter((x) => x !== s))}
                            aria-label={`Remove ${s}`}
                          >
                            {s} ×
                          </button>
                        ))}
                      </div>
                      <button
                        type="button"
                        className="link"
                        onClick={() => setTicketSerials([])}
                      >
                        Clear all tools
                      </button>
                    </>
                  ) : (
                    <p className="muted">No tools yet — add the first A# below.</p>
                  )}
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
                      placeholder="A-6501 or A-6501, A-6502, A-6503"
                      aria-label="Add tool A numbers"
                    />
                    <button type="button" onClick={() => addTicketSerials(ticketSerialDraft)}>
                      Add tools
                    </button>
                    <button type="button" className="ghost" onClick={() => void startScan("logistics")}>
                      Scan
                    </button>
                  </div>
                </div>
                <label>
                  {ticketDir === "Incoming" ? "Coming from" : "Going to"}
                  <select
                    value={ticketLoc}
                    onChange={(e) => setTicketLoc(e.target.value)}
                    aria-label={
                      ticketDir === "Incoming"
                        ? "Location tools are coming from"
                        : "Location tools are going to"
                    }
                  >
                    {ROUTE_LOCATIONS.map((l) => (
                      <option key={l} value={l}>
                        {l}
                      </option>
                    ))}
                  </select>
                </label>
                <p className="muted">
                  Shop floor stays <strong>{HOME_SHOP}</strong>
                  {ticketDir === "Incoming"
                    ? " — pick where these tools are arriving from."
                    : " — pick where these tools are shipping to."}
                </p>
                <label>
                  Bay / stand at {HOME_SHOP}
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
                    busy || (ticketSerials.length === 0 && !parseSerials(ticketSerialDraft).length)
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
                  {(() => {
                    const n = new Set([...ticketSerials, ...parseSerials(ticketSerialDraft)]).size;
                    return n > 1 ? `Save ticket (${n} tools)` : "Save ticket";
                  })()}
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
  selectable = true,
  onToggle,
  onAdvance,
}: {
  jar: Jar;
  checked: boolean;
  selectable?: boolean;
  onToggle: () => void;
  onAdvance?: () => void;
}) {
  const days = daysInShop(jar.receivedAt);
  const flag = agingFlag(jar.receivedAt);
  const moved = formatMoved(jar);
  return (
    <li className={checked ? "jar on" : "jar"}>
      {selectable ? (
        <label className="check">
          <input type="checkbox" checked={checked} onChange={onToggle} />
          <span />
        </label>
      ) : (
        <span className="check" aria-hidden />
      )}
      <div className="jar-body">
        <div className="jar-top">
          <strong>
            {jar.serial}
            {flag ? <em className={flag === "Overdue" ? "flag overdue" : "flag aging"}> · {flag}</em> : null}
          </strong>
          <span className="muted">{jar.status}</span>
        </div>
        <p>
          {jar.jarType} · {jar.mechanism} · {days}d
        </p>
        <p className="muted">
          {jar.customer} · {jar.location}
          {jar.bay ? ` · ${jar.bay}` : ""}
        </p>
        {moved ? <p className="moved">Last: {moved}</p> : null}
      </div>
      {onAdvance ? (
        <button type="button" className="ghost" onClick={onAdvance}>
          Advance
        </button>
      ) : (
        <span className="muted" style={{ fontSize: "0.75rem" }}>
          View
        </span>
      )}
    </li>
  );
}
