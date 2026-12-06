"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import type { GameMeta, MatchConfig } from "@/lib/ai/types";
import { emitAsciiFx } from "@/lib/ascii/fx";
import { AmbientAsciiField } from "@/components/AmbientAsciiField";
import { MatchOutcomeBanner, type MatchOutcomeKind } from "@/components/MatchOutcomeBanner";
import { RulesModal } from "@/components/RulesModal";
import { sfx } from "@/lib/sound/sfx";

interface GameShellProps {
  game: GameMeta;
  config: MatchConfig;
  statusLine: string;
  commentary?: string;
  onBack: () => void;
  onReset: () => void;
  children: ReactNode;
}

function detectOutcome(statusLine: string, config: MatchConfig): MatchOutcomeKind | null {
  const s = statusLine.toUpperCase();
  if (
    s.includes("STALEMATE") ||
    s.includes("TIE!") ||
    s.startsWith("DRAW —") ||
    s.startsWith("DRAW (") ||
    s.endsWith("— DRAW") ||
    s.endsWith(" DRAW!") ||
    s === "DRAW"
  ) {
    return "draw";
  }

  const isLunaWin =
    config.opponent !== "friend" &&
    (/\bLUNA\b.*\bWINS\b/.test(s) ||
      s.includes("LUNA SUNK") ||
      s.includes("LUNA K.O.") ||
      s.includes("LUNA CONNECTS") ||
      s.includes("LUNA REACHED 100") ||
      s.includes("LUNA DECLARED RUMMY SHOW") ||
      s.includes("LUNA SHED ALL CARDS") ||
      s.includes("OUT OF LIVES") ||
      s.includes("SHIP DESTROYED") ||
      s.includes("OUT OF QUESTIONS") ||
      s.includes("MIND READ IN"));
  if (isLunaWin) return "lose";

  const isWin =
    /\bWINS\b/.test(s) ||
    s.includes("VICTORY") ||
    s.includes("SOLVED!") ||
    s.includes("CONNECTS FIVE") ||
    s.includes("CRACKED IT") ||
    s.includes("YOU WIN") ||
    s.includes("YOU STUMPED") ||
    s.includes("REACHED 100");
  if (isWin) return "win";

  return null;
}

export function GameShell({
  game,
  config,
  statusLine,
  commentary,
  onBack,
  onReset,
  children,
}: GameShellProps) {
  const [muted, setMuted] = useState(sfx.muted);
  const [scanlines, setScanlines] = useState(true);
  const [showRules, setShowRules] = useState(false);
  const [dismissedForStatus, setDismissedForStatus] = useState<string | null>(null);
  const [typedState, setTypedState] = useState<{ source: string; count: number }>({
    source: "",
    count: 0,
  });
  const [dotsTick, setDotsTick] = useState(0);

  const outcome = useMemo(() => detectOutcome(statusLine, config), [statusLine, config]);

  const isThinking = useMemo(() => {
    const s = statusLine.toUpperCase();
    return (
      config.opponent !== "friend" &&
      (s.includes("THINKING") ||
        s.includes("CALCULATING") ||
        s.includes("SCANNING") ||
        s.includes("READING") ||
        s.includes("LOCKING") ||
        s.includes("SOWING") ||
        s.includes("PREPARING") ||
        s.includes("CALLING"))
    );
  }, [statusLine, config.opponent]);

  useEffect(() => {
    if (!isThinking) return;
    const id = setInterval(() => setDotsTick((d) => (d + 1) % 3), 300);
    return () => clearInterval(id);
  }, [isThinking]);

  useEffect(() => {
    if (outcome === "lose") {
      emitAsciiFx("lose");
    }
  }, [outcome]);

  // Human-like typewriter reveal for opponent commentary
  useEffect(() => {
    if (!commentary) return;
    let idx = 0;
    const timer = setInterval(() => {
      idx++;
      setTypedState({ source: commentary, count: idx });
      if (idx >= commentary.length) clearInterval(timer);
    }, 18);
    return () => clearInterval(timer);
  }, [commentary]);

  const typedText = commentary
    ? typedState.source === commentary
      ? commentary.slice(0, typedState.count)
      : ""
    : "";
  const showOutcome = Boolean(outcome && dismissedForStatus !== statusLine);

  const speakerLabel =
    config.opponent === "friend"
      ? "REFEREE"
      : config.opponent === "ollama"
        ? (config.ollamaModel || "OLLAMA").split(":")[0].toUpperCase()
        : "LUNA";

  const opponentLabel =
    config.opponent === "friend"
      ? "PASS & PLAY (2P)"
      : config.opponent === "ollama"
        ? `OLLAMA: ${config.ollamaModel || "llama3.2:3b"} · ${config.difficulty.toUpperCase()}`
        : `LUNA · ${config.difficulty.toUpperCase()}`;

  const thinkingDots = isThinking ? ".".repeat(dotsTick + 1) : "";

  return (
    <div className="relative min-h-screen flex flex-col">
      <AmbientAsciiField gameId={game.id} palette={game.palette} />
      {scanlines && <div className="fixed inset-0 z-30 crt-scanlines" />}

      <header className="relative z-10 border-b border-[#232734] bg-[#07080c]/88 backdrop-blur-sm">
        <div className="max-w-6xl mx-auto px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => {
                sfx.click();
                onBack();
              }}
              className="px-3 py-1.5 text-xs border border-[#2c3142] hover:border-[#e6e4dd] text-[#a6adc8] hover:text-[#e6e4dd] transition-colors cursor-pointer"
            >
              [ ← INKWELL ]
            </button>
            <div>
              <div className="flex items-center gap-2">
                <span style={{ color: game.palette.primary }} className="text-base font-bold">
                  {game.glyph} {game.title}
                </span>
                <span className="text-[11px] px-1.5 py-0.5 border border-[#232734] text-[#7c8296]">
                  #{game.code}
                </span>
              </div>
              <p className="text-[11px] text-[#7c8296]">{opponentLabel}</p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                sfx.click();
                setShowRules(true);
              }}
              className="px-2.5 py-1.5 text-[11px] border border-[#232734] text-[#9ca3af] hover:text-[#e6e4dd] cursor-pointer"
            >
              [ ? RULES ]
            </button>
            <button
              type="button"
              onClick={() => {
                sfx.muted = !muted;
                setMuted(!muted);
                if (muted) sfx.click();
              }}
              className="px-2.5 py-1.5 text-[11px] border border-[#232734] text-[#9ca3af] hover:text-[#e6e4dd] cursor-pointer"
            >
              {muted ? "[ SFX: OFF ]" : "[ SFX: ON ]"}
            </button>
            <button
              type="button"
              onClick={() => {
                sfx.click();
                setScanlines((v) => !v);
              }}
              className="px-2.5 py-1.5 text-[11px] border border-[#232734] text-[#9ca3af] hover:text-[#e6e4dd] cursor-pointer"
            >
              {scanlines ? "[ CRT: ON ]" : "[ CRT: OFF ]"}
            </button>
            <button
              type="button"
              onClick={() => {
                sfx.click();
                setDismissedForStatus(null);
                onReset();
              }}
              className="px-3 py-1.5 text-[11px] font-bold border transition-colors cursor-pointer hover:bg-white/5"
              style={{ borderColor: game.palette.primary, color: game.palette.primary }}
            >
              [ ↻ NEW MATCH ]
            </button>
          </div>
        </div>
      </header>

      <main className="relative z-10 flex-1 max-w-6xl w-full mx-auto px-4 py-4 flex flex-col gap-3">
        {/* Status & Live Human Dialogue Bar */}
        <div className="border border-[#232734] bg-[#0a0c12]/90 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="flex items-center gap-2 text-xs">
            <span
              className={`inline-block w-2 h-2 shrink-0 ${isThinking ? "animate-ping" : ""}`}
              style={{ backgroundColor: game.palette.primary }}
            />
            <span className="font-bold tracking-wide text-[#f4f1ea]">{statusLine}</span>
          </div>

          <div className="flex items-center gap-2 text-xs border border-[#1d2230] bg-[#07080c] px-3 py-1.5 max-w-xl">
            <span className="font-bold shrink-0" style={{ color: game.palette.secondary }}>
              {speakerLabel}:
            </span>
            <span className="text-[#cbd5e1] break-words">
              {isThinking
                ? `typing${thinkingDots}`
                : typedText || (config.opponent === "friend" ? "Your move." : "Ready when you are.")}
            </span>
          </div>
        </div>

        <div
          className="border bg-[#090b10]/62 backdrop-blur-[2px] p-4 sm:p-7 flex-1 flex items-center justify-center"
          style={{ borderColor: `${game.palette.primary}38` }}
        >
          <div className="w-full">{children}</div>
        </div>
      </main>

      {showOutcome && outcome && (
        <MatchOutcomeBanner
          kind={outcome}
          headline={statusLine}
          commentary={commentary}
          accentColor={game.palette.primary}
          onRematch={() => {
            setDismissedForStatus(null);
            onReset();
          }}
          onDismiss={() => setDismissedForStatus(statusLine)}
          onBack={onBack}
        />
      )}

      {showRules && <RulesModal initialGameId={game.id} onClose={() => setShowRules(false)} />}
    </div>
  );
}
