/** Customer / shop PDF form kinds. Official templates live under /forms. */

export const FORM_KINDS = [
  "torque_log",
  "inspection",
  "quality",
  "hydraulic_test",
] as const;

export type FormKind = (typeof FORM_KINDS)[number];

export const FORM_LABELS: Record<FormKind, string> = {
  torque_log: "Torque log summary",
  inspection: "Inspection form",
  quality: "Quality form",
  hydraulic_test: "Jar test report (hydraulic)",
};

/** Filename mapping for uploaded official PDFs in /forms. */
export const FORM_TEMPLATE_FILES: Record<FormKind, string> = {
  torque_log: "torque_log.pdf",
  inspection: "inspection.pdf",
  quality: "quality.pdf",
  hydraulic_test: "testreportjar.pdf",
};

export type TorqueConnection = {
  name: string;
  targetLbFt: string;
  loggedLbFt: string;
};

/** Typical Hydra Jar makeup connections from sample A31214-HE torque log. */
export const DEFAULT_TORQUE_CONNECTIONS: TorqueConnection[] = [
  { name: "DRIVE CYLINDER - DPRS", targetLbFt: "30000", loggedLbFt: "" },
  { name: "KELLY MANDREL - KNOCKER", targetLbFt: "20000", loggedLbFt: "" },
  { name: "DPRS - FLUID CYLINDER", targetLbFt: "30000", loggedLbFt: "" },
  { name: "FLUID CYLINDER - UPPER DETENT CYLINDER", targetLbFt: "30000", loggedLbFt: "" },
  { name: "UPPER DETENT CYLINDER - CONN. SUB", targetLbFt: "30000", loggedLbFt: "" },
  { name: "CONN. SUB - NEUTRALIZER CYLINDER", targetLbFt: "30000", loggedLbFt: "" },
  { name: "NEUTRALIZER CYLINDER - CONN. SUB", targetLbFt: "30000", loggedLbFt: "" },
  { name: "CONN. SUB - LOWER DETENT CYLINDER", targetLbFt: "30000", loggedLbFt: "" },
  { name: "LOWER DETENT CYLINDER - LOWER SUB", targetLbFt: "30000", loggedLbFt: "" },
  { name: "KNOCKER - UPPER DETENT MANDREL", targetLbFt: "13000", loggedLbFt: "" },
  { name: "UPPER DETENT MANDREL - NEUTRALIZER MANDREL", targetLbFt: "10000", loggedLbFt: "" },
  { name: "NEUTRALIZER MANDREL - LOWER DETENT MANDREL", targetLbFt: "7000", loggedLbFt: "" },
];

export function isFormKind(v: string): v is FormKind {
  return (FORM_KINDS as readonly string[]).includes(v);
}

/** Default editable fields until AcroForm field maps are bound. */
export function defaultFormFields(kind: FormKind): Record<string, string> {
  switch (kind) {
    case "torque_log":
      // Mirrors NOV LM2 Torque Log Summary (forms/torque_log.pdf / A31214-HE-…-TQ.pdf).
      return {
        operator: "",
        toolDescription: "(HYDRA JAR)",
        toolSerial: "",
        jobNo: "",
        logMasterSn: "",
        torqueMasterSn: "",
        consoleSn: "",
        connectionsJson: JSON.stringify(DEFAULT_TORQUE_CONNECTIONS),
        notes: "",
      };
    case "inspection":
      return {
        inspector: "",
        visual: "Pass",
        threads: "Pass",
        seals: "Pass",
        findings: "",
      };
    case "quality":
      return {
        reviewedBy: "",
        result: "Pass",
        checklist: "",
        notes: "",
      };
    case "hydraulic_test":
      // Mirrors NOV LM2 Jar Test Report (forms/testreportjar.pdf).
      return {
        operator: "",
        jobNo: "",
        toolDescription: "",
        toolSerial: "",
        logMasterSn: "",
        torqueMasterSn: "DEFAULT",
        consoleSn: "DEFAULT",
        pushForceHighLbf: "",
        pushForceLowLbf: "",
        pushTimeHighS: "",
        pushTimeLowS: "",
        pullForceHighLbf: "",
        pullForceLowLbf: "",
        pullTimeHighS: "",
        pullTimeLowS: "",
        notes: "",
      };
  }
}

export function parseTorqueConnections(raw: string | undefined): TorqueConnection[] {
  try {
    const parsed = JSON.parse(raw || "[]") as TorqueConnection[];
    if (Array.isArray(parsed) && parsed.length) return parsed;
  } catch {
    /* ignore */
  }
  return DEFAULT_TORQUE_CONNECTIONS.map((c) => ({ ...c }));
}
