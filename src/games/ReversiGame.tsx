"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { GameComponentProps } from "@/lib/ai/types";
import { getOpponentComment } from "@/lib/ai/ollamaClient";
import { humanThinkMs } from "@/lib/ai/timing";
import { emitAsciiFx } from "@/lib/ascii/fx";
import { getMatchRng } from "@/lib/games/rng";
import { useRemoteGameSync } from "@/lib/net/useRemoteGameSync";
import { sfx } from "@/lib/sound/sfx";

type Disc = 0 | 1 | 2;
const SIZE = 8;
const DIRS = [
  [-1, -1], [-1, 0], [-1, 1],
  [0, -1],           [0, 1],
  [1, -1],  [1, 0],  [1, 1],
];

const WEIGHTS = [
  [100, -20, 10, 5, 5, 10, -20, 100],
  [-20, -40, -2, -2, -2, -2, -40, -20],
  [10, -2, 5, 1, 1, 5, -2, 10],
  [5, -2, 1, 1, 1, 1, -2, 5],
  [5, -2, 1, 1, 1, 1, -2, 5],
  [10, -2, 5, 1, 1, 5, -2, 10],
  [-20, -40, -2, -2, -2, -2, -40, -20],
  [100, -20, 10, 5, 5, 10, -20, 100],
];

function initBoard(): Disc[][] {
  const b: Disc[][] = Array.from({ length: SIZE }, () => Array<Disc>(SIZE).fill(0));
  b[3][3] = 2;
  b[3][4] = 1;
  b[4][3] = 1;
  b[4][4] = 2;
  return b;
}

function getFlips(b: Disc[][], r: number, c: number, p: Disc): Array<[number, number]> {
  if (b[r][c] !== 0) return [];
  const opp: Disc = p === 1 ? 2 : 1;
  const allFlips: Array<[number, number]> = [];
  for (const [dr, dc] of DIRS) {
    const line: Array<[number, number]> = [];
    let nr = r + dr;
    let nc = c + dc;
    while (nr >= 0 && nr < SIZE && nc >= 0 && nc < SIZE && b[nr][nc] === opp) {
      line.push([nr, nc]);
      nr += dr;
      nc += dc;
    }
    if (line.length > 0 && nr >= 0 && nr < SIZE && nc >= 0 && nc < SIZE && b[nr][nc] === p) {
      allFlips.push(...line);
    }
  }
  return allFlips;
}

function getLegalMoves(b: Disc[][], p: Disc): Array<{ r: number; c: number; flips: Array<[number, number]> }> {
  const res: Array<{ r: number; c: number; flips: Array<[number, number]> }> = [];
  for (let r = 0; r < SIZE; r++) {
    for (let c = 0; c < SIZE; c++) {
      const flips = getFlips(b, r, c, p);
      if (flips.length > 0) res.push({ r, c, flips });
    }
  }
  return res;
}

function evalBoard(b: Disc[][]): number {
  let s = 0;
  for (let r = 0; r < SIZE; r++) {
    for (let c = 0; c < SIZE; c++) {
      if (b[r][c] === 2) s += WEIGHTS[r][c];
      else if (b[r][c] === 1) s -= WEIGHTS[r][c];
    }
  }
  return s;
}

interface ReversiSnapshot {
  board: Disc[][];
  turn: Disc;
  passedBy?: Disc;
  gameOver: boolean;
}

export function ReversiGame({
  config,
  remote,
  onStatusChange,
  onCommentary,
  onMatchEnd,
  onScoreChange,
}: GameComponentProps) {
  const [board, setBoard] = useState<Disc[][]>(() => initBoard());
  const [turn, setTurn] = useState<Disc>(1);
  const [flipping, setFlipping] = useState<Set<string>>(new Set());
  const [gameOver, setGameOver] = useState(false);
  const flipTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const rngRef = useRef<(() => number) | null>(null);

  useEffect(() => {
    return () => {
      if (flipTimerRef.current) clearTimeout(flipTimerRef.current);
    };
  }, []);

  const legalMoves = useMemo(() => getLegalMoves(board, turn), [board, turn]);
  const counts = useMemo(() => {
    let p1 = 0;
    let p2 = 0;
    for (const row of board) {
      for (const c of row) {
        if (c === 1) p1++;
        else if (c === 2) p2++;
      }
    }
    return { p1, p2 };
  }, [board]);

  const isAiTurn = (config.opponent === "luna" || config.opponent === "ollama") && turn === 2 && !gameOver;
  const rawSeat = remote?.localSeat ?? 1;
  const isSpectator = Boolean(remote && rawSeat > 2);
  const localSeat: Disc = rawSeat === 2 ? 2 : 1;
  const p1Name = remote?.seats?.[1]?.name || (remote?.role === "host" ? "YOU" : remote?.peerName || "P1");
  const p2Name = remote?.seats?.[2]?.name || (remote ? (rawSeat === 2 ? "YOU" : remote.peerName) : config.opponent === "friend" ? "IVORY (P2)" : "LUNA");
  const canLocalAct =
    !isAiTurn &&
    !gameOver &&
    !isSpectator &&
    (!remote || (remote.status === "connected" && turn === localSeat));
  const remoteEndFiredRef = useRef(false);
  const pushRef = useRef<(s?: ReversiSnapshot) => void>(() => {});

  useEffect(() => {
    if (gameOver) {
      const winner =
        counts.p1 > counts.p2
          ? remote
            ? `${remote.role === "host" ? "YOU" : p1Name} (JADE) WIN!`
            : "JADE (P1) WINS!"
          : counts.p2 > counts.p1
            ? remote
              ? `${rawSeat === 2 ? "YOU" : p2Name} (IVORY) WIN!`
              : config.opponent === "friend"
                ? "IVORY (P2) WINS!"
                : "LUNA WINS!"
            : "DRAW!";
      onStatusChange(`${winner} (${counts.p1} - ${counts.p2})`);
    } else {
      onStatusChange(
        remote
          ? isSpectator
            ? `SPECTATING · ${turn === 1 ? p1Name : p2Name} (${legalMoves.length} MOVES)`
            : turn === localSeat
              ? `YOUR TURN · ${legalMoves.length} LEGAL MOVES`
              : `WAITING FOR ${remote.peerName}...`
          : turn === 1
            ? `P1 JADE TURN · ${legalMoves.length} LEGAL MOVES`
            : config.opponent === "friend"
              ? `P2 IVORY TURN · ${legalMoves.length} LEGAL MOVES`
              : "LUNA CALCULATING FLIPS...",
      );
    }
  }, [gameOver, counts, turn, legalMoves.length, config.opponent, remote, rawSeat, isSpectator, p1Name, p2Name, localSeat, onStatusChange]);

  const applyHostMove = useCallback(
    (
      r: number,
      c: number,
      flips: Array<[number, number]>,
      player: Disc,
    ): { passed: boolean; ended: boolean; p1: number; p2: number } => {
      const next = board.map((row) => [...row]);
      next[r][c] = player;
      for (const [fr, fc] of flips) next[fr][fc] = player;

      let p1 = 0;
      let p2 = 0;
      for (const row of next) {
        for (const cell of row) {
          if (cell === 1) p1++;
          else if (cell === 2) p2++;
        }
      }
      onScoreChange?.(remote ? (localSeat === 1 ? p1 : p2) : p1);

      sfx.capture();
      emitAsciiFx(flips.length >= 3 ? "explosion" : "capture");
      if (flipTimerRef.current) clearTimeout(flipTimerRef.current);
      setFlipping(new Set(flips.map(([fr, fc]) => `${fr}-${fc}`)));
      flipTimerRef.current = setTimeout(() => setFlipping(new Set()), 320);

      setBoard(next);
      const other: Disc = player === 1 ? 2 : 1;
      const otherMoves = getLegalMoves(next, other);
      const sameMoves = getLegalMoves(next, player);

      if (otherMoves.length > 0) {
        setTurn(other);
        pushRef.current({ board: next, turn: other, gameOver: false });
        return { passed: false, ended: false, p1, p2 };
      } else if (sameMoves.length > 0) {
        onCommentary(`${other === 1 ? "P1" : remote ? remote.peerName : "P2"} has no legal moves — turn passes!`);
        pushRef.current({ board: next, turn: player, passedBy: other, gameOver: false });
        return { passed: true, ended: false, p1, p2 };
      } else {
        setGameOver(true);
        pushRef.current({ board: next, turn: player, gameOver: true });
        const localWon = remote
          ? (localSeat === 1 ? p1 > p2 : p2 > p1)
          : p1 > p2 || (config.opponent === "friend" && p2 > p1);
        if (localWon) {
          emitAsciiFx("win");
          sfx.win();
        } else if (p1 !== p2) {
          sfx.lose();
        }
        onMatchEnd?.({
          kind: p1 === p2 ? "draw" : localWon ? "win" : "lose",
          score: localSeat === 1 ? p1 : p2,
        });
        return { passed: false, ended: true, p1, p2 };
      }
    },
    [board, config.opponent, remote, localSeat, onCommentary, onMatchEnd, onScoreChange],
  );

  const { sendIntent, pushState } = useRemoteGameSync<ReversiSnapshot, { r: number; c: number }>({
    gameId: "reversi",
    remote,
    getSnapshot: () => ({ board, turn, gameOver }),
    applySnapshot: (snap) => {
      setBoard(snap.board);
      setTurn(snap.turn);
      setGameOver(snap.gameOver);
      if (snap.passedBy) {
        onCommentary(
          isSpectator
            ? `${snap.passedBy === 1 ? p1Name : p2Name} has no legal moves — turn passes!`
            : `${snap.passedBy === localSeat ? "You have" : "Opponent has"} no legal moves — turn passes!`,
        );
      }
      sfx.capture();
      let p1 = 0;
      let p2 = 0;
      for (const row of snap.board) {
        for (const cell of row) {
          if (cell === 1) p1++;
          else if (cell === 2) p2++;
        }
      }
      onScoreChange?.(isSpectator ? p1 : localSeat === 1 ? p1 : p2);
      if (snap.gameOver && !remoteEndFiredRef.current) {
        remoteEndFiredRef.current = true;
        if (!isSpectator) {
          const won = localSeat === 1 ? p1 > p2 : p2 > p1;
          if (p1 === p2) {
            onMatchEnd?.({ kind: "draw", score: p1 });
          } else {
            if (won) {
              emitAsciiFx("win");
              sfx.win();
            } else {
              sfx.lose();
            }
            onMatchEnd?.({ kind: won ? "win" : "lose", score: localSeat === 1 ? p1 : p2 });
          }
        }
      }
    },
    onGuestIntent: (act, fromSeat) => {
      if (fromSeat !== 2 || turn !== 2 || gameOver) return;
      const flips = getFlips(board, act.r, act.c, 2);
      if (flips.length > 0) applyHostMove(act.r, act.c, flips, 2);
    },
  });

  useEffect(() => {
    pushRef.current = pushState;
  }, [pushState]);

  const applyMove = useCallback(
    (r: number, c: number, flips: Array<[number, number]>, player: Disc) => {
      if (!canLocalAct) return { passed: false, ended: false, p1: counts.p1, p2: counts.p2 };
      if (remote && remote.role === "guest") {
        sendIntent({ r, c });
        return { passed: false, ended: false, p1: counts.p1, p2: counts.p2 };
      }
      return applyHostMove(r, c, flips, player);
    },
    [remote, canLocalAct, counts.p1, counts.p2, sendIntent, applyHostMove],
  );

  useEffect(() => {
    if (!isAiTurn) return;
    const moves = getLegalMoves(board, 2);
    if (moves.length === 0) return;
    if (!rngRef.current) rngRef.current = getMatchRng("reversi");
    const rng = rngRef.current;

    const timer = setTimeout(() => {
      let chosen = moves[0];
      if (config.difficulty === "casual") {
        chosen = moves[Math.floor(rng() * moves.length)];
      } else if (config.difficulty === "tactical") {
        let best = -Infinity;
        for (const m of moves) {
          const score = WEIGHTS[m.r][m.c] + m.flips.length + rng() * 2;
          if (score > best) {
            best = score;
            chosen = m;
          }
        }
      } else {
        let best = -Infinity;
        for (const m of moves) {
          const sim = board.map((row) => [...row]);
          sim[m.r][m.c] = 2;
          for (const [fr, fc] of m.flips) sim[fr][fc] = 2;
          const oppMoves = getLegalMoves(sim, 1);
          let worstReply = evalBoard(sim);
          if (oppMoves.length > 0) {
            worstReply = Infinity;
            for (const om of oppMoves) {
              const sim2 = sim.map((row) => [...row]);
              sim2[om.r][om.c] = 1;
              for (const [fr, fc] of om.flips) sim2[fr][fc] = 1;
              worstReply = Math.min(worstReply, evalBoard(sim2) - oppMoves.length * 2);
            }
          } else {
            worstReply += 45;
          }
          if (worstReply > best) {
            best = worstReply;
            chosen = m;
          }
        }
      }
      const res = applyHostMove(chosen.r, chosen.c, chosen.flips, 2);
      if (res.ended) {
        getOpponentComment(
          config,
          "Reversi",
          `Final disc count: ${res.p2} vs ${res.p1}.`,
          res.p2 > res.p1 ? "win" : res.p1 > res.p2 ? "lose" : "draw",
        ).then(onCommentary);
      } else if (!res.passed) {
        getOpponentComment(
          config,
          "Reversi",
          `Flipped ${chosen.flips.length} discs.`,
          chosen.flips.length >= 4 ? "big_play" : chosen.flips.length >= 2 ? "capture" : "move",
        ).then(onCommentary);
      }
    }, humanThinkMs(config.difficulty, "normal"));
    return () => clearTimeout(timer);
  }, [isAiTurn, board, config, applyHostMove, onCommentary]);

  return (
    <div className="flex flex-col items-center gap-4">
      <div className="flex items-center gap-6 text-xs">
        <span className="text-[#4ade80] font-bold">[●] JADE: {counts.p1}</span>
        <span className="text-[#7a7a7a]">|</span>
        <span className="text-[#f5f5f5] font-bold">[○] IVORY: {counts.p2}</span>
      </div>

      <div className="border border-[#1c3826] bg-[#050b07]/90 p-1.5 sm:p-3">
        <div className="text-[10px] text-[#4ade80]/80 pb-1.5 border-b border-[#142b1d] mb-2 text-center">
          ╔══ REVERSI BOARD · 8×8 ══╗
        </div>
        <div className="grid grid-cols-8 gap-0.5 sm:gap-1">
          {board.map((row, r) =>
            row.map((cell, c) => {
              const legal = canLocalAct && legalMoves.find((m) => m.r === r && m.c === c);
              const isFlip = flipping.has(`${r}-${c}`);
              return (
                <button
                  key={`${r}-${c}`}
                  type="button"
                  disabled={!legal}
                  onClick={() => legal && applyMove(r, c, legal.flips, turn)}
                  className={`w-9 h-9 sm:w-13 sm:h-13 md:w-[60px] md:h-[60px] border flex items-center justify-center text-sm sm:text-xl md:text-2xl transition-all ${
                    legal ? "cursor-pointer hover:bg-emerald-500/20 hover:scale-105 active:scale-95" : "cursor-default"
                  } ${isFlip ? "scale-110" : ""}`}
                  style={{
                    borderColor: legal ? "rgba(74,222,128,0.5)" : "#16241b",
                    backgroundColor: isFlip ? "rgba(74,222,128,0.24)" : "#07100a",
                    color:
                      cell === 1
                        ? "#4ade80"
                        : cell === 2
                          ? "#f5f5f5"
                          : legal
                            ? "rgba(74,222,128,0.75)"
                            : "#1c2e22",
                  }}
                >
                  {isFlip ? (
                    <span className="text-lg sm:text-2xl md:text-3xl font-bold">◐</span>
                  ) : cell === 1 ? (
                    <span
                      className="w-6 h-6 sm:w-9 sm:h-9 md:w-10 md:h-10 rounded-full border-2 border-[#050b07] bg-[#4ade80] shadow-[0_2px_6px_rgba(0,0,0,0.85)] flex items-center justify-center"
                      title="Jade Disc"
                    >
                      <span className="w-2 h-2 sm:w-2.5 sm:h-2.5 rounded-full bg-[#050b07]/45" />
                    </span>
                  ) : cell === 2 ? (
                    <span
                      className="w-6 h-6 sm:w-9 sm:h-9 md:w-10 md:h-10 rounded-full border-2 border-[#050b07] bg-[#f5f5f5] shadow-[0_2px_6px_rgba(0,0,0,0.85)] flex items-center justify-center"
                      title="Ivory Disc"
                    >
                      <span className="w-2.5 h-2.5 sm:w-3 sm:h-3 rounded-full border border-[#050b07]/45" />
                    </span>
                  ) : legal ? (
                    <span className="text-xs sm:text-base font-bold">+</span>
                  ) : (
                    "·"
                  )}
                </button>
              );
            }),
          )}
        </div>
      </div>
    </div>
  );
}
