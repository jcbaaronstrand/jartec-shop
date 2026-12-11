# JARTEC Jar Tracker

Shared shop-floor tracker for drilling and fishing jars.

- 4-digit shop PIN sign-in (digits never shown on screen)
- Status tabs: Dirty incoming → Inspection → Build/redress → Test & quality → Redressed/field ready
- Tickets with optional photo, check-in, admin-only new assets
- Multi-select bulk advance / move / set bay + saved groups
- Shared Postgres state across phones and tablets

## Local

```bash
npm install
npm run dev
```

Open http://localhost:3000 and sign in with a shop PIN.
