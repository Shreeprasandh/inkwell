"use client";

import { useEffect, useRef, useState } from "react";
import type { GameId } from "@/lib/ai/types";
import { GAMES, getGameMeta } from "@/lib/games/registry";
import { GAME_RULES } from "@/lib/games/rules";
import { sfx } from "@/lib/sound/sfx";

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
      className="fixed inset-0 z-50 bg-black/82 flex items-center justify-center p-3 sm:p-4"
    >
      <div className="w-full max-w-3xl border border-[#2b3040] bg-[#080a0f] text-[#e6e4dd] flex flex-col max-h-[88vh]">
        <div className="px-4 py-3 border-b border-[#232734] flex items-center justify-between">
          <span className="text-xs font-bold tracking-widest text-[#f5c451]">
            INKWELL — RULES MANUAL
          </span>
          <button
            type="button"
            onClick={() => {
              sfx.click();
              onClose();
            }}
            className="px-2.5 py-1 text-xs border border-[#2b3040] text-[#9ca3af] hover:text-[#e6e4dd] cursor-pointer"
          >
            [ ESC / CLOSE ]
          </button>
        </div>

        <div className="flex flex-col sm:flex-row flex-1 overflow-hidden">
          <aside className="sm:w-52 shrink-0 border-b sm:border-b-0 sm:border-r border-[#232734] overflow-x-auto sm:overflow-y-auto p-2 flex sm:flex-col gap-1">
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
                  className={`text-left px-2.5 py-1.5 text-xs border whitespace-nowrap transition-colors cursor-pointer ${
                    active
                      ? "bg-white/5 font-bold"
                      : "border-transparent text-[#8b92a8] hover:text-[#e6e4dd]"
                  }`}
                  style={{
                    borderColor: active ? g.palette.primary : undefined,
                    color: active ? g.palette.primary : undefined,
                  }}
                >
                  {g.glyph} {g.title}
                </button>
              );
            })}
          </aside>

          <div className="flex-1 p-5 overflow-y-auto space-y-5 text-xs leading-relaxed">
            <div>
              <div className="text-base font-bold" style={{ color: meta.palette.primary }}>
                {meta.glyph} {meta.title} — #{meta.code}
              </div>
              <div className="text-[#8b92a8] mt-1">{meta.subtitle}</div>
            </div>

            <div className="border border-[#1f2430] bg-[#0b0d14] p-3">
              <div className="text-[10px] tracking-widest text-[#7c8296] mb-1">OBJECTIVE</div>
              <p className="text-[#f4f1ea]">{book.objective}</p>
            </div>

            <div>
              <div className="text-[10px] tracking-widest text-[#7c8296] mb-2">OFFICIAL RULES</div>
              <ul className="space-y-2 text-[#cbd5e1]">
                {book.rules.map((r, i) => (
                  <li key={i} className="flex gap-2">
                    <span style={{ color: meta.palette.primary }}>0{i + 1}.</span>
                    <span>{r}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div>
              <div className="text-[10px] tracking-widest text-[#7c8296] mb-2">CONTROLS</div>
              <ul className="space-y-1.5 text-[#9ca3af]">
                {book.controls.map((c, i) => (
                  <li key={i}>&gt; {c}</li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
