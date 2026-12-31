"use client";

import { useEffect, useState } from "react";
import { FORM_LABELS, defaultFormFields, type FormKind } from "@/lib/forms";
import { ROUTE_LOCATIONS, type ShopState } from "@/lib/types";
import { PHASES, PHASE_NOTES, describeTool, formatTime, isNitrogenAccelerator, locationLabel, type Asset, type Phase } from "@/lib/tracker";
import { ApiError, Empty, LocationSelect, Modal, actionLabel, api, post, useTracker } from "./common";
import type { TrackerUser } from "@/lib/tracker";

export function ToolDetail({ id, onClose }: { id: string; onClose: () => void }) {
  const { data, staff, act, startTicket, openParts } = useTracker();
  const a = data.assets.find((x) => x.id === id);
  if (!a) {
    return <Modal title="Tool" onClose={onClose}><Empty>This tool is no longer in inventory.</Empty></Modal>;
  }
  return <Detail key={a.id} a={a} onClose={onClose} staff={staff} act={act} startTicket={startTicket} openParts={openParts} />;
}

function Detail({ a, onClose, staff, act, startTicket, openParts }: {
  a: Asset;
  onClose: () => void;
  staff: boolean;
  act: ReturnType<typeof useTracker>["act"];
  startTicket: ReturnType<typeof useTracker>["startTicket"];
  openParts: ReturnType<typeof useTracker>["openParts"];
}) {
  const { data, user } = useTracker();
  const [location, setLocation] = useState(a.location);
  const [urgent, setUrgent] = useState(a.urgent);
  const [neededDate, setNeededDate] = useState(a.neededDate);
  const [neededLocation, setNeededLocation] = useState(a.neededLocation);
  const [busy, setBusy] = useState(false);

  async function run(body: Record<string, unknown>) {
    setBusy(true);
    await act(body);
    setBusy(false);
  }

  const nextIndex = PHASES.indexOf(a.phase) + 1;
  const next: Phase | undefined = PHASES[nextIndex];
  const history = data.activity.filter((e) => e.serial === a.serial || (!e.serial && e.detail.includes(a.serial)));

  return (
    <Modal title={a.serial} onClose={onClose} wide>
      <div>
        <p><strong>{describeTool(a)}</strong></p>
        <p className="jt-muted">{a.condition} · Thread: {a.thread || "Not specified"}</p>
      </div>
      <dl className="jt-dl">
        <dt>Redress phase</dt><dd>{a.phase}</dd>
        <dt>Location</dt>
        <dd>
          {a.location ? locationLabel(a.location) : a.legacyLocation ? `${a.legacyLocation} (previous location)` : "Unassigned"}
          {a.location === "IN-FIELD" && a.route ? ` · ${a.route}` : ""}
        </dd>
        {a.customer ? <><dt>Customer</dt><dd>{a.customer}</dd></> : null}
        {a.jobNumber ? <><dt>Job #</dt><dd>{a.jobNumber}</dd></> : null}
        <dt>Received</dt><dd>{a.receivedAt}</dd>
        {a.returnExpected ? <><dt>Expected return</dt><dd>{a.returnExpected}</dd></> : null}
        {a.lastMovedBy ? <><dt>Last updated by</dt><dd>{a.lastMovedBy} · {formatTime(a.lastMovedAt)}</dd></> : null}
      </dl>
      <p className="jt-muted">{PHASE_NOTES[a.phase]}</p>

      {staff ? (
        <>
          <section className="jt-inner">
            <h3>Move to redress phase</h3>
            {a.location === "IN-FIELD" ? (
              <p className="jt-muted">Create an incoming ticket when this tool returns to the shop.</p>
            ) : (
              <div className="jt-row">
                {PHASES.map((p) => (
                  <button type="button" key={p} disabled={busy || a.phase === p}
                    className={`jt-btn ${a.phase === p ? "primary" : ""}`}
                    onClick={() => void run({ action: "move", id: a.id, phase: p })}>
                    {p}
                  </button>
                ))}
              </div>
            )}
            {next && a.location !== "IN-FIELD" ? <small className="jt-block jt-top">Next phase: {next}</small> : null}
          </section>
          <section className="jt-inner">
            <h3>Change location</h3>
            <div className="jt-row">
              <div className="jt-grow"><LocationSelect value={location} onChange={setLocation} /></div>
              <button type="button" className="jt-btn" disabled={busy || !location || location === a.location}
                onClick={() => void run({ action: "move", id: a.id, location })}>Save location</button>
            </div>
          </section>
          <details className="jt-inner">
            <summary>Priority and weekly schedule{a.urgent ? " · Urgent" : ""}</summary>
            <div className="jt-stack jt-top">
              <label className="jt-check"><input type="checkbox" checked={urgent} onChange={(e) => setUrgent(e.target.checked)} />Urgent — needs redress</label>
              <div className="jt-fields">
                <label>Date needed<input type="date" value={neededDate} onChange={(e) => setNeededDate(e.target.value)} /></label>
                <label>Needed at
                  <input list="jt-detail-routes" value={neededLocation} onChange={(e) => setNeededLocation(e.target.value)} />
                  <datalist id="jt-detail-routes">{ROUTE_LOCATIONS.map((r) => <option key={r} value={r} />)}</datalist>
                </label>
              </div>
              <div><button type="button" className="jt-btn" disabled={busy} onClick={() => void run({
                action: "priority", id: a.id, urgent, neededDate, neededLocation,
              })}>Save schedule</button></div>
            </div>
          </details>
          <div className="jt-row">
            <button type="button" className="jt-btn" onClick={() => { onClose(); startTicket(a, a.location === "IN-FIELD" ? "Incoming" : "Outgoing"); }}>
              Create {a.location === "IN-FIELD" ? "incoming" : "outgoing"} ticket
            </button>
            <button type="button" className="jt-btn" onClick={() => { onClose(); openParts(a.serial); }}>Parts / Seals</button>
          </div>
          {(a.phase === "TEST" || a.phase === "BUILD" || a.test.recordedAt) ? <TestPanel a={a} /> : null}
          <ToolForms a={a} />
        </>
      ) : null}

      {user.role !== "guest" ? (
        <section>
          <h3>History</h3>
          {history.length ? (
            <ul className="jt-feed">
              {history.slice(0, 50).map((e) => (
                <li key={e.id}><strong>{actionLabel(e.action)}</strong><span>{e.detail}</span><small>{e.actor} · {formatTime(e.at)}</small></li>
              ))}
            </ul>
          ) : <Empty>No recorded movements yet.</Empty>}
        </section>
      ) : null}
    </Modal>
  );
}

function TestPanel({ a }: { a: Asset }) {
  const { act } = useTracker();
  const [issues, setIssues] = useState(a.test.issues);
  const [viscosity, setViscosity] = useState(a.test.viscosity);
  const [results, setResults] = useState(a.test.results);
  const [nitrogenResult, setNitrogenResult] = useState(a.test.nitrogenResult);
  const [nitrogenUsed, setNitrogenUsed] = useState(a.test.nitrogenUsed);
  const nitrogen = isNitrogenAccelerator(a.code);

  return (
    <section className="jt-inner">
      <h3>Test results</h3>
      <p className="jt-muted">
        Review any redress issues and record oil viscosity for this tool&apos;s condition ({a.condition}).
      </p>
      <div className="jt-stack jt-top">
        <label>Redress issues
          <textarea rows={2} value={issues} onChange={(e) => setIssues(e.target.value)} placeholder="Issues found during redress" />
        </label>
        <label>Oil viscosity suggestion
          <input value={viscosity} onChange={(e) => setViscosity(e.target.value)} placeholder="Suggested viscosity for this tool condition" />
        </label>
        <label>Manual test results
          <textarea rows={2} value={results} onChange={(e) => setResults(e.target.value)} placeholder="Enter results if an issue arises" />
        </label>
        {nitrogen ? (
          <div className="jt-fields">
            <label>Nitrogen test result
              <input value={nitrogenResult} onChange={(e) => setNitrogenResult(e.target.value)} />
            </label>
            <label>Estimated nitrogen used
              <input value={nitrogenUsed} onChange={(e) => setNitrogenUsed(e.target.value)} inputMode="decimal" />
            </label>
          </div>
        ) : null}
        {a.test.recordedBy ? <small>Last recorded by {a.test.recordedBy} · {formatTime(a.test.recordedAt)}</small> : null}
        <div>
          <button type="button" className="jt-btn primary" onClick={() => void act({
            action: "save_test",
            id: a.id,
            test: { issues, viscosity, results, nitrogenResult, nitrogenUsed },
          })}>Save test results</button>
        </div>
      </div>
    </section>
  );
}

function ToolForms({ a }: { a: Asset }) {
  const { notify, refresh, withPin, syncUser } = useTracker();
  const [state, setState] = useState<ShopState | null>(null);
  const [kind, setKind] = useState<FormKind>("inspection");
  const [fields, setFields] = useState<Record<string, string>>(() => ({
    ...defaultFormFields("inspection"),
  }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    api<ShopState>("/api/shop").then((s) => { if (!cancelled) setState(s); }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [a.id]);

  async function perform(fn: (pin?: string) => Promise<{ user?: TrackerUser }>) {
    setBusy(true);
    setError("");
    try {
      const result = await withPin(fn);
      if (result.user) syncUser(result.user);
      setState(await api<ShopState>("/api/shop"));
      await refresh();
      notify("Document saved.");
    } catch (e) {
      if (!(e instanceof ApiError && e.status === 0)) {
        setError(e instanceof Error ? e.message : "Could not save document.");
      }
    } finally {
      setBusy(false);
    }
  }

  const docs = (state?.documents || []).filter((d) => d.serial === a.serial);
  const runs = (state?.runs || []).filter((r) => r.serial === a.serial);

  return (
    <details className="jt-inner">
      <summary>Forms, documents, and runs</summary>
      <div className="jt-stack jt-top">
        <p className="jt-muted">
          PDFs are saved under this asset number, for example {a.serial}-12.29.26-TQ.
          Suffixes: IN inspection, Q quality, TQ torque, JT jar test, JTD jar test down, JTU jar test up.
        </p>
        <label>Upload torque, test, inspection, or quality PDFs
          <input type="file" accept="application/pdf" multiple disabled={busy} onChange={(e) => {
            const files = Array.from(e.target.files || []);
            e.target.value = "";
            if (!files.length) return;
            void perform((pin) => {
              const form = new FormData();
              form.set("pin", pin || "");
              form.set("jarId", a.id);
              for (const file of files) form.append("files", file);
              return api("/api/forms/documents", { method: "POST", body: form });
            });
          }} />
        </label>
        <div>
          <button type="button" className="jt-btn" disabled={busy} onClick={() => void perform((pin) =>
            api("/api/forms/documents", {
              method: "POST",
              body: JSON.stringify({ action: "sync", pin: pin || "" }),
            }))}>Pull PDFs from ShareFile</button>
          {error ? <p className="error" role="alert">{error}</p> : null}
        </div>
        <label>Upload NOV tester PDF
          <input type="file" accept="application/pdf" disabled={busy} onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (!file) return;
            const form = new FormData();
            form.append("file", file);
            form.append("jarId", a.id);
            void perform((pin) => {
              form.set("pin", pin || "");
              return api("/api/forms/ingest", { method: "POST", body: form });
            });
          }} />
        </label>
        <label>Form
          <select value={kind} onChange={(e) => {
            const k = e.target.value as FormKind;
            setKind(k);
            setFields(defaultFormFields(k));
          }}>
            {(Object.keys(FORM_LABELS) as FormKind[]).map((k) => <option key={k} value={k}>{FORM_LABELS[k]}</option>)}
          </select>
        </label>
        <div className="jt-fields">
          {Object.entries(fields).filter(([k]) => k !== "connectionsJson").map(([k, v]) => (
            <label key={k}>{k.replace(/([A-Z])/g, " $1").replace(/^./, (c) => c.toUpperCase())}
              <input value={v} onChange={(e) => setFields((f) => ({ ...f, [k]: e.target.value }))} />
            </label>
          ))}
        </div>
        <div>
          <button type="button" className="jt-btn primary" disabled={busy} onClick={() => void perform((pin) =>
            post("/api/forms", {
              pin,
              jarId: a.id,
              kind,
              formKind: kind,
              fields: { ...fields, toolSerial: a.serial, jobNo: fields.jobNo || a.jobNumber },
              uploadShareFile: true,
            }))}>Generate and save PDF</button>
        </div>
        {error ? <p className="error">{error}</p> : null}
        {docs.length ? (
          <ul className="jt-feed">
            {docs.map((d) => (
              <li key={d.id}>
                <strong>{d.title}</strong>
                <small>{d.createdBy} · {formatTime(d.createdAt)}</small>
                <div className="jt-row">
                  {d.hasPdf ? <a href={`/api/forms/${d.id}`} target="_blank" rel="noreferrer">Download</a> : null}
                  {d.sharefileUrl ? <a href={d.sharefileUrl} target="_blank" rel="noreferrer">ShareFile</a> : null}
                </div>
              </li>
            ))}
          </ul>
        ) : <Empty>No documents for this tool.</Empty>}
        {runs.length ? (
          <ul className="jt-feed">
            {runs.map((r) => (
              <li key={r.id}><strong>Run · {r.status}</strong><small>{[r.startedAt, r.endedAt, r.jobNumber].filter(Boolean).join(" · ")}</small></li>
            ))}
          </ul>
        ) : null}
      </div>
    </details>
  );
}
