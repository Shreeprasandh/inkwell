"use client";

import { useEffect, useState } from "react";
import type { Difficulty, GameId } from "@/lib/ai/types";
import { buildDuelShareUrl, isSoloChallengeGame, type ActiveRunMode } from "@/lib/games/daily";
import { formatFramedHandle } from "@/lib/economy/catalog";
import {
  buildAsciiMatchReceipt,
  buildDailyAsciiCard,
  downloadMatchReceiptPng,
} from "@/lib/games/receipt";
import type { GameStatEntry } from "@/lib/games/stats";
import { copyTextWithFallback } from "@/lib/platform/device";
import { sfx } from "@/lib/sound/sfx";
import { UiIcon } from "@/components/InkwellIcons";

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
  profileFrame?: string;
  earnedGems?: number | null;
  eloDelta?: number | null;
  eloRating?: number;
  shieldReady?: boolean;
  screenShake?: boolean;
  gameId?: GameId;
  gameCode?: string;
  gameTitle?: string;
  playerSignet?: string;
  difficulty?: Difficulty;
  runMode?: ActiveRunMode | null;
  dailyStreak?: number;
  onRetrySeed?: () => void;
  onRematch: () => void;
  onDismiss: () => void;
  onBack: () => void;
}

const WIN_ART = [
  "+------------------------------------+",
  "|         M A T C H   W O N          |",
  "+------------------------------------+",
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
  profileFrame,
  earnedGems,
  eloDelta,
  eloRating,
  shieldReady = false,
  screenShake = true,
  gameId,
  gameCode = "00",
  gameTitle = "ARCADE",
  playerSignet = "◈",
  difficulty,
  runMode,
  dailyStreak,
  onRetrySeed,
  onRematch,
  onDismiss,
  onBack,
}: MatchOutcomeBannerProps) {
  const [duelCopied, setDuelCopied] = useState(false);
  const [receiptCopied, setReceiptCopied] = useState(false);
  const [dailyCardCopied, setDailyCardCopied] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        sfx.click();
        onDismiss();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onDismiss]);

  const color = kind === "win" ? accentColor : kind === "lose" ? "#f43f5e" : "#a3a3a3";
  const art = kind === "win" ? WIN_ART : kind === "lose" ? LOSE_ART : DRAW_ART;
  const numericScore = typeof score === "number" && Number.isFinite(score) ? score : null;
  const isNewBest =
    numericScore !== null &&
    stat?.bestScore !== null &&
    stat?.bestScore !== undefined &&
    numericScore > 0 &&
    numericScore >= stat.bestScore;
  const canShareDuel = Boolean(gameId && runMode && isSoloChallengeGame(gameId) && numericScore !== null);
  const duelTarget = runMode?.kind === "duel" ? runMode.duel.targetScore : null;
  const duelBeat = duelTarget !== null && numericScore !== null ? numericScore > duelTarget : false;
  const duelTied = duelTarget !== null && numericScore !== null ? numericScore === duelTarget : false;

  const handleShareDuel = async () => {
    if (!gameId || !runMode || numericScore === null) return;
    sfx.click();
    const url = buildDuelShareUrl({
      gameId,
      seed: runMode.seed,
      score: numericScore,
      challengerName: playerName || "PLAYER",
      difficulty,
      dailyDateKey: runMode.kind === "daily" ? runMode.dateKey : undefined,
    });
    if (await copyTextWithFallback(url)) {
      setDuelCopied(true);
      setTimeout(() => setDuelCopied(false), 2000);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Match Outcome"
      className="fixed inset-0 z-40 bg-black/72 flex items-center justify-center safe-area-modal sm:p-4 pointer-events-auto animate-banner-wipe"
    >
      <div
        className={`w-full max-w-md max-h-[calc(100dvh-env(safe-area-inset-top)-env(safe-area-inset-bottom)-1.5rem)] overflow-y-auto border-2 bg-[#070707] p-3.5 sm:p-6 text-center flex flex-col items-center gap-3 sm:gap-3.5 ${
          kind === "lose" && screenShake ? "animate-ascii-shake" : "animate-card-slam"
        }`}
        style={{ borderColor: color }}
      >
        <pre className="text-[10px] sm:text-sm font-bold leading-tight max-w-full overflow-x-auto" style={{ color }}>
          {art.join("\n")}
        </pre>

        <p className="text-sm sm:text-base font-bold text-[#f2f2f2] tracking-wide break-words max-w-full">
          {headline}
        </p>

        {runMode?.kind === "duel" && (
          <div
            className={`w-full border px-3 py-1.5 text-[11px] font-bold tracking-wider tabular-nums ${
              duelBeat
                ? "border-[#14532d] bg-[#052e16]/50 text-[#4ade80]"
                : duelTied
                  ? "border-[#854d0e] bg-[#422006]/40 text-[#fde047]"
                  : "border-[#7f1d1d] bg-[#450a0a]/40 text-[#fda4af]"
            }`}
          >
            {duelBeat
              ? `DUEL BEATEN · ${numericScore ?? 0} VS ${runMode.duel.targetScore} PTS (@${runMode.duel.challengerName})`
              : duelTied
                ? `DUEL TIED · ${numericScore ?? 0} PTS VS @${runMode.duel.challengerName}`
                : `@${runMode.duel.challengerName} DEFENDED TARGET (${numericScore ?? 0} / ${runMode.duel.targetScore} PTS)`}
          </div>
        )}

        {runMode?.kind === "daily" && (
          <div className="w-full border border-[#854d0e] bg-[#422006]/30 px-3 py-1 text-[10px] font-bold tracking-widest text-[#f5c451] tabular-nums inline-flex items-center justify-center gap-1.5">
            <UiIcon kind="star-filled" className="w-3 h-3" />
            <span>
              DAILY CHALLENGE · {runMode.dateKey}
              {typeof dailyStreak === "number" && dailyStreak > 0 ? ` · ${dailyStreak}D STREAK` : ""}
            </span>
          </div>
        )}

        {playerName && (
          <div className="text-[10px] tracking-[0.18em] text-[#858585] tabular-nums">
            PLAYER:{" "}
            <span className="text-[#ededed] font-bold">
              {playerSignet} {formatFramedHandle(playerName, profileFrame)}
            </span>
            {playerId ? ` · ${playerId}` : ""}
          </div>
        )}

        {((typeof earnedGems === "number" && earnedGems > 0) ||
          (typeof eloDelta === "number" && eloDelta !== 0)) && (
          <div className="flex flex-wrap items-center justify-center gap-2">
            {typeof earnedGems === "number" && earnedGems > 0 && (
              <div className="animate-tile-pop text-[11px] font-bold tracking-widest px-3 py-1 border border-[#f5c451] bg-[#422006]/40 text-[#f5c451] tabular-nums">
                +◈ {earnedGems} INKWELL GEMS EARNED
              </div>
            )}
            {typeof eloDelta === "number" && eloDelta !== 0 && (
              <div
                className={`animate-tile-pop text-[11px] font-bold tracking-widest px-3 py-1 border tabular-nums ${
                  eloDelta > 0
                    ? "border-[#38bdf8] bg-[#082f49]/40 text-[#38bdf8]"
                    : "border-[#7f1d1d] bg-[#450a0a]/40 text-[#fda4af]"
                }`}
              >
                {eloDelta > 0 ? `+${eloDelta} ELO` : `${eloDelta} ELO`}
              </div>
            )}
          </div>
        )}

        {isNewBest && (
          <div className="animate-tile-pop text-[11px] font-bold tracking-widest px-2.5 py-0.5 border border-[#facc15] text-[#facc15] tabular-nums inline-flex items-center gap-1.5">
            <UiIcon kind="star-filled" className="w-3 h-3" />
            <span>NEW PERSONAL BEST: {score}</span>
          </div>
        )}

        {stat && stat.played > 0 && (
          <div className="animate-tile-pop flex flex-wrap items-center justify-center gap-3 text-[11px] text-[#a3a3a3] border border-[#1f1f1f] bg-[#0d0d0d] px-3 py-1.5 tabular-nums w-full">
            <span>W {stat.wins}</span>
            <span>L {stat.losses}</span>
            <span>D {stat.draws}</span>
            {stat.currentStreak > 1 && <span className="text-[#facc15]">STREAK {stat.currentStreak}</span>}
            {stat.bestScore !== null && <span className="text-[#ededed]">BEST {stat.bestScore}</span>}
          </div>
        )}

        {commentary && (
          <p className="text-xs text-[#d4d4d4] italic border border-[#242424] bg-[#0d0d0d] px-3 py-2 w-full break-words">
            &ldquo;{commentary}&rdquo;
          </p>
        )}

        <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
          {onRetrySeed && (runMode?.kind === "duel" || runMode?.kind === "daily") ? (
            <>
              <button
                type="button"
                onClick={() => {
                  sfx.click();
                  onRetrySeed();
                }}
                className="px-3.5 py-2 text-xs font-bold border transition-colors cursor-pointer hover:bg-white/10 active:scale-[0.98]"
                style={{ borderColor: color, color }}
              >
                [ ↻ RETRY SEED ]
              </button>
              <button
                type="button"
                onClick={() => {
                  sfx.click();
                  onRematch();
                }}
                className="px-3.5 py-2 text-xs border border-[#2e2e2e] text-[#ededed] hover:border-[#f5c451] hover:text-[#f5c451] transition-colors cursor-pointer active:scale-[0.98]"
              >
                [ ↻ NEW SEED ]
              </button>
            </>
          ) : (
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
          )}
          {canShareDuel && (
            <button
              type="button"
              onClick={handleShareDuel}
              className="px-3.5 py-2 text-xs font-bold border border-[#f5c451]/70 bg-[#f5c451]/10 text-[#f5c451] hover:bg-[#f5c451] hover:text-[#070707] transition-colors cursor-pointer active:scale-[0.98] inline-flex items-center gap-1.5"
            >
              <UiIcon kind={duelCopied ? "check" : "duel"} className="w-3 h-3" />
              <span>
                {duelCopied
                  ? "DUEL LINK COPIED"
                  : duelBeat
                    ? "CHALLENGE BACK"
                    : "SHARE DUEL"}
              </span>
            </button>
          )}
          {runMode?.kind === "daily" && (
            <button
              type="button"
              onClick={async () => {
                sfx.click();
                const card = buildDailyAsciiCard({
                  dateKey: runMode.dateKey,
                  gameCode,
                  gameTitle,
                  outcome: kind,
                  score: numericScore,
                  streak: dailyStreak ?? 1,
                  shieldReady,
                  playerName: playerName || "PLAYER",
                  playerSignet,
                  eloRating,
                });
                if (await copyTextWithFallback(card)) {
                  setDailyCardCopied(true);
                  setTimeout(() => setDailyCardCopied(false), 1800);
                }
              }}
              className="px-3 py-2 text-xs font-bold border border-[#4ade80]/70 bg-[#052e16]/35 text-[#4ade80] hover:bg-[#4ade80] hover:text-[#070707] transition-colors cursor-pointer"
            >
              {dailyCardCopied ? "[ ✓ DAILY CARD COPIED ]" : "[ COPY DAILY CARD ]"}
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              sfx.click();
              downloadMatchReceiptPng({
                kind,
                gameCode,
                gameTitle,
                headline,
                playerName: playerName || "PLAYER",
                playerSignet,
                playerId,
                score: numericScore,
                streak: stat?.currentStreak,
                accentColor: color,
              });
            }}
            className="px-3 py-2 text-xs border border-[#2e2e2e] text-[#d4d4d4] hover:border-[#f5c451] hover:text-[#f5c451] transition-colors cursor-pointer"
          >
            [ ↓ RECEIPT .PNG ]
          </button>
          <button
            type="button"
            onClick={async () => {
              sfx.click();
              const ascii = buildAsciiMatchReceipt({
                kind,
                gameCode,
                gameTitle,
                headline,
                playerName: playerName || "PLAYER",
                playerSignet,
                playerId,
                score: numericScore,
                streak: stat?.currentStreak,
                accentColor: color,
              });
              if (await copyTextWithFallback(ascii)) {
                setReceiptCopied(true);
                setTimeout(() => setReceiptCopied(false), 1800);
              }
            }}
            className="px-3 py-2 text-xs border border-[#2e2e2e] text-[#a3a3a3] hover:text-[#ededed] transition-colors cursor-pointer"
          >
            {receiptCopied ? "[ ✓ COPIED ]" : "[ COPY RECEIPT ]"}
          </button>
          <button
            type="button"
            onClick={() => {
              sfx.click();
              onDismiss();
            }}
            className="px-4 py-2 text-xs border border-[#2e2e2e] text-[#a3a3a3] hover:text-[#f2f2f2] transition-colors cursor-pointer active:scale-[0.98]"
          >
            [ VIEW BOARD ]
          </button>
          <button
            type="button"
            onClick={() => {
              sfx.click();
              onBack();
            }}
            className="px-4 py-2 text-xs border border-[#2c2c2c] text-[#a3a3a3] hover:text-[#f5f5f5] transition-colors cursor-pointer active:scale-[0.98]"
          >
            [ ← ARCADE ]
          </button>
        </div>
      </div>
    </div>
  );
}
