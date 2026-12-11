import type { Role } from "./types";

export type ShopUser = {
  id: string;
  name: string;
  pin: string;
  role: Role;
};

export type SessionUser = {
  id: string;
  name: string;
  role: Role;
};

function pinFromEnv(name: string): string {
  const fromEnv = process.env[name]?.trim();
  if (!fromEnv) return "";
  return fromEnv.replace(/\D/g, "").slice(0, 4);
}

/** Server-only shop roster. PINs come from env/secrets only — never hardcoded. */
export function getShopUsers(): ShopUser[] {
  const roster: ShopUser[] = [
    {
      id: "jacob",
      name: "Jacob Aaron Strand",
      pin: pinFromEnv("JARTEC_PIN_ADMIN"),
      role: "admin",
    },
    {
      id: "joel",
      name: "Joel Strand",
      pin: pinFromEnv("JARTEC_PIN_TECH"),
      role: "tech",
    },
    {
      id: "alexander",
      name: "Alexander Perez",
      pin: pinFromEnv("JARTEC_PIN_ALEXANDER"),
      role: "tech",
    },
    {
      id: "yard",
      name: "Yard Driver",
      pin: pinFromEnv("JARTEC_PIN_YARD"),
      role: "yard",
    },
  ];
  return roster.filter((user) => user.pin.length === 4);
}

export const GUEST_USER: SessionUser = {
  id: "guest",
  name: "Guest",
  role: "guest",
};

export function findUserByPin(pin: string): ShopUser | undefined {
  const cleaned = pin.replace(/\D/g, "").slice(0, 4);
  return getShopUsers().find((u) => u.pin === cleaned);
}

export function isStaffRole(role: Role): boolean {
  return role === "admin" || role === "tech";
}
