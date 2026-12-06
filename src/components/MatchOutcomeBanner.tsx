"use client";

import type { GameStatEntry } from "@/lib/games/stats";
import { sfx } from "@/lib/sound/sfx";

export type MatchOutcomeKind = "win" | "lose" | "draw";

interface MatchOutcomeBannerProps {
  kind: MatchOutcomeKind;
  headline: string;
  commentary?: string;
  accentColor: string;
  stat?: GameStatEntry | null;
  score?: number | null;
  playerName?: string;
  playerId?: string;
  screenShake?: boolean;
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
  stat,
  score,
  playerName,
  playerId,
  screenShake = true,
  onRematch,
  onDismiss,
  onBack,
}: MatchOutcomeBannerProps) {
  const color = kind === "win" ? accentColor : kind === "lose" ? "#f43f5e" : "#94a3b8";
  const art = kind === "win" ? WIN_ART : kind === "lose" ? LOSE_ART : DRAW_ART;
  const isNewBest =
    typeof score === "number" && stat?.bestScore !== null && stat?.bestScore !== undefined && score > 0 && score >= stat.bestScore;

  return (
    <div className="fixed inset-0 z-40 bg-black/72 flex items-center justify-center p-3 sm:p-4 pointer-events-auto animate-banner-wipe">
      <div
        className={`w-full max-w-md border-2 bg-[#07080c] p-4 sm:p-6 text-center flex flex-col items-center gap-3.5 ${
          kind === "lose" && screenShake ? "animate-ascii-shake" : "animate-card-slam"
        }`}
        style={{ borderColor: color }}
      >
        <pre className="text-[10px] sm:text-sm font-bold leading-tight max-w-full overflow-hidden" style={{ color }}>
          {art.join("\n")}
        </pre>

        <p className="text-sm sm:text-base font-bold text-[#f8fafc] tracking-wide break-words max-w-full">
          {headline}
        </p>

        {playerName && (
          <div className="text-[10px] tracking-[0.18em] text-[#8e95aa] tabular-nums">
            PLAYER: <span className="text-[#e6e4dd] font-bold">{playerName}</span>
            {playerId ? ` · ${playerId}` : ""}
          </div>
        )}

        {isNewBest && (
          <div className="animate-tile-pop text-[11px] font-bold tracking-widest px-2.5 py-0.5 border border-[#facc15] text-[#facc15] tabular-nums">
            ★ NEW PERSONAL BEST: {score} ★
          </div>
        )}

        {stat && stat.played > 0 && (
          <div className="animate-tile-pop flex flex-wrap items-center justify-center gap-3 text-[11px] text-[#94a3b8] border border-[#1d2230] bg-[#0b0d14] px-3 py-1.5 tabular-nums w-full">
            <span>W {stat.wins}</span>
            <span>L {stat.losses}</span>
            <span>D {stat.draws}</span>
            {stat.currentStreak > 1 && <span className="text-[#facc15]">STREAK {stat.currentStreak}</span>}
            {stat.bestScore !== null && <span className="text-[#e6e4dd]">BEST {stat.bestScore}</span>}
          </div>
        )}

        {commentary && (
          <p className="text-xs text-[#cbd5e1] italic border border-[#232734] bg-[#0b0d14] px-3 py-2 w-full break-words">
            &ldquo;{commentary}&rdquo;
          </p>
        )}

        <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
          <button
            type="button"
            onClick={() => {
              sfx.click();
              onRematch();
            }}
            className="px-4 py-2 text-xs font-bold border transition-colors cursor-pointer hover:bg-white/10 active:scale-[0.98]"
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
            className="px-4 py-2 text-xs border border-[#2c3142] text-[#a6adc8] hover:text-[#f8fafc] transition-colors cursor-pointer active:scale-[0.98]"
          >
            [ VIEW BOARD ]
          </button>
          <button
            type="button"
            onClick={() => {
              sfx.click();
              onBack();
            }}
            className="px-4 py-2 text-xs border border-[#2c3142] text-[#a6adc8] hover:text-[#f8fafc] transition-colors cursor-pointer active:scale-[0.98]"
          >
            [ ← ARCADE ]
          </button>
        </div>
      </div>
    </div>
  );
}
