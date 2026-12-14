"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { GameComponentProps, SeatNumber } from "@/lib/ai/types";
import { emitAsciiFx } from "@/lib/ascii/fx";
import { isRedSuit, SUITS } from "@/lib/games/cards";
import { getMatchRng } from "@/lib/games/rng";
import {
  countFoundationCards,
  createInitialSolitaireState,
  drawFromSolitaireStock,
  isSolitaireAutoCompletable,
  moveSolitaireSelection,
  smartAutoMoveSolitaireCard,
  stepAutoCompleteSolitaire,
  type SolitaireCard,
  type SolitairePileLoc,
  type SolitaireState,
} from "@/lib/games/solitaireEngine";
import { useRemoteGameSync } from "@/lib/net/useRemoteGameSync";
import { sfx } from "@/lib/sound/sfx";
import { UiIcon } from "@/components/InkwellIcons";

interface SprintSnapshot {
  v: 1;
  progress: [number, number]; // cards placed in foundations [P1, P2]
  winnerSeat: 0 | 1 | null;
}

type SprintIntent = { type: "PROGRESS"; count: number; won: boolean };

function MiniCard({
  card,
  selected = false,
  onClick,
  onDoubleClick,
}: {
  card: SolitaireCard;
  selected?: boolean;
  onClick?: () => void;
  onDoubleClick?: () => void;
}) {
  if (!card.faceUp) {
    return (
      <div className="w-full h-7 sm:h-8 border border-[#1e293b] bg-[#0b131e] flex items-center justify-center text-[9px] text-[#334155] select-none">
        ═══
      </div>
    );
  }
  const red = isRedSuit(card.suit);
  return (
    <button
      type="button"
      onClick={onClick}
      onDoubleClick={onDoubleClick}
      className={`w-full min-h-[34px] sm:min-h-[40px] px-1 py-0.5 border text-left font-bold flex items-center justify-between text-[11px] sm:text-xs tabular-nums select-none cursor-pointer transition-colors ${
        selected
          ? "border-[#f5c451] bg-[#2a220c] text-[#f5c451]"
          : red
            ? "border-[#fb7185]/60 bg-[#0d0f12] text-[#fb7185] hover:bg-[#16191f]"
            : "border-[#94a3b8]/50 bg-[#0d0f12] text-[#f8fafc] hover:bg-[#16191f]"
      }`}
    >
      <span>{card.rank}</span>
      <span>{card.suit}</span>
    </button>
  );
}

export function SolitaireGame({ remote, onMatchEnd, onStatusChange, onScoreChange }: GameComponentProps) {
  const isHost = !remote || remote.role === "host";
  const localSeatNum = remote?.localSeat ?? 1;
  const localIdx: 0 | 1 = localSeatNum === 2 ? 1 : 0;
  const isSpectator = Boolean(remote && localSeatNum > 2);

  const [state, setState] = useState<SolitaireState>(() =>
    createInitialSolitaireState(getMatchRng("solitaire:deal"), 1),
  );
  const [undoStack, setUndoStack] = useState<SolitaireState[]>([]);
  const [selection, setSelection] = useState<SolitairePileLoc | null>(null);
  const [sprint, setSprint] = useState<SprintSnapshot>({ v: 1, progress: [0, 0], winnerSeat: null });
  const [autoCompleting, setAutoCompleting] = useState(false);

  const sprintRef = useRef(sprint);
  const mountedRef = useRef(true);
  const endFiredRef = useRef(false);
  const guestHandlerRef = useRef<(act: SprintIntent, fromSeat: SeatNumber) => void>(() => {});

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    sprintRef.current = sprint;
  }, [sprint]);

  const finishMatch = useCallback(
    (myFoundationCount: number, myScore: number, won: boolean, winSeat: 0 | 1) => {
      onScoreChange?.(myScore);
      if (endFiredRef.current) return;
      endFiredRef.current = true;
      if (won) {
        emitAsciiFx("win");
        sfx.win();
      } else {
        sfx.lose();
      }
      onMatchEnd?.({
        kind: won ? "win" : "lose",
        score: myScore + myFoundationCount * 10,
        winnerSeat: ((winSeat + 1) as SeatNumber),
      });
    },
    [onScoreChange, onMatchEnd],
  );

  const { pushState, sendIntent } = useRemoteGameSync<SprintSnapshot, SprintIntent>({
    gameId: "solitaire",
    remote,
    getSnapshot: () => sprintRef.current,
    applySnapshot: (next) => {
      if (!mountedRef.current || next?.v !== 1) return;
      sprintRef.current = next;
      setSprint(next);
      if (next.winnerSeat !== null && !endFiredRef.current) {
        finishMatch(countFoundationCards(state), state.score, next.winnerSeat === localIdx, next.winnerSeat);
      }
    },
    onGuestIntent: (act, fromSeat) => guestHandlerRef.current(act, fromSeat),
  });

  const syncSprintProgress = useCallback(
    (nextBoard: SolitaireState) => {
      const fCount = countFoundationCards(nextBoard);
      onScoreChange?.(nextBoard.score);
      if (!remote) {
        if (nextBoard.won) {
          finishMatch(fCount, nextBoard.score, true, 0);
        }
        return;
      }
      if (isSpectator) return;
      if (isHost) {
        const cur = sprintRef.current;
        const progress: [number, number] = [fCount, cur.progress[1]];
        const winnerSeat = nextBoard.won && cur.winnerSeat === null ? 0 : cur.winnerSeat;
        const nextSprint: SprintSnapshot = { v: 1, progress, winnerSeat };
        sprintRef.current = nextSprint;
        setSprint(nextSprint);
        pushState(nextSprint);
        if (winnerSeat !== null) finishMatch(fCount, nextBoard.score, winnerSeat === 0, winnerSeat);
      } else {
        sendIntent({ type: "PROGRESS", count: fCount, won: nextBoard.won });
      }
    },
    [remote, isSpectator, isHost, onScoreChange, pushState, sendIntent, finishMatch],
  );

  useEffect(() => {
    guestHandlerRef.current = (act, fromSeat) => {
      if (!isHost || act.type !== "PROGRESS") return;
      const seatIdx: 0 | 1 = fromSeat === 2 ? 1 : 0;
      const cur = sprintRef.current;
      const progress: [number, number] = [cur.progress[0], cur.progress[1]];
      progress[seatIdx] = act.count;
      const winnerSeat = act.won && cur.winnerSeat === null ? seatIdx : cur.winnerSeat;
      const nextSprint: SprintSnapshot = { v: 1, progress, winnerSeat };
      sprintRef.current = nextSprint;
      setSprint(nextSprint);
      pushState(nextSprint);
      if (winnerSeat !== null) finishMatch(progress[0], state.score, winnerSeat === 0, winnerSeat);
    };
  }, [isHost, pushState, finishMatch, state.score]);

  const foundationTotal = countFoundationCards(state);
  useEffect(() => {
    onStatusChange(
      remote
        ? `2P SEEDED SPRINT · YOU ${foundationTotal}/52 vs RIVAL ${sprint.progress[1 - localIdx]}/52`
        : `KLONDIKE (DRAW-${state.drawCount}) · FOUNDATIONS ${foundationTotal}/52 · MOVES ${state.moves}`,
    );
  }, [remote, foundationTotal, sprint.progress, localIdx, state.drawCount, state.moves, onStatusChange]);

  const commitState = useCallback(
    (next: SolitaireState) => {
      setUndoStack((prev) => [...prev.slice(-24), state]);
      setState(next);
      setSelection(null);
      syncSprintProgress(next);
    },
    [state, syncSprintProgress],
  );

  useEffect(() => {
    if (!autoCompleting) return;
    if (state.won) {
      const id = setTimeout(() => setAutoCompleting(false), 0);
      return () => clearTimeout(id);
    }
    const t = setTimeout(() => {
      const next = stepAutoCompleteSolitaire(state);
      if (!next) {
        setAutoCompleting(false);
        return;
      }
      sfx.cardFlip();
      commitState(next);
    }, 90);
    return () => clearTimeout(t);
  }, [autoCompleting, state, commitState]);

  const handleResetDrawMode = (drawCount: 1 | 3) => {
    if (state.moves > 0) return;
    sfx.click();
    setState(createInitialSolitaireState(getMatchRng("solitaire:deal"), drawCount));
    setUndoStack([]);
    setSelection(null);
  };

  const handleDraw = () => {
    if (state.won || autoCompleting) return;
    sfx.cardFlip();
    commitState(drawFromSolitaireStock(state));
  };

  const handleAutoMove = (loc: SolitairePileLoc) => {
    if (state.won || autoCompleting) return;
    const next = smartAutoMoveSolitaireCard(state, loc);
    if (!next) {
      sfx.error();
      return;
    }
    sfx.cardSlap();
    commitState(next);
  };

  const handleTapPile = (target: SolitairePileLoc) => {
    if (state.won || autoCompleting) return;
    if (!selection) {
      // Allow tapping an empty waste? No
      if (target.kind === "waste" && state.waste.length === 0) return;
      if (target.kind === "tableau" && state.tableau[target.col].length === 0) return;
      if (target.kind === "foundation" && state.foundations[target.index].length === 0) return;
      sfx.click();
      setSelection(target);
      return;
    }

    // Double-tap / tap same source -> smart auto move!
    if (
      selection.kind === target.kind &&
      (selection.kind === "waste" ||
        (selection.kind === "foundation" && target.kind === "foundation" && selection.index === target.index) ||
        (selection.kind === "tableau" &&
          target.kind === "tableau" &&
          selection.col === target.col &&
          selection.cardIndex === target.cardIndex))
    ) {
      handleAutoMove(selection);
      return;
    }

    if (target.kind === "foundation" || target.kind === "tableau") {
      const moved = moveSolitaireSelection(
        state,
        selection,
        target.kind === "foundation" ? { kind: "foundation", index: target.index } : { kind: "tableau", col: target.col },
      );
      if (moved) {
        sfx.cardSlap();
        commitState(moved);
        return;
      }
    }

    // Re-select newly tapped source card cleanly
    if (target.kind === "tableau" && state.tableau[target.col][target.cardIndex]?.faceUp) {
      sfx.click();
      setSelection(target);
    } else if (target.kind === "waste" && state.waste.length > 0) {
      sfx.click();
      setSelection(target);
    } else {
      setSelection(null);
    }
  };

  const canAuto = isSolitaireAutoCompletable(state);

  return (
    <div className="flex flex-col items-center gap-2.5 w-full max-w-[780px] mx-auto">
      {/* Top Bar */}
      <div className="w-full flex flex-wrap items-center justify-between gap-2 px-3 py-2 border border-[#1f3025] bg-[#070c09]/95 text-xs">
        <div className="flex flex-wrap items-center gap-1.5">
          <div className="flex border border-[#1f3025]">
            {([1, 3] as const).map((dc) => (
              <button
                key={dc}
                type="button"
                disabled={state.moves > 0}
                onClick={() => handleResetDrawMode(dc)}
                className={`px-2 py-0.5 text-[10px] font-bold cursor-pointer disabled:cursor-default ${
                  state.drawCount === dc ? "bg-[#34d399]/20 text-[#34d399]" : "text-[#6f8577]"
                }`}
              >
                DRAW-{dc}
              </button>
            ))}
          </div>

          <button
            type="button"
            disabled={undoStack.length === 0 || autoCompleting}
            onClick={() => {
              const prev = undoStack[undoStack.length - 1];
              if (!prev) return;
              sfx.click();
              setUndoStack((u) => u.slice(0, -1));
              setState(prev);
              setSelection(null);
            }}
            className="px-2 py-0.5 text-[10px] font-bold border border-[#2a3b30] text-[#cbd5e1] disabled:opacity-35 cursor-pointer"
          >
            [ UNDO ]
          </button>

          {canAuto && !autoCompleting && (
            <button
              type="button"
              onClick={() => {
                sfx.levelUp();
                setAutoCompleting(true);
              }}
              className="px-2.5 py-0.5 text-[10px] font-bold border border-[#f5c451] bg-[#f5c451]/18 text-[#f5c451] animate-pulse cursor-pointer"
            >
              <span className="inline-flex items-center gap-1">
                <UiIcon kind="star-filled" className="w-3 h-3" />
                <span>AUTO-COMPLETE</span>
              </span>
            </button>
          )}
        </div>

        <div className="flex items-center gap-3 text-[11px] font-bold tabular-nums">
          <span className="text-[#f5c451]">SCORE: {state.score}</span>
          <span className="text-[#94a3b8]">MOVES: {state.moves}</span>
        </div>
      </div>

      {/* Top Row: Stock + Waste (left) + 4 Foundations (right) */}
      <div className="w-full grid grid-cols-7 gap-1.5 sm:gap-2">
        {/* Stock */}
        <button
          type="button"
          onClick={handleDraw}
          className="col-span-1 h-14 sm:h-16 border border-[#2d4035] bg-[#08150e] hover:border-[#34d399] flex flex-col items-center justify-center text-[10px] font-bold text-[#34d399] cursor-pointer select-none"
        >
          <span>{state.stock.length > 0 ? "▓▓" : "↻"}</span>
          <span className="text-[9px] text-[#7c9485]">{state.stock.length}</span>
        </button>

        {/* Waste */}
        <div className="col-span-1 flex items-center justify-center h-14 sm:h-16">
          {state.waste.length > 0 ? (
            <div className="w-full">
              <MiniCard
                card={state.waste[state.waste.length - 1]}
                selected={selection?.kind === "waste"}
                onClick={() => handleTapPile({ kind: "waste" })}
                onDoubleClick={() => handleAutoMove({ kind: "waste" })}
              />
            </div>
          ) : (
            <div className="w-full h-14 sm:h-16 border border-dashed border-[#24322a] flex items-center justify-center text-[9px] text-[#455a4d]">
              WASTE
            </div>
          )}
        </div>

        <div className="col-span-1 flex items-center justify-center text-[9px] text-[#3a4d41] font-bold select-none">
          →
        </div>

        {/* 4 Foundations */}
        {state.foundations.map((pile, fIdx) => {
          const top = pile[pile.length - 1];
          const isSel = selection?.kind === "foundation" && selection.index === fIdx;
          return top ? (
            <div key={fIdx} className="col-span-1 h-14 sm:h-16 flex items-center">
              <MiniCard
                card={top}
                selected={isSel}
                onClick={() => handleTapPile({ kind: "foundation", index: fIdx })}
              />
            </div>
          ) : (
            <button
              key={fIdx}
              type="button"
              onClick={() => handleTapPile({ kind: "foundation", index: fIdx })}
              className="col-span-1 h-14 sm:h-16 border border-dashed border-[#2f4537] bg-[#06110b] hover:border-[#f5c451] flex items-center justify-center text-sm text-[#496654] cursor-pointer"
            >
              A{SUITS[fIdx]}
            </button>
          );
        })}
      </div>

      {/* 7 Tableau Columns */}
      <div className="w-full grid grid-cols-7 gap-1 sm:gap-2 min-h-[260px] border border-[#1a2b20] bg-[#06120c] p-1.5 sm:p-2.5">
        {state.tableau.map((col, colIdx) => (
          <div key={colIdx} className="flex flex-col gap-1">
            {col.length === 0 ? (
              <button
                type="button"
                onClick={() => handleTapPile({ kind: "tableau", col: colIdx, cardIndex: 0 })}
                className="w-full h-14 border border-dashed border-[#26382d] text-[10px] font-bold text-[#4a6655] hover:border-[#f5c451] cursor-pointer"
              >
                K
              </button>
            ) : (
              col.map((card, cardIdx) => {
                const isSelected =
                  selection?.kind === "tableau" &&
                  selection.col === colIdx &&
                  cardIdx >= selection.cardIndex;
                return (
                  <MiniCard
                    key={card.id}
                    card={card}
                    selected={isSelected}
                    onClick={() => handleTapPile({ kind: "tableau", col: colIdx, cardIndex: cardIdx })}
                    onDoubleClick={() => handleAutoMove({ kind: "tableau", col: colIdx, cardIndex: cardIdx })}
                  />
                );
              })
            )}
          </div>
        ))}
      </div>

      <div className="text-[10px] text-[#7a9082] text-center">
        Tap card to select + tap destination · Tap twice (or double-click) for instant Auto-Move
      </div>
    </div>
  );
}
