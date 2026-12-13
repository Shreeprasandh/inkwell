"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { GameComponentProps } from "@/lib/ai/types";
import { getOpponentComment } from "@/lib/ai/ollamaClient";
import { humanThinkMs } from "@/lib/ai/timing";
import { emitAsciiFx, emitHudState } from "@/lib/ascii/fx";
import { getMatchRng } from "@/lib/games/rng";
import { useRemoteGameSync } from "@/lib/net/useRemoteGameSync";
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

interface ArenaSnapshot {
  p1: Fighter;
  p2: Fighter;
  turn: 1 | 2;
  log: Array<{ id: number; text: string }>;
  winner: 1 | 2 | null;
  anim?: { actor: 1 | 2; kind: "slash" | "guard" | "focus"; hitTarget: boolean } | null;
  floatingTag?: { id: number; text: string; color: string } | null;
}

export function ArenaDuelGame({
  config,
  remote,
  onStatusChange,
  onCommentary,
  onMatchEnd,
  onScoreChange,
}: GameComponentProps) {
  const [p1, setP1] = useState<Fighter>({ hp: 100, maxHp: 100, mp: 40, guarding: false });
  const [p2, setP2] = useState<Fighter>({ hp: 100, maxHp: 100, mp: 40, guarding: false });
  const [turn, setTurn] = useState<1 | 2>(1);
  const [log, setLog] = useState<Array<{ id: number; text: string }>>([
    { id: 0, text: "ARENA INITIALIZED. FIGHT!" },
  ]);
  const [floatingTag, setFloatingTag] = useState<{ id: number; text: string; color: string } | null>(null);
  const logIdRef = useRef(1);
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

  const isAiTurn = (config.opponent === "luna" || config.opponent === "ollama") && turn === 2 && !winner;
  const localSeat = remote?.localSeat ?? 1;
  const isSpectator = Boolean(remote && localSeat > 2);
  const p1Name = remote?.seats?.[1]?.name || (remote?.role === "host" ? "YOU" : remote?.peerName || "P1");
  const p2Name = remote?.seats?.[2]?.name || (remote ? (localSeat === 2 ? "YOU" : remote.peerName) : config.opponent === "friend" ? "P2" : "LUNA");
  const canLocalAct =
    !isAiTurn &&
    !winner &&
    !anim &&
    !isSpectator &&
    (!remote || (remote.status === "connected" && turn === localSeat));
  const remoteEndFiredRef = useRef(false);
  const pushRef = useRef<(s?: ArenaSnapshot) => void>(() => {});

  useEffect(() => {
    if (winner) {
      onStatusChange(
        remote
          ? isSpectator
            ? `${winner === 1 ? p1Name : p2Name} WINS — K.O.!`
            : winner === localSeat
              ? "YOU WIN — K.O.!"
              : `${remote.peerName} K.O.'D YOU!`
          : winner === 1
            ? "P1 VICTORY — K.O.!"
            : config.opponent === "friend"
              ? "P2 VICTORY — K.O.!"
              : "LUNA K.O.'D YOU!",
      );
    } else {
      onStatusChange(
        remote
          ? isSpectator
            ? `SPECTATING · ${turn === 1 ? p1Name : p2Name} COMBAT TURN`
            : turn === localSeat
              ? "YOUR TURN — CHOOSE COMBAT ACTION"
              : `WAITING FOR ${remote.peerName}...`
          : turn === 1
            ? "P1 TURN — CHOOSE COMBAT ACTION"
            : config.opponent === "friend"
              ? "P2 TURN — CHOOSE COMBAT ACTION"
              : "LUNA PREPARING STRIKE...",
      );
    }
  }, [winner, turn, config.opponent, remote, localSeat, isSpectator, p1Name, p2Name, onStatusChange]);

  const actHost = useCallback(
    (action: ActionType, by: 1 | 2): boolean => {
      if (winner || anim) return false;
      if (!rngRef.current) rngRef.current = getMatchRng("arena");
      const rng = rngRef.current;
      const actor = by === 1 ? { ...p1 } : { ...p2 };
      const target = by === 1 ? { ...p2 } : { ...p1 };
      actor.guarding = false;
      let msg = "";
      let animState: { actor: 1 | 2; kind: "slash" | "guard" | "focus"; hitTarget: boolean } | null = null;

      const actorLabel = by === 1 ? "P1" : remote ? remote.peerName : config.opponent === "friend" ? "P2" : "LUNA";
      if (action === "strike") {
        const base = 14 + Math.floor(rng() * 5);
        const dmg = target.guarding ? Math.floor(base * 0.5) : base;
        target.hp = Math.max(0, target.hp - dmg);
        actor.mp = Math.min(60, actor.mp + 8);
        msg = `${actorLabel} STRIKES for ${dmg} DMG${target.guarding ? " (GUARDED)" : ""}!`;
        sfx.slash();
        emitAsciiFx("capture");
        setFloatingTag({ id: logIdRef.current, text: `-${dmg} HP`, color: "#fb923c" });
        animState = { actor: by, kind: "slash", hitTarget: true };
      } else if (action === "heavy" && actor.mp >= 15) {
        actor.mp -= 15;
        const base = 24 + Math.floor(rng() * 7);
        const dmg = target.guarding ? Math.floor(base * 0.5) : base;
        target.hp = Math.max(0, target.hp - dmg);
        msg = `${actorLabel} HEAVY CLEAVE for ${dmg} DMG${target.guarding ? " (GUARDED)" : ""}!`;
        sfx.explosion();
        emitAsciiFx("damage", { label: `HEAVY -${dmg}`, shake: true });
        setFloatingTag({ id: logIdRef.current, text: `HEAVY -${dmg}!`, color: "#facc15" });
        animState = { actor: by, kind: "slash", hitTarget: true };
      } else if (action === "guard") {
        actor.guarding = true;
        actor.mp = Math.min(60, actor.mp + 15);
        msg = `${actorLabel} raises IRON GUARD (+15 MP, 50% DMG block).`;
        sfx.click();
        setFloatingTag({ id: logIdRef.current, text: "+GUARD · +15 MP", color: "#38bdf8" });
        animState = { actor: by, kind: "guard", hitTarget: false };
      } else if (action === "focus") {
        const heal = 12;
        actor.hp = Math.min(actor.maxHp, actor.hp + heal);
        actor.mp = Math.min(60, actor.mp + 12);
        msg = `${actorLabel} FOCUSES (+${heal} HP, +12 MP).`;
        sfx.sonar();
        setFloatingTag({ id: logIdRef.current, text: `+${heal} HP`, color: "#4ade80" });
        animState = { actor: by, kind: "focus", hitTarget: false };
      } else if (action === "overdrive" && actor.mp >= 35) {
        actor.mp -= 35;
        const dmg = target.guarding ? 19 : 38;
        target.hp = Math.max(0, target.hp - dmg);
        msg = `${actorLabel} OVERDRIVE BURST for ${dmg} DMG${target.guarding ? " (GUARDED)" : ""}!`;
        sfx.explosion();
        emitAsciiFx("damage", { label: `OVERDRIVE -${dmg}!`, shake: true });
        setFloatingTag({ id: logIdRef.current, text: `⚡ OVERDRIVE -${dmg}`, color: "#f43f5e" });
        animState = { actor: by, kind: "slash", hitTarget: true };
      } else {
        return false;
      }

      if (animTimerRef.current) clearTimeout(animTimerRef.current);
      setAnim(animState);
      animTimerRef.current = setTimeout(() => {
        setAnim(null);
        setFloatingTag(null);
      }, 420);

      const nextP1 = by === 1 ? actor : target;
      const nextP2 = by === 1 ? target : actor;
      onScoreChange?.(remote ? (localSeat === 1 ? nextP1.hp : nextP2.hp) : nextP1.hp);
      emitHudState({
        intensity: nextP1.hp <= 30 || nextP2.hp <= 30 ? 0.92 : 0.56,
        urgent: (remote ? (localSeat === 1 ? nextP1.hp : nextP2.hp) : nextP1.hp) <= 25,
      });

      setP1(nextP1);
      setP2(nextP2);
      const nextId = logIdRef.current++;
      const nextLog = [{ id: nextId, text: msg }, ...log.slice(0, 4)];
      setLog(nextLog);

      if (target.hp <= 0) {
        setWinner(by);
        pushRef.current({ p1: nextP1, p2: nextP2, turn: by, log: nextLog, winner: by, anim: animState });
        const localWon = remote ? by === localSeat : by === 1 || config.opponent === "friend";
        if (localWon) {
          emitAsciiFx("win");
          sfx.win();
        } else {
          sfx.lose();
        }
        onMatchEnd?.({ kind: localWon ? "win" : "lose", score: localSeat === 1 ? nextP1.hp : nextP2.hp });
        return true;
      }
      const nextTurn: 1 | 2 = by === 1 ? 2 : 1;
      setTurn(nextTurn);
      pushRef.current({ p1: nextP1, p2: nextP2, turn: nextTurn, log: nextLog, winner: null, anim: animState });
      return false;
    },
    [p1, p2, log, winner, anim, config.opponent, remote, localSeat, onMatchEnd, onScoreChange],
  );

  const { sendIntent, pushState } = useRemoteGameSync<ArenaSnapshot, { action: ActionType }>({
    gameId: "arena",
    remote,
    getSnapshot: () => ({ p1, p2, turn, log, winner }),
    applySnapshot: (snap) => {
      setP1(snap.p1);
      setP2(snap.p2);
      setTurn(snap.turn);
      setLog(snap.log);
      setWinner(snap.winner);
      if (snap.anim) {
        if (animTimerRef.current) clearTimeout(animTimerRef.current);
        setAnim(snap.anim);
        animTimerRef.current = setTimeout(() => {
          setAnim(null);
          setFloatingTag(null);
        }, 420);
      }
      sfx.slash();
      emitHudState({
        intensity: snap.p1.hp <= 30 || snap.p2.hp <= 30 ? 0.92 : 0.56,
        urgent: (localSeat === 1 ? snap.p1.hp : snap.p2.hp) <= 25,
      });
      if (snap.winner && !remoteEndFiredRef.current) {
        remoteEndFiredRef.current = true;
        if (!isSpectator) {
          const won = snap.winner === localSeat;
          if (won) {
            emitAsciiFx("win");
            sfx.win();
          } else {
            sfx.lose();
          }
          onMatchEnd?.({ kind: won ? "win" : "lose", score: localSeat === 1 ? snap.p1.hp : snap.p2.hp });
        }
      }
    },
    onGuestIntent: (act, fromSeat) => {
      if (fromSeat === 2 && turn === 2) actHost(act.action, 2);
    },
  });

  useEffect(() => {
    pushRef.current = pushState;
  }, [pushState]);

  const act = useCallback(
    (action: ActionType, by: 1 | 2): boolean => {
      if (!canLocalAct) return false;
      if (remote && remote.role === "guest") {
        sendIntent({ action });
        return false;
      }
      return actHost(action, by);
    },
    [remote, canLocalAct, sendIntent, actHost],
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
      const killed = actHost(choice, 2);
      getOpponentComment(
        config,
        "Arena Duel",
        killed ? `Finished with ${choice.toUpperCase()}!` : `Used ${choice.toUpperCase()}.`,
        killed ? "win" : choice === "overdrive" || choice === "heavy" ? "big_play" : choice === "strike" ? "capture" : "move",
      ).then(onCommentary);
    }, humanThinkMs(config.difficulty, "quick"));
    return () => clearTimeout(timer);
  }, [isAiTurn, p1.hp, p1.mp, p1.guarding, p2.hp, p2.mp, config, actHost, onCommentary]);

  const currentMp = turn === 1 ? p1.mp : p2.mp;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector('[role="dialog"]')) return;
      if (!canLocalAct) return;
      if (e.key === "1") act("strike", turn);
      else if (e.key === "2" && currentMp >= 15) act("heavy", turn);
      else if (e.key === "3") act("guard", turn);
      else if (e.key === "4") act("focus", turn);
      else if (e.key === "5" && currentMp >= 35) act("overdrive", turn);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [canLocalAct, turn, currentMp, act]);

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
              <span>
                {remote ? p2Name : config.opponent === "friend" ? "P2" : "LUNA"} {p2.guarding ? "[GUARD]" : ""}
              </span>
              <span>{p2.hp}/100 HP</span>
            </div>
            <div className="text-[#22d3ee] tracking-tighter mt-1">{bar(p2.hp, p2.maxHp)}</div>
            <div className="text-[#38bdf8] text-[11px] mt-1">MP {p2.mp}/60 {bar(p2.mp, 60, 10)}</div>
          </div>
        </div>

        <div className="relative border border-[#1f161b] bg-[#060406] py-6 px-3 sm:py-8 sm:px-14 flex items-center justify-between overflow-hidden">
          {floatingTag && (
            <span
              key={floatingTag.id}
              className="pointer-events-none absolute top-2 left-1/2 -translate-x-1/2 text-xs font-bold tracking-widest animate-callout-rise"
              style={{ color: floatingTag.color }}
            >
              {floatingTag.text}
            </span>
          )}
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

        <div className="text-[11px] text-[#a3a3a3] space-y-1 border-t border-[#1f161b] pt-2">
          {log.map((entry, idx) => (
            <div key={entry.id} className={`${idx === 0 ? "text-[#f2f2f2] font-bold animate-banner-wipe" : "opacity-60"}`}>
              &gt; {entry.text}
            </div>
          ))}
        </div>
      </div>

      {canLocalAct && (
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
