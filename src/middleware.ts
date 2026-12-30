import { NextResponse, type NextRequest } from "next/server";

export function middleware(request: NextRequest) {
  if (["GET", "HEAD", "OPTIONS"].includes(request.method)) return NextResponse.next();

  const site = request.headers.get("sec-fetch-site");
  const origin = request.headers.get("origin");
  const allowed = site
    ? site === "same-origin" || site === "none"
    : Boolean(origin && origin !== "null");

  if (!allowed) {
    return NextResponse.json({ error: "Cross-site request blocked" }, { status: 403 });
  }
  return NextResponse.next();
}

export const config = {
  matcher: "/api/:path*",
};
