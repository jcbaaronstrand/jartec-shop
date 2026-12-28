"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FORM_LABELS, defaultFormFields, type FormKind } from "@/lib/forms";
import {
  PART_CATEGORIES,
  type Part,
  type PartCategory,
  type PartPick,
} from "@/lib/partsTypes";
import {
  HOME_SHOP,
  HOME_TABS,
  JAR_TYPES,
  MECHANISMS,
  ROUTE_LOCATIONS,
  agingFlag,
  daysInShop,
  type HomeTab,
  type Jar,
  type ShopState,
  type Ticket,
  type TicketCondition,
  type TicketDirection,
  type TicketToolInput,
} from "@/lib/types";
import { enqueueAction, flushQueue, loadQueue } from "@/lib/offlineQueue";
import GuestTicketRequests from "@/components/GuestTicketRequests";

const QUICK_ACCESS_TITLES = [
  "JARTRAK",
  "SHOP FLOOR",
  "FLOOR QUEUE",
  "FIELD OPS",
  "ADMIN ASSET",
] as const;
type QuickAccessTitle = (typeof QUICK_ACCESS_TITLES)[number];

type SessionUser = { id: string; name: string; role: "admin" | "tech" | "yard" | "guest" };
type TicketTool = TicketToolInput & { serial: string };

const emptyState: ShopState = { jars: [], tickets: [], groups: [], audit: [] };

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
  const [quickPage, setQuickPage] = useState<QuickAccessTitle>("FLOOR QUEUE");
  const adminRef = useRef<HTMLElement>(null);
  const [tab, setTab] = useState<HomeTab>("Dirty incoming");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [queuedCount, setQueuedCount] = useState(0);
  const [slipTickets, setSlipTickets] = useState<Ticket[] | null>(null);
  const [shipDest, setShipDest] = useState<string>(ROUTE_LOCATIONS[0]);
  const [groupFilter, setGroupFilter] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [screen, setScreen] = useState<"home" | "logistics" | "scan" | "parts">("home");
  const [parts, setParts] = useState<Part[]>([]);
  const [partPicks, setPartPicks] = useState<PartPick[]>([]);
  const [partsQuery, setPartsQuery] = useState("");
  const [partsCategory, setPartsCategory] = useState<PartCategory | "All">("All");
  const [partsSerial, setPartsSerial] = useState("");
  const [partsBusyId, setPartsBusyId] = useState<string | null>(null);

  const [ticketDir, setTicketDir] = useState<TicketDirection>("Incoming");
  const [ticketCond, setTicketCond] = useState<TicketCondition>("Dirty");
  const [ticketTools, setTicketTools] = useState<TicketTool[]>([]);
  const [ticketSerialDraft, setTicketSerialDraft] = useState("");
  const [ticketJarType, setTicketJarType] = useState<string>(JAR_TYPES[0]);
  const [ticketMech, setTicketMech] = useState<string>(MECHANISMS[0]);
  const [ticketLoc, setTicketLoc] = useState<string>(ROUTE_LOCATIONS[0]);
  const [ticketBay, setTicketBay] = useState("");
  const [ticketNotes, setTicketNotes] = useState("");
  const [ticketPhoto, setTicketPhoto] = useState<File | null>(null);
  const [ticketCustomer, setTicketCustomer] = useState("");
  const [ticketJob, setTicketJob] = useState("");
  const [ticketReturn, setTicketReturn] = useState("");
  const [handoffDraft, setHandoffDraft] = useState("");
  const [formKind, setFormKind] = useState<FormKind>("torque_log");
  const [formJarId, setFormJarId] = useState("");
  const [formFields, setFormFields] = useState<Record<string, string>>(defaultFormFields("torque_log"));
  const [detailJarId, setDetailJarId] = useState<string | null>(null);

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
        if (me.user) {
          await refresh();
          const inv = await apiJson<{ parts: Part[]; picks: PartPick[] }>("/api/parts");
          if (!cancelled) {
            setParts(inv.parts);
            setPartPicks(inv.picks);
          }
        }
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
    setQueuedCount(loadQueue().length);
    const onOnline = () => {
      void flushPending();
    };
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user]);

  const scopedJars = useMemo(() => state.jars, [state.jars]);

  const counts = useMemo(() => {
    const map: Record<string, number> = {};
    for (const t of HOME_TABS) map[t] = 0;
    for (const j of scopedJars) map[j.status] = (map[j.status] || 0) + 1;
    return map;
  }, [scopedJars]);

  const partsTool = useMemo(() => {
    const serial = partsSerial.trim().toUpperCase();
    if (!serial) return null;
    return scopedJars.find((j) => j.serial.toUpperCase() === serial) || null;
  }, [partsSerial, scopedJars]);

  const visibleParts = useMemo(() => {
    const q = partsQuery.trim().toUpperCase();
    return parts
      .filter((p) => (partsCategory === "All" ? true : p.category === partsCategory))
      .filter((p) => {
        if (!q) return true;
        return (
          p.sku.toUpperCase().includes(q) ||
          p.name.toUpperCase().includes(q) ||
          p.binLocation.toUpperCase().includes(q)
        );
      })
      .filter((p) => {
        if (!partsTool) return true;
        const typeOk = p.jarType === "Any" || p.jarType === partsTool.jarType;
        const mechOk = p.mechanism === "Any" || p.mechanism === partsTool.mechanism;
        return typeOk && mechOk;
      })
      .sort((a, b) => {
        const aLow = a.qtyOnHand <= a.reorderAt ? 0 : 1;
        const bLow = b.qtyOnHand <= b.reorderAt ? 0 : 1;
        if (aLow !== bLow) return aLow - bLow;
        return a.name.localeCompare(b.name);
      });
  }, [parts, partsCategory, partsQuery, partsTool]);

  const lowPartsCount = useMemo(
    () => parts.filter((p) => p.qtyOnHand <= p.reorderAt).length,
    [parts],
  );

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
    const list = scopedJars;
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
    setNotice("");
    setSlipTickets(null);
    setParts([]);
    setPartPicks([]);
    setDetailJarId(null);
    setScreen("home");
    setQuickPage("FLOOR QUEUE");
  }

  async function runAction(body: Record<string, unknown>) {
    setBusy(true);
    setNotice("");
    try {
      if (!navigator.onLine) {
        enqueueAction(body);
        setQueuedCount(loadQueue().length);
        setNotice("Offline — action queued. Will sync when back online.");
        return true;
      }
      const res = await apiJson<{
        state?: ShopState;
        shipped?: number;
        tickets?: Ticket[];
        pending?: boolean;
        error?: string;
      }>("/api/shop", {
        method: "POST",
        body: JSON.stringify(body),
      });
      if (res.state) setState(res.state);
      else await refresh();
      setSelected(new Set());
      if (typeof res.shipped === "number") setNotice(`Shipped ${res.shipped} Ready tool(s)`);
      if (res.tickets?.length) setSlipTickets(res.tickets);
      if (res.pending) setNotice("Ticket submitted — waiting for staff approval.");
      void flushPending();
      return true;
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Action failed";
      if (!navigator.onLine || /failed to fetch|network/i.test(msg)) {
        enqueueAction(body);
        setQueuedCount(loadQueue().length);
        setNotice("Network issue — action queued for retry.");
        return true;
      }
      setNotice(msg);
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
    setTicketTools((prev) => {
      const seen = new Set(prev.map((t) => t.serial));
      const merged = prev.slice();
      for (const s of next) {
        if (!seen.has(s)) {
          seen.add(s);
          merged.push({ serial: s, jarType: ticketJarType, mechanism: ticketMech });
        }
      }
      return merged;
    });
    setTicketSerialDraft("");
    setNotice("");
  }

  function updateTicketTool(serial: string, patch: Partial<TicketTool>) {
    setTicketTools((prev) => prev.map((t) => (t.serial === serial ? { ...t, ...patch } : t)));
  }

  async function flushPending() {
    if (!navigator.onLine) return;
    const res = await flushQueue(async (body) => {
      await apiJson("/api/shop", { method: "POST", body: JSON.stringify(body) });
    });
    setQueuedCount(loadQueue().length);
    if (res.flushed) {
      await refresh();
      setNotice(`Synced ${res.flushed} offline action(s)`);
    }
    if (res.error) setNotice(`Offline sync: ${res.error}`);
  }

  function openStatusTab(next: HomeTab) {
    setScreen("home");
    setTab(next);
    setGroupFilter(null);
    setSearch("");
    setSelected(new Set());
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function openQuickPage(next: QuickAccessTitle) {
    if (next === "ADMIN ASSET" && user?.role !== "admin") return;
    if (next === "FIELD OPS") {
      openLogistics();
      return;
    }
    setQuickPage(next);
    if (next === "SHOP FLOOR") {
      openStatusTab("Build/redress");
    } else if (next === "FLOOR QUEUE") {
      openStatusTab("Dirty incoming");
    } else {
      setScreen("home");
      setSearch("");
      setGroupFilter(null);
      setSelected(new Set());
      if (next === "JARTRAK") {
        searchRef.current?.focus();
        searchRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
      } else if (next === "ADMIN ASSET") {
        window.setTimeout(() => adminRef.current?.scrollIntoView({ behavior: "smooth", block: "center" }), 0);
      }
    }
  }

  function openLogistics() {
    setTicketTools([]);
    setTicketSerialDraft("");
    setTicketDir("Incoming");
    setTicketCond("Dirty");
    setTicketJarType(JAR_TYPES[0]);
    setTicketMech(MECHANISMS[0]);
    setTicketLoc(ROUTE_LOCATIONS[0]);
    setTicketBay("");
    setTicketNotes("");
    setTicketPhoto(null);
    setTicketCustomer("");
    setTicketJob("");
    setTicketReturn("");
    setSlipTickets(null);
    setScreen("logistics");
  }

  async function loadParts(serial?: string) {
    const q = serial?.trim()
      ? `?serial=${encodeURIComponent(serial.trim().toUpperCase())}`
      : "";
    const data = await apiJson<{ parts: Part[]; picks: PartPick[] }>(`/api/parts${q}`);
    setParts(data.parts);
    setPartPicks(data.picks);
  }

  function openParts(prefillSerial?: string) {
    const serial = (prefillSerial || "").trim().toUpperCase();
    setPartsQuery("");
    setPartsCategory("All");
    setPartsSerial(serial);
    setScreen("parts");
    void loadParts(serial).catch((e) =>
      setNotice(e instanceof Error ? e.message : "Could not load parts"),
    );
  }

  async function runPartAction(
    action: "pick" | "receive" | "set_qty",
    partId: string,
    qty: number,
  ) {
    if (busy || partsBusyId) return;
    setPartsBusyId(partId);
    setBusy(true);
    try {
      const data = await apiJson<{ parts: Part[]; picks?: PartPick[] }>("/api/parts", {
        method: "POST",
        body: JSON.stringify({
          action,
          partId,
          qty,
          serial: partsSerial.trim().toUpperCase(),
        }),
      });
      setParts(data.parts);
      if (data.picks) setPartPicks(data.picks);
      setNotice(
        action === "pick"
          ? `Picked ×${qty}${partsSerial ? ` for ${partsSerial}` : ""}`
          : action === "receive"
            ? `Received ×${qty}`
            : `Set qty to ${qty}`,
      );
    } catch (e) {
      setNotice(e instanceof Error ? e.message : "Parts action failed");
    } finally {
      setPartsBusyId(null);
      setBusy(false);
    }
  }

  function printLabel(serial: string) {
    const w = window.open("", "_blank", "noopener,noreferrer,width=420,height=320");
    if (!w) {
      setNotice("Allow pop-ups to print labels");
      return;
    }
    w.document.write(`<!doctype html><title>${serial}</title>
      <style>
        body{font-family:Arial,sans-serif;display:grid;place-items:center;height:100vh;margin:0}
        .label{border:2px dashed #0a0a0a;padding:28px 36px;text-align:center}
        .brand{font-size:12px;letter-spacing:.2em;font-weight:700}
        .serial{font-size:42px;font-weight:800;letter-spacing:.06em;margin:12px 0}
        .sub{font-size:12px;color:#444}
      </style>
      <div class="label">
        <div class="brand">JARTEC · MCLOUD</div>
        <div class="serial">${serial}</div>
        <div class="sub">Scan / wedge this A#</div>
      </div>
      <script>window.onload=()=>window.print()</script>`);
    w.document.close();
  }

  async function downloadCsv() {
    try {
      const res = await fetch("/api/export", { credentials: "same-origin" });
      if (!res.ok) throw new Error("Export failed");
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `jartec-export-${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      URL.revokeObjectURL(url);
      setNotice("CSV downloaded");
    } catch (e) {
      setNotice(e instanceof Error ? e.message : "Export failed");
    }
  }

  function overdueAlertLinks(serials: string[]) {
    const body = encodeURIComponent(
      `JARTEC overdue tools at McLoud:\n${serials.map((s) => `• ${s}`).join("\n")}`,
    );
    return {
      mail: `mailto:?subject=${encodeURIComponent("JARTEC overdue tools")}&body=${body}`,
      sms: `sms:?&body=${body}`,
    };
  }

  function formatSlip(tickets: Ticket[]) {
    const head = tickets[0];
    const lines = [
      "JARTEC · McLoud Jar Division · Logistics slip",
      `${head.direction} · ${head.condition} · ${head.direction === "Incoming" ? "From" : "To"}: ${head.location}`,
      `By ${head.createdBy} · ${head.createdAt}`,
      "",
      ...tickets.map((t) => `• ${t.serial} — ${t.notes}`),
      "",
      `Tools: ${tickets.length}`,
    ];
    return lines.join("\n");
  }

  async function shareSlip(tickets: Ticket[]) {
    const text = formatSlip(tickets);
    try {
      if (navigator.share) {
        await navigator.share({ title: "JARTEC Logistics slip", text });
        return;
      }
    } catch {
      /* fall through */
    }
    try {
      await navigator.clipboard.writeText(text);
      setNotice("Slip copied");
    } catch {
      setNotice("Could not share/copy slip");
    }
  }

  function printSlip(tickets: Ticket[]) {
    const text = formatSlip(tickets);
    const w = window.open("", "_blank", "noopener,noreferrer,width=480,height=720");
    if (!w) {
      setNotice("Allow pop-ups to print");
      return;
    }
    w.document.write(
      `<pre style="font:14px/1.45 ui-monospace,monospace;padding:24px;white-space:pre-wrap">${text
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")}</pre>`,
    );
    w.document.close();
    w.focus();
    w.print();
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
  const canMutateBoard = Boolean(user && (user.role === "admin" || user.role === "tech"));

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
          <p className="muted guest-hint">View tool status · Submit Logistics tickets for staff approval</p>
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
            {user.role === "admin"
              ? "Admin"
              : user.role === "guest"
                ? "Guest (view + tickets)"
                : user.role === "yard"
                  ? "Yard (Logistics)"
                  : "Tech"}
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

      <div className="shop-badge" aria-label="Shop location">
        <span className="section-label">Shop floor</span>
        <strong>{HOME_SHOP}</strong>
        {queuedCount > 0 ? (
          <button type="button" className="chip on" onClick={() => void flushPending()}>
            Offline queue · {queuedCount} · Sync
          </button>
        ) : null}
        {canMutateBoard ? (
          <button type="button" className="ghost" onClick={() => void downloadCsv()}>
            CSV
          </button>
        ) : null}
      </div>

      {state.handoff?.active ? (
        <section className="handoff-banner">
          <p className="section-label">Shift handoff</p>
          <p>{state.handoff.note}</p>
          <p className="muted">
            {state.handoff.createdBy} · {new Date(state.handoff.createdAt).toLocaleString()}
          </p>
          {canMutateBoard ? (
            <button
              type="button"
              className="link"
              onClick={() => void runAction({ action: "clear_handoff" })}
            >
              Clear handoff
            </button>
          ) : null}
        </section>
      ) : null}

      {aging.overdueCount > 0 ? (
        <section className="overdue-alert">
          <strong>{aging.overdueCount} overdue</strong>
          <span className="muted"> — notify yard / customer</span>
          {(() => {
            const serials = scopedJars
              .filter((j) => agingFlag(j.receivedAt) === "Overdue")
              .map((j) => j.serial);
            const links = overdueAlertLinks(serials);
            return (
              <div className="bulk-row">
                <a className="chip on" href={links.sms}>
                  Text SMS
                </a>
                <a className="chip" href={links.mail}>
                  Email list
                </a>
              </div>
            );
          })()}
        </section>
      ) : null}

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

      <div className="chip-row" role="group" aria-label="Parts and logistics shortcuts">
        <button type="button" className="chip" onClick={() => openParts()}>
          Parts / Seals{lowPartsCount ? ` (${lowPartsCount} low)` : ""}
        </button>
        <button type="button" className="chip" onClick={() => openLogistics()}>
          Logistics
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
          <label>
            Going to
            <select value={shipDest} onChange={(e) => setShipDest(e.target.value)}>
              {ROUTE_LOCATIONS.map((l) => (
                <option key={l} value={l}>
                  {l}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            disabled={busy || readyCount === 0 || !shipDest}
            onClick={() =>
              void runAction({
                action: "ship_ready",
                location: shipDest,
                ids: selected.size
                  ? [...selected]
                  : scopedJars.filter((j) => j.status === "Redressed/field ready").map((j) => j.id),
              })
            }
          >
            Ship Ready list{readyCount ? ` (${selected.size || readyCount})` : ""}
          </button>
          <p className="muted">Creates outgoing clean tickets to the site above and clears those tools from the board.</p>
        </section>
      ) : null}

      {isGuest ? (
        <p className="muted guest-banner">Guest mode — view tool status. Tickets you submit in Logistics take effect after staff approval.</p>
      ) : null}

      {canMutateBoard || isGuest ? (
        <GuestTicketRequests
          requests={state.guestRequests || []}
          canReview={canMutateBoard}
          busy={busy}
          onReview={(action, id) => void runAction({ action, id })}
        />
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
                onOpen={() => {
                  setDetailJarId(j.id);
                  setFormJarId(j.id);
                  setScreen("home");
                }}
                onLabel={() => printLabel(j.serial)}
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

      {canMutateBoard ? (
        <section className="handoff-edit">
          <p className="section-label">Leave shift handoff</p>
          <textarea
            value={handoffDraft}
            onChange={(e) => setHandoffDraft(e.target.value)}
            placeholder="What the next tech needs to know…"
          />
          <button
            type="button"
            disabled={busy || !handoffDraft.trim()}
            onClick={() => {
              void runAction({ action: "save_handoff", note: handoffDraft.trim() }).then((ok) => {
                if (ok) setHandoffDraft("");
              });
            }}
          >
            Pin handoff
          </button>
        </section>
      ) : null}

      {isAdmin ? (
        <section className="admin-foot" ref={adminRef}>
          <button
            type="button"
            className="ghost"
            disabled={busy}
            onClick={() => void runAction({ action: "clear_samples" })}
          >
            Clear sample tools
          </button>
          {state.audit && state.audit.length > 0 ? (
            <div className="audit-log">
              <p className="section-label">Audit log</p>
              <ul className="history-list">
                {state.audit.slice(0, 10).map((a) => (
                  <li key={a.id}>
                    <strong>{a.action}</strong>
                    <span className="muted">
                      {" "}
                      · {a.actor} · {new Date(a.at).toLocaleString()} {a.detail ? `· ${a.detail}` : ""}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </section>
      ) : null}

      <nav className="quick-access" aria-label="Quick access">
        {QUICK_ACCESS_TITLES.map((title) => {
          const active =
            screen === "logistics"
              ? title === "FIELD OPS"
              : screen === "home" && quickPage === title;
          const disabled = title === "ADMIN ASSET" && !isAdmin;
          const subtitle: Record<QuickAccessTitle, string> = {
            JARTRAK: "Find A#",
            "SHOP FLOOR": "Build",
            "FLOOR QUEUE": "Queue",
            "FIELD OPS": "Logistics",
            "ADMIN ASSET": isAdmin ? "Admin" : "Admin only",
          };
          return (
            <button
              key={title}
              type="button"
              className={title === "FIELD OPS" ? "primary" : active ? "on" : ""}
              aria-current={active ? "page" : undefined}
              disabled={disabled}
              title={disabled ? "Admin only" : undefined}
              onClick={() => openQuickPage(title)}
            >
              <strong>{title}</strong>
              <span>{subtitle[title]}</span>
            </button>
          );
        })}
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

            {screen === "parts" ? (
              <>
                <h2>Parts / Seals</h2>
                <p className="muted">
                  Pick inventory against a tool A#. List filters to fit that jar type & mechanism.
                </p>
                <label>
                  Tool A# (for pick)
                  <div className="bulk-row">
                    <input
                      value={partsSerial}
                      onChange={(e) => setPartsSerial(e.target.value.toUpperCase())}
                      onBlur={() => {
                        const serial = partsSerial.trim().toUpperCase();
                        if (serial) void loadParts(serial).catch(() => undefined);
                      }}
                      placeholder="A-6501"
                      autoCapitalize="characters"
                    />
                    <button
                      type="button"
                      className="ghost"
                      onClick={() => {
                        const firstBuild = scopedJars.find((j) => j.status === "Build/redress");
                        if (firstBuild) {
                          setPartsSerial(firstBuild.serial);
                          void loadParts(firstBuild.serial).catch(() => undefined);
                        } else {
                          setNotice("No Build/redress tools on the board");
                        }
                      }}
                    >
                      Build tool
                    </button>
                  </div>
                </label>
                {partsTool ? (
                  <p className="parts-tool-chip">
                    <strong>{partsTool.serial}</strong>
                    <span>
                      {partsTool.jarType} · {partsTool.mechanism} · {partsTool.status}
                    </span>
                  </p>
                ) : partsSerial.trim() ? (
                  <p className="muted">A# not on board yet — pick still records the serial.</p>
                ) : (
                  <p className="muted">Enter an A# before picking so stock attaches to the tool.</p>
                )}
                <label>
                  Search SKU / name / bin
                  <input
                    value={partsQuery}
                    onChange={(e) => setPartsQuery(e.target.value)}
                    placeholder="Seal kit, OR-214, Bin A1…"
                  />
                </label>
                <div className="parts-cats" role="tablist" aria-label="Part categories">
                  <button
                    type="button"
                    className={partsCategory === "All" ? "on" : ""}
                    onClick={() => setPartsCategory("All")}
                  >
                    All
                  </button>
                  {PART_CATEGORIES.map((c) => (
                    <button
                      key={c}
                      type="button"
                      className={partsCategory === c ? "on" : ""}
                      onClick={() => setPartsCategory(c)}
                    >
                      {c}
                    </button>
                  ))}
                </div>
                <ul className="parts-list">
                  {visibleParts.length === 0 ? (
                    <li className="muted">
                      {isGuest ? "Sign in with a staff PIN to view parts and seals." : "No parts match this filter."}
                    </li>
                  ) : (
                    visibleParts.map((p) => {
                      const low = p.qtyOnHand <= p.reorderAt;
                      return (
                        <li key={p.id} className={low ? "low" : ""}>
                          <div className="parts-meta">
                            <strong>{p.name}</strong>
                            <span className="muted">
                              {p.sku} · {p.category}
                              {p.binLocation ? ` · ${p.binLocation}` : ""}
                              {p.jarType !== "Any" || p.mechanism !== "Any"
                                ? ` · ${p.jarType}/${p.mechanism}`
                                : ""}
                            </span>
                            <span className={low ? "parts-qty low" : "parts-qty"}>
                              {p.qtyOnHand} {p.unit}
                              {low ? " · reorder" : ""}
                            </span>
                          </div>
                          <div className="parts-actions">
                            {canMutateBoard ? (
                              <>
                                <button
                                  type="button"
                                  className="primary"
                                  disabled={busy || !!partsBusyId || p.qtyOnHand < 1}
                                  onClick={() => void runPartAction("pick", p.id, 1)}
                                >
                                  Pick 1
                                </button>
                                <button
                                  type="button"
                                  className="ghost"
                                  disabled={busy || !!partsBusyId}
                                  onClick={() => void runPartAction("receive", p.id, 1)}
                                >
                                  +1 stock
                                </button>
                              </>
                            ) : (
                              <span className="muted">View only</span>
                            )}
                          </div>
                        </li>
                      );
                    })
                  )}
                </ul>
                {partPicks.length ? (
                  <section className="parts-picks">
                    <p className="section-label">
                      Recent picks{partsSerial.trim() ? ` · ${partsSerial.trim().toUpperCase()}` : ""}
                    </p>
                    <ul>
                      {partPicks.slice(0, 12).map((pk) => (
                        <li key={pk.id}>
                          <strong>
                            {pk.sku} ×{pk.qty}
                          </strong>
                          <span className="muted">
                            {pk.note === "receive"
                              ? " received"
                              : pk.note === "set"
                                ? " set"
                                : pk.serial
                                  ? ` → ${pk.serial}`
                                  : ""}{" "}
                            · {pk.actor} · {new Date(pk.createdAt).toLocaleString()}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </section>
                ) : null}
              </>
            ) : null}

            {screen === "logistics" ? (
              <>
                <h2>Logistics</h2>
                <p className="muted">
                  Create an incoming or outgoing ticket. Add multiple tools with type & mechanism.
                </p>
                {isGuest ? (
                  <p className="muted">Staff must approve your ticket before it changes the board.</p>
                ) : null}
                {slipTickets?.length ? (
                  <section className="slip-card">
                    <p className="section-label">
                      {isGuest ? "Last slip — submitted for staff approval" : "Last slip"}
                    </p>
                    <pre className="slip-pre">{formatSlip(slipTickets)}</pre>
                    <div className="bulk-row">
                      <button type="button" onClick={() => printSlip(slipTickets)}>
                        Print
                      </button>
                      <button type="button" className="ghost" onClick={() => void shareSlip(slipTickets)}>
                        Share / copy
                      </button>
                      <button type="button" className="ghost" onClick={() => setSlipTickets(null)}>
                        Dismiss
                      </button>
                    </div>
                  </section>
                ) : null}
                <label>
                  Direction
                  <select
                    value={ticketDir}
                    onChange={(e) => setTicketDir(e.target.value as TicketDirection)}
                  >
                    <option>Incoming</option>
                    <option>Outgoing</option>
                  </select>
                </label>
                <label>
                  Condition
                  <select
                    value={ticketCond}
                    onChange={(e) => setTicketCond(e.target.value as TicketCondition)}
                  >
                    <option>Dirty</option>
                    <option>Clean</option>
                  </select>
                </label>
                <div className="ticket-tools">
                  <p className="section-label">Tools on this ticket</p>
                  <p className="muted">Defaults below apply to newly added A#s. Edit each tool after adding.</p>
                  <div className="bulk-row">
                    <select
                      value={ticketJarType}
                      onChange={(e) => setTicketJarType(e.target.value)}
                      aria-label="Default jar type"
                    >
                      {JAR_TYPES.map((t) => (
                        <option key={t}>{t}</option>
                      ))}
                    </select>
                    <select
                      value={ticketMech}
                      onChange={(e) => setTicketMech(e.target.value)}
                      aria-label="Default mechanism"
                    >
                      {MECHANISMS.map((m) => (
                        <option key={m}>{m}</option>
                      ))}
                    </select>
                  </div>
                  {ticketTools.length > 0 ? (
                    <>
                      <p className="ticket-tools-count">
                        <strong>{ticketTools.length}</strong> tool{ticketTools.length === 1 ? "" : "s"} added
                      </p>
                      <ul className="tool-edit-list">
                        {ticketTools.map((t) => (
                          <li key={t.serial} className="tool-edit-row">
                            <div className="tool-edit-head">
                              <strong>{t.serial}</strong>
                              <button
                                type="button"
                                className="link"
                                onClick={() =>
                                  setTicketTools((prev) => prev.filter((x) => x.serial !== t.serial))
                                }
                              >
                                Remove
                              </button>
                            </div>
                            <div className="bulk-row">
                              <select
                                value={t.jarType || JAR_TYPES[0]}
                                onChange={(e) => updateTicketTool(t.serial, { jarType: e.target.value })}
                              >
                                {JAR_TYPES.map((jt) => (
                                  <option key={jt}>{jt}</option>
                                ))}
                              </select>
                              <select
                                value={t.mechanism || MECHANISMS[0]}
                                onChange={(e) =>
                                  updateTicketTool(t.serial, { mechanism: e.target.value })
                                }
                              >
                                {MECHANISMS.map((m) => (
                                  <option key={m}>{m}</option>
                                ))}
                              </select>
                            </div>
                          </li>
                        ))}
                      </ul>
                      <button type="button" className="link" onClick={() => setTicketTools([])}>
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
                  Customer
                  <input
                    value={ticketCustomer}
                    onChange={(e) => setTicketCustomer(e.target.value)}
                    placeholder="Customer / company"
                  />
                </label>
                <label>
                  Job #
                  <input
                    value={ticketJob}
                    onChange={(e) => setTicketJob(e.target.value)}
                    placeholder="Job / WO #"
                  />
                </label>
                {ticketDir === "Outgoing" ? (
                  <label>
                    Return expected
                    <input
                      type="date"
                      value={ticketReturn}
                      onChange={(e) => setTicketReturn(e.target.value)}
                    />
                  </label>
                ) : null}
                <label>
                  Bay / stand at {HOME_SHOP}
                  <input value={ticketBay} onChange={(e) => setTicketBay(e.target.value)} />
                </label>
                <label>
                  Notes
                  <textarea value={ticketNotes} onChange={(e) => setTicketNotes(e.target.value)} />
                </label>
                <label>
                  Photo {ticketDir === "Incoming" && ticketCond === "Dirty" ? "(required)" : "(optional)"}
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
                    (ticketTools.length === 0 && !parseSerials(ticketSerialDraft).length) ||
                    (ticketDir === "Incoming" && ticketCond === "Dirty" && !ticketPhoto)
                  }
                  onClick={async () => {
                    setBusy(true);
                    setNotice("");
                    try {
                      const draft = parseSerials(ticketSerialDraft).map((serial) => ({
                        serial,
                        jarType: ticketJarType,
                        mechanism: ticketMech,
                      }));
                      const seen = new Set(ticketTools.map((t) => t.serial));
                      const tools = [
                        ...ticketTools,
                        ...draft.filter((t) => !seen.has(t.serial)),
                      ];
                      if (!tools.length) {
                        setNotice("Add at least one A#");
                        return;
                      }
                      if (ticketDir === "Incoming" && ticketCond === "Dirty" && !ticketPhoto) {
                        setNotice("Photo required for Dirty incoming");
                        return;
                      }
                      let photoId: string | null = null;
                      if (ticketPhoto) {
                        if (!navigator.onLine) {
                          setNotice("Photo needs network — connect, then save.");
                          return;
                        }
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
                        tools,
                        direction: ticketDir,
                        condition: ticketCond,
                        location: ticketLoc,
                        bay: ticketBay,
                        notes: ticketNotes,
                        customer: ticketCustomer,
                        jobNumber: ticketJob,
                        returnExpected: ticketReturn || undefined,
                        photoId,
                      });
                      if (ok) {
                        setTicketTools([]);
                        setTicketSerialDraft("");
                        setTicketBay("");
                        setTicketNotes("");
                        setTicketPhoto(null);
                      }
                    } catch (e) {
                      setNotice(e instanceof Error ? e.message : "Ticket failed");
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  {(() => {
                    const n =
                      ticketTools.length +
                      parseSerials(ticketSerialDraft).filter(
                        (s) => !ticketTools.some((t) => t.serial === s),
                      ).length;
                    return n > 1 ? `Save ticket (${n} tools)` : "Save ticket";
                  })()}
                </button>
                {state.tickets.length > 0 ? (
                  <section className="logistics-history">
                    <p className="section-label">{isGuest ? "Your submitted tickets" : "Recent tickets"}</p>
                    <ul className="history-list">
                      {state.tickets.slice(0, 12).map((t) => (
                        <li key={t.id}>
                          <strong>{t.serial}</strong>
                          <span className="muted">
                            {" "}
                            · {t.direction} {t.condition} · {t.direction === "Incoming" ? "From" : "To"}{" "}
                            {t.location} · {t.createdBy} · {t.createdAt}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </section>
                ) : null}
              </>
            ) : null}

            
          </div>
        </div>
      ) : null}

      {detailJarId ? (
        <div className="modal" role="dialog" aria-modal>
          <div className="modal-card">
            <button type="button" className="ghost close" onClick={() => setDetailJarId(null)}>
              Close
            </button>
            {(() => {
              const jar = state.jars.find((j) => j.id === detailJarId);
              if (!jar) return <p className="muted">Tool not found</p>;
              const docs = (state.documents || []).filter((d) => d.serial === jar.serial);
              const runs = (state.runs || []).filter((r) => r.serial === jar.serial);
              return (
                <>
                  <h2>{jar.serial}</h2>
                  <p className="muted">
                    {jar.jarType} · {jar.mechanism} · {jar.customer}
                    {jar.jobNumber ? ` · Job ${jar.jobNumber}` : ""}
                  </p>
                  <p className="muted">{jar.status} · {jar.bay || "no bay"}</p>
                  <div className="bulk-row">
                    <button
                      type="button"
                      onClick={() => {
                        setDetailJarId(null);
                        openParts(jar.serial);
                      }}
                    >
                      Parts / Seals
                    </button>
                  </div>

                  {canMutateBoard ? (
                    <section className="ticket-tools">
                      <p className="section-label">NOV tester → Yellowjacket PDF</p>
                      <p className="muted">
                        Upload the jar test / torque PDF from the NOV LM2 computer. JARTEC reads the
                        metrics and builds a Yellowjacket customer PDF on this tool’s run history.
                      </p>
                      <label>
                        NOV LM2 PDF
                        <input
                          type="file"
                          accept="application/pdf,.pdf"
                          disabled={busy}
                          onChange={async (e) => {
                            const file = e.target.files?.[0];
                            e.target.value = "";
                            if (!file) return;
                            setBusy(true);
                            setNotice("");
                            try {
                              const body = new FormData();
                              body.append("file", file);
                              body.append("jarId", jar.id);
                              const res = await apiJson<{
                                state?: ShopState;
                                serial?: string;
                                kind?: string;
                                sharefileNote?: string;
                                downloadPath?: string;
                              }>("/api/forms/ingest", { method: "POST", body });
                              if (res.state) setState(res.state);
                              setNotice(
                                `Yellowjacket ${res.kind || "report"} ready for ${res.serial || jar.serial}${
                                  res.sharefileNote ? ` · ${res.sharefileNote}` : ""
                                }`,
                              );
                              if (res.downloadPath) window.open(res.downloadPath, "_blank");
                            } catch (err) {
                              setNotice(err instanceof Error ? err.message : "NOV ingest failed");
                            } finally {
                              setBusy(false);
                            }
                          }}
                        />
                      </label>

                      <p className="section-label">Or enter metrics manually</p>
                      <label>
                        Form
                        <select
                          value={formKind}
                          onChange={(e) => {
                            const k = e.target.value as FormKind;
                            setFormKind(k);
                            setFormFields(defaultFormFields(k));
                          }}
                        >
                          {(Object.keys(FORM_LABELS) as FormKind[]).map((k) => (
                            <option key={k} value={k}>
                              {FORM_LABELS[k]}
                            </option>
                          ))}
                        </select>
                      </label>
                      {Object.entries(formFields)
                        .filter(([k]) => k !== "connectionsJson")
                        .slice(0, 12)
                        .map(([key, val]) => (
                          <label key={key}>
                            {key}
                            <input
                              value={val}
                              onChange={(e) =>
                                setFormFields((prev) => ({ ...prev, [key]: e.target.value }))
                              }
                            />
                          </label>
                        ))}
                      <button
                        type="button"
                        disabled={busy}
                        onClick={async () => {
                          setBusy(true);
                          setNotice("");
                          try {
                            const fields = {
                              ...formFields,
                              toolSerial: formFields.toolSerial || jar.serial,
                              jobNo: formFields.jobNo || jar.jobNumber || "",
                              operator: formFields.operator || user?.name || "",
                              toolDescription:
                                formFields.toolDescription ||
                                `(${jar.jarType.toUpperCase()} JAR)`,
                            };
                            const res = await apiJson<{
                              state?: ShopState;
                              documentId?: string;
                              sharefileNote?: string;
                              downloadPath?: string;
                            }>("/api/forms", {
                              method: "POST",
                              body: JSON.stringify({
                                jarId: jar.id,
                                formKind,
                                fields,
                                uploadShareFile: true,
                              }),
                            });
                            if (res.state) setState(res.state);
                            setNotice(
                              res.sharefileNote
                                ? `PDF saved · ${res.sharefileNote}`
                                : "PDF saved to tool run history",
                            );
                            if (res.downloadPath) window.open(res.downloadPath, "_blank");
                          } catch (e) {
                            setNotice(e instanceof Error ? e.message : "Form failed");
                          } finally {
                            setBusy(false);
                          }
                        }}
                      >
                        Generate & save PDF
                      </button>
                    </section>
                  ) : null}

                  <section className="logistics-history">
                    <p className="section-label">Run history</p>
                    {runs.length === 0 ? (
                      <p className="muted">No open/closed runs yet — create a Logistics ticket.</p>
                    ) : (
                      <ul className="history-list">
                        {runs.map((r) => (
                          <li key={r.id}>
                            <strong>{r.status}</strong>
                            <span className="muted">
                              {" "}
                              · {r.startedAt}
                              {r.endedAt ? ` → ${r.endedAt}` : ""} · Job {r.jobNumber || "—"}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                    <p className="section-label">Documents on this tool</p>
                    {docs.length === 0 ? (
                      <p className="muted">No PDFs yet.</p>
                    ) : (
                      <ul className="history-list">
                        {docs.map((d) => (
                          <li key={d.id}>
                            <strong>{d.title}</strong>
                            <span className="muted">
                              {" "}
                              · {d.createdBy} · {new Date(d.createdAt).toLocaleString()}
                            </span>
                            {d.hasPdf ? (
                              <>
                                {" "}
                                <a className="link" href={`/api/forms/${d.id}`} target="_blank" rel="noreferrer">
                                  Download
                                </a>
                              </>
                            ) : null}
                            {d.sharefileUrl ? (
                              <>
                                {" "}
                                <a className="link" href={d.sharefileUrl} target="_blank" rel="noreferrer">
                                  ShareFile
                                </a>
                              </>
                            ) : null}
                          </li>
                        ))}
                      </ul>
                    )}
                  </section>
                </>
              );
            })()}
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
  onOpen,
  onLabel,
}: {
  jar: Jar;
  checked: boolean;
  selectable?: boolean;
  onToggle: () => void;
  onAdvance?: () => void;
  onOpen?: () => void;
  onLabel?: () => void;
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
          {jar.customer}
          {jar.jobNumber ? ` · Job ${jar.jobNumber}` : ""}
          {jar.bay ? ` · ${jar.bay}` : " · no bay"}
        </p>
        {jar.returnExpected ? <p className="moved">Return expected: {jar.returnExpected}</p> : null}
        {moved ? <p className="moved">Last: {moved}</p> : null}
        <div className="bulk-row" style={{ marginTop: 6 }}>
          {onOpen ? (
            <button type="button" className="link" onClick={onOpen}>
              History / forms
            </button>
          ) : null}
          {onLabel ? (
            <button type="button" className="link" onClick={onLabel}>
              Label
            </button>
          ) : null}
        </div>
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
