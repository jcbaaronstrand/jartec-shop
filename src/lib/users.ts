import type { Role } from "./types";

export type ShopUser = {
  id: string;
  name: string;
  pin: string;
  role: Role;
};

/** Server-only shop roster. PINs never ship to the browser. */
export const SHOP_USERS: ShopUser[] = [
  { id: "jacob", name: "Jacob Aaron Strand", pin: "1333", role: "admin" },
  { id: "joel", name: "Joel Strand", pin: "0711", role: "tech" },
];

export type SessionUser = {
  id: string;
  name: string;
  role: Role;
};

export function findUserByPin(pin: string): ShopUser | undefined {
  const cleaned = pin.replace(/\D/g, "").slice(0, 4);
  return SHOP_USERS.find((u) => u.pin === cleaned);
}
