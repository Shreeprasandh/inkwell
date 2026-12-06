"use client";

import { useCallback, useEffect, useState } from "react";
import type { Difficulty, GameId, MatchConfig, OpponentType } from "@/lib/ai/types";
import { fetchOllamaStatus, type OllamaStatus } from "@/lib/ai/ollamaClient";
import { GAMES } from "@/lib/games/registry";
import { AsciiControllerLogo } from "@/components/AsciiControllerLogo";
import { CartridgePreview } from "@/components/CartridgePreview";
import { LauncherBackground } from "@/components/LauncherBackground";
import { RulesModal } from "@/components/RulesModal";
import { LegalModal, type LegalTab } from "@/components/LegalModal";
import { sfx } from "@/lib/sound/sfx";

interface LauncherProps {
  config: MatchConfig;
  onChangeConfig: (next: MatchConfig) => void;
  onLaunch: (id: GameId) => void;
}

const CATEGORIES = ["ALL", "BOARD", "CARD", "PAPER", "STRATEGY", "ARCADE", "MIND"] as const;

export function Launcher({ config, onChangeConfig, onLaunch }: LauncherProps) {
  const [ollama, setOllama] = useState<OllamaStatus>({ online: false, models: [] });
  const [refreshingOllama, setRefreshingOllama] = useState(false);
  const [category, setCategory] = useState<(typeof CATEGORIES)[number]>("ALL");
  const [activeId, setActiveId] = useState<GameId | null>(null);
  const [muted, setMuted] = useState(sfx.muted);
  const [showRules, setShowRules] = useState(false);
  const [legalTab, setLegalTab] = useState<LegalTab | null>(null);

  const checkOllama = useCallback(() => {
    setRefreshingOllama(true);
    fetchOllamaStatus().then((res) => {
      setOllama(res);
      setRefreshingOllama(false);
      if (res.online && res.models.length > 0 && !res.models.includes(config.ollamaModel)) {
        onChangeConfig({ ...config, ollamaModel: res.models[0] });
      }
    });
  }, [config, onChangeConfig]);

  useEffect(() => {
    let active = true;
    fetchOllamaStatus().then((res) => {
      if (!active) return;
      setOllama(res);
      if (res.online && res.models.length > 0 && !res.models.includes(config.ollamaModel)) {
        onChangeConfig({ ...config, ollamaModel: res.models[0] });
      }
    });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const filtered = category === "ALL" ? GAMES : GAMES.filter((g) => g.category === category);

  const setOpponent = (opponent: OpponentType) => {
    sfx.click();
    onChangeConfig({ ...config, opponent });
  };

  const setDifficulty = (difficulty: Difficulty) => {
    sfx.click();
    onChangeConfig({ ...config, difficulty });
  };

  return (
    <div className="relative min-h-screen bg-[#07080c] text-[#e6e4dd] flex flex-col">
      <LauncherBackground />
      <header className="relative z-10 border-b border-[#232734] bg-[#0a0c12]/84 backdrop-blur-xs">
        <div className="max-w-6xl mx-auto px-4 py-5 flex flex-col md:flex-row md:items-center justify-between gap-5">
          <div className="flex items-center gap-4">
            <AsciiControllerLogo />
            <div>
              <div className="flex items-center gap-2.5">
                <h1 className="text-2xl font-bold tracking-[0.18em] text-[#f5c451]">
                  INKWELL
                </h1>
                <span className="text-[10px] px-2 py-0.5 border border-[#2b3040] text-[#9ca3af] tracking-widest">
                  ASCII ARCADE v1.0
                </span>
              </div>
              <p className="text-xs text-[#8b92a8] mt-1 max-w-md">
                {GAMES.length} playable ASCII games. Challenge <span className="text-[#e6e4dd]">Luna</span>,
                your <span className="text-[#e6e4dd]">Local Ollama</span> models, or a{" "}
                <span className="text-[#e6e4dd]">Friend</span> on one screen.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 self-start md:self-center">
            <button
              type="button"
              onClick={() => {
                sfx.click();
                setShowRules(true);
              }}
              className="px-3 py-1.5 text-xs border border-[#232734] text-[#f5c451] hover:border-[#f5c451] cursor-pointer"
            >
              [ ? RULES MANUAL ]
            </button>
            <button
              type="button"
              onClick={() => {
                sfx.muted = !muted;
                setMuted(!muted);
                if (muted) sfx.click();
              }}
              className="px-3 py-1.5 text-xs border border-[#232734] text-[#9ca3af] hover:text-[#e6e4dd] hover:border-[#4b5563] cursor-pointer"
            >
              {muted ? "[ SFX: OFF ]" : "[ SFX: ON ]"}
            </button>
          </div>
        </div>
      </header>

      <section className="relative z-10 border-b border-[#232734] bg-[#090b10]/84 backdrop-blur-xs">
        <div className="max-w-6xl mx-auto px-4 py-3.5 flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] text-[#7c8296] mr-1 tracking-wider">OPPONENT:</span>
            {(
              [
                { id: "luna", label: "LUNA ENGINE" },
                { id: "ollama", label: "LOCAL OLLAMA" },
                { id: "friend", label: "PASS & PLAY (FRIEND)" },
              ] as const
            ).map((opt) => {
              const active = config.opponent === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setOpponent(opt.id)}
                  className={`px-3 py-1.5 text-xs border transition-colors cursor-pointer ${
                    active
                      ? "border-[#f5c451] bg-[#f5c451]/10 text-[#f5c451] font-bold"
                      : "border-[#232734] text-[#9ca3af] hover:border-[#3b4254] hover:text-[#e6e4dd]"
                  }`}
                >
                  {active ? `> ${opt.label}` : opt.label}
                </button>
              );
            })}

            {config.opponent === "ollama" && (
              <div className="flex flex-wrap items-center gap-2 ml-1">
                <span
                  className={`text-[10px] px-2 py-1 border ${
                    ollama.online
                      ? "border-emerald-500/40 text-emerald-400"
                      : "border-rose-500/40 text-rose-400"
                  }`}
                >
                  {ollama.online ? "● ONLINE" : "○ OFFLINE"}
                </span>
                <select
                  aria-label="Ollama model"
                  value={config.ollamaModel}
                  onChange={(e) => onChangeConfig({ ...config, ollamaModel: e.target.value })}
                  className="bg-[#07080c] border border-[#2b3040] text-xs px-2.5 py-1 text-[#e6e4dd] outline-none max-w-[240px]"
                >
                  {(ollama.models.length > 0
                    ? ollama.models
                    : ["llama3.2:3b", "qwen2.5-coder:7b", "deepseek-r1:8b"]
                  ).map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => {
                    sfx.click();
                    checkOllama();
                  }}
                  title="Refresh local Ollama models"
                  className="px-2 py-1 text-[10px] border border-[#232734] text-[#9ca3af] hover:text-[#e6e4dd] cursor-pointer"
                >
                  {refreshingOllama ? "..." : "↻"}
                </button>
              </div>
            )}
          </div>

          {config.opponent !== "friend" && (
            <div className="flex items-center gap-1.5">
              <span className="text-[11px] text-[#7c8296] mr-1 tracking-wider">DIFFICULTY:</span>
              {(["casual", "tactical", "ruthless"] as const).map((d) => {
                const active = config.difficulty === d;
                return (
                  <button
                    key={d}
                    type="button"
                    onClick={() => setDifficulty(d)}
                    className={`px-2.5 py-1 text-[11px] uppercase border transition-colors cursor-pointer ${
                      active
                        ? "border-[#38bdf8] bg-[#38bdf8]/10 text-[#38bdf8] font-bold"
                        : "border-[#232734] text-[#9ca3af] hover:text-[#e6e4dd]"
                    }`}
                  >
                    {d}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </section>

      <main className="relative z-10 flex-1 max-w-6xl w-full mx-auto px-4 py-6">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
          <div className="flex flex-wrap items-center gap-1.5">
            {CATEGORIES.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => {
                  sfx.click();
                  setCategory(cat);
                }}
                className={`px-3 py-1 text-[11px] border transition-colors cursor-pointer ${
                  category === cat
                    ? "border-[#e6e4dd] text-[#e6e4dd] bg-white/5 font-bold"
                    : "border-[#232734] text-[#7c8296] hover:text-[#e6e4dd]"
                }`}
              >
                {cat}
              </button>
            ))}
          </div>
          <span className="text-[11px] text-[#7c8296]">
            {filtered.length} / {GAMES.length} GAMES
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {filtered.map((game) => {
            const isActive = activeId === game.id;
            return (
              <button
                key={game.id}
                type="button"
                onMouseEnter={() => setActiveId(game.id)}
                onMouseLeave={() => setActiveId(null)}
                onFocus={() => setActiveId(game.id)}
                onBlur={() => setActiveId(null)}
                onClick={() => {
                  sfx.click();
                  onLaunch(game.id);
                }}
                className="group text-left border border-[#232734] bg-[#0a0c12]/88 hover:bg-[#0e1119]/95 focus-visible:outline-none transition-all cursor-pointer flex flex-col backdrop-blur-[1px]"
                style={{
                  borderColor: isActive ? game.palette.primary : undefined,
                }}
              >
                <CartridgePreview game={game} hovered={isActive} />
                <div className="p-4 flex-1 flex flex-col justify-between gap-3">
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className="text-sm font-bold tracking-wider"
                        style={{ color: game.palette.primary }}
                      >
                        {game.glyph} {game.title}
                      </span>
                      <span className="text-[10px] text-[#7c8296] border border-[#232734] px-1.5 py-0.5">
                        #{game.code}
                      </span>
                    </div>
                    <p className="text-xs text-[#9ca3af] mt-1">{game.subtitle}</p>
                  </div>

                  <div className="flex items-center justify-between pt-2 border-t border-[#1b1f2a] text-[10px] text-[#7c8296]">
                    <div className="flex items-center gap-2">
                      <span>{game.category}</span>
                      <span>·</span>
                      <span>{game.players}</span>
                      {game.hasPrivacyCurtain && (
                        <>
                          <span>·</span>
                          <span className="text-[#a6adc8]">CURTAIN</span>
                        </>
                      )}
                    </div>
                    <span
                      className="font-bold opacity-75 group-hover:opacity-100 transition-opacity"
                      style={{ color: game.palette.primary }}
                    >
                      [ PLAY → ]
                    </span>
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </main>

      <footer className="relative z-10 border-t border-[#232734] bg-[#090b10]/88 backdrop-blur-xs py-4 mt-6">
        <div className="max-w-6xl mx-auto px-4 flex flex-wrap items-center justify-between gap-3 text-[11px] text-[#7c8296]">
          <span>&copy; 2026 SHREEPRASANDH K · INKWELL ASCII ARCADE. ALL RIGHTS RESERVED.</span>
          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={() => {
                sfx.click();
                setShowRules(true);
              }}
              className="hover:text-[#e6e4dd] cursor-pointer"
            >
              [ RULES MANUAL ]
            </button>
            <button
              type="button"
              onClick={() => {
                sfx.click();
                setLegalTab("privacy");
              }}
              className="hover:text-[#e6e4dd] cursor-pointer"
            >
              [ PRIVACY POLICY ]
            </button>
            <button
              type="button"
              onClick={() => {
                sfx.click();
                setLegalTab("terms");
              }}
              className="hover:text-[#e6e4dd] cursor-pointer"
            >
              [ TERMS &amp; CONDITIONS ]
            </button>
          </div>
        </div>
      </footer>

      {showRules && <RulesModal onClose={() => setShowRules(false)} />}
      {legalTab && (
        <LegalModal
          tab={legalTab}
          onChangeTab={setLegalTab}
          onClose={() => setLegalTab(null)}
        />
      )}
    </div>
  );
}
