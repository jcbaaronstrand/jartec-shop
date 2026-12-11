"use client";

import { useEffect, useState } from "react";

type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

export default function InstallPrompt() {
  const [deferred, setDeferred] = useState<BeforeInstallPromptEvent | null>(null);
  const [standalone, setStandalone] = useState(false);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    const media = window.matchMedia("(display-mode: standalone)");
    const check = () => setStandalone(media.matches || (navigator as Navigator & { standalone?: boolean }).standalone === true);
    check();
    media.addEventListener?.("change", check);

    const onPrompt = (e: Event) => {
      e.preventDefault();
      setDeferred(e as BeforeInstallPromptEvent);
    };
    window.addEventListener("beforeinstallprompt", onPrompt);

    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => undefined);
    }

    try {
      setDismissed(localStorage.getItem("jartec-install-dismissed") === "1");
    } catch {
      /* ignore */
    }

    return () => {
      media.removeEventListener?.("change", check);
      window.removeEventListener("beforeinstallprompt", onPrompt);
    };
  }, []);

  if (standalone || dismissed || !deferred) return null;

  return (
    <div className="install-banner">
      <div>
        <strong>Add JARTEC to Home Screen</strong>
        <p className="muted">Install for full-screen phone / tablet use.</p>
      </div>
      <div className="install-actions">
        <button
          type="button"
          onClick={async () => {
            await deferred.prompt();
            setDeferred(null);
          }}
        >
          Install
        </button>
        <button
          type="button"
          className="ghost"
          onClick={() => {
            try {
              localStorage.setItem("jartec-install-dismissed", "1");
            } catch {
              /* ignore */
            }
            setDismissed(true);
          }}
        >
          Not now
        </button>
      </div>
    </div>
  );
}
