"use client";

import { useCallback, useEffect, useState } from "react";
import type { MatchConfig } from "@/lib/ai/types";
import { getOpponentComment } from "@/lib/ai/ollamaClient";
import { humanThinkMs } from "@/lib/ai/timing";
import { emitAsciiFx } from "@/lib/ascii/fx";
import { sfx } from "@/lib/sound/sfx";

const N = 13;
type Stone = 0 | 1 | 2;
const DIRS = [
  [0, 1],
  [1, 0],
  [1, 1],
  [1, -1],
];

function findFive(b: Stone[][]): Array<[number, number]> | null {
  for (let r = 0; r < N; r++) {
    for (let c = 0; c < N; c++) {
      const p = b[r][c];
      if (!p) continue;
      for (const [dr, dc] of DIRS) {
        const line: Array<[number, number]> = [[r, c]];
        for (let k = 1; k < 5; k++) {
          const nr = r + dr * k;
          const nc = c + dc * k;
          if (nr < 0 || nr >= N || nc < 0 || nc >= N || b[nr][nc] !== p) break;
          line.push([nr, nc]);
        }
        if (line.length === 5) return line;
      }
    }
  }
  return null;
}

function linePotential(b: Stone[][], r: number, c: number, player: Stone): number {
  let total = 0;
  for (const [dr, dc] of DIRS) {
    let count = 1;
    let openEnds = 0;
    for (const sign of [-1, 1]) {
      let nr = r + dr * sign;
      let nc = c + dc * sign;
      while (nr >= 0 && nr < N && nc >= 0 && nc < N && b[nr][nc] === player) {
        count++;
        nr += dr * sign;
        nc += dc * sign;
      }
      if (nr >= 0 && nr < N && nc >= 0 && nc < N && b[nr][nc] === 0) openEnds++;
    }
    if (count >= 5) total += 100000;
    else if (count === 4 && openEnds === 2) total += 12000;
    else if (count === 4 && openEnds === 1) total += 2500;
    else if (count === 3 && openEnds === 2) total += 1200;
    else if (count === 3 && openEnds === 1) total += 200;
    else if (count === 2 && openEnds === 2) total += 90;
    else total += count * 8;
  }
  return total;
}

export function GomokuGame({
  config,
  onStatusChange,
  onCommentary,
}: {
  config: MatchConfig;
  onStatusChange: (s: string) => void;
  onCommentary: (t: string) => void;
}) {
  const [board, setBoard] = useState<Stone[][]>(() =>
    Array.from({ length: N }, () => Array<Stone>(N).fill(0)),
  );
  const [turn, setTurn] = useState<1 | 2>(1);
  const [lastMove, setLastMove] = useState<[number, number] | null>(null);
  const [winLine, setWinLine] = useState<Array<[number, number]> | null>(null);
  const [isDraw, setIsDraw] = useState(false);

  const isAiTurn = config.opponent !== "friend" && turn === 2 && !winLine && !isDraw;

  useEffect(() => {
    if (winLine) {
      const w = board[winLine[0][0]][winLine[0][1]];
      onStatusChange(
        w === 1 ? "P1 GOLD CONNECTS FIVE!" : config.opponent === "friend" ? "P2 IVORY WINS!" : "LUNA CONNECTS FIVE!",
      );
    } else if (isDraw) {
      onStatusChange("BOARD FULL — DRAW");
    } else {
      onStatusChange(
        turn === 1
          ? "P1 GOLD TURN — PLACE STONE"
          : config.opponent === "friend"
            ? "P2 IVORY TURN — PLACE STONE"
            : "LUNA READING INTERSECTIONS...",
      );
    }
  }, [winLine, isDraw, board, turn, config.opponent, onStatusChange]);

  const placeStone = useCallback(
    (r: number, c: number) => {
      if (winLine || isDraw || board[r][c] !== 0) return;
      const next = board.map((row) => [...row]);
      next[r][c] = turn;
      setBoard(next);
      setLastMove([r, c]);

      const win = findFive(next);
      if (win) {
        setWinLine(win);
        emitAsciiFx("win");
        if (turn === 1 || config.opponent === "friend") sfx.win();
        else sfx.lose();
        return;
      }
      if (next.every((row) => row.every((s) => s !== 0))) {
        setIsDraw(true);
        return;
      }
      sfx.drop();
      setTurn(turn === 1 ? 2 : 1);
    },
    [winLine, isDraw, board, turn, config.opponent],
  );

  useEffect(() => {
    if (!isAiTurn) return;
    const candidates: Array<[number, number]> = [];
    for (let r = 0; r < N; r++) {
      for (let c = 0; c < N; c++) {
        if (board[r][c] === 0) candidates.push([r, c]);
      }
    }
    if (candidates.length === 0) return;

    const t = setTimeout(() => {
      let chosen: [number, number] = [6, 6];
      if (candidates.length === N * N) {
        chosen = [6, 6];
      } else if (config.difficulty === "casual" && Math.random() < 0.45) {
        chosen = candidates[Math.floor(Math.random() * candidates.length)];
      } else {
        let best = -Infinity;
        for (const [r, c] of candidates) {
          const atk = linePotential(board, r, c, 2);
          const def = linePotential(board, r, c, 1) * (config.difficulty === "ruthless" ? 1.08 : 0.9);
          const center = (6 - Math.abs(6 - r)) + (6 - Math.abs(6 - c));
          const score = Math.max(atk, def) + (atk + def) * 0.25 + center * 0.5 + Math.random() * 2;
          if (score > best) {
            best = score;
            chosen = [r, c];
          }
        }
      }
      placeStone(chosen[0], chosen[1]);
      getOpponentComment(config, "Gomoku", `Stone at (${chosen[0] + 1}, ${chosen[1] + 1}).`, "move").then(onCommentary);
    }, humanThinkMs(config.difficulty, "deep"));

    return () => clearTimeout(t);
  }, [isAiTurn, board, config, placeStone, onCommentary]);

  const isWin = (r: number, c: number) => winLine?.some(([wr, wc]) => wr === r && wc === c) ?? false;

  return (
    <div className="flex flex-col items-center gap-4">
      <div className="flex items-center gap-6 text-xs">
        <span className="text-[#eab308] font-bold">● P1 GOLD</span>
        <span className="text-[#7c8296]">|</span>
        <span className="text-[#f8fafc] font-bold">
          ○ {config.opponent === "friend" ? "P2" : "LUNA"} IVORY
        </span>
      </div>

      <div className="border border-[#362f16] bg-[#0a0906]/90 p-2 sm:p-3 overflow-x-auto max-w-full">
        <div
          className="grid gap-0.5"
          style={{ gridTemplateColumns: "repeat(13, minmax(0, 1fr))" }}
        >
          {board.map((row, r) =>
            row.map((cell, c) => {
              const won = isWin(r, c);
              const isLast = lastMove && lastMove[0] === r && lastMove[1] === c;
              const clickable = !isAiTurn && !winLine && !isDraw && cell === 0;
              return (
                <button
                  key={`${r}-${c}`}
                  type="button"
                  disabled={!clickable}
                  onClick={() => clickable && placeStone(r, c)}
                  className={`w-6 h-6 sm:w-8 sm:h-8 border flex items-center justify-center text-sm sm:text-base font-bold transition-all ${
                    clickable ? "cursor-pointer hover:border-[#eab308] hover:scale-110" : "cursor-default"
                  } ${won ? "animate-pulse scale-110" : ""}`}
                  style={{
                    borderColor: won ? "#fde047" : isLast ? "#eab308" : "#1f1c12",
                    backgroundColor: won ? "rgba(250,204,21,0.18)" : "#0d0c08",
                    color: cell === 1 ? "#eab308" : cell === 2 ? "#f8fafc" : "#3a3524",
                  }}
                >
                  {cell === 1 ? "●" : cell === 2 ? "○" : "┼"}
                </button>
              );
            }),
          )}
        </div>
      </div>
    </div>
  );
}
