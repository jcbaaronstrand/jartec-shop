"use client";

import { useEffect, useState } from "react";
import { PHASES, describeTool, formatTime, isHot, type Asset } from "@/lib/tracker";
import { AssetList, Empty, actionLabel, useTracker } from "./common";

const SLIDES = ["Hot tools", "Recently processed", "Field ready", "Inventory", "Updates"] as const;

export function FloorQueue() {
  const { data, user } = useTracker();
  const [tv, setTv] = useState(user.role === "guest");
  const [slide, setSlide] = useState(0);
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    if (!tv || paused) return;
    const id = window.setInterval(() => setSlide((s) => (s + 1) % SLIDES.length), 12000);
    return () => window.clearInterval(id);
  }, [tv, paused]);

  useEffect(() => {
    if (!tv) return;
    let lock: WakeLockSentinel | null = null;
    let cancelled = false;
    const request = async () => {
      try {
        if ("wakeLock" in navigator && document.visibilityState === "visible") {
          const next = await navigator.wakeLock.request("screen");
          if (cancelled) void next.release();
          else lock = next;
        }
      } catch {
        // Screen wake lock may be unavailable or denied.
      }
    };
    void request();
    const onVisible = () => { if (document.visibilityState === "visible") void request(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVisible);
      if (lock) void lock.release().catch(() => undefined);
    };
  }, [tv]);

  const hot = data.assets
    .filter((a) => isHot(a) && a.location !== "IN-FIELD")
    .sort((a, b) => Number(b.urgent) - Number(a.urgent) || (a.neededDate || "9999").localeCompare(b.neededDate || "9999"));
  const ready = data.assets.filter((a) => a.phase === "FIELD READY" && a.location !== "IN-FIELD");

  const processedIds: string[] = [];
  for (const e of data.activity) {
    if (!e.serial || processedIds.includes(e.serial)) continue;
    if (["move_tool", "incoming_ticket", "outgoing_ticket"].includes(e.action)) processedIds.push(e.serial);
  }
  const recent = processedIds
    .map((s) => data.assets.find((a) => a.serial === s))
    .filter((a): a is Asset => !!a)
    .slice(0, 12);

  const inventory = (
    <div className="jt-phases">
      {PHASES.map((p) => (
        <div className="jt-stat" key={p}>
          <span>{p}</span>
          <strong>{data.assets.filter((a) => a.phase === p && a.location !== "IN-FIELD").length}</strong>
        </div>
      ))}
      <div className="jt-stat"><span>IN-FIELD</span><strong>{data.assets.filter((a) => a.location === "IN-FIELD").length}</strong></div>
    </div>
  );

  const hotList = hot.length ? (
    <ul className="jt-feed">
      {hot.map((a) => (
        <li key={a.id}>
          <div className="jt-row between">
            <strong>{a.serial}</strong>
            <span className="jt-hot">{a.urgent ? "URGENT" : "THIS WEEK"}</span>
          </div>
          <span>{describeTool(a)}</span>
          <small>{[a.phase, a.neededDate ? `Needed ${a.neededDate}` : "", a.neededLocation].filter(Boolean).join(" · ")}</small>
        </li>
      ))}
    </ul>
  ) : <Empty>No urgent tools or tools scheduled this week.</Empty>;

  const updates = (
    <>
      {data.board.length ? (
        <ul className="jt-feed">
          {data.board.filter((b) => !b.done).slice(0, 8).map((b) => (
            <li key={b.id}><strong>{b.kind}{b.date ? ` · ${b.date}` : ""}</strong><span className="jt-pre">{b.text}</span></li>
          ))}
        </ul>
      ) : null}
      {data.activity.length ? (
        <ul className="jt-feed">
          {data.activity.slice(0, 10).map((e) => (
            <li key={e.id}>
              <strong>{actionLabel(e.action)}</strong>
              <span>{e.detail}</span>
              <small>{[e.actor, formatTime(e.at)].filter(Boolean).join(" · ")}</small>
            </li>
          ))}
        </ul>
      ) : !data.board.length ? <Empty>No recent updates.</Empty> : null}
    </>
  );

  if (tv) {
    const current = SLIDES[slide];
    return (
      <section className="jt-tv" aria-label="Floor queue TV display">
        <div className="jt-row between">
          <div>
            <p className="jt-eyebrow">FLOOR QUEUE · {slide + 1} / {SLIDES.length}</p>
            <h2>{current}</h2>
          </div>
          <div className="jt-row">
            <button type="button" className="jt-btn" onClick={() => setPaused((p) => !p)}>{paused ? "Resume" : "Pause"}</button>
            <button type="button" className="jt-btn" onClick={() => {
              const el = document.documentElement;
              if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
              else void el.requestFullscreen?.().catch(() => undefined);
            }}>Fullscreen</button>
            <button type="button" className="jt-btn" onClick={() => {
              if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
              setTv(false);
            }}>Show all</button>
          </div>
        </div>
        <div className="jt-tv-content" aria-live="polite">
          {current === "Hot tools" ? hotList : null}
          {current === "Recently processed" ? <AssetList assets={recent} empty="No tools have been processed recently." /> : null}
          {current === "Field ready" ? <AssetList assets={ready} empty="No tools are field ready." /> : null}
          {current === "Inventory" ? (
            <>
              <p className="jt-tv-total">{data.assets.length} tools in inventory</p>
              {inventory}
            </>
          ) : null}
          {current === "Updates" ? updates : null}
        </div>
        <div className="jt-row jt-tv-dots">
          {SLIDES.map((s, i) => (
            <button type="button" key={s} className={`jt-btn small ${i === slide ? "primary" : ""}`} aria-pressed={i === slide} onClick={() => setSlide(i)}>{s}</button>
          ))}
        </div>
      </section>
    );
  }

  const pending = data.approvals.filter((a) => a.status === "pending");
  return (
    <>
      <div className="jt-row between jt-section">
        <span className="jt-muted">{data.assets.length} tools · {data.assets.filter((a) => a.location === "IN-FIELD").length} in field</span>
        <button type="button" className="jt-btn" onClick={() => setTv(true)}>TV display</button>
      </div>
      <section className="jt-section">{inventory}</section>
      {pending.length ? (
        <section className="jt-card">
          <h2>Waiting for approval ({pending.length})</h2>
          <ul className="jt-feed">
            {pending.map((p) => <li key={p.id}><strong>{p.serial}</strong><span>{p.summary}</span></li>)}
          </ul>
        </section>
      ) : null}
      <div className="jt-grid two">
        <section className="jt-card"><h2>Hot tools</h2>{hotList}</section>
        <section className="jt-card"><h2>Recently processed</h2><AssetList assets={recent} empty="No tools have been processed recently." /></section>
        <section className="jt-card"><h2>Field ready / redressed</h2><AssetList assets={ready} empty="No tools are field ready." /></section>
        <section className="jt-card"><h2>Recent updates</h2>{updates}</section>
      </div>
      <details className="jt-card">
        <summary>All inventory ({data.assets.length})</summary>
        <AssetList assets={data.assets} />
      </details>
    </>
  );
}
