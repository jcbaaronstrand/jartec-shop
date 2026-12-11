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

function pinFromEnv(name: string, sampleFallback: string): string {
  const fromEnv = process.env[name]?.trim();
  if (fromEnv) return fromEnv.replace(/\D/g, "").slice(0, 4);
  // Sample shop PINs for local preview; hosted app should set JARTEC_PIN_* secrets.
  return sampleFallback;
}

/** Server-only shop roster. PINs never ship to the browser bundle. */
export function getShopUsers(): ShopUser[] {
  return [
    {
      id: "jacob",
      name: "Jacob Aaron Strand",
      pin: pinFromEnv("JARTEC_PIN_ADMIN", "1333"),
      role: "admin",
    },
    {
      id: "joel",
      name: "Joel Strand",
      pin: pinFromEnv("JARTEC_PIN_TECH", "0711"),
      role: "tech",
    },
    {
      id: "alexander",
      name: "Alexander Perez",
      pin: pinFromEnv("JARTEC_PIN_ALEXANDER", "1234"),
      role: "tech",
    },
    {
      id: "yard",
      name: "Yard Driver",
      pin: pinFromEnv("JARTEC_PIN_YARD", "2468"),
      role: "yard",
    },
  ];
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
