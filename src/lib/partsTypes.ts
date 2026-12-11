export type PartCategory = "Seals" | "O-rings" | "Backup rings" | "Kits" | "Hardware";

export type Part = {
  id: string;
  sku: string;
  name: string;
  category: PartCategory;
  jarType: string;
  mechanism: string;
  binLocation: string;
  qtyOnHand: number;
  reorderAt: number;
  unit: string;
};

export type PartPick = {
  id: string;
  partId: string;
  sku: string;
  name: string;
  jarId: string;
  serial: string;
  qty: number;
  actor: string;
  note: string;
  createdAt: string;
};

export const PART_CATEGORIES: PartCategory[] = [
  "Seals",
  "O-rings",
  "Backup rings",
  "Kits",
  "Hardware",
];
