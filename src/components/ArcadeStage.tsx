"use client";

import type { ReactNode } from "react";
import { sfx } from "@/lib/sound/sfx";

interface ArcadeStageProps {
  accentColor: string;
  paused: boolean;
  onTogglePause: () => void;
  phase: "playing" | "p1done" | "over";
  p1Score?: number;
  onStartP2?: () => void;
  controls?: ReactNode;
  hint?: string;
  children: ReactNode;
}

/**
 * Shared real-time arcade wrapper providing Pause (`P` / button), blur/dialog freeze overlay,
 * and Pass & Play Player-1-to-Player-2 score handoff UI.
 */
export function ArcadeStage({
  accentColor,
  paused,
  onTogglePause,
  phase,
  p1Score = 0,
  onStartP2,
  controls,
  hint,
  children,
}: ArcadeStageProps) {
  if (phase === "p1done" && onStartP2) {
    return (
      <div className="flex flex-col items-center gap-4 py-10 text-center">
        <p className="text-sm font-bold tabular-nums" style={{ color: accentColor }}>
          PLAYER 1 SCORE: {p1Score} PTS
        </p>
        <p className="text-xs text-[#94a3b8]">Pass controls to Player 2 to beat the target.</p>
        <button
          type="button"
          onClick={() => {
            sfx.click();
            onStartP2();
          }}
          className="px-5 py-2.5 text-xs font-bold border border-[#facc15] text-[#facc15] hover:bg-[#facc15]/10 active:scale-[0.98] transition-colors cursor-pointer"
        >
          [ START PLAYER 2 RUN → ]
        </button>
      </div>
    );
  }

  return (
    <div className="flex flex-col items-center gap-3 w-full">
      <div className="w-full max-w-[680px] flex items-center justify-end">
        <button
          type="button"
          onClick={() => {
            sfx.click();
            onTogglePause();
          }}
          className="px-2.5 py-1 text-[11px] border border-[#2b3040] bg-[#07080c] text-[#94a3b8] hover:text-[#f4f1ea] cursor-pointer"
        >
          {paused ? "[ ▶ RESUME (P) ]" : "[ ❚❚ PAUSE (P) ]"}
        </button>
      </div>

      <div className="relative w-full flex justify-center">
        {children}
        {paused && phase === "playing" && (
          <div className="absolute inset-0 bg-[#07080c]/85 flex flex-col items-center justify-center gap-3 z-20 border border-[#2b3040]">
            <div className="text-sm font-bold tracking-[0.2em]" style={{ color: accentColor }}>
              [ PAUSED ]
            </div>
            <button
              type="button"
              onClick={() => {
                sfx.click();
                onTogglePause();
              }}
              className="px-5 py-2 text-xs font-bold border cursor-pointer hover:bg-white/10"
              style={{ borderColor: accentColor, color: accentColor }}
            >
              [ ▶ RESUME (P) ]
            </button>
          </div>
        )}
      </div>

      {controls}
      {hint && <p className="text-[11px] text-[#8e95aa] text-center max-w-xl px-2">{hint}</p>}
    </div>
  );
}
