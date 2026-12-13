"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { MatchConfig, RemoteSession, SeatNumber } from "@/lib/ai/types";
import { getOpponentComment } from "@/lib/ai/ollamaClient";
import { humanThinkMs } from "@/lib/ai/timing";
import { getMatchRng, shuffleInPlace } from "@/lib/games/rng";
import { useRemoteGameSync } from "@/lib/net/useRemoteGameSync";
import { emitAsciiFx } from "@/lib/ascii/fx";
import { PrivacyCurtain } from "@/components/PrivacyCurtain";
import { sfx } from "@/lib/sound/sfx";

const LETTERS = ["B", "I", "N", "G", "O"];
const ORDERED_BOARD = Array.from({ length: 25 }, (_, i) => i + 1);

interface BingoSnapshot {
  myCard: number[];
  oppCard: number[] | null;
  isSpectatorView: boolean;
  p1LinesCount: number;
  p2LinesCount: number;
  calledList: number[];
  turn: 1 | 2;
  winner: 1 | 2 | "DRAW" | null;
}

type BingoIntent =
  | { type: "CALL_NUMBER"; num: number }
  | { type: "SHUFFLE_OWN" };

function shuffledCard(): number[] {
  const nums = Array.from({ length: 25 }, (_, i) => i + 1);
  return shuffleInPlace(nums, getMatchRng("bingo"));
}

function countCompletedLines(card: number[], called: Set<number>): { count: number; litCells: Set<number> } {
  const litCells = new Set<number>();
  let count = 0;

  // Rows
  for (let r = 0; r < 5; r++) {
    const idxs = [r * 5, r * 5 + 1, r * 5 + 2, r * 5 + 3, r * 5 + 4];
    if (idxs.every((i) => called.has(card[i]))) {
      count++;
      idxs.forEach((i) => litCells.add(i));
    }
  }
  // Cols
  for (let c = 0; c < 5; c++) {
    const idxs = [c, c + 5, c + 10, c + 15, c + 20];
    if (idxs.every((i) => called.has(card[i]))) {
      count++;
      idxs.forEach((i) => litCells.add(i));
    }
  }
  // Diagonals
  const d1 = [0, 6, 12, 18, 24];
  if (d1.every((i) => called.has(card[i]))) {
    count++;
    d1.forEach((i) => litCells.add(i));
  }
  const d2 = [4, 8, 12, 16, 20];
  if (d2.every((i) => called.has(card[i]))) {
    count++;
    d2.forEach((i) => litCells.add(i));
  }
  return { count, litCells };
}

function pickAiNumber(aiCard: number[], called: Set<number>, ruthless: boolean): number {
  const open = aiCard.filter((n) => !called.has(n));
  if (open.length === 0) return -1;
  if (!ruthless) {
    return open[Math.floor(Math.random() * open.length)];
  }
  let bestNum = open[0];
  let bestScore = -1;
  for (let i = 0; i < 25; i++) {
    const n = aiCard[i];
    if (called.has(n)) continue;
    const r = Math.floor(i / 5);
    const c = i % 5;
    let score = 0;
    for (let k = 0; k < 5; k++) {
      if (called.has(aiCard[r * 5 + k])) score += 2;
      if (called.has(aiCard[k * 5 + c])) score += 2;
    }
    if (r === c) score += 1;
    if (r + c === 4) score += 1;
    if (score > bestScore) {
      bestScore = score;
      bestNum = n;
    }
  }
  return bestNum;
}

export function buildBingoSnapshotForSeat(
  seat: SeatNumber | "spectator",
  src: {
    p1Card: number[];
    p2Card: number[];
    calledList: number[];
    turn: 1 | 2;
    winner: 1 | 2 | "DRAW" | null;
  },
): BingoSnapshot {
  const cSet = new Set(src.calledList);
  const p1Count = countCompletedLines(src.p1Card, cSet).count;
  const p2Count = countCompletedLines(src.p2Card, cSet).count;
  const revealAll = src.winner !== null;
  if (seat === 2) {
    return {
      myCard: src.p2Card,
      oppCard: revealAll ? src.p1Card : null,
      isSpectatorView: false,
      p1LinesCount: p1Count,
      p2LinesCount: p2Count,
      calledList: src.calledList,
      turn: src.turn,
      winner: src.winner,
    };
  }
  if (seat === "spectator") {
    return {
      myCard: revealAll ? src.p1Card : ORDERED_BOARD,
      oppCard: revealAll ? src.p2Card : null,
      isSpectatorView: true,
      p1LinesCount: p1Count,
      p2LinesCount: p2Count,
      calledList: src.calledList,
      turn: src.turn,
      winner: src.winner,
    };
  }
  return {
    myCard: src.p1Card,
    oppCard: revealAll ? src.p2Card : null,
    isSpectatorView: false,
    p1LinesCount: p1Count,
    p2LinesCount: p2Count,
    calledList: src.calledList,
    turn: src.turn,
    winner: src.winner,
  };
}

export function BingoGame({
  config,
  onStatusChange,
  onCommentary,
  onMatchEnd,
  onScoreChange,
  remote,
}: {
  config: MatchConfig;
  onStatusChange: (s: string) => void;
  onCommentary: (t: string) => void;
  onMatchEnd?: (outcome: { kind: "win" | "lose" | "draw"; score?: number }) => void;
  onScoreChange?: (score: number | null) => void;
  remote?: RemoteSession;
}) {
  const [p1Card, setP1Card] = useState<number[]>(() => shuffledCard());
  const [p2Card, setP2Card] = useState<number[]>(() => shuffledCard());
  const [calledList, setCalledList] = useState<number[]>([]);
  const [turn, setTurn] = useState<1 | 2>(1);
  const [curtainOpen, setCurtainOpen] = useState(config.opponent !== "friend");
  const [awaitingPass, setAwaitingPass] = useState(false);
  const [winner, setWinner] = useState<1 | 2 | "DRAW" | null>(null);
  const [remoteView, setRemoteView] = useState<BingoSnapshot | null>(null);

  const prevLinesRef = useRef<{ p1: number; p2: number; called: number }>({ p1: 0, p2: 0, called: 0 });
  const reportedEndRef = useRef<1 | 2 | "DRAW" | null>(null);
  const guestHandlerRef = useRef<(action: BingoIntent, fromSeat: SeatNumber) => void>(() => {});

  const buildSnapshotForSeat = useCallback(
    (
      seat: SeatNumber | "spectator",
      c1: number[] = p1Card,
      c2: number[] = p2Card,
      list: number[] = calledList,
      nextTurn: 1 | 2 = turn,
      nextWinner: 1 | 2 | "DRAW" | null = winner,
    ): BingoSnapshot =>
      buildBingoSnapshotForSeat(seat, {
        p1Card: c1,
        p2Card: c2,
        calledList: list,
        turn: nextTurn,
        winner: nextWinner,
      }),
    [p1Card, p2Card, calledList, turn, winner],
  );

  const getSnapshot = useCallback(() => buildSnapshotForSeat(1), [buildSnapshotForSeat]);

  const applySnapshot = useCallback(
    (snap: BingoSnapshot) => {
      setRemoteView(snap);
      const prev = prevLinesRef.current;
      const totalLines = snap.p1LinesCount + snap.p2LinesCount;
      const prevTotalLines = prev.p1 + prev.p2;
      if (totalLines > prevTotalLines) {
        sfx.capture();
        emitAsciiFx("capture");
      } else if (snap.calledList.length > prev.called && snap.winner === null) {
        sfx.click();
      }
      prevLinesRef.current = {
        p1: snap.p1LinesCount,
        p2: snap.p2LinesCount,
        called: snap.calledList.length,
      };

      const isSpec = snap.isSpectatorView;
      if (!isSpec) {
        onScoreChange?.(Math.min(5, snap.p2LinesCount));
      } else {
        onScoreChange?.(Math.min(5, snap.p1LinesCount));
      }

      if (snap.winner !== null && reportedEndRef.current !== snap.winner) {
        reportedEndRef.current = snap.winner;
        if (!isSpec) {
          if (snap.winner === "DRAW") {
            sfx.win();
            onMatchEnd?.({ kind: "draw", score: snap.p2LinesCount });
          } else if (snap.winner === 2) {
            emitAsciiFx("win");
            sfx.win();
            onMatchEnd?.({ kind: "win", score: snap.p2LinesCount });
          } else {
            sfx.lose();
            onMatchEnd?.({ kind: "lose", score: snap.p2LinesCount });
          }
        }
      }
    },
    [onMatchEnd, onScoreChange],
  );

  const { isRemote, isHost, isSpectator, localSeat, pushState, sendIntent, canActForSeat } = useRemoteGameSync<
    BingoSnapshot,
    BingoIntent
  >({
    gameId: "bingo",
    remote,
    getSnapshot,
    getSnapshotForSeat: (seat) => buildSnapshotForSeat(seat),
    applySnapshot,
    onGuestIntent: (action, fromSeat) => guestHandlerRef.current(action, fromSeat),
    getHostCheckpoint: () => ({
      p1Card,
      p2Card,
      calledList,
      turn,
      winner,
    }),
    restoreHostCheckpoint: (saved) => {
      const cp = saved as {
        p1Card: number[];
        p2Card: number[];
        calledList: number[];
        turn: 1 | 2;
        winner: 1 | 2 | "DRAW" | null;
      };
      setP1Card(cp.p1Card);
      setP2Card(cp.p2Card);
      setCalledList(cp.calledList);
      setTurn(cp.turn);
      setWinner(cp.winner);
    },
  });

  const isGuestView = isRemote && !isHost;
  const activeCalledList = useMemo(
    () => (isGuestView ? (remoteView?.calledList ?? []) : calledList),
    [isGuestView, remoteView?.calledList, calledList],
  );
  const activeTurn: 1 | 2 = isGuestView ? (remoteView?.turn ?? 1) : turn;
  const activeWinner = isGuestView ? (remoteView?.winner ?? null) : winner;

  const called = useMemo(() => new Set(activeCalledList), [activeCalledList]);
  const p1Lines = useMemo(() => countCompletedLines(p1Card, called), [p1Card, called]);
  const p2Lines = useMemo(() => countCompletedLines(p2Card, called), [p2Card, called]);

  const p1LineCount = isGuestView ? (remoteView?.p1LinesCount ?? 0) : p1Lines.count;
  const p2LineCount = isGuestView ? (remoteView?.p2LinesCount ?? 0) : p2Lines.count;

  const p1Name = remote?.seats?.[1]?.name || (isRemote ? "HOST" : "P1");
  const p2Name = remote?.seats?.[2]?.name || (isRemote ? "PLAYER 2" : config.opponent === "friend" ? "P2" : "LUNA");

  const isAiTurn = !isRemote && config.opponent !== "friend" && activeTurn === 2 && !activeWinner;

  useEffect(() => {
    if (isRemote && !isHost) return;
    onScoreChange?.(Math.min(5, p1Lines.count));
  }, [isRemote, isHost, p1Lines.count, onScoreChange]);

  useEffect(() => {
    if (activeWinner === 1) onStatusChange(`B-I-N-G-O! ${isRemote ? p1Name : "PLAYER 1"} WINS!`);
    else if (activeWinner === 2)
      onStatusChange(
        isRemote
          ? `B-I-N-G-O! ${p2Name} WINS!`
          : config.opponent === "friend"
            ? "B-I-N-G-O! PLAYER 2 WINS!"
            : "B-I-N-G-O! LUNA WINS!",
      );
    else if (activeWinner === "DRAW") onStatusChange("DOUBLE BINGO — TIE!");
    else if (isRemote) {
      if (isSpectator) {
        onStatusChange(`SPECTATING · ${activeTurn === 1 ? p1Name : p2Name} PICKING`);
      } else if (activeTurn === localSeat) {
        const myCount = localSeat === 1 ? p1LineCount : p2LineCount;
        onStatusChange(`YOUR TURN (${Math.min(5, myCount)}/5 LINES) — PICK A NUMBER`);
      } else {
        onStatusChange(`WAITING FOR ${activeTurn === 1 ? p1Name : p2Name}...`);
      }
    } else if (awaitingPass)
      onStatusChange(`CALLED #${activeCalledList[activeCalledList.length - 1]} — PASS TO PLAYER ${activeTurn === 1 ? 2 : 1}`);
    else
      onStatusChange(
        activeTurn === 1
          ? `P1 TURN (${p1LineCount}/5 LINES) — PICK A NUMBER`
          : config.opponent === "friend"
            ? `P2 TURN (${p2LineCount}/5 LINES) — PICK A NUMBER`
            : `LUNA CALLING NEXT NUMBER...`,
      );
  }, [
    activeWinner,
    awaitingPass,
    activeCalledList,
    activeTurn,
    p1LineCount,
    p2LineCount,
    config.opponent,
    onStatusChange,
    isRemote,
    isSpectator,
    localSeat,
    p1Name,
    p2Name,
  ]);

  const executeCallNumber = useCallback(
    (num: number, actingSeat?: SeatNumber) => {
      if (isRemote && !isHost) {
        if (!isSpectator && activeTurn === localSeat && !activeWinner && !called.has(num)) {
          sendIntent({ type: "CALL_NUMBER", num });
        }
        return;
      }
      if (winner || (!isRemote && awaitingPass) || called.has(num)) return;
      if (!Number.isInteger(num) || num < 1 || num > 25) return;
      if (isRemote && actingSeat && actingSeat !== turn) return;

      const nextCalled = new Set(called);
      nextCalled.add(num);
      const nextList = [...calledList, num];
      setCalledList(nextList);

      const nextP1 = countCompletedLines(p1Card, nextCalled).count;
      const nextP2 = countCompletedLines(p2Card, nextCalled).count;

      if (nextP1 > p1Lines.count || nextP2 > p2Lines.count) {
        sfx.capture();
        emitAsciiFx("capture");
      } else {
        sfx.click();
      }

      if (nextP1 >= 5 && nextP2 >= 5) {
        setWinner("DRAW");
        sfx.win();
        onMatchEnd?.({ kind: "draw", score: nextP1 });
        if (isRemote && isHost) {
          pushState((seat) => buildSnapshotForSeat(seat, p1Card, p2Card, nextList, turn, "DRAW"));
        }
        return;
      }
      if (nextP1 >= 5) {
        setWinner(1);
        emitAsciiFx("win");
        sfx.win();
        onMatchEnd?.({ kind: "win", score: nextP1 });
        if (isRemote && isHost) {
          pushState((seat) => buildSnapshotForSeat(seat, p1Card, p2Card, nextList, turn, 1));
        }
        return;
      }
      if (nextP2 >= 5) {
        setWinner(2);
        if (!isRemote && config.opponent === "friend") {
          emitAsciiFx("win");
          sfx.win();
          onMatchEnd?.({ kind: "win", score: nextP2 });
        } else {
          sfx.lose();
          onMatchEnd?.({ kind: "lose", score: nextP1 });
        }
        if (isRemote && isHost) {
          pushState((seat) => buildSnapshotForSeat(seat, p1Card, p2Card, nextList, turn, 2));
        }
        return;
      }

      if (!isRemote && config.opponent === "friend") {
        setAwaitingPass(true);
      } else {
        const nextTurn: 1 | 2 = turn === 1 ? 2 : 1;
        setTurn(nextTurn);
        if (isRemote && isHost) {
          pushState((seat) => buildSnapshotForSeat(seat, p1Card, p2Card, nextList, nextTurn, null));
        }
      }
    },
    [
      isRemote,
      isHost,
      isSpectator,
      activeTurn,
      localSeat,
      activeWinner,
      called,
      sendIntent,
      winner,
      awaitingPass,
      turn,
      calledList,
      p1Card,
      p2Card,
      p1Lines.count,
      p2Lines.count,
      onMatchEnd,
      config.opponent,
      pushState,
      buildSnapshotForSeat,
    ],
  );

  const shuffleOwnCard = useCallback(
    (actingSeat: 1 | 2) => {
      if (isRemote && !isHost) {
        if (!isSpectator && localSeat === 2 && !activeWinner && (activeCalledList.length === 0 || (activeCalledList.length === 1 && activeTurn === 2))) {
          sfx.click();
          sendIntent({ type: "SHUFFLE_OWN" });
        }
        return;
      }
      if (winner) return;
      if (actingSeat === 1) {
        if (calledList.length > 0) return;
        const fresh = shuffledCard();
        setP1Card(fresh);
        sfx.click();
        if (isRemote && isHost) {
          pushState((seat) => buildSnapshotForSeat(seat, fresh, p2Card, calledList, turn, winner));
        }
      } else {
        if (calledList.length > 1 || (calledList.length === 1 && turn !== 2)) return;
        const fresh = shuffledCard();
        setP2Card(fresh);
        if (!isRemote) sfx.click();
        if (isRemote && isHost) {
          pushState((seat) => buildSnapshotForSeat(seat, p1Card, fresh, calledList, turn, winner));
        }
      }
    },
    [
      isRemote,
      isHost,
      isSpectator,
      localSeat,
      activeWinner,
      activeCalledList.length,
      activeTurn,
      sendIntent,
      winner,
      calledList,
      turn,
      p1Card,
      p2Card,
      pushState,
      buildSnapshotForSeat,
    ],
  );

  useEffect(() => {
    guestHandlerRef.current = (action, fromSeat) => {
      if (!isHost || winner) return;
      if (action.type === "CALL_NUMBER") {
        if (fromSeat === turn && fromSeat === 2) {
          executeCallNumber(action.num, fromSeat);
        }
      } else if (action.type === "SHUFFLE_OWN") {
        if (fromSeat === 2) {
          shuffleOwnCard(2);
        }
      }
    };
  }, [isHost, winner, turn, executeCallNumber, shuffleOwnCard]);

  useEffect(() => {
    if (!isAiTurn) return;
    const t = setTimeout(() => {
      const pick = pickAiNumber(p2Card, called, config.difficulty !== "casual");
      if (pick !== -1) {
        executeCallNumber(pick);
        getOpponentComment(config, "Bingo", `Called number ${pick}.`, "move").then(onCommentary);
      }
    }, humanThinkMs(config.difficulty, "quick"));
    return () => clearTimeout(t);
  }, [isAiTurn, p2Card, called, config, executeCallNumber, onCommentary]);

  const displayCard = isGuestView
    ? (remoteView?.myCard ?? ORDERED_BOARD)
    : activeTurn === 1 || config.opponent !== "friend" || isRemote
      ? p1Card
      : p2Card;

  const displayLines = useMemo(
    () => countCompletedLines(displayCard, called),
    [displayCard, called],
  );

  const oppFinalCard = isGuestView ? (remoteView?.oppCard ?? null) : isRemote && activeWinner ? p2Card : null;
  const oppFinalLines = useMemo(
    () => (oppFinalCard ? countCompletedLines(oppFinalCard, called) : null),
    [oppFinalCard, called],
  );

  if (!isRemote && config.opponent === "friend" && !curtainOpen && !winner) {
    return (
      <PrivacyCurtain
        nextPlayerLabel={`PLAYER ${turn}`}
        accentColor="#facc15"
        onReveal={() => setCurtainOpen(true)}
      />
    );
  }

  const lastCall = activeCalledList.length > 0 ? activeCalledList[activeCalledList.length - 1] : null;
  const canLocalAct = isRemote
    ? !isSpectator && !activeWinner && canActForSeat(activeTurn) && (!isGuestView || Boolean(remoteView))
    : !isAiTurn && !activeWinner && !awaitingPass;

  const canShuffle = isRemote
    ? !isSpectator &&
      !activeWinner &&
      ((localSeat === 1 && activeCalledList.length === 0) ||
        (localSeat === 2 && (activeCalledList.length === 0 || (activeCalledList.length === 1 && activeTurn === 2))))
    : !isAiTurn && !winner && ((turn === 1 && calledList.length === 0) || (config.opponent === "friend" && turn === 2 && calledList.length <= 1));

  return (
    <div className="flex flex-col items-center gap-4">
      <div className="flex flex-wrap items-center justify-center gap-4 sm:gap-6 text-xs tabular-nums">
        <span className="text-[#facc15] font-bold">
          {p1Name} LINES: {Math.min(5, p1LineCount)}/5
        </span>
        <span className="text-[#7a7a7a]">|</span>
        <span className="text-[#38bdf8] font-bold">
          {p2Name} LINES: {Math.min(5, p2LineCount)}/5
        </span>
        {lastCall !== null && (
          <span
            key={lastCall}
            className="animate-card-slam border border-[#38bdf8] bg-[#38bdf8]/10 px-2 py-0.5 text-[#38bdf8] font-bold"
          >
            LAST CALL: #{lastCall}
          </span>
        )}
      </div>

      {isRemote && isGuestView && !remoteView ? (
        <div className="border border-[#27272a] bg-[#0b0b0f] px-6 py-8 text-xs text-[#a3a3a3] tracking-wider">
          SYNCING BINGO CARDS FROM HOST...
        </div>
      ) : (
        <div className="flex flex-col lg:flex-row items-center lg:items-start gap-5">
          <div className="border-2 border-[#3f3818] bg-[#09090b] p-2.5 sm:p-4 max-w-full">
            {isRemote && (
              <div className="text-[10px] tracking-[0.16em] text-[#a3a3a3] mb-2 text-center">
                {isSpectator
                  ? activeWinner
                    ? `${p1Name} CARD (REVEALED)`
                    : "CALLED NUMBERS BOARD (CARDS HIDDEN)"
                  : "YOUR SECRET BINGO CARD"}
              </div>
            )}

            {/* B I N G O Header */}
            <div className="grid grid-cols-5 gap-1.5 mb-2">
              {LETTERS.map((ch, idx) => {
                const done = !(isSpectator && !activeWinner) && idx < displayLines.count;
                return (
                  <div
                    key={ch}
                    className="h-9 border flex items-center justify-center text-base font-bold transition-all"
                    style={{
                      borderColor: done ? "#facc15" : "#27272a",
                      backgroundColor: done ? "rgba(250,204,21,0.18)" : "#0b0b0f",
                      color: done ? "#facc15" : "#52525b",
                      textDecoration: done ? "line-through" : "none",
                    }}
                  >
                    {ch}
                  </div>
                );
              })}
            </div>

            {/* 5x5 Number Grid */}
            <div className="grid grid-cols-5 gap-1.5">
              {displayCard.map((num, idx) => {
                const struck = called.has(num);
                const inLine = !(isSpectator && !activeWinner) && displayLines.litCells.has(idx);
                const clickable = !struck && canLocalAct;
                return (
                  <button
                    key={`${idx}-${struck ? "x" : "o"}`}
                    type="button"
                    disabled={!clickable}
                    onClick={() => clickable && executeCallNumber(num, localSeat)}
                    className={`w-11 h-11 sm:w-14 sm:h-14 border text-xs sm:text-base font-bold flex items-center justify-center transition-colors tabular-nums ${
                      clickable ? "cursor-pointer hover:border-[#facc15] active:scale-95" : "cursor-default"
                    } ${struck && num === lastCall ? "animate-card-slam" : ""}`}
                    style={{
                      borderColor: inLine ? "#facc15" : struck ? "#38bdf8" : "#27272a",
                      backgroundColor: inLine
                        ? "rgba(250,204,21,0.2)"
                        : struck
                          ? "rgba(56,189,248,0.12)"
                          : "#0d0d12",
                      color: inLine ? "#fef08a" : struck ? "#38bdf8" : "#e4e4e7",
                    }}
                  >
                    {struck ? `✕${num}` : num}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center justify-between pt-3 mt-3 border-t border-[#1e1e26] text-[11px] text-[#a3a3a3] tabular-nums">
              <span>CALLED: {activeCalledList.length}/25</span>
              {canShuffle && (
                <button
                  type="button"
                  onClick={() => {
                    if (isRemote) {
                      shuffleOwnCard(localSeat === 2 ? 2 : 1);
                    } else {
                      sfx.click();
                      if (turn === 1 || config.opponent !== "friend") setP1Card(shuffledCard());
                      else setP2Card(shuffledCard());
                    }
                  }}
                  className="border border-[#3f3818] px-2 py-0.5 text-[#facc15] hover:bg-yellow-500/10 cursor-pointer"
                >
                  [ ↻ SHUFFLE CARD ]
                </button>
              )}
            </div>
          </div>

          {oppFinalCard && oppFinalLines && (
            <div className="border border-[#27272a] bg-[#09090b] p-2.5 sm:p-4 max-w-full">
              <div className="text-[10px] tracking-[0.16em] text-[#38bdf8] mb-2 text-center">
                {localSeat === 1 || isSpectator ? `${p2Name} CARD (REVEALED)` : `${p1Name} CARD (REVEALED)`}
              </div>
              <div className="grid grid-cols-5 gap-1">
                {oppFinalCard.map((num, idx) => {
                  const struck = called.has(num);
                  const inLine = oppFinalLines.litCells.has(idx);
                  return (
                    <div
                      key={`opp-${idx}`}
                      className="w-9 h-9 border text-[11px] font-bold flex items-center justify-center tabular-nums"
                      style={{
                        borderColor: inLine ? "#facc15" : struck ? "#38bdf8" : "#27272a",
                        backgroundColor: inLine ? "rgba(250,204,21,0.16)" : struck ? "rgba(56,189,248,0.1)" : "#0d0d12",
                        color: inLine ? "#fef08a" : struck ? "#38bdf8" : "#71717a",
                      }}
                    >
                      {struck ? `✕${num}` : num}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {!isRemote && awaitingPass && !winner && (
        <button
          type="button"
          onClick={() => {
            sfx.click();
            setAwaitingPass(false);
            setTurn(turn === 1 ? 2 : 1);
            setCurtainOpen(false);
          }}
          className="px-4 py-2 text-xs font-bold border border-[#facc15] bg-[#facc15]/15 text-[#facc15] cursor-pointer"
        >
          [ PASS TO PLAYER {turn === 1 ? 2 : 1} → ]
        </button>
      )}
    </div>
  );
}
