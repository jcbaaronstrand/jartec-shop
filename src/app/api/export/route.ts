import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { getShopState } from "@/lib/shop";
import { agingFlag, daysInShop } from "@/lib/types";

export const dynamic = "force-dynamic";

function csvEscape(v: string) {
  if (/[",\n]/.test(v)) return `"${v.replace(/"/g, '""')}"`;
  return v;
}

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Sign in required" }, { status: 401 });
  if (session.role !== "admin" && session.role !== "tech") {
    return NextResponse.json({ error: "Staff only" }, { status: 403 });
  }

  const state = await getShopState();
  const jarLines = [
    ["serial", "type", "mechanism", "customer", "job_number", "status", "bay", "days", "aging", "return_expected"].join(
      ",",
    ),
    ...state.jars.map((j) =>
      [
        j.serial,
        j.jarType,
        j.mechanism,
        j.customer,
        j.jobNumber || "",
        j.status,
        j.bay,
        String(daysInShop(j.receivedAt)),
        agingFlag(j.receivedAt),
        j.returnExpected || "",
      ]
        .map((x) => csvEscape(String(x)))
        .join(","),
    ),
  ];

  const ticketLines = [
    ["serial", "direction", "condition", "route", "job_number", "return_expected", "created_by", "created_at", "notes"].join(
      ",",
    ),
    ...state.tickets.map((t) =>
      [
        t.serial,
        t.direction,
        t.condition,
        t.location,
        t.jobNumber || "",
        t.returnExpected || "",
        t.createdBy,
        t.createdAt,
        t.notes,
      ]
        .map((x) => csvEscape(String(x)))
        .join(","),
    ),
  ];

  const body = ["# JARTEC jars", ...jarLines, "", "# JARTEC tickets", ...ticketLines].join("\n");
  return new NextResponse(body, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="jartec-export-${new Date().toISOString().slice(0, 10)}.csv"`,
      "cache-control": "private, no-store",
    },
  });
}
