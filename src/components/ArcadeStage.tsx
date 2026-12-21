"use client";

import type { ReactNode } from "react";
import { useGameFx } from "@/lib/ascii/fx";
import { useWakeLock } from "@/lib/platform/device";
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
 * Shared real-time arcade wrapper providing Pause (`P` / button), live buff & combo telemetry bar,
 * blur/dialog freeze overlay, and Pass & Play Player-1-to-Player-2 score handoff UI.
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
  const hud = useGameFx();
  useWakeLock(phase === "playing" && !paused);

  if (phase === "p1done" && onStartP2) {
    return (
      <div className="flex flex-col items-center gap-4 py-10 text-center animate-card-slam">
        <p className="text-sm font-bold tabular-nums" style={{ color: accentColor }}>
          PLAYER 1 SCORE: {p1Score} PTS
        </p>
        <p className="text-xs text-[#a3a3a3]">Pass controls to Player 2 to beat the target.</p>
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

  const buffPct = hud.buff && hud.buff.totalSec > 0
    ? Math.max(0, Math.min(100, Math.round((hud.buff.remainingSec / hud.buff.totalSec) * 100)))
    : 0;

  return (
    <div className="flex flex-col items-center gap-3 w-full">
      <div className="w-full max-w-[680px] flex flex-wrap items-center justify-between gap-2 min-h-[28px]">
        <div className="flex flex-wrap items-center gap-2 text-[10px] tabular-nums">
          {hud.combo > 1 && (
            <span
              key={hud.combo}
              className="px-2 py-0.5 border font-bold tracking-wider animate-tile-pop"
              style={{ borderColor: accentColor, color: accentColor }}
            >
              COMBO ×{hud.combo}
            </span>
          )}
          {hud.buff && hud.buff.remainingSec > 0 && (
            <div
              className={`flex items-center gap-2 px-2 py-0.5 border border-[#2e2e2e] bg-[#070707] ${
                hud.buff.urgent ? "animate-urgency-pulse border-[#f59e0b]" : ""
              }`}
            >
              <span className="font-bold text-[#fde047]">{hud.buff.label}</span>
              <span className="w-12 h-1.5 bg-[#1f1f1f] overflow-hidden">
                <span
                  className="block h-full bg-[#facc15] transition-[width] duration-150"
                  style={{ width: `${buffPct}%` }}
                />
              </span>
              <span className="text-[#d4d4d4]">{Math.ceil(hud.buff.remainingSec)}s</span>
            </div>
          )}
          {hud.urgent && (
            <span className="px-2 py-0.5 border border-[#f43f5e] text-[#fda4af] font-bold animate-urgency-pulse">
              ! CRITICAL !
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={() => {
            sfx.click();
            onTogglePause();
          }}
          className="px-2.5 py-1.5 min-h-[34px] text-[11px] border border-[#2e2e2e] bg-[#070707] text-[#a3a3a3] hover:text-[#f2f2f2] cursor-pointer"
        >
          {paused ? "[ > RESUME (P) ]" : "[ || PAUSE (P) ]"}
        </button>
      </div>

      <div className="relative w-full flex justify-center">
        {children}
        {paused && phase === "playing" && (
          <div className="animate-banner-wipe absolute inset-0 bg-[#070707]/88 flex flex-col items-center justify-center gap-3 z-20 border border-[#2e2e2e]">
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
              {"[ > RESUME (P) ]"}
            </button>
          </div>
        )}
      </div>

      {controls}
      {hint && <p className="text-[11px] text-[#858585] text-center max-w-xl px-2">{hint}</p>}
    </div>
  );
}
