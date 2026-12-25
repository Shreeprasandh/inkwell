"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import type { PartyScoreEntry, PartySeriesState } from "@/lib/ai/types";
import { copyTextWithFallback } from "@/lib/platform/device";
import { sfx } from "@/lib/sound/sfx";
import { UiIcon } from "@/components/InkwellIcons";

interface PartyPodiumModalProps {
  standings: PartyScoreEntry[];
  series?: PartySeriesState | null;
  roomCode: string | null;
  onClose: () => void;
}

const MEDAL_STYLES = [
  { rank: "1ST", icon: "crown" as const, border: "#f5c451", text: "#f5c451", bg: "rgba(245, 196, 81, 0.12)" },
  { rank: "2ND", icon: "star-filled" as const, border: "#cbd5e1", text: "#e2e8f0", bg: "rgba(203, 213, 225, 0.08)" },
  { rank: "3RD", icon: "trophy" as const, border: "#d97706", text: "#fbbf24", bg: "rgba(217, 119, 6, 0.08)" },
  { rank: "4TH", icon: "die" as const, border: "#334155", text: "#94a3b8", bg: "rgba(30, 41, 59, 0.2)" },
] as const;

export function PartyPodiumModal({ standings, series, roomCode, onClose }: PartyPodiumModalProps) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        sfx.click();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const sorted = [...standings].sort((a, b) => b.points - a.points || b.wins - a.wins);

  const modalContent = (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Party Cup Standings Podium"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          sfx.click();
          onClose();
        }
      }}
      className="fixed inset-0 z-[80] bg-black/85 flex items-center justify-center p-3 sm:p-4"
    >
      <div className="w-full max-w-md border-2 border-[#f5c451] bg-[#090909] text-[#ededed] p-4 sm:p-5 flex flex-col gap-3 shadow-[0_24px_80px_rgba(0,0,0,0.95)] animate-banner-wipe">
        <div className="flex items-center justify-between border-b border-[#242424] pb-2.5">
          <span className="text-xs font-bold tracking-widest text-[#f5c451]">
            ★ PARTY CUP PODIUM {roomCode ? `· ${roomCode}` : ""}
          </span>
          <button
            type="button"
            onClick={() => {
              sfx.click();
              onClose();
            }}
            className="px-2 py-0.5 text-[11px] border border-[#2e2e2e] text-[#a3a3a3] hover:text-[#ededed] cursor-pointer"
          >
            [ ESC ]
          </button>
        </div>

        <pre className="text-[10px] text-[#f5c451] text-center leading-tight select-none">
{`   +-------------------------+
   |     INKWELL PODIUM      |
   +-------------------------+`}
        </pre>

        {series?.active && (
          <div className="border border-[#f5c451]/60 bg-[#422006]/30 px-3 py-1.5 text-[10px] text-center font-bold tracking-widest text-[#fde047] tabular-nums">
            {series.championSeat
              ? `♛ INKWELL Bo${series.bestOf} CUP CHAMPION: P${series.championSeat} ♛`
              : `INKWELL Bo${series.bestOf} CUP · ROUND ${Math.min(series.games.length, series.completedRounds + 1)} / ${series.games.length}`}
          </div>
        )}

        <div className="space-y-2">
          {sorted.map((entry, idx) => {
            const m = MEDAL_STYLES[Math.min(3, idx)];
            return (
              <div
                key={entry.playerId}
                className="border px-3 py-2.5 flex items-center justify-between gap-2 text-xs tabular-nums"
                style={{ borderColor: m.border, backgroundColor: m.bg }}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="font-black w-12 shrink-0 inline-flex items-center gap-1" style={{ color: m.text }}>
                    <UiIcon kind={m.icon} className="w-3.5 h-3.5" />
                    <span>{m.rank}</span>
                  </span>
                  <div className="min-w-0">
                    <div className="font-bold text-[#f5f5f5] truncate">
                      P{entry.seat} @{entry.name}
                    </div>
                    <div className="text-[10px] text-[#94a3b8]">{entry.wins}W · {entry.draws}D</div>
                  </div>
                </div>
                <div className="text-sm font-black shrink-0" style={{ color: m.text }}>
                  {entry.points} PTS
                </div>
              </div>
            );
          })}
        </div>

        <div className="flex items-center justify-between gap-2 pt-1">
          <button
            type="button"
            onClick={async () => {
              sfx.click();
              const lines = [
                `INKWELL PARTY CUP${roomCode ? ` (${roomCode})` : ""}`,
                ...sorted.map((s, idx) => `#${idx + 1} P${s.seat} @${s.name} · ${s.wins}W · ${s.points} PTS`),
                "playinkwell.vercel.app",
              ];
              if (await copyTextWithFallback(lines.join("\n"))) {
                setCopied(true);
                setTimeout(() => setCopied(false), 1800);
              }
            }}
            className="px-2.5 py-1 text-[10px] font-bold border border-[#f5c451]/60 text-[#f5c451] hover:bg-[#f5c451]/15 cursor-pointer"
          >
            {copied ? "[ ✓ COPIED STANDINGS ]" : "[ COPY PODIUM ]"}
          </button>
          <p className="text-[10px] text-[#737373] text-right">
            +100 Win · +40 Draw · +15 Participation
          </p>
        </div>
      </div>
    </div>
  );

  if (typeof document === "undefined") return null;
  return createPortal(modalContent, document.body);
}
