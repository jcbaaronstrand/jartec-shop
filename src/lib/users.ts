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

/** Published host sets CURSOR_APP_ID; production builds/runtime must not use sample PINs. */
function mustRequirePinSecrets(): boolean {
  return (
    Boolean(process.env.CURSOR_APP_ID?.trim()) || process.env.NODE_ENV === "production"
  );
}

function pinFromEnv(name: string, sampleFallback: string): string | null {
  const fromEnv = process.env[name]?.trim();
  if (fromEnv) {
    const cleaned = fromEnv.replace(/\D/g, "");
    // Accept 4–8 digit shop PINs from secrets only.
    if (cleaned.length >= 4 && cleaned.length <= 8) return cleaned;
    return null;
  }
  if (mustRequirePinSecrets()) return null;
  // Local/dev sample only — never shipped as a live fallback when published.
  return sampleFallback;
}

type RosterEntry = { id: string; name: string; env: string; sample: string; role: Role };

const ROSTER: RosterEntry[] = [
  { id: "jacob", name: "Jacob Aaron Strand", env: "JARTEC_PIN_ADMIN", sample: "1333", role: "admin" },
  { id: "joel", name: "Joel Strand", env: "JARTEC_PIN_TECH", sample: "0711", role: "tech" },
  {
    id: "alexander",
    name: "Alexander Perez",
    env: "JARTEC_PIN_ALEXANDER",
    sample: "1234",
    role: "tech",
  },
  { id: "yard", name: "Yard Driver", env: "JARTEC_PIN_YARD", sample: "2468", role: "yard" },
];

/** Server-only shop roster. PINs never ship to the browser bundle. */
export function getShopUsers(): ShopUser[] {
  const users: ShopUser[] = [];
  for (const row of ROSTER) {
    const pin = pinFromEnv(row.env, row.sample);
    if (!pin) continue;
    users.push({ id: row.id, name: row.name, pin, role: row.role });
  }
  return users;
}

/** True when at least one staff PIN secret is configured (or local sample roster is active). */
export function hasConfiguredPinUsers(): boolean {
  return getShopUsers().length > 0;
}

export const GUEST_USER: SessionUser = {
  id: "guest",
  name: "Guest",
  role: "guest",
};

export function findUserByPin(pin: string): ShopUser | undefined {
  const cleaned = pin.replace(/\D/g, "").slice(0, 8);
  if (cleaned.length < 4) return undefined;
  return getShopUsers().find((u) => u.pin === cleaned);
}

export function isStaffRole(role: Role): boolean {
  return role === "admin" || role === "tech";
}
