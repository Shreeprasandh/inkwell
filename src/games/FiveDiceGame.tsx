"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { GameComponentProps, SeatNumber } from "@/lib/ai/types";
import { emitAsciiFx } from "@/lib/ascii/fx";
import { AsciiDie } from "@/components/AsciiDie";
import {
  ALL_FIVE_DICE_CATEGORIES,
  CATEGORY_LABELS,
  chooseFiveDiceAiAction,
  commitFiveDiceScore,
  createInitialFiveDiceState,
  FIVE_DICE_LOWER,
  FIVE_DICE_UPPER,
  getCardTotal,
  getUpperBonus,
  getUpperSubtotal,
  rollFiveDiceState,
  scoreFiveDiceCategory,
  type FiveDiceCategory,
  type FiveDiceSnapshot,
} from "@/lib/games/fiveDiceEngine";
import { getActiveMatchSeed, getMatchRng } from "@/lib/games/rng";
import { useRemoteGameSync } from "@/lib/net/useRemoteGameSync";
import { sfx } from "@/lib/sound/sfx";
import { humanThinkMs } from "@/lib/ai/timing";

type FiveDiceIntent =
  | { type: "SET_PLAYERS"; count: number }
  | { type: "ROLL" }
  | { type: "TOGGLE_HOLD"; index: number }
  | { type: "SCORE"; category: FiveDiceCategory };

const SEAT_COLORS = ["#38bdf8", "#f5c451", "#34d399", "#fb7185"] as const;

export function FiveDiceGame({ config, remote, onMatchEnd, onStatusChange, onScoreChange }: GameComponentProps) {
  const defaultCount = remote ? remote.maxSeats : getActiveMatchSeed()?.startsWith("DAILY-") ? 1 : 2;
  const [snap, setSnap] = useState<FiveDiceSnapshot>(() => createInitialFiveDiceState(defaultCount));
  const [rollingSpin, setRollingSpin] = useState(false);

  const snapRef = useRef(snap);
  const mountedRef = useRef(true);
  const endFiredRef = useRef(false);
  const guestHandlerRef = useRef<(act: FiveDiceIntent, fromSeat: SeatNumber) => void>(() => {});

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    snapRef.current = snap;
  }, [snap]);

  const localSeatNum = remote?.localSeat ?? 1;
  const localIdx = localSeatNum - 1;
  const isSpectator = Boolean(remote && localSeatNum > snap.playerCount);

  const isSeatBot = useCallback(
    (idx: number): boolean => {
      if (!remote) return config.opponent === "friend" ? false : idx !== 0;
      const seat = remote.seats.find((s) => s.seat === idx + 1);
      return !seat?.connected;
    },
    [remote, config.opponent],
  );

  const getSeatLabel = useCallback(
    (idx: number): string => {
      if (remote) {
        if (idx === localIdx && !isSpectator) return "YOU";
        const s = remote.seats.find((x) => x.seat === idx + 1);
        return s?.connected && s.name ? s.name.slice(0, 10).toUpperCase() : `BOT-${idx + 1}`;
      }
      if (config.opponent === "friend") return `PLAYER ${idx + 1}`;
      if (idx === 0) return "YOU";
      return snap.playerCount === 2 ? "LUNA" : `BOT-${idx + 1}`;
    },
    [remote, localIdx, isSpectator, config.opponent, snap.playerCount],
  );

  const getSharedSeatLabel = useCallback(
    (idx: number): string => {
      if (remote) {
        const s = remote.seats.find((x) => x.seat === idx + 1);
        return s?.connected && s.name ? s.name.slice(0, 10).toUpperCase() : `BOT-${idx + 1}`;
      }
      return getSeatLabel(idx);
    },
    [remote, getSeatLabel],
  );

  const finishMatchCheck = useCallback(
    (next: FiveDiceSnapshot) => {
      const safeIdx = isSpectator ? 0 : Math.min(next.playerCount - 1, Math.max(0, localIdx));
      const myScore = getCardTotal(next.cards[safeIdx]);
      onScoreChange?.(myScore);
      if (next.phase !== "GAME_OVER" || !next.winnerIndices || endFiredRef.current) return;
      endFiredRef.current = true;
      const won = next.winnerIndices.includes(safeIdx) || (!remote && config.opponent === "friend");
      if (won) {
        emitAsciiFx("win");
        sfx.win();
      } else {
        sfx.lose();
      }
      const winSeat = ((next.winnerIndices[0] ?? 0) + 1) as SeatNumber;
      onMatchEnd?.({
        kind: next.playerCount === 1 || won ? "win" : "lose",
        score: myScore,
        winnerSeat: winSeat,
      });
    },
    [isSpectator, localIdx, onScoreChange, remote, config.opponent, onMatchEnd],
  );

  const { pushState, sendIntent } = useRemoteGameSync<FiveDiceSnapshot, FiveDiceIntent>({
    gameId: "five-dice",
    remote,
    getSnapshot: () => snapRef.current,
    applySnapshot: (next) => {
      if (!mountedRef.current || next?.v !== 1) return;
      snapRef.current = next;
      setSnap(next);
      if (next.phase !== "GAME_OVER") endFiredRef.current = false;
      finishMatchCheck(next);
    },
    onGuestIntent: (act, fromSeat) => guestHandlerRef.current(act, fromSeat),
  });

  useEffect(() => {
    onStatusChange(snap.banner);
  }, [snap.banner, onStatusChange]);

  const triggerRollAnim = useCallback(() => {
    setRollingSpin(true);
    setTimeout(() => mountedRef.current && setRollingSpin(false), 320);
  }, []);

  const handleHostIntent = useCallback(
    (act: FiveDiceIntent, fromSeat: SeatNumber) => {
      const actorIdx = fromSeat - 1;
      const cur = snapRef.current;

      if (act.type === "SET_PLAYERS" && !cur.hasStarted && actorIdx === 0) {
        const fresh = createInitialFiveDiceState(act.count);
        snapRef.current = fresh;
        setSnap(fresh);
        endFiredRef.current = false;
        sfx.click();
        pushState(fresh);
        return;
      }

      if (cur.phase !== "PLAYING" || actorIdx !== cur.turnIdx) return;

      if (act.type === "ROLL" && cur.rollsLeft > 0) {
        const rng = getMatchRng(`five-dice:${cur.rollStepSeq}`);
        const next = rollFiveDiceState(cur, rng, getSharedSeatLabel);
        snapRef.current = next;
        setSnap(next);
        sfx.dice();
        triggerRollAnim();
        if (next.dice.every((d) => d === next.dice[0])) sfx.diceSix();
        pushState(next);
        return;
      }

      if (act.type === "TOGGLE_HOLD" && cur.rollsLeft < 3 && cur.rollsLeft > 0) {
        const idx = act.index;
        if (idx < 0 || idx > 4) return;
        const held: [boolean, boolean, boolean, boolean, boolean] = [...cur.held] as [
          boolean,
          boolean,
          boolean,
          boolean,
          boolean,
        ];
        held[idx] = !held[idx];
        const next: FiveDiceSnapshot = { ...cur, held };
        snapRef.current = next;
        setSnap(next);
        sfx.click();
        pushState(next);
        return;
      }

      if (act.type === "SCORE" && cur.rollsLeft < 3) {
        const prevBonus = getUpperBonus(cur.cards[cur.turnIdx]);
        const next = commitFiveDiceScore(cur, act.category, getSharedSeatLabel);
        if (next === cur) return;
        const nextBonus = getUpperBonus(next.cards[cur.turnIdx]);
        const scoredPts = next.cards[cur.turnIdx].scores[act.category] ?? 0;
        if (nextBonus > prevBonus || act.category === "fiveOfKind" && scoredPts === 50) {
          sfx.levelUp();
        } else if (scoredPts > 0) {
          sfx.coin();
        } else {
          sfx.drop();
        }
        snapRef.current = next;
        setSnap(next);
        pushState(next);
        finishMatchCheck(next);
      }
    },
    [getSharedSeatLabel, pushState, triggerRollAnim, finishMatchCheck],
  );

  useEffect(() => {
    guestHandlerRef.current = handleHostIntent;
  }, [handleHostIntent]);

  const canActTurn =
    snap.phase === "PLAYING" &&
    !isSpectator &&
    (!remote ? !isSeatBot(snap.turnIdx) : snap.turnIdx === localIdx);

  const dispatchAction = useCallback(
    (act: FiveDiceIntent) => {
      if (isSpectator) return;
      if (remote && remote.role === "guest") {
        sendIntent(act);
        return;
      }
      handleHostIntent(act, ((snapRef.current.turnIdx + 1) as SeatNumber));
    },
    [isSpectator, remote, sendIntent, handleHostIntent],
  );

  const botTurnActive =
    snap.phase === "PLAYING" &&
    isSeatBot(snap.turnIdx) &&
    (!remote || remote.role === "host");

  useEffect(() => {
    if (!botTurnActive) return;
    const t = setTimeout(() => {
      if (!mountedRef.current) return;
      const cur = snapRef.current;
      if (cur.phase !== "PLAYING" || !isSeatBot(cur.turnIdx)) return;

      if (cur.rollsLeft === 3) {
        handleHostIntent({ type: "ROLL" }, ((cur.turnIdx + 1) as SeatNumber));
        return;
      }
      const decision = chooseFiveDiceAiAction(cur, config.difficulty);
      if (decision.kind === "HOLD_AND_ROLL" && cur.rollsLeft > 0) {
        // Apply AI holds directly then roll cleanly
        const withHeld: FiveDiceSnapshot = { ...cur, held: decision.held };
        const rng = getMatchRng(`five-dice:${cur.rollStepSeq}`);
        const rolled = rollFiveDiceState(withHeld, rng, getSharedSeatLabel);
        snapRef.current = rolled;
        setSnap(rolled);
        sfx.dice();
        triggerRollAnim();
        pushState(rolled);
      } else if (decision.kind === "SCORE") {
        handleHostIntent({ type: "SCORE", category: decision.category }, ((cur.turnIdx + 1) as SeatNumber));
      }
    }, humanThinkMs(config.difficulty, "quick"));
    return () => clearTimeout(t);
  }, [botTurnActive, snap.turnIdx, snap.rollsLeft, snap.round, config.difficulty, isSeatBot, handleHostIntent, getSharedSeatLabel, triggerRollAnim, pushState]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (document.querySelector('[role="dialog"]')) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (!canActTurn) return;
      if (e.code === "Space" || e.code === "KeyR") {
        if (snapRef.current.rollsLeft > 0) {
          e.preventDefault();
          dispatchAction({ type: "ROLL" });
        }
      } else if (["Digit1", "Digit2", "Digit3", "Digit4", "Digit5"].includes(e.code)) {
        const idx = Number(e.code.replace("Digit", "")) - 1;
        dispatchAction({ type: "TOGGLE_HOLD", index: idx });
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [canActTurn, dispatchAction]);

  const activeCard = snap.cards[snap.turnIdx];
  const hasRolledThisTurn = snap.rollsLeft < 3;

  const renderCategoryRow = (cat: FiveDiceCategory) => {
    const info = CATEGORY_LABELS[cat];
    const previewPts =
      canActTurn && hasRolledThisTurn && activeCard.scores[cat] === undefined
        ? scoreFiveDiceCategory(snap.dice, cat, activeCard)
        : null;

    return (
      <tr key={cat} className="border-t border-[#1e2428] hover:bg-[#101518]/70">
        <td className="px-2 py-1 text-left">
          <div className="font-bold text-[#e5e7eb] text-[10px] sm:text-xs">{info.label}</div>
          <div className="text-[9px] text-[#78848b] hidden sm:block">{info.hint}</div>
        </td>
        {snap.cards.map((card, sIdx) => {
          const filled = card.scores[cat];
          const isCur = sIdx === snap.turnIdx && snap.phase === "PLAYING";
          const canScoreHere = isCur && canActTurn && hasRolledThisTurn && filled === undefined;
          const pot = canScoreHere ? scoreFiveDiceCategory(snap.dice, cat, card) : previewPts;
          return (
            <td key={sIdx} className="px-1 py-1 text-center tabular-nums">
              {filled !== undefined ? (
                <span className="inline-block min-w-[34px] px-1.5 py-0.5 font-bold text-[11px] text-[#f5f5f5]">
                  {filled}
                </span>
              ) : canScoreHere ? (
                <button
                  type="button"
                  onClick={() => dispatchAction({ type: "SCORE", category: cat })}
                  className={`min-w-[40px] px-2 py-0.5 text-[11px] font-bold border cursor-pointer transition-colors ${
                    (pot ?? 0) > 0
                      ? "border-[#f5c451] bg-[#f5c451]/18 text-[#f5c451] hover:bg-[#f5c451]/30"
                      : "border-[#384148] text-[#849098] hover:border-[#f43f5e] hover:text-[#f43f5e]"
                  }`}
                >
                  +{pot ?? 0}
                </button>
              ) : (
                <span className="text-[10px] text-[#3a4348]">—</span>
              )}
            </td>
          );
        })}
      </tr>
    );
  };

  return (
    <div className="flex flex-col items-center gap-3 w-full max-w-[760px] mx-auto">
      {/* Top Mode & Round Strip */}
      <div className="w-full flex flex-wrap items-center justify-between gap-2 px-3 py-2 border border-[#252c31] bg-[#080a0c]/95 text-xs">
        <div className="flex items-center gap-2">
          {!remote && (
            <div className="flex border border-[#252c31]">
              {([1, 2, 3, 4] as const).map((cnt) => (
                <button
                  key={cnt}
                  type="button"
                  disabled={snap.hasStarted}
                  onClick={() => dispatchAction({ type: "SET_PLAYERS", count: cnt })}
                  className={`px-2 py-0.5 text-[10px] font-bold cursor-pointer disabled:cursor-default ${
                    snap.playerCount === cnt ? "bg-[#f5c451]/18 text-[#f5c451]" : "text-[#7a868d] hover:text-[#ededed]"
                  }`}
                >
                  {cnt}P
                </button>
              ))}
            </div>
          )}
          <span className="text-[10px] font-bold text-[#38bdf8] border border-[#38bdf8]/40 px-2 py-0.5 tabular-nums">
            ROUND {snap.round}/13
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold tabular-nums">
          {snap.cards.map((c, idx) => (
            <span
              key={idx}
              className={`px-2 py-0.5 border ${
                idx === snap.turnIdx && snap.phase === "PLAYING" ? "bg-[#111619]" : "border-[#1f262a] opacity-75"
              }`}
              style={{
                borderColor: idx === snap.turnIdx ? SEAT_COLORS[idx % 4] : undefined,
                color: SEAT_COLORS[idx % 4],
              }}
            >
              {getSeatLabel(idx)}: {getCardTotal(c)}
            </span>
          ))}
        </div>
      </div>

      {/* Tactile Dice Tray */}
      <div className="w-full border border-[#2a3136] bg-[#07090b] p-3 sm:p-4 flex flex-col items-center gap-3">
        <div className="flex flex-wrap sm:grid sm:grid-cols-5 justify-center gap-2 sm:gap-3 w-full max-w-[520px] sm:justify-items-center">
          {snap.dice.map((val, idx) => {
            const isHeld = snap.held[idx];
            const canToggle = canActTurn && snap.rollsLeft < 3 && snap.rollsLeft > 0;
            return (
              <button
                key={idx}
                type="button"
                disabled={!canToggle}
                onClick={() => dispatchAction({ type: "TOGGLE_HOLD", index: idx })}
                className={`flex flex-col items-center gap-1 p-1.5 border transition-all cursor-pointer disabled:cursor-default ${
                  isHeld
                    ? "border-[#f5c451] bg-[#f5c451]/14 -translate-y-0.5"
                    : canToggle
                      ? "border-[#2a3136] bg-[#0c1013] hover:border-[#64748b]"
                      : "border-[#1b2126] bg-[#090c0e]"
                }`}
              >
                <AsciiDie
                  value={val}
                  rolling={rollingSpin && !isHeld}
                  accentColor={isHeld ? "#f5c451" : "#e5e7eb"}
                />
                <span className={`text-[9px] font-bold tracking-wider ${isHeld ? "text-[#f5c451]" : "text-[#6b767d]"}`}>
                  {isHeld ? "LOCKED" : `[${idx + 1}]`}
                </span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center justify-center gap-2.5 w-full">
          <button
            type="button"
            disabled={!canActTurn || snap.rollsLeft <= 0}
            onClick={() => dispatchAction({ type: "ROLL" })}
            className="px-5 py-2 text-xs font-bold tracking-widest border border-[#f5c451] bg-[#f5c451]/15 text-[#f5c451] hover:bg-[#f5c451]/25 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
          >
            {snap.rollsLeft === 3
              ? "[ SPACE · ROLL DICE (3 LEFT) ]"
              : snap.rollsLeft > 0
                ? `[ ROLL AGAIN (${snap.rollsLeft} LEFT) ]`
                : "NO ROLLS LEFT — PICK SCORE BELOW"}
          </button>
        </div>
      </div>

      {/* Unified Upper + Lower Scorecard */}
      <div className="w-full grid grid-cols-1 md:grid-cols-2 gap-2.5">
        <div className="border border-[#232a2f] bg-[#080a0c]/95 overflow-hidden">
          <div className="px-2.5 py-1.5 bg-[#0e1216] border-b border-[#232a2f] flex items-center justify-between text-[10px] font-bold tracking-wider text-[#9aa5ac]">
            <span>UPPER SECTION</span>
            <span className="text-[#f5c451] tabular-nums">
              {getUpperSubtotal(activeCard)}/63 (+35 BONUS)
            </span>
          </div>
          <table className="w-full border-collapse">
            <thead>
              <tr className="text-[9px] text-[#7a868d] bg-[#0b0e11]">
                <th className="px-2 py-1 text-left font-semibold">HAND</th>
                {snap.cards.map((_, i) => (
                  <th key={i} className="px-1 py-1 text-center font-bold" style={{ color: SEAT_COLORS[i % 4] }}>
                    {getSeatLabel(i).slice(0, 5)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {FIVE_DICE_UPPER.map(renderCategoryRow)}
              <tr className="border-t border-[#2a3339] bg-[#0c1014] text-[10px] font-bold tabular-nums">
                <td className="px-2 py-1.5 text-[#38bdf8]">BONUS (+35 @ 63)</td>
                {snap.cards.map((c, idx) => (
                  <td key={idx} className="px-1 py-1.5 text-center text-[#38bdf8]">
                    {getUpperBonus(c) > 0 ? "+35" : `${getUpperSubtotal(c)}/63`}
                  </td>
                ))}
              </tr>
            </tbody>
          </table>
        </div>

        <div className="border border-[#232a2f] bg-[#080a0c]/95 overflow-hidden">
          <div className="px-2.5 py-1.5 bg-[#0e1216] border-b border-[#232a2f] flex items-center justify-between text-[10px] font-bold tracking-wider text-[#9aa5ac]">
            <span>LOWER SECTION</span>
            <span className="text-[#34d399] tabular-nums">
              {ALL_FIVE_DICE_CATEGORIES.filter((c) => activeCard.scores[c] !== undefined).length}/13 FILLED
            </span>
          </div>
          <table className="w-full border-collapse">
            <thead>
              <tr className="text-[9px] text-[#7a868d] bg-[#0b0e11]">
                <th className="px-2 py-1 text-left font-semibold">HAND</th>
                {snap.cards.map((_, i) => (
                  <th key={i} className="px-1 py-1 text-center font-bold" style={{ color: SEAT_COLORS[i % 4] }}>
                    {getSeatLabel(i).slice(0, 5)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {FIVE_DICE_LOWER.map(renderCategoryRow)}
              <tr className="border-t border-[#2a3339] bg-[#0d1216] text-xs font-bold tabular-nums">
                <td className="px-2 py-1.5 text-[#f5c451]">TOTAL SCORE</td>
                {snap.cards.map((c, idx) => (
                  <td key={idx} className="px-1 py-1.5 text-center text-[#f5c451]">
                    {getCardTotal(c)}
                  </td>
                ))}
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
