"use client";

import { sfx } from "@/lib/sound/sfx";

export type MatchOutcomeKind = "win" | "lose" | "draw";

interface MatchOutcomeBannerProps {
  kind: MatchOutcomeKind;
  headline: string;
  commentary?: string;
  accentColor: string;
  onRematch: () => void;
  onDismiss: () => void;
  onBack: () => void;
}

const WIN_ART = [
  "╔════════════════════════════════════╗",
  "║      ★  M A T C H   W O N  ★       ║",
  "╚════════════════════════════════════╝",
];

const LOSE_ART = [
  "╔════════════════════════════════════╗",
  "║      ✕   D E F E A T E D   ✕       ║",
  "╚════════════════════════════════════╝",
];

const DRAW_ART = [
  "╔════════════════════════════════════╗",
  "║       ≡   S T A L E M A T E   ≡    ║",
  "╚════════════════════════════════════╝",
];

export function MatchOutcomeBanner({
  kind,
  headline,
  commentary,
  accentColor,
  onRematch,
  onDismiss,
  onBack,
}: MatchOutcomeBannerProps) {
  const color = kind === "win" ? accentColor : kind === "lose" ? "#f43f5e" : "#94a3b8";
  const art = kind === "win" ? WIN_ART : kind === "lose" ? LOSE_ART : DRAW_ART;

  return (
    <div className="fixed inset-0 z-40 bg-black/65 backdrop-blur-[2px] flex items-center justify-center p-4 pointer-events-auto">
      <div
        className={`w-full max-w-md border-2 bg-[#07080c]/95 p-6 text-center flex flex-col items-center gap-4 shadow-2xl ${
          kind === "lose" ? "animate-ascii-shake" : "animate-pulse"
        }`}
        style={{
          borderColor: color,
          animationIterationCount: kind === "win" ? 2 : 1,
        }}
      >
        <pre className="text-xs sm:text-sm font-bold leading-tight" style={{ color }}>
          {art.join("\n")}
        </pre>

        <p className="text-sm sm:text-base font-bold text-[#f8fafc] tracking-wide">
          {headline}
        </p>

        {commentary && (
          <p className="text-xs text-[#cbd5e1] italic border border-[#232734] bg-[#0b0d14] px-3 py-2 w-full">
            &ldquo;{commentary}&rdquo;
          </p>
        )}

        <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
          <button
            type="button"
            onClick={() => {
              sfx.click();
              onRematch();
            }}
            className="px-4 py-2 text-xs font-bold border transition-colors cursor-pointer hover:bg-white/10"
            style={{ borderColor: color, color }}
          >
            [ ↻ PLAY AGAIN ]
          </button>
          <button
            type="button"
            onClick={() => {
              sfx.click();
              onDismiss();
            }}
            className="px-3.5 py-2 text-xs border border-[#2b3040] text-[#9ca3af] hover:text-[#e6e4dd] cursor-pointer"
          >
            [ VIEW BOARD ]
          </button>
          <button
            type="button"
            onClick={() => {
              sfx.click();
              onBack();
            }}
            className="px-3.5 py-2 text-xs border border-[#2b3040] text-[#9ca3af] hover:text-[#e6e4dd] cursor-pointer"
          >
            [ ← ARCADE ]
          </button>
        </div>
      </div>
    </div>
  );
}
