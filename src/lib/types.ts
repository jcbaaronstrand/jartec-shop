export type Role = "admin" | "tech" | "yard" | "guest";
export type HomeTab =
  | "Dirty incoming"
  | "Inspection"
  | "Build/redress"
  | "Test & quality"
  | "Redressed/field ready";
export type TicketDirection = "Incoming" | "Outgoing";
export type TicketCondition = "Dirty" | "Clean";

export type Jar = {
  id: string;
  serial: string;
  jarType: string;
  mechanism: string;
  customer: string;
  jobNumber?: string;
  status: HomeTab;
  location: string;
  bay: string;
  receivedAt: string;
  returnExpected?: string | null;
  lastMovedBy?: string;
  lastMovedAt?: string;
  isSample?: boolean;
};

export const AGING_DAYS = 14;
export const OVERDUE_DAYS = 21;

export type ToolGroup = {
  id: string;
  name: string;
  jarIds: string[];
};

export type Ticket = {
  id: string;
  serial: string;
  direction: TicketDirection;
  condition: TicketCondition;
  location: string;
  notes: string;
  createdAt: string;
  createdBy: string;
  jarId: string;
  photoId?: string | null;
  jobNumber?: string;
  returnExpected?: string | null;
};

export type AuditEvent = {
  id: string;
  at: string;
  actor: string;
  action: string;
  detail: string;
};

export type TicketToolInput = {
  serial: string;
  jarType?: string;
  mechanism?: string;
  customer?: string;
  jobNumber?: string;
};

export type ToolRun = {
  id: string;
  jarId: string;
  serial: string;
  customer: string;
  jobNumber: string;
  startedAt: string;
  endedAt?: string | null;
  status: "open" | "closed";
};

export type RunDocument = {
  id: string;
  runId: string;
  jarId: string;
  serial: string;
  formKind: string;
  title: string;
  formData: Record<string, string>;
  sharefileUrl?: string;
  createdBy: string;
  createdAt: string;
  hasPdf: boolean;
};

export type HandoffNote = {
  id: string;
  note: string;
  createdBy: string;
  createdAt: string;
  active: boolean;
};

export type GuestTicketRequest = {
  id: string;
  status: string;
  createdAt: string;
  tickets: Ticket[];
  customer: string;
};

export type ShopState = {
  guestRequests?: GuestTicketRequest[];
  jars: Jar[];
  tickets: Ticket[];
  groups: ToolGroup[];
  audit?: AuditEvent[];
  handoff?: HandoffNote | null;
  runs?: ToolRun[];
  documents?: RunDocument[];
};

export const JAR_TYPES = ["Drilling", "Fishing"] as const;
export const MECHANISMS = ["Hydraulic", "Mechanical", "Hydro-mechanical"] as const;

export const HOME_TABS: HomeTab[] = [
  "Dirty incoming",
  "Inspection",
  "Build/redress",
  "Test & quality",
  "Redressed/field ready",
];

export const NEXT_TAB: Partial<Record<HomeTab, HomeTab>> = {
  "Dirty incoming": "Inspection",
  Inspection: "Build/redress",
  "Build/redress": "Test & quality",
  "Test & quality": "Redressed/field ready",
};

/** Map legacy status labels (and aliases) onto the current tab names. */
export function normalizeStatus(status: string): HomeTab {
  const key = status.trim().toLowerCase();
  const legacy: Record<string, HomeTab> = {
    "dirty incoming": "Dirty incoming",
    "diry incoming": "Dirty incoming",
    "dirty/need re-dress": "Dirty incoming",
    "need inspection": "Inspection",
    inspection: "Inspection",
    "need redress": "Build/redress",
    "build/redress": "Build/redress",
    "need test": "Test & quality",
    "test & quality": "Test & quality",
    "test and quality": "Test & quality",
    "redressed/field ready": "Redressed/field ready",
  };
  if (legacy[key]) return legacy[key];
  if ((HOME_TABS as string[]).includes(status)) return status as HomeTab;
  return "Dirty incoming";
}

/** Shop floor home — every jar on the board lives here. */
export const HOME_SHOP = "McLoud Jar Division";

export const LOCATIONS = [
  "Hobbs",
  "Midland",
  "Yukon",
  "McLoud Jar Division",
  "Kilgore Corporate",
  "Kilgore Rental Shop",
] as const;

/** From / to sites used on Logistics tickets (not the McLoud shop floor). */
export const ROUTE_LOCATIONS = LOCATIONS.filter((l) => l !== HOME_SHOP);

export const SAMPLE_JARS: Jar[] = [
  {
    id: "1",
    serial: "A-6501",
    jarType: "Drilling",
    mechanism: "Hydraulic",
    customer: "Red River Energy",
    jobNumber: "RR-2201",
    status: "Build/redress",
    location: HOME_SHOP,
    bay: "Bay 2 / Stand 4",
    receivedAt: "2026-10-28",
    isSample: true,
  },
  {
    id: "2",
    serial: "A-4802",
    jarType: "Fishing",
    mechanism: "Mechanical",
    customer: "Gulf Coast Drilling",
    jobNumber: "GC-118",
    status: "Test & quality",
    location: HOME_SHOP,
    bay: "Test bay",
    receivedAt: "2026-09-15",
    isSample: true,
  },
  {
    id: "3",
    serial: "A-8003",
    jarType: "Drilling",
    mechanism: "Hydro-mechanical",
    customer: "Permian Basin Partners",
    status: "Dirty incoming",
    location: HOME_SHOP,
    bay: "Receiving rack",
    receivedAt: "2026-11-18",
    isSample: true,
  },
  {
    id: "4",
    serial: "A-4750",
    jarType: "Drilling",
    mechanism: "Hydraulic",
    customer: "Basin Ops",
    jobNumber: "BO-44",
    status: "Inspection",
    location: HOME_SHOP,
    bay: "Bay 1",
    receivedAt: "2026-11-20",
    isSample: true,
  },
  {
    id: "5",
    serial: "A-9001",
    jarType: "Drilling",
    mechanism: "Hydraulic",
    customer: "Field Ready Stock",
    status: "Redressed/field ready",
    location: HOME_SHOP,
    bay: "Ready rack A",
    receivedAt: "2026-11-10",
    returnExpected: "2026-12-20",
    isSample: true,
  },
];

export function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function uid(prefix: string) {
  return prefix + "_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}

export function daysInShop(receivedAt: string, asOf = today()): number {
  const a = Date.parse(receivedAt + "T12:00:00");
  const b = Date.parse(asOf + "T12:00:00");
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  return Math.max(0, Math.round((b - a) / 86400000));
}

export function agingFlag(receivedAt: string, asOf = today()): "" | "Aging" | "Overdue" {
  const d = daysInShop(receivedAt, asOf);
  if (d >= OVERDUE_DAYS) return "Overdue";
  if (d >= AGING_DAYS) return "Aging";
  return "";
}

export function canMutateBoard(role: Role): boolean {
  return role === "admin" || role === "tech";
}

export function canUseLogistics(role: Role): boolean {
  return role === "admin" || role === "tech" || role === "yard" || role === "guest";
}
