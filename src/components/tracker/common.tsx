"use client";

import { createContext, useContext, useEffect, type ReactNode } from "react";
import {
  PHASES,
  TOOL_CODES,
  TOOL_LOCATIONS,
  describeTool,
  findAsset,
  isHot,
  locationLabel,
  parseSerial,
  sizesFor,
  type Asset,
  type Phase,
  type ToolSpec,
  type TrackerData,
  type TrackerUser,
} from "@/lib/tracker";

export type Body = Record<string, unknown>;

export class ApiError extends Error {
  constructor(message: string, public status: number, public pinRequired = false) {
    super(message);
  }
}

export async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const isForm = typeof FormData !== "undefined" && init?.body instanceof FormData;
  const res = await fetch(url, {
    ...init,
    credentials: "same-origin",
    headers: isForm ? init?.headers : { "content-type": "application/json", ...(init?.headers || {}) },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(data.error || `Request failed (${res.status})`, res.status, !!data.pinRequired);
  return data as T;
}

export function post<T>(url: string, body: Body) {
  return api<T>(url, { method: "POST", body: JSON.stringify(body) });
}

export type Ctx = {
  user: TrackerUser;
  data: TrackerData;
  staff: boolean;
  admin: boolean;
  act: (body: Body) => Promise<boolean>;
  refresh: () => Promise<void>;
  openTool: (id: string) => void;
  notify: (message: string, error?: boolean) => void;
  startTicket: (asset?: Asset, direction?: "Incoming" | "Outgoing") => void;
  openParts: (serial?: string) => void;
  withPin: <T>(send: (pin?: string) => Promise<T>) => Promise<T>;
  syncUser: (user: TrackerUser) => void;
  partsAction: (body: Body) => Promise<{ parts: import("@/lib/partsTypes").Part[]; picks: import("@/lib/partsTypes").PartPick[] }>;
};

export const TrackerContext = createContext<Ctx | null>(null);

export function useTracker(): Ctx {
  const c = useContext(TrackerContext);
  if (!c) throw new Error("Tracker context missing");
  return c;
}

export function Modal({ title, onClose, children, wide = false }: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="jt-modal-back">
      <div className={`jt-modal ${wide ? "wide" : ""}`} role="dialog" aria-modal="true" aria-label={title}>
        <div className="jt-row between">
          <h2>{title}</h2>
          <button type="button" className="jt-btn" onClick={onClose}>Close</button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="jt-empty">{children}</p>;
}

export function AssetList({ assets, empty = "No tools found." }: { assets: Asset[]; empty?: string }) {
  const { openTool } = useTracker();
  if (!assets.length) return <Empty>{empty}</Empty>;
  return (
    <ul className="jt-list">
      {assets.map((a) => (
        <li key={a.id}>
          <button type="button" className="jt-asset" onClick={() => openTool(a.id)}>
            <span className="jt-asset-main">
              <strong>{a.serial}</strong>
              <span>{describeTool(a) || a.category}</span>
              {a.customer || a.jobNumber ? (
                <span className="jt-muted">{[a.customer, a.jobNumber].filter(Boolean).join(" · ")}</span>
              ) : null}
            </span>
            <span className="jt-asset-side">
              <span className={`jt-badge phase-${a.phase.replace(/\s/g, "-")}`}>{a.phase}</span>
              <span>{a.location ? locationLabel(a.location) : a.legacyLocation ? `${a.legacyLocation} (previous location)` : "Unassigned"}</span>
              {isHot(a) ? <span className="jt-hot">{a.urgent ? "URGENT" : "NEEDED THIS WEEK"}</span> : null}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

export function emptySpec(): ToolSpec {
  return { serial: "", code: "", kind: "", size: "", condition: "Dirty", thread: "" };
}

export function specOf(a: Asset): ToolSpec {
  return {
    serial: a.serial,
    code: a.code,
    kind: a.kind,
    size: a.size,
    condition: a.condition,
    thread: a.thread,
  };
}

export function SpecFields({
  value,
  onChange,
  lockSerial = false,
  autofill = true,
}: {
  value: ToolSpec;
  onChange: (v: ToolSpec) => void;
  lockSerial?: boolean;
  autofill?: boolean;
}) {
  const { data, user } = useTracker();
  const tool = TOOL_CODES.find((c) => c.code === value.code);
  const sizes = sizesFor(value.code, value.kind);
  const existing = value.serial ? findAsset(data.assets, value.serial) : undefined;

  function changeSerial(serial: string) {
    const s = serial.toUpperCase();
    const parsed = parseSerial(s);
    const found = autofill && parsed ? findAsset(data.assets, s) : undefined;
    if (found && found.code) {
      onChange({ ...specOf(found), serial: s, condition: value.condition });
    } else {
      onChange({ ...value, serial: s, code: parsed?.code || value.code });
    }
  }

  function changeCode(code: string) {
    const t = TOOL_CODES.find((c) => c.code === code);
    const kind = t ? (t.kinds.includes(value.kind) ? value.kind : t.kinds[0]) : "";
    const available = sizesFor(code, kind);
    const parsed = parseSerial(value.serial);
    onChange({
      ...value,
      code,
      kind,
      size: available.includes(value.size) ? value.size : "",
      serial: parsed && !lockSerial ? `${parsed.base}${code ? `-${code}` : ""}` : value.serial,
    });
  }

  return (
    <div className="jt-fields">
      <label>
        Asset number
        <input
          value={value.serial}
          disabled={lockSerial}
          onChange={(e) => changeSerial(e.target.value)}
          placeholder="A31000 or J00041"
          autoCapitalize="characters"
          autoComplete="off"
        />
      </label>
      <label>
        Tool abbreviation
        <select value={value.code} onChange={(e) => changeCode(e.target.value)}>
          <option value="">Choose abbreviation</option>
          <optgroup label="Drilling">
            {TOOL_CODES.filter((c) => c.category === "Drilling").map((c) => (
              <option key={c.code} value={c.code}>{c.code} — {c.label}</option>
            ))}
          </optgroup>
          <optgroup label="Fishing">
            {TOOL_CODES.filter((c) => c.category === "Fishing").map((c) => (
              <option key={c.code} value={c.code}>{c.code} — {c.label}</option>
            ))}
          </optgroup>
        </select>
      </label>
      <label>
        Tool type
        <select
          value={value.kind}
          disabled={!tool}
          onChange={(e) => {
            const kind = e.target.value;
            const available = sizesFor(value.code, kind);
            onChange({ ...value, kind, size: available.includes(value.size) ? value.size : "" });
          }}
        >
          {!value.kind ? <option value="">Choose type</option> : null}
          {tool?.kinds.map((k) => <option key={k} value={k}>{tool.category} — {k}</option>)}
        </select>
      </label>
      <label>
        Tool size
        {tool && sizes.length === 0 ? (
          <input value={value.size} onChange={(e) => onChange({ ...value, size: e.target.value })} placeholder="Size in inches" />
        ) : (
          <select value={value.size} disabled={!tool} onChange={(e) => onChange({ ...value, size: e.target.value })}>
            <option value="">Choose size</option>
            {sizes.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        )}
      </label>
      <div className="jt-field">
        <span>Condition</span>
        <div className="jt-segment" role="group" aria-label="Condition">
          {(["Dirty", "Clean"] as const).map((c) => (
            <button
              type="button"
              key={c}
              aria-pressed={value.condition === c}
              className={value.condition === c ? "active" : ""}
              onClick={() => onChange({ ...value, condition: c })}
            >
              {c}
            </button>
          ))}
        </div>
      </div>
      <label>
        Thread type {value.condition === "Clean" ? "(required)" : "(optional)"}
        <input
          value={value.thread}
          onChange={(e) => onChange({ ...value, thread: e.target.value })}
          placeholder="Enter thread type"
          required={value.condition === "Clean"}
        />
      </label>
      {autofill && value.serial && parseSerial(value.serial) ? (
        <p className="jt-full jt-muted">
          {existing
            ? `Registered tool: ${existing.serial}`
            : user.role === "admin"
              ? "New asset — submitting will add it to inventory."
              : "New asset — this tool will wait for admin approval."}
        </p>
      ) : null}
    </div>
  );
}

export function LocationSelect({ value, onChange, incoming = false, allowEmpty = false }: {
  value: string;
  onChange: (v: string) => void;
  incoming?: boolean;
  allowEmpty?: boolean;
}) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)}>
      {allowEmpty || !value ? <option value="">Choose location</option> : null}
      {TOOL_LOCATIONS.filter((l) => !incoming || l !== "IN-FIELD").map((l) => (
        <option key={l} value={l}>{locationLabel(l)}</option>
      ))}
    </select>
  );
}

export function PhaseSelect({ value, onChange }: { value: Phase; onChange: (v: Phase) => void }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value as Phase)}>
      {PHASES.map((p) => <option key={p}>{p}</option>)}
    </select>
  );
}

export function actionLabel(action: string): string {
  const labels: Record<string, string> = {
    incoming_ticket: "Incoming ticket",
    outgoing_ticket: "Outgoing ticket",
    move_tool: "Tool moved",
    set_priority: "Priority updated",
    create_asset: "Asset added",
    edit_asset: "Asset edited",
    delete_asset: "Asset deleted",
    request_new_asset: "New asset requested",
    approve_request: "Request approved",
    reject_request: "Request rejected",
    board_add: "Whiteboard post",
    board_toggle: "Whiteboard updated",
    board_delete: "Whiteboard entry deleted",
    review_activity: "Activity verified",
    pick_part: "Part picked",
    receive_part: "Part received",
  };
  if (labels[action]) return labels[action];
  const s = action.replace(/_/g, " ");
  return s.charAt(0).toUpperCase() + s.slice(1);
}
