# JARTEC Jar Tracker

Shared shop-floor tracker for drilling and fishing tools.

Quick access pages, from left to right:

- **JARTRAK** — search tools, view and update location and redress phase, and create incoming or outgoing tickets.
- **SHOP FLOOR** — WHITEBOARD, YARDVIEW, and Parts / Seals.
- **FLOOR QUEUE** — summary and rotating TV display; the starting page for guests.
- **FIELD OPS** — planned future feature, unavailable in this prototype.
- **ADMIN ASSET** — ASSETRAK and the audit log, for admins only.

## Local

```bash
npm install
npm run dev
```

Set `JARTEC_PIN_ADMIN`, `JARTEC_PIN_TECH`, `JARTEC_PIN_ALEXANDER`, and `JARTEC_PIN_YARD` to four-digit PINs before signing in.

Open http://localhost:3000 and sign in with a shop PIN.
