import { ImageResponse } from "next/og";
import { GAMES } from "@/lib/games/registry";

export const alt = "INKWELL — 59-Game Reactive ASCII Arcade";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function OpenGraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          backgroundColor: "#070707",
          color: "#ededed",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: "56px",
          fontFamily: "monospace",
          border: "8px solid #242424",
        }}
      >
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            borderBottom: "2px solid #242424",
            paddingBottom: "24px",
            fontSize: "22px",
            letterSpacing: "4px",
            color: "#a3a3a3",
          }}
        >
          <span>[ PLAYINKWELL.VERCEL.APP ]</span>
          <span style={{ color: "#f5c451" }}>v1.2 · OPEN SOURCE</span>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: "20px" }}>
          <div
            style={{
              fontSize: "108px",
              fontWeight: 700,
              letterSpacing: "18px",
              color: "#f5c451",
              lineHeight: 1,
            }}
          >
            INKWELL
          </div>
          <div style={{ display: "flex", fontSize: "34px", color: "#ededed", letterSpacing: "2px" }}>
            {`${GAMES.length} PLAYABLE ASCII CLASSICS · ZERO ADS · INSTANT PLAY`}
          </div>
          <div style={{ display: "flex", fontSize: "24px", color: "#858585" }}>
            Board · Card · Strategy · Paper · Mind · 60fps Arcade
          </div>
        </div>

        <div style={{ display: "flex", gap: "18px", fontSize: "20px", fontWeight: 700 }}>
          <div style={{ padding: "12px 22px", border: "2px solid #f5c451", color: "#f5c451" }}>
            SOLO AI
          </div>
          <div style={{ padding: "12px 22px", border: "2px solid #4ade80", color: "#4ade80" }}>
            2–4P ONLINE RELAY
          </div>
          <div style={{ padding: "12px 22px", border: "2px solid #38bdf8", color: "#38bdf8" }}>
            PASS &amp; PLAY
          </div>
          <div style={{ padding: "12px 22px", border: "2px solid #2e2e2e", color: "#ededed" }}>
            UTC DAILY SEEDS
          </div>
        </div>
      </div>
    ),
    { ...size },
  );
}
