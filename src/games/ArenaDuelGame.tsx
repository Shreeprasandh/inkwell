"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { GameComponentProps } from "@/lib/ai/types";
import { getOpponentComment } from "@/lib/ai/ollamaClient";
import { humanThinkMs } from "@/lib/ai/timing";
import { emitAsciiFx } from "@/lib/ascii/fx";
import { getMatchRng } from "@/lib/games/rng";
import { sfx } from "@/lib/sound/sfx";

interface Fighter {
  hp: number;
  maxHp: number;
  mp: number;
  guarding: boolean;
}

type ActionType = "strike" | "heavy" | "guard" | "focus" | "overdrive";

const P1_IDLE = ["   O   ", "  /|\\  ", "  / \\  "];
const P1_SLASH = ["   O _/", "  /|/  ", "  / \\  "];
const P1_GUARD = ["   O [|]", "  /| [|]", "  / \\   "];
const P1_FOCUS = [" + O + ", "  \\|/  ", "  / \\  "];

const P2_IDLE = ["   O   ", "  /|\\  ", "  / \\  "];
const P2_SLASH = ["\\_ O   ", "  \\|\\  ", "  / \\  "];
const P2_GUARD = ["[|] O   ", "[|] |\\  ", "   / \\  "];
const P2_FOCUS = [" + O + ", "  \\|/  ", "  / \\  "];

function bar(cur: number, max: number, width = 16): string {
  const filled = Math.max(0, Math.round((cur / max) * width));
  return "█".repeat(filled) + "░".repeat(width - filled);
}

export function ArenaDuelGame({
  config,
  onStatusChange,
  onCommentary,
  onMatchEnd,
  onScoreChange,
}: GameComponentProps) {
  const [p1, setP1] = useState<Fighter>({ hp: 100, maxHp: 100, mp: 40, guarding: false });
  const [p2, setP2] = useState<Fighter>({ hp: 100, maxHp: 100, mp: 40, guarding: false });
  const [turn, setTurn] = useState<1 | 2>(1);
  const [log, setLog] = useState<string[]>(["ARENA INITIALIZED. FIGHT!"]);
  const [anim, setAnim] = useState<{
    actor: 1 | 2;
    kind: "slash" | "guard" | "focus";
    hitTarget: boolean;
  } | null>(null);
  const [winner, setWinner] = useState<1 | 2 | null>(null);
  const animTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const rngRef = useRef<(() => number) | null>(null);

  useEffect(() => {
    return () => {
      if (animTimerRef.current) clearTimeout(animTimerRef.current);
    };
  }, []);

  const isAiTurn = config.opponent !== "friend" && turn === 2 && !winner;

  useEffect(() => {
    if (winner) {
      onStatusChange(
        winner === 1
          ? "P1 VICTORY — K.O.!"
          : config.opponent === "friend"
            ? "P2 VICTORY — K.O.!"
            : "LUNA K.O.'D YOU!",
      );
    } else {
      onStatusChange(
        turn === 1
          ? "P1 TURN — CHOOSE COMBAT ACTION"
          : config.opponent === "friend"
            ? "P2 TURN — CHOOSE COMBAT ACTION"
            : "LUNA PREPARING STRIKE...",
      );
    }
  }, [winner, turn, config.opponent, onStatusChange]);

  const act = useCallback(
    (action: ActionType, by: 1 | 2): boolean => {
      if (winner) return false;
      if (!rngRef.current) rngRef.current = getMatchRng("arena");
      const rng = rngRef.current;
      const actor = by === 1 ? { ...p1 } : { ...p2 };
      const target = by === 1 ? { ...p2 } : { ...p1 };
      actor.guarding = false;
      let msg = "";
      let animState: { actor: 1 | 2; kind: "slash" | "guard" | "focus"; hitTarget: boolean } | null = null;

      const actorLabel = by === 1 ? "P1" : config.opponent === "friend" ? "P2" : "LUNA";
      if (action === "strike") {
        const base = 14 + Math.floor(rng() * 5);
        const dmg = target.guarding ? Math.floor(base * 0.5) : base;
        target.hp = Math.max(0, target.hp - dmg);
        actor.mp = Math.min(60, actor.mp + 8);
        msg = `${actorLabel} STRIKES for ${dmg} DMG${target.guarding ? " (GUARDED)" : ""}!`;
        sfx.slash();
        animState = { actor: by, kind: "slash", hitTarget: true };
      } else if (action === "heavy" && actor.mp >= 15) {
        actor.mp -= 15;
        const base = 24 + Math.floor(rng() * 7);
        const dmg = target.guarding ? Math.floor(base * 0.5) : base;
        target.hp = Math.max(0, target.hp - dmg);
        msg = `${actorLabel} HEAVY CLEAVE for ${dmg} DMG${target.guarding ? " (GUARDED)" : ""}!`;
        sfx.explosion();
        emitAsciiFx("explosion");
        animState = { actor: by, kind: "slash", hitTarget: true };
      } else if (action === "guard") {
        actor.guarding = true;
        actor.mp = Math.min(60, actor.mp + 15);
        msg = `${actorLabel} raises IRON GUARD (+15 MP, 50% DMG block).`;
        sfx.click();
        animState = { actor: by, kind: "guard", hitTarget: false };
      } else if (action === "focus") {
        const heal = 12;
        actor.hp = Math.min(actor.maxHp, actor.hp + heal);
        actor.mp = Math.min(60, actor.mp + 12);
        msg = `${actorLabel} FOCUSES (+${heal} HP, +12 MP).`;
        sfx.sonar();
        animState = { actor: by, kind: "focus", hitTarget: false };
      } else if (action === "overdrive" && actor.mp >= 35) {
        actor.mp -= 35;
        const dmg = target.guarding ? 19 : 38;
        target.hp = Math.max(0, target.hp - dmg);
        msg = `${actorLabel} OVERDRIVE BURST for ${dmg} DMG${target.guarding ? " (GUARDED)" : ""}!`;
        sfx.explosion();
        emitAsciiFx("explosion");
        animState = { actor: by, kind: "slash", hitTarget: true };
      } else {
        return false;
      }

      if (animTimerRef.current) clearTimeout(animTimerRef.current);
      setAnim(animState);
      animTimerRef.current = setTimeout(() => setAnim(null), 340);

      const nextP1Hp = by === 1 ? actor.hp : target.hp;
      onScoreChange?.(nextP1Hp);

      if (by === 1) {
        setP1(actor);
        setP2(target);
      } else {
        setP2(actor);
        setP1(target);
      }

      setLog((prev) => [msg, ...prev.slice(0, 4)]);
      if (target.hp <= 0) {
        setWinner(by);
        const humanWon = by === 1 || config.opponent === "friend";
        if (humanWon) {
          emitAsciiFx("win");
          sfx.win();
        } else {
          sfx.lose();
        }
        onMatchEnd?.({
          kind: by === 1 || config.opponent === "friend" ? "win" : "lose",
          score: nextP1Hp,
        });
        return true;
      }
      setTurn(by === 1 ? 2 : 1);
      return false;
    },
    [p1, p2, winner, config.opponent, onMatchEnd, onScoreChange],
  );

  useEffect(() => {
    if (!isAiTurn) return;
    if (!rngRef.current) rngRef.current = getMatchRng("arena");
    const rng = rngRef.current;
    const timer = setTimeout(() => {
      let choice: ActionType = "strike";
      if (p2.mp >= 35 && p1.hp <= (p1.guarding ? 19 : 38)) {
        choice = "overdrive";
      } else if (p2.mp >= 15 && p1.hp <= (p1.guarding ? 12 : 24)) {
        choice = "heavy";
      } else if (p1.hp <= (p1.guarding ? 7 : 14)) {
        choice = "strike";
      } else if (
        p2.mp >= 35 &&
        !(config.difficulty === "ruthless" && p1.guarding) &&
        (config.difficulty === "ruthless" || rng() < 0.7)
      ) {
        choice = "overdrive";
      } else if (p2.hp < 35 && rng() < 0.6) {
        choice = "focus";
      } else if (p2.mp >= 15 && !p1.guarding && rng() < 0.55) {
        choice = "heavy";
      } else if (config.difficulty !== "casual" && p1.mp >= 35 && rng() < 0.5) {
        choice = "guard";
      }
      const killed = act(choice, 2);
      getOpponentComment(
        config,
        "Arena Duel",
        killed ? `Finished with ${choice.toUpperCase()}!` : `Used ${choice.toUpperCase()}.`,
        killed ? "win" : choice === "overdrive" || choice === "heavy" ? "big_play" : choice === "strike" ? "capture" : "move",
      ).then(onCommentary);
    }, humanThinkMs(config.difficulty, "quick"));
    return () => clearTimeout(timer);
  }, [isAiTurn, p1.hp, p1.mp, p1.guarding, p2.hp, p2.mp, config, act, onCommentary]);

  const currentMp = turn === 1 ? p1.mp : p2.mp;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector('[role="dialog"]')) return;
      if (winner || isAiTurn || anim) return;
      if (e.key === "1") act("strike", turn);
      else if (e.key === "2" && currentMp >= 15) act("heavy", turn);
      else if (e.key === "3") act("guard", turn);
      else if (e.key === "4") act("focus", turn);
      else if (e.key === "5" && currentMp >= 35) act("overdrive", turn);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [winner, isAiTurn, anim, turn, currentMp, act]);

  const p1Sprite =
    anim?.actor === 1
      ? anim.kind === "slash"
        ? P1_SLASH
        : anim.kind === "guard"
          ? P1_GUARD
          : P1_FOCUS
      : p1.guarding
        ? P1_GUARD
        : P1_IDLE;

  const p2Sprite =
    anim?.actor === 2
      ? anim.kind === "slash"
        ? P2_SLASH
        : anim.kind === "guard"
          ? P2_GUARD
          : P2_FOCUS
      : p2.guarding
        ? P2_GUARD
        : P2_IDLE;

  return (
    <div className="flex flex-col items-center gap-6">
      <div className="w-full max-w-3xl border-2 border-[#2a1820] bg-[#0a0709]/90 p-3 sm:p-6 flex flex-col gap-4 sm:gap-5">
        <div className="grid grid-cols-2 gap-3 sm:gap-6 text-[11px] sm:text-xs">
          <div>
            <div className="flex justify-between font-bold text-[#f97316]">
              <span>P1 BLADE {p1.guarding ? "[GUARD]" : ""}</span>
              <span>{p1.hp}/100 HP</span>
            </div>
            <div className="text-[#f97316] tracking-tighter mt-1">{bar(p1.hp, p1.maxHp)}</div>
            <div className="text-[#fbbf24] text-[11px] mt-1">MP {p1.mp}/60 {bar(p1.mp, 60, 10)}</div>
          </div>

          <div>
            <div className="flex justify-between font-bold text-[#22d3ee]">
              <span>{config.opponent === "friend" ? "P2" : "LUNA"} {p2.guarding ? "[GUARD]" : ""}</span>
              <span>{p2.hp}/100 HP</span>
            </div>
            <div className="text-[#22d3ee] tracking-tighter mt-1">{bar(p2.hp, p2.maxHp)}</div>
            <div className="text-[#38bdf8] text-[11px] mt-1">MP {p2.mp}/60 {bar(p2.mp, 60, 10)}</div>
          </div>
        </div>

        <div className="border border-[#1f161b] bg-[#060406] py-6 px-3 sm:py-8 sm:px-14 flex items-center justify-between">
          <pre
            className={`text-base sm:text-2xl leading-tight font-bold transition-transform ${
              anim?.actor === 1 && anim.kind === "slash" ? "translate-x-5" : ""
            } ${anim?.actor === 2 && anim.hitTarget ? "animate-ascii-shake" : ""}`}
            style={{ color: "#f97316" }}
          >
            {p1Sprite.join("\n")}
          </pre>

          <span className="text-sm sm:text-xl text-[#f5c451] font-bold">
            {anim?.hitTarget ? "* CLASH! *" : anim?.kind === "guard" ? "[ SHIELD ]" : anim?.kind === "focus" ? "+ FOCUS +" : "VS"}
          </span>

          <pre
            className={`text-base sm:text-2xl leading-tight font-bold transition-transform ${
              anim?.actor === 2 && anim.kind === "slash" ? "-translate-x-5" : ""
            } ${anim?.actor === 1 && anim.hitTarget ? "animate-ascii-shake" : ""}`}
            style={{ color: "#22d3ee" }}
          >
            {p2Sprite.join("\n")}
          </pre>
        </div>

        <div className="text-[11px] text-[#9ca3af] space-y-1 border-t border-[#1f161b] pt-2">
          {log.map((entry, idx) => (
            <div key={idx} className={idx === 0 ? "text-[#f4f1ea] font-bold" : "opacity-60"}>
              &gt; {entry}
            </div>
          ))}
        </div>
      </div>

      {!winner && !isAiTurn && (
        <div className="flex flex-wrap justify-center gap-2">
          <button
            type="button"
            disabled={Boolean(anim)}
            onClick={() => act("strike", turn)}
            className="px-3 py-2 text-xs font-bold border border-[#f97316] text-[#f97316] hover:bg-orange-500/10 disabled:opacity-40 cursor-pointer"
          >
            [1] STRIKE (14-18, +8MP)
          </button>
          <button
            type="button"
            disabled={currentMp < 15 || Boolean(anim)}
            onClick={() => act("heavy", turn)}
            className="px-3 py-2 text-xs font-bold border border-[#fbbf24] text-[#fbbf24] disabled:opacity-30 cursor-pointer"
          >
            [2] HEAVY (24-30, -15MP)
          </button>
          <button
            type="button"
            disabled={Boolean(anim)}
            onClick={() => act("guard", turn)}
            className="px-3 py-2 text-xs font-bold border border-[#38bdf8] text-[#38bdf8] disabled:opacity-40 cursor-pointer"
          >
            [3] GUARD (50% BLK, +15MP)
          </button>
          <button
            type="button"
            disabled={Boolean(anim)}
            onClick={() => act("focus", turn)}
            className="px-3 py-2 text-xs font-bold border border-[#34d399] text-[#34d399] disabled:opacity-40 cursor-pointer"
          >
            [4] FOCUS (+12HP, +12MP)
          </button>
          <button
            type="button"
            disabled={currentMp < 35 || Boolean(anim)}
            onClick={() => act("overdrive", turn)}
            className="px-3 py-2 text-xs font-bold border border-[#f43f5e] text-[#f43f5e] disabled:opacity-30 cursor-pointer"
          >
            [5] OVERDRIVE (38, -35MP)
          </button>
        </div>
      )}
    </div>
  );
}
