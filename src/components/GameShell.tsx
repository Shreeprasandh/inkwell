"use client";

import { useState, type ReactNode } from "react";
import type { GameMeta, MatchConfig } from "@/lib/ai/types";
import { AmbientAsciiField } from "@/components/AmbientAsciiField";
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

  const opponentLabel =
    config.opponent === "friend"
      ? "PASS & PLAY (2P)"
      : config.opponent === "ollama"
        ? `OLLAMA: ${config.ollamaModel || "llama3.2:3b"} · ${config.difficulty.toUpperCase()}`
        : `LUNA ENGINE · ${config.difficulty.toUpperCase()}`;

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

      <main className="relative z-10 flex-1 max-w-6xl w-full mx-auto px-4 py-5 flex flex-col gap-4">
        <div className="border border-[#232734] bg-[#0a0c12]/90 px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs">
            <span
              className="inline-block w-2 h-2 shrink-0"
              style={{ backgroundColor: game.palette.primary }}
            />
            <span className="font-bold tracking-wide text-[#f4f1ea]">{statusLine}</span>
          </div>
          {commentary && (
            <div className="text-xs text-[#9ca3af] italic max-w-xl break-words">
              &gt; {commentary}
            </div>
          )}
        </div>

        <div className="border border-[#232734] bg-[#090b10]/92 p-4 sm:p-6 flex-1">
          {children}
        </div>
      </main>

      {showRules && <RulesModal initialGameId={game.id} onClose={() => setShowRules(false)} />}
    </div>
  );
}
