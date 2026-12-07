"use client";

// Root error boundary: reports React render errors to Sentry and offers a reload.
import { useEffect } from "react";
import { t } from "@/i18n/translate";

export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    // Loaded on demand (see instrumentation-client.ts); init() is a no-op if it already ran.
    import("@/lib/sentry-browser").then((Sentry) => Sentry.captureException(error)).catch(() => {});
  }, [error]);

  return (
    <html lang="en">
      <body style={{ fontFamily: "system-ui, sans-serif", display: "grid", placeItems: "center", minHeight: "100vh", margin: 0, background: "#fff", color: "#111" }}>
        <div style={{ textAlign: "center", padding: 16 }}>
          <h1 style={{ fontSize: 24, fontWeight: 800 }}>{t("crash.title")}</h1>
          <p style={{ color: "#555" }}>{t("crash.body")}</p>
          <button onClick={() => reset()} style={{ marginTop: 16, padding: "10px 20px", borderRadius: 12, border: 0, background: "#9B111E", color: "#fff", fontWeight: 700, cursor: "pointer" }}>
            {t("crash.retry")}
          </button>
        </div>
      </body>
    </html>
  );
}
