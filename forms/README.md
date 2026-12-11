# Customer PDF form templates

Official reference PDFs used for customer packets and tool run history:

| File | Form | Status |
| --- | --- | --- |
| `torque_log.pdf` | Torque log summary (+ per-connection charts) | ✅ on file (`A31214-HE-…-TQ.pdf`) |
| `testreportjar.pdf` | Jar / hydraulic test report | ✅ on file |
| `inspection.pdf` | Inspection form | ⏳ upload next |
| `quality.pdf` | Quality form | ⏳ upload next |

Upload the NOV LM2 computer PDF on a tool (Shop → run history → **NOV tester → Yellowjacket PDF**). JARTEC parses operator, job, tool S/N, and push/pull (or torque) metrics, then builds a **Yellowjacket-branded customer PDF**, attaches it to the tool’s open run, and can upload to ShareFile when `SHAREFILE_*` secrets are set.

`testreportjar.pdf` is the text-based jar test sheet the tester computer generates. Scanned torque chart pages may lack extractable text — summary fields are still filled when present.

Templates stay as the visual source of truth (not AcroForm).
