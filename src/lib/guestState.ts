import type { ShopState } from "./types";

/** Guest board view: jars + recent tickets only — no audit, runs, PDFs, or handoff. */
export function redactShopStateForGuest(state: ShopState): ShopState {
  return {
    jars: state.jars.map((j) => ({
      ...j,
      // Keep status/location for the board; hide customer/job detail.
      customer: "—",
      jobNumber: "",
      returnExpected: null,
    })),
    tickets: state.tickets.map((t) => ({
      ...t,
      notes: t.notes ? "…" : "",
      jobNumber: "",
      returnExpected: null,
      photoId: null,
    })),
    groups: [],
    audit: [],
    handoff: null,
    runs: [],
    documents: [],
  };
}
