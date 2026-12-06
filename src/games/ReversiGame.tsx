"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { GameComponentProps } from "@/lib/ai/types";
import { getOpponentComment } from "@/lib/ai/ollamaClient";
import { humanThinkMs } from "@/lib/ai/timing";
import { emitAsciiFx } from "@/lib/ascii/fx";
import { getMatchRng } from "@/lib/games/rng";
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

export function ReversiGame({
  config,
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

  const isAiTurn = config.opponent !== "friend" && turn === 2 && !gameOver;

  useEffect(() => {
    if (gameOver) {
      const winner =
        counts.p1 > counts.p2
          ? "JADE (P1) WINS!"
          : counts.p2 > counts.p1
            ? config.opponent === "friend"
              ? "IVORY (P2) WINS!"
              : "LUNA WINS!"
            : "DRAW!";
      onStatusChange(`${winner} (${counts.p1} - ${counts.p2})`);
    } else {
      onStatusChange(
        turn === 1
          ? `P1 JADE TURN · ${legalMoves.length} LEGAL MOVES`
          : config.opponent === "friend"
            ? `P2 IVORY TURN · ${legalMoves.length} LEGAL MOVES`
            : "LUNA CALCULATING FLIPS...",
      );
    }
  }, [gameOver, counts, turn, legalMoves.length, config.opponent, onStatusChange]);

  const applyMove = useCallback(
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
      onScoreChange?.(p1);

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
        return { passed: false, ended: false, p1, p2 };
      } else if (sameMoves.length > 0) {
        onCommentary(`${other === 1 ? "P1" : "P2"} has no legal moves — turn passes!`);
        return { passed: true, ended: false, p1, p2 };
      } else {
        setGameOver(true);
        const humanWon = p1 > p2 || (config.opponent === "friend" && p2 > p1);
        if (humanWon) {
          emitAsciiFx("win");
          sfx.win();
        } else if (p2 > p1) {
          sfx.lose();
        }
        onMatchEnd?.({
          kind: p1 > p2 ? "win" : p2 > p1 ? (config.opponent === "friend" ? "win" : "lose") : "draw",
          score: p1,
        });
        return { passed: false, ended: true, p1, p2 };
      }
    },
    [board, config.opponent, onCommentary, onMatchEnd, onScoreChange],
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
      const res = applyMove(chosen.r, chosen.c, chosen.flips, 2);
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
  }, [isAiTurn, board, config, applyMove, onCommentary]);

  return (
    <div className="flex flex-col items-center gap-4">
      <div className="flex items-center gap-6 text-xs">
        <span className="text-[#4ade80] font-bold">[●] JADE: {counts.p1}</span>
        <span className="text-[#7c8296]">|</span>
        <span className="text-[#f8fafc] font-bold">[○] IVORY: {counts.p2}</span>
      </div>

      <div className="border border-[#1c3826] bg-[#050b07]/90 p-1.5 sm:p-3">
        <div className="text-[10px] text-[#4ade80]/80 pb-1.5 border-b border-[#142b1d] mb-2 text-center">
          ╔══ REVERSI BOARD · 8×8 ══╗
        </div>
        <div className="grid grid-cols-8 gap-0.5 sm:gap-1">
          {board.map((row, r) =>
            row.map((cell, c) => {
              const legal = !isAiTurn && !gameOver && legalMoves.find((m) => m.r === r && m.c === c);
              const isFlip = flipping.has(`${r}-${c}`);
              return (
                <button
                  key={`${r}-${c}`}
                  type="button"
                  disabled={!legal}
                  onClick={() => legal && applyMove(r, c, legal.flips, turn)}
                  className={`w-8 h-8 sm:w-12 sm:h-12 md:w-14 md:h-14 border flex items-center justify-center text-sm sm:text-xl md:text-2xl transition-all ${
                    legal ? "cursor-pointer hover:bg-emerald-500/20 hover:scale-105 active:scale-95" : "cursor-default"
                  } ${isFlip ? "scale-110" : ""}`}
                  style={{
                    borderColor: legal ? "rgba(74,222,128,0.5)" : "#16241b",
                    backgroundColor: isFlip ? "rgba(74,222,128,0.24)" : "#07100a",
                    color:
                      cell === 1
                        ? "#4ade80"
                        : cell === 2
                          ? "#f8fafc"
                          : legal
                            ? "rgba(74,222,128,0.75)"
                            : "#1c2e22",
                  }}
                >
                  {isFlip ? (
                    "◐"
                  ) : cell === 1 ? (
                    <span className="text-xs sm:text-base md:text-lg font-bold">(●)</span>
                  ) : cell === 2 ? (
                    <span className="text-xs sm:text-base md:text-lg font-bold">(○)</span>
                  ) : legal ? (
                    <span className="text-[10px] sm:text-xs font-bold">+</span>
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
