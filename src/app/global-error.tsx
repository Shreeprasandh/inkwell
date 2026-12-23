"use client";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="en">
      <body
        style={{
          margin: 0,
          minHeight: "100dvh",
          backgroundColor: "#070707",
          color: "#ededed",
          fontFamily: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          padding: "16px",
        }}
      >
        <div
          role="alert"
          style={{
            width: "100%",
            maxWidth: "440px",
            border: "1px solid #7f1d1d",
            backgroundColor: "#0d0d0d",
            padding: "24px",
            textAlign: "center",
          }}
        >
          <div style={{ fontSize: "12px", fontWeight: 700, letterSpacing: "0.22em", color: "#fb7185" }}>
            [ INKWELL · CRITICAL ERROR ]
          </div>
          <p style={{ fontSize: "12px", color: "#a3a3a3", margin: "12px 0 18px", wordBreak: "break-word" }}>
            {error?.message || "Application shell failed to initialize."}
          </p>
          <div style={{ display: "flex", gap: "8px", justifyContent: "center", flexWrap: "wrap" }}>
            <button
              type="button"
              onClick={() => reset()}
              style={{
                padding: "8px 16px",
                fontSize: "12px",
                fontWeight: 700,
                border: "1px solid #f5c451",
                color: "#f5c451",
                background: "transparent",
                cursor: "pointer",
              }}
            >
              [ ↻ RETRY ]
            </button>
            <button
              type="button"
              onClick={() => window.location.reload()}
              style={{
                padding: "8px 16px",
                fontSize: "12px",
                border: "1px solid #2e2e2e",
                color: "#a3a3a3",
                background: "transparent",
                cursor: "pointer",
              }}
            >
              [ RELOAD ]
            </button>
          </div>
        </div>
      </body>
    </html>
  );
}
