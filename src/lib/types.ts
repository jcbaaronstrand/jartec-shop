export type Role = "admin" | "tech";
export type HomeTab =
  | "DIRTY incoming"
  | "NEED INSPECTION"
  | "NEED REDRESS"
  | "NEED TEST"
  | "REDRESSED/FIELD READY";
export type TicketDirection = "Incoming" | "Outgoing";
export type TicketCondition = "Dirty" | "Clean";

export type Jar = {
  id: string;
  serial: string;
  jarType: string;
  mechanism: string;
  customer: string;
  status: HomeTab;
  location: string;
  bay: string;
  receivedAt: string;
  isSample?: boolean;
};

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
};

export type ShopState = {
  jars: Jar[];
  tickets: Ticket[];
  groups: ToolGroup[];
};

export const HOME_TABS: HomeTab[] = [
  "DIRTY incoming",
  "NEED INSPECTION",
  "NEED REDRESS",
  "NEED TEST",
  "REDRESSED/FIELD READY",
];

export const NEXT_TAB: Partial<Record<HomeTab, HomeTab>> = {
  "DIRTY incoming": "NEED INSPECTION",
  "NEED INSPECTION": "NEED REDRESS",
  "NEED REDRESS": "NEED TEST",
  "NEED TEST": "REDRESSED/FIELD READY",
};

export const LOCATIONS = [
  "Hobbs",
  "Midland",
  "Yukon",
  "McLoud Jar Division",
  "Kilgore Corporate",
  "Kilgore Rental Shop",
] as const;

export const SAMPLE_JARS: Jar[] = [
  {
    id: "1",
    serial: "A-6501",
    jarType: "Drilling",
    mechanism: "Hydraulic",
    customer: "Red River Energy",
    status: "NEED REDRESS",
    location: "Hobbs",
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
    status: "NEED TEST",
    location: "Midland",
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
    status: "DIRTY incoming",
    location: "Yukon",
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
    status: "NEED INSPECTION",
    location: "McLoud Jar Division",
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
    status: "REDRESSED/FIELD READY",
    location: "Kilgore Rental Shop",
    bay: "Ready rack A",
    receivedAt: "2026-11-10",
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
