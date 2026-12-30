import type { FormKind } from "./forms";

export const DOC_SUFFIXES = ["IN", "Q", "TQ", "JT", "JTD", "JTU"] as const;
export type DocSuffix = (typeof DOC_SUFFIXES)[number];

export const DOC_SUFFIX_LABELS: Record<DocSuffix, string> = {
  IN: "Inspection",
  Q: "Quality",
  TQ: "Torque",
  JT: "Jar test",
  JTD: "Jar test down",
  JTU: "Jar test up",
};

export const FORM_SUFFIX: Record<FormKind, DocSuffix> = {
  inspection: "IN",
  quality: "Q",
  torque_log: "TQ",
  hydraulic_test: "JT",
};

/** File name saved under the asset number, for example A00000-HE-12.29.26-TQ. */
export function docFileName(serial: string, at = new Date(), suffix: DocSuffix): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Chicago",
    month: "2-digit",
    day: "2-digit",
    year: "2-digit",
  }).formatToParts(at);
  const get = (t: string) => parts.find((p) => p.type === t)?.value || "";
  const clean = serial.replace(/[^A-Za-z0-9-]/g, "");
  return `${clean}-${get("month")}.${get("day")}.${get("year")}-${suffix}`;
}

/** Match an uploaded PDF name to a tool by its leading asset number. */
export function serialFromFileName(name: string): { base: string; code: string } | null {
  const stem = name.replace(/\.pdf$/i, "").trim().toUpperCase();
  const m = /^([AJ])-?(\d{4,5})(?:-([A-Z]{2}))?(?:-|$)/.exec(stem);
  if (!m) return null;
  return { base: `${m[1]}${m[2]}`, code: m[3] || "" };
}

export function suffixFromFileName(name: string): DocSuffix | "" {
  const stem = name.replace(/\.pdf$/i, "").trim().toUpperCase();
  const m = /-(IN|Q|TQ|JT|JTD|JTU)$/.exec(stem);
  return m ? (m[1] as DocSuffix) : "";
}
