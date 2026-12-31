import type { HomeTab, Role } from "./types";

export const TOOL_LOCATIONS = [
  "IN-FIELD",
  "DIRTY RACK A",
  "DIRTY RACK B",
  "RE-DRESS IN PROGRESS",
  "READY RACK 1",
  "READY RACK 2",
  "READY RACK 3",
  "F&R READY RACK",
] as const;
export type ToolLocation = (typeof TOOL_LOCATIONS)[number];

export const PHASES = ["BREAKDOWN", "INSPECT", "BUILD", "TEST", "FIELD READY"] as const;
export type Phase = (typeof PHASES)[number];

export const PHASE_STATUS: Record<Phase, HomeTab> = {
  BREAKDOWN: "Dirty incoming",
  INSPECT: "Inspection",
  BUILD: "Build/redress",
  TEST: "Test & quality",
  "FIELD READY": "Redressed/field ready",
};

export const PHASE_NOTES: Record<Phase, string> = {
  BREAKDOWN: "Part out neatly and organize on the table. Take to the wash bay and power wash per inspection.",
  INSPECT: "Quality control and inspection of critical points and thread ends.",
  BUILD: "Rebuild and redress the tool.",
  TEST: "Hydraulic pressure testing and quality checks.",
  "FIELD READY": "Redressed and ready for the field.",
};

export function phaseOf(status: string): Phase {
  const found = PHASES.find((p) => PHASE_STATUS[p] === status);
  return found || "BREAKDOWN";
}

export type ToolCode = {
  code: string;
  label: string;
  category: "Drilling" | "Fishing";
  kinds: string[];
};

const FISHING_SIZES = ["3 1/8”", "3.75”", "4.25”", "4.75”", "6.25”", "7.75”"];

export const TOOL_CODES: ToolCode[] = [
  { code: "HE", label: "Houston Engineers drilling", category: "Drilling", kinds: ["Jar", "Accelerator"] },
  { code: "HQ", label: "HydraQuaker drilling", category: "Drilling", kinds: ["Jar", "Accelerator"] },
  { code: "HJ", label: "HE Fishing Jar", category: "Fishing", kinds: ["Jar"] },
  { code: "HA", label: "HE Fishing Accelerator", category: "Fishing", kinds: ["Accelerator"] },
  { code: "HL", label: "HE Fishing Bumper Sub", category: "Fishing", kinds: ["Lubricated bumper sub"] },
  { code: "LJ", label: "Logan Fishing Jar", category: "Fishing", kinds: ["Jar"] },
  { code: "LE", label: "Logan Fishing Energizer", category: "Fishing", kinds: ["Accelerator"] },
  { code: "LL", label: "Logan Fishing Bumper Sub", category: "Fishing", kinds: ["Lubricated bumper sub"] },
  { code: "NJ", label: "NOV Fishing Jar", category: "Fishing", kinds: ["Jar"] },
  { code: "NI", label: "NOV Fishing Intensifier", category: "Fishing", kinds: ["Accelerator"] },
  { code: "NL", label: "NOV Fishing Bumper Sub", category: "Fishing", kinds: ["Lubricated bumper sub"] },
];

export function sizesFor(code: string, kind: string): string[] {
  const t = TOOL_CODES.find((c) => c.code === code);
  if (!t) return [];
  if (t.category === "Fishing") return FISHING_SIZES;
  if (code === "HE") {
    if (kind === "Accelerator") return ["4.75”", "6.5”"];
    return ["4.75”", "5 1/8” HI-TQ", "6.25”", "6.5”", "7”", "8”"];
  }
  if (code === "HQ") return kind === "Jar" ? ["4.75”", "6.5”", "7”", "8”"] : [];
  return [];
}

export type ToolSpec = {
  serial: string;
  code: string;
  kind: string;
  size: string;
  condition: "Clean" | "Dirty";
  thread: string;
};

export function parseSerial(raw: string): { base: string; code: string } | null {
  const s = raw.trim().toUpperCase().replace(/\s+/g, "");
  const m = /^([AJ])-?(\d{4,5})(?:-([A-Z]{2}))?$/.exec(s);
  if (!m) return null;
  return { base: `${m[1]}${m[2]}`, code: m[3] || "" };
}

export function baseSerial(serial: string): string {
  return parseSerial(serial)?.base || serial.trim().toUpperCase();
}

export function findAsset<T extends { serial: string }>(assets: T[], serial: string): T | undefined {
  const exact = assets.find((a) => a.serial.toUpperCase() === serial.trim().toUpperCase());
  if (exact) return exact;
  const p = parseSerial(serial);
  if (!p) return undefined;
  return assets.find((a) => baseSerial(a.serial) === p.base);
}

export function validateSpec(spec: ToolSpec, legacy = false): string | null {
  if (!legacy) {
    const p = parseSerial(spec.serial);
    if (!p) return "Enter A or J followed by 4 or 5 numbers.";
  }
  const t = TOOL_CODES.find((c) => c.code === spec.code);
  if (!t) return "Choose the tool abbreviation.";
  if (!legacy) {
    const p = parseSerial(spec.serial);
    if (p?.code && p.code !== spec.code) return "The abbreviation does not match the asset number.";
  }
  if (!t.kinds.includes(spec.kind)) return `Choose a tool type for ${spec.code}.`;
  const sizes = sizesFor(spec.code, spec.kind);
  if (sizes.length && !sizes.includes(spec.size)) return `Choose a size for ${spec.code} ${spec.kind}.`;
  if (!sizes.length && !spec.size.trim()) return "Enter the tool size.";
  if (spec.condition !== "Clean" && spec.condition !== "Dirty") return "Choose clean or dirty.";
  if (spec.condition === "Clean" && !spec.thread.trim()) return "Thread type is required for clean tools.";
  if (spec.thread.length > 100 || spec.size.length > 100) return "Tool details are too long.";
  return null;
}

export type Asset = ToolSpec & {
  id: string;
  category: string;
  mechanism: string;
  customer: string;
  jobNumber: string;
  phase: Phase;
  location: string;
  legacyLocation: string;
  route: string;
  receivedAt: string;
  returnExpected: string;
  lastMovedBy: string;
  lastMovedAt: string;
  updatedAt: string;
  isSample: boolean;
  urgent: boolean;
  neededDate: string;
  neededLocation: string;
  supplier: string;
  purchaseOrder: string;
  purchaseDate: string;
  purchaseCost: string;
  test: TestRecord;
};

export type TestRecord = {
  issues: string;
  viscosity: string;
  results: string;
  nitrogenResult: string;
  nitrogenUsed: string;
  recordedBy: string;
  recordedAt: string;
};

export const EMPTY_TEST: TestRecord = {
  issues: "",
  viscosity: "",
  results: "",
  nitrogenResult: "",
  nitrogenUsed: "",
  recordedBy: "",
  recordedAt: "",
};

export function isNitrogenAccelerator(code: string): boolean {
  return code === "HA";
}

export type TrackerUser = { id: string; name: string; role: Role };

export type TrackerTicket = {
  id: string;
  batchId: string;
  serial: string;
  direction: "Incoming" | "Outgoing";
  condition: string;
  location: string;
  notes: string;
  createdAt: string;
  createdBy: string;
  jobNumber: string;
  photoId: string | null;
  details: Partial<ToolSpec>;
};

export type Approval = {
  id: string;
  kind: "new_asset" | "guest_ticket";
  serial: string;
  summary: string;
  requestedBy: string;
  createdAt: string;
  status: string;
  resolvedBy: string;
  resolvedAt: string;
};

export const BOARD_KINDS = ["Note", "To-do", "Announcement", "Meeting", "Schedule"] as const;
export type BoardKind = (typeof BOARD_KINDS)[number];

export type BoardEntry = {
  id: string;
  kind: BoardKind;
  text: string;
  date: string;
  done: boolean;
  createdBy: string;
  createdAt: string;
};

export type Activity = {
  id: string;
  at: string;
  actor: string;
  action: string;
  detail: string;
  serial: string;
  reviewedBy: string;
  reviewedAt: string;
};

export type TrackerData = {
  assets: Asset[];
  tickets: TrackerTicket[];
  approvals: Approval[];
  board: BoardEntry[];
  activity: Activity[];
  legacyGuestRequests: {
    id: string;
    status: string;
    createdAt: string;
    customer: string;
    tickets: { serial: string; direction: string; condition: string; location: string }[];
  }[];
};

export function chicagoDate(value: string | Date = new Date()): string {
  const d = typeof value === "string" ? new Date(value) : value;
  if (Number.isNaN(d.getTime())) return "";
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Chicago",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value || "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

export function weekRange(now = new Date()): { start: string; end: string } {
  const today = chicagoDate(now);
  const d = new Date(`${today}T12:00:00Z`);
  const offset = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - offset);
  const start = d.toISOString().slice(0, 10);
  d.setUTCDate(d.getUTCDate() + 6);
  return { start, end: d.toISOString().slice(0, 10) };
}

export function neededThisWeek(a: Asset): boolean {
  if (!a.neededDate) return false;
  const w = weekRange();
  return a.neededDate >= w.start && a.neededDate <= w.end;
}

export function isHot(a: Asset): boolean {
  return a.urgent || neededThisWeek(a);
}

export function locationLabel(l: string): string {
  return l === "IN-FIELD" ? "IN-FIELD (on job/rent)" : l;
}

export function formatTime(value: string): string {
  if (!value) return "";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleString("en-US", {
    timeZone: "America/Chicago",
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  });
}

export function describeTool(a: Pick<Asset, "code" | "kind" | "size" | "category">): string {
  return [a.code, a.category, a.kind, a.size].filter(Boolean).join(" · ");
}
