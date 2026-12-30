"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Asset, TrackerData, TrackerUser } from "@/lib/tracker";
import type { Part, PartPick } from "@/lib/partsTypes";
import { ApiError, Modal, TrackerContext, api, post, type Body } from "./common";
import { Jartrak } from "./Jartrak";
import { ShopFloor, type ShopView } from "./ShopFloor";
import { FloorQueue } from "./FloorQueue";
import { Admin, Approvals } from "./Admin";
import { ToolDetail } from "./ToolDetail";

const PAGES = ["JARTRAK", "SHOP FLOOR", "FLOOR QUEUE", "FIELD OPS", "ASSET ADMIN"] as const;
type Page = (typeof PAGES)[number];

const EMPTY: TrackerData = {
  assets: [], tickets: [], approvals: [], board: [], activity: [], legacyGuestRequests: [],
};

const IDLE_MS = 10 * 60 * 1000;

function Keypad({ onSubmit, busy, error }: {
  onSubmit: (pin: string) => void;
  busy: boolean;
  error: string;
}) {
  const [pin, setPin] = useState("");
  const submitRef = useRef(onSubmit);
  submitRef.current = onSubmit;

  useEffect(() => {
    if (pin.length === 4) {
      submitRef.current(pin);
      setPin("");
    }
  }, [pin]);

  return (
    <div>
      <div className="pin-dots" aria-label={`${pin.length} of 4 digits entered`}>
        {[0, 1, 2, 3].map((i) => <span key={i} className={i < pin.length ? "on" : ""} />)}
      </div>
      <input
        className="jt-pin-input"
        aria-label="Enter PIN"
        type="password"
        inputMode="numeric"
        autoComplete="off"
        maxLength={4}
        value={pin}
        disabled={busy}
        onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 4))}
      />
      <div className="keypad">
        {["1", "2", "3", "4", "5", "6", "7", "8", "9", "C", "0", "⌫"].map((k) => (
          <button type="button" key={k} disabled={busy} aria-label={k === "C" ? "Clear" : k === "⌫" ? "Backspace" : k}
            onClick={() => {
              if (k === "C") setPin("");
              else if (k === "⌫") setPin((p) => p.slice(0, -1));
              else setPin((p) => (p.length < 4 ? p + k : p));
            }}>{k}</button>
        ))}
      </div>
      {error ? <p className="error" role="alert">{error}</p> : null}
    </div>
  );
}

export default function TrackerApp() {
  const [user, setUser] = useState<TrackerUser | null>(null);
  const [boot, setBoot] = useState(true);
  const [authError, setAuthError] = useState("");
  const [authBusy, setAuthBusy] = useState(false);
  const [data, setData] = useState<TrackerData>(EMPTY);
  const [page, setPage] = useState<Page>("JARTRAK");
  const [shopView, setShopView] = useState<ShopView>("whiteboard");
  const [partsSerial, setPartsSerial] = useState("");
  const [detail, setDetail] = useState<string | null>(null);
  const [ticket, setTicket] = useState<{ asset?: Asset; direction?: "Incoming" | "Outgoing"; key: number } | null>(null);
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null);

  useEffect(() => {
    if (!notice || notice.error) return;
    const id = window.setTimeout(() => setNotice(null), 6000);
    return () => window.clearTimeout(id);
  }, [notice]);
  const [online, setOnline] = useState(true);
  const [pinPrompt, setPinPrompt] = useState<{ error: string; busy: boolean } | null>(null);

  const userRef = useRef<TrackerUser | null>(null);
  const pinResolver = useRef<((pin: string | null) => void) | null>(null);
  const generation = useRef(0);

  const setCurrentUser = useCallback((u: TrackerUser | null) => {
    userRef.current = u;
    setUser(u);
  }, []);

  const notify = useCallback((text: string, error = false) => {
    setNotice({ text, error });
  }, []);

  const refresh = useCallback(async () => {
    const gen = generation.current;
    if (!userRef.current) return;
    try {
      const next = await api<TrackerData>("/api/tracker");
      if (gen === generation.current && userRef.current) {
        setData(next);
        setOnline(true);
      }
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        generation.current++;
        setCurrentUser(null);
        setData(EMPTY);
      } else {
        setOnline(false);
      }
    }
  }, [setCurrentUser]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const me = await api<{ user: TrackerUser | null }>("/api/auth");
        if (cancelled) return;
        // The shop TV can remain on the guest display. Personnel sign in each time they open the app.
        if (me.user?.role === "guest") {
          setCurrentUser(me.user);
          setPage("FLOOR QUEUE");
          await refresh();
        } else if (me.user) {
          await post("/api/auth", { action: "logout" });
        }
      } catch {
        // Show the sign-in screen.
      } finally {
        if (!cancelled) setBoot(false);
      }
    })();
    return () => { cancelled = true; };
  }, [refresh, setCurrentUser]);

  useEffect(() => {
    if (!user) return;
    const id = window.setInterval(() => void refresh(), 8000);
    const onOnline = () => void refresh();
    const onOffline = () => setOnline(false);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.clearInterval(id);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, [user, refresh]);

  const signOut = useCallback(async () => {
    try {
      await post("/api/auth", { action: "logout" });
    } catch {
      // Clear the local view even if the network is unavailable.
    }
    generation.current++;
    setCurrentUser(null);
    setData(EMPTY);
    setDetail(null);
    setTicket(null);
    setNotice(null);
    pinResolver.current?.(null);
    pinResolver.current = null;
    setPinPrompt(null);
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
  }, [setCurrentUser]);

  useEffect(() => {
    if (!user || user.role === "guest") return;
    let timer = window.setTimeout(() => void signOut(), IDLE_MS);
    const reset = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void signOut(), IDLE_MS);
    };
    const events = ["pointerdown", "keydown", "touchstart"] as const;
    events.forEach((e) => window.addEventListener(e, reset, { passive: true }));
    return () => {
      window.clearTimeout(timer);
      events.forEach((e) => window.removeEventListener(e, reset));
    };
  }, [user, signOut]);

  async function signIn(body: Body) {
    setAuthBusy(true);
    setAuthError("");
    try {
      const r = await post<{ user: TrackerUser }>("/api/auth", body);
      generation.current++;
      setCurrentUser(r.user);
      setPage(r.user.role === "guest" ? "FLOOR QUEUE" : r.user.role === "tech" ? "SHOP FLOOR" : "JARTRAK");
      setShopView("whiteboard");
      await refresh();
    } catch (e) {
      setAuthError(e instanceof Error ? e.message : "Wrong PIN");
    } finally {
      setAuthBusy(false);
    }
  }

  function askPin(error = ""): Promise<string | null> {
    return new Promise((resolve) => {
      pinResolver.current = resolve;
      setPinPrompt({ error, busy: false });
    });
  }

  const withPin = useCallback(async <T,>(send: (pin?: string) => Promise<T>): Promise<T> => {
    const current = userRef.current;
    if (!current) throw new Error("Sign in required");
    if (current.role === "guest") return send();
    let error = "";
    try {
      for (;;) {
        const pin = await askPin(error);
        if (pin === null) throw new ApiError("Cancelled", 0);
        setPinPrompt({ error: "", busy: true });
        try {
          return await send(pin);
        } catch (e) {
          if (e instanceof ApiError && e.pinRequired) {
            error = e.message;
            continue;
          }
          throw e;
        }
      }
    } finally {
      setPinPrompt(null);
      pinResolver.current = null;
    }
  }, []);

  const act = useCallback(async (body: Body): Promise<boolean> => {
    try {
      if (!navigator.onLine) throw new Error("You are offline. Reconnect to save this change.");
      const r = await withPin((pin) =>
        post<{ message?: string; data: TrackerData; user: TrackerUser }>("/api/tracker", { ...body, pin }),
      );
      if (userRef.current && r.user.id !== userRef.current.id) {
        generation.current++;
        setCurrentUser(r.user);
        if (r.user.role !== "admin") setPage((p) => (p === "ASSET ADMIN" ? "SHOP FLOOR" : p));
      }
      setData(r.data);
      setOnline(true);
      notify(r.message || "Saved.");
      return true;
    } catch (e) {
      if (e instanceof ApiError && e.status === 0) return false;
      notify(e instanceof Error ? e.message : "Could not save the change.", true);
      return false;
    }
  }, [notify, setCurrentUser, withPin]);

  const partsAction = useCallback(async (body: Body) => {
    const r = await withPin((pin) =>
      post<{ parts: Part[]; picks: PartPick[]; user?: TrackerUser }>("/api/parts", { ...body, pin }),
    );
    if (r.user && userRef.current && r.user.id !== userRef.current.id) {
      generation.current++;
      setCurrentUser(r.user);
    }
    return r;
  }, [setCurrentUser, withPin]);

  function navigate(next: Page) {
    if (next === "FIELD OPS") return;
    if (next === "ASSET ADMIN" && user?.role !== "admin") return;
    setPage(next);
    setDetail(null);
    setNotice(null);
    window.scrollTo({ top: 0 });
  }

  const closeDetail = useCallback(() => setDetail(null), []);

  if (boot) return <main className="shell"><p className="muted">Loading shop…</p></main>;

  if (!user) {
    return (
      <main className="shell signin">
        <div className="signin-card">
          <p className="brand">JARTEC</p>
          <h1>Jar Tracker</h1>
          <p className="muted">Shop PIN — digits stay hidden</p>
          <Keypad onSubmit={(pin) => void signIn({ pin })} busy={authBusy} error={authError} />
          <button type="button" className="guest-enter" disabled={authBusy} onClick={() => void signIn({ action: "guest" })}>
            Continue as Guest
          </button>
          <p className="guest-hint">View the shop floor queue and inventory</p>
        </div>
      </main>
    );
  }

  const staff = user.role === "admin" || user.role === "tech";
  const admin = user.role === "admin";

  return (
    <TrackerContext.Provider value={{
      user, data, staff, admin, act, refresh, notify, partsAction, withPin,
      syncUser: (next) => {
        if (userRef.current && next.id !== userRef.current.id) {
          generation.current++;
          setCurrentUser(next);
          if (next.role !== "admin") setPage((p) => (p === "ASSET ADMIN" ? "SHOP FLOOR" : p));
          void refresh();
        }
      },
      openTool: setDetail,
      startTicket: (asset, direction) => {
        setTicket({ asset, direction, key: Date.now() });
        setPage("JARTRAK");
        window.scrollTo({ top: 0 });
      },
      openParts: (serial = "") => {
        setPartsSerial(serial);
        setShopView("parts");
        setPage("SHOP FLOOR");
        window.scrollTo({ top: 0 });
      },
    }}>
      <main className="shell jt-app">
        <header className="app-bar">
          <div>
            <p className="brand">JARTEC</p>
            <p className="muted">
              {user.name.split(" ")[0]} · {admin ? "Admin" : user.role === "guest" ? "Guest" : user.role === "yard" ? "Yard" : "Tech"}
            </p>
          </div>
          <div className="app-bar-actions">
            <span className={`jt-connection ${online ? "" : "offline"}`}>{online ? "Online" : "Offline"}</span>
            <button type="button" className="ghost" onClick={() => void signOut()}>Out</button>
          </div>
        </header>

        <div className="jt-row between jt-title">
          <h1>{page}</h1>
          <span className="jt-muted">McLoud Jar Division</span>
        </div>

        {notice ? (
          <div className={`jt-notice ${notice.error ? "error" : ""}`} role={notice.error ? "alert" : "status"}>
            <span>{notice.text}</span>
            <button type="button" aria-label="Dismiss message" onClick={() => setNotice(null)}>×</button>
          </div>
        ) : null}

        {page === "JARTRAK" ? (
          <>
            <Jartrak key={ticket?.key || 0} initialTicket={ticket} />
            {user.role === "tech" && (data.approvals.some((a) => a.status === "pending") || data.legacyGuestRequests.some((a) => a.status === "pending")) ? (
              <div className="jt-top"><Approvals /></div>
            ) : null}
            {user.role === "guest" && data.approvals.length ? (
              <section className="jt-card jt-top">
                <h2>Your submitted tickets</h2>
                <ul className="jt-feed">
                  {data.approvals.map((a) => <li key={a.id}><strong>{a.serial}</strong><span>{a.status}</span></li>)}
                </ul>
              </section>
            ) : null}
          </>
        ) : null}
        {page === "SHOP FLOOR" ? <ShopFloor view={shopView} setView={(v) => { setShopView(v); setNotice(null); }} partsSerial={partsSerial} /> : null}
        {page === "FLOOR QUEUE" ? <FloorQueue /> : null}
        {page === "ASSET ADMIN" && admin ? <Admin /> : null}

        <nav className="quick-access jar-dock" aria-label="Quick access">
          <svg className="jar-shape" viewBox="0 0 1000 120" preserveAspectRatio="none" aria-hidden="true">
            {/* Box / female thread on the left, smaller than the tool body. */}
            <path d="M18 38 H78 V28 H118 V92 H78 V82 H18 Z" />
            <path className="jar-box" d="M28 46 H70 V74 H28 Z" />
            <path className="jar-thread" d="M34 50 H64 M34 56 H64 M34 62 H64 M34 68 H64" />
            {/* Body sections, threaded together. */}
            <path d="M118 10 H882 V110 H118 Z" />
            <circle className="jar-weep" cx="348" cy="96" r="2.4" />
            {/* Pin / male thread on the right, smaller than the tool body. */}
            <path d="M882 28 H922 V38 H982 V82 H922 V92 H882 Z" />
            <path className="jar-thread" d="M930 44 V76 M940 44 V76 M950 44 V76 M960 44 V76 M970 44 V76" />
          </svg>
          {PAGES.map((p) => {
            const disabled = p === "FIELD OPS" || (p === "ASSET ADMIN" && !admin);
            const subtitle =
              p === "FIELD OPS" ? "Coming later" :
              p === "ASSET ADMIN" ? (admin ? "Admin" : "Admin only") :
              p === "JARTRAK" ? "Tools & tickets" :
              p === "SHOP FLOOR" ? "Work" : "Overview";
            return (
              <button type="button" key={p} className={page === p ? "on" : ""} aria-current={page === p ? "page" : undefined}
                disabled={disabled} title={disabled ? subtitle : undefined} onClick={() => navigate(p)}>
                <strong>{p}</strong>
                <span>{subtitle}</span>
              </button>
            );
          })}
        </nav>

        {detail ? <ToolDetail id={detail} onClose={closeDetail} /> : null}
        {pinPrompt ? (
          <div className="jt-pin-layer">
            <Modal title="Confirm with your PIN" onClose={() => {
              if (pinPrompt.busy) return;
              pinResolver.current?.(null);
              pinResolver.current = null;
              setPinPrompt(null);
            }}>
              <p className="jt-muted">Enter your own PIN. This action will be recorded under your name.</p>
              <Keypad
                busy={pinPrompt.busy}
                error={pinPrompt.error}
                onSubmit={(pin) => {
                  const resolve = pinResolver.current;
                  pinResolver.current = null;
                  resolve?.(pin);
                }}
              />
            </Modal>
          </div>
        ) : null}
      </main>
    </TrackerContext.Provider>
  );
}
