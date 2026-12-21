"use client";

import { useEffect, useRef, useState } from "react";
import type { GameId } from "@/lib/ai/types";
import { GAMES, getGameMeta } from "@/lib/games/registry";
import { GAME_RULES } from "@/lib/games/rules";
import { sfx } from "@/lib/sound/sfx";
import { GameGlyph, UiIcon } from "@/components/InkwellIcons";

interface RulesModalProps {
  initialGameId?: GameId;
  onClose: () => void;
}

export function RulesModal({ initialGameId, onClose }: RulesModalProps) {
  const [selectedId, setSelectedId] = useState<GameId>(initialGameId ?? "chess");
  const activeBtnRef = useRef<HTMLButtonElement | null>(null);
  const meta = getGameMeta(selectedId);
  const book = GAME_RULES[selectedId];

  useEffect(() => {
    activeBtnRef.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [selectedId]);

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

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Inkwell Rules Manual"
      className="fixed inset-0 z-50 bg-black/82 flex items-center justify-center safe-area-modal sm:p-4"
    >
      <div className="w-full max-w-3xl border border-[#2e2e2e] bg-[#0a0a0a] text-[#ededed] flex flex-col max-h-[calc(100dvh-env(safe-area-inset-top)-env(safe-area-inset-bottom)-1.5rem)]">
        <div className="px-4 py-3 border-b border-[#242424] flex items-center justify-between">
          <span className="text-xs font-bold tracking-widest text-[#f5c451]">
            INKWELL — RULES MANUAL
          </span>
          <button
            type="button"
            onClick={() => {
              sfx.click();
              onClose();
            }}
            className="px-2.5 py-1 text-xs border border-[#2e2e2e] text-[#a3a3a3] hover:text-[#ededed] cursor-pointer"
          >
            [ ESC / CLOSE ]
          </button>
        </div>

        <div className="flex flex-col sm:flex-row flex-1 min-h-0 overflow-hidden">
          <aside className="sm:w-52 shrink-0 border-b sm:border-b-0 sm:border-r border-[#242424] overflow-x-auto snap-x sm:overflow-y-auto p-2 flex sm:flex-col gap-1">
            {GAMES.map((g) => {
              const active = g.id === selectedId;
              return (
                <button
                  key={g.id}
                  ref={active ? activeBtnRef : undefined}
                  type="button"
                  onClick={() => {
                    sfx.click();
                    setSelectedId(g.id);
                  }}
                  className={`snap-start text-left px-2.5 py-1.5 text-xs border whitespace-nowrap transition-colors cursor-pointer inline-flex items-center gap-1.5 shrink-0 ${
                    active
                      ? "bg-white/5 font-bold"
                      : "border-transparent text-[#858585] hover:text-[#ededed]"
                  }`}
                  style={{
                    borderColor: active ? g.palette.primary : undefined,
                    color: active ? g.palette.primary : undefined,
                  }}
                >
                  <GameGlyph id={g.id} className="w-3 h-3 shrink-0" />
                  <span>{g.title}</span>
                </button>
              );
            })}
          </aside>

          <div className="flex-1 p-3.5 sm:p-5 overflow-y-auto space-y-5 text-xs leading-relaxed">
            <div>
              <div className="text-base font-bold flex items-center gap-2" style={{ color: meta.palette.primary }}>
                <GameGlyph id={meta.id} className="w-4 h-4" />
                <span>{meta.title} — #{meta.code}</span>
              </div>
              <div className="text-[#858585] mt-1">{meta.subtitle}</div>
            </div>

            <div className="border border-[#1f1f1f] bg-[#0d0d0d] p-3">
              <div className="text-[10px] tracking-widest text-[#858585] mb-1">OBJECTIVE</div>
              <p className="text-[#f2f2f2]">{book.objective}</p>
            </div>

            <div>
              <div className="text-[10px] tracking-widest text-[#858585] mb-2">OFFICIAL RULES</div>
              <ul className="space-y-2 text-[#d4d4d4]">
                {book.rules.map((r, i) => (
                  <li key={i} className="flex gap-2">
                    <span className="tabular-nums shrink-0" style={{ color: meta.palette.primary }}>
                      {String(i + 1).padStart(2, "0")}.
                    </span>
                    <span>{r}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div>
              <div className="text-[10px] tracking-widest text-[#858585] mb-2">CONTROLS</div>
              <ul className="space-y-1.5 text-[#a3a3a3]">
                {book.controls.map((c, i) => (
                  <li key={i}>&gt; {c}</li>
                ))}
              </ul>
            </div>

            <div className="pt-4 border-t border-[#1c1c1c]">
              <div className="border border-[#2e2e2e] bg-[#070707] p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 text-[10px] tracking-[0.2em] text-[#858585]">
                    <span className="text-[#f5c451]">◆</span>
                    <span>VANGUARDZ</span>
                    <span className="border border-[#242424] px-1.5 py-0.5 text-[#a3a3a3] tracking-wider">
                      VANGUARDZ.IN
                    </span>
                  </div>
                  <p className="text-xs font-bold text-[#ededed] mt-1">
                    Explore more games &amp; builds at Vanguardz
                  </p>
                  <p className="text-[11px] text-[#858585] mt-0.5">
                    Home of Inkwell ASCII Arcade · By Shreeprasandh K
                  </p>
                </div>
                <a
                  href="https://vanguardz.in"
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => sfx.click()}
                  className="group shrink-0 inline-flex items-center justify-center gap-1.5 border border-[#f5c451] bg-[#f5c451]/10 hover:bg-[#f5c451] px-3.5 py-2 text-xs font-bold tracking-wider text-[#f5c451] hover:text-[#070707] transition-all duration-150 ease-[cubic-bezier(0.16,1,0.3,1)] active:scale-[0.98]"
                >
                  <span>[ VANGUARDZ.IN · PLAY NOW</span>
                  <span className="inline-flex items-center transition-transform duration-150 ease-[cubic-bezier(0.16,1,0.3,1)] group-hover:translate-x-0.5">
                    <UiIcon kind="arrow-ur" className="w-3 h-3" />
                  </span>
                  <span>]</span>
                </a>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
