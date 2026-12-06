"use client";

import { useCallback, useEffect, useState } from "react";
import type { MatchConfig } from "@/lib/ai/types";
import { getOpponentComment } from "@/lib/ai/ollamaClient";
import { humanThinkMs } from "@/lib/ai/timing";
import { emitAsciiFx } from "@/lib/ascii/fx";
import { sfx } from "@/lib/sound/sfx";

type Mark = 0 | 1 | 2;
const LINES = [
  [0, 1, 2], [3, 4, 5], [6, 7, 8],
  [0, 3, 6], [1, 4, 7], [2, 5, 8],
  [0, 4, 8], [2, 4, 6],
];

function checkMiniWin(cells: Mark[]): Mark | "DRAW" | 0 {
  for (const [a, b, c] of LINES) {
    if (cells[a] && cells[a] === cells[b] && cells[a] === cells[c]) return cells[a];
  }
  return cells.every((x) => x !== 0) ? "DRAW" : 0;
}

export function UltimateTTTGame({
  config,
  onStatusChange,
  onCommentary,
}: {
  config: MatchConfig;
  onStatusChange: (s: string) => void;
  onCommentary: (t: string) => void;
}) {
  const [boards, setBoards] = useState<Mark[][]>(() =>
    Array.from({ length: 9 }, () => Array<Mark>(9).fill(0)),
  );
  const [macro, setMacro] = useState<Array<Mark | "DRAW">>(() => Array(9).fill(0));
  const [activeBoard, setActiveBoard] = useState<number | null>(null);
  const [lastCell, setLastCell] = useState<[number, number] | null>(null);
  const [turn, setTurn] = useState<1 | 2>(1);
  const [winner, setWinner] = useState<Mark | "DRAW" | 0>(0);

  const isAiTurn = config.opponent !== "friend" && turn === 2 && !winner;

  useEffect(() => {
    if (winner === 1) onStatusChange("PLAYER 1 (X MINT) WINS THE META-GRID!");
    else if (winner === 2)
      onStatusChange(config.opponent === "friend" ? "PLAYER 2 (O ROSE) WINS!" : "LUNA WINS!");
    else if (winner === "DRAW") onStatusChange("META-GRID DRAW!");
    else
      onStatusChange(
        `${turn === 1 ? "P1 [X]" : config.opponent === "friend" ? "P2 [O]" : "LUNA [O]"} · ${
          activeBoard === null ? "ANY OPEN BOARD" : `LOCKED TO BOARD #${activeBoard + 1}`
        }`,
      );
  }, [winner, turn, activeBoard, config.opponent, onStatusChange]);

  const playCell = useCallback(
    (bIdx: number, cIdx: number) => {
      if (winner || macro[bIdx] !== 0 || boards[bIdx][cIdx] !== 0) return;
      if (activeBoard !== null && activeBoard !== bIdx) return;

      const nextBoards = boards.map((b, i) => (i === bIdx ? b.map((c, j) => (j === cIdx ? turn : c)) : b));
      const nextMacro = [...macro];
      const miniRes = checkMiniWin(nextBoards[bIdx]);
      if (miniRes !== 0) {
        nextMacro[bIdx] = miniRes;
        sfx.capture();
        emitAsciiFx("capture");
      } else {
        sfx.click();
      }

      const macroMarks: Mark[] = nextMacro.map((m) => (m === 1 || m === 2 ? m : 0));
      let metaWin: Mark | "DRAW" | 0 = checkMiniWin(macroMarks);
      if (metaWin === 0 && nextMacro.every((m) => m !== 0)) metaWin = "DRAW";

      setBoards(nextBoards);
      setMacro(nextMacro);
      setLastCell([bIdx, cIdx]);
      if (metaWin !== 0) {
        setWinner(metaWin);
        emitAsciiFx("win");
        if (metaWin === 1 || (config.opponent === "friend" && metaWin === 2)) sfx.win();
        else if (metaWin === 2) sfx.lose();
        return;
      }

      setActiveBoard(nextMacro[cIdx] === 0 ? cIdx : null);
      setTurn(turn === 1 ? 2 : 1);
    },
    [boards, macro, activeBoard, turn, winner, config.opponent],
  );

  useEffect(() => {
    if (!isAiTurn) return;
    const legal: Array<[number, number]> = [];
    const allowedBoards = activeBoard !== null ? [activeBoard] : [0, 1, 2, 3, 4, 5, 6, 7, 8];
    for (const b of allowedBoards) {
      if (macro[b] !== 0) continue;
      for (let c = 0; c < 9; c++) {
        if (boards[b][c] === 0) legal.push([b, c]);
      }
    }
    if (legal.length === 0) return;

    const timer = setTimeout(() => {
      let chosen = legal[Math.floor(Math.random() * legal.length)];
      if (config.difficulty !== "casual") {
        let bestScore = -Infinity;
        for (const [b, c] of legal) {
          let score = 0;
          const sim = [...boards[b]];
          sim[c] = 2;
          if (checkMiniWin(sim) === 2) score += 50;
          if (c === 4) score += 6;
          if (macro[c] !== 0) score -= 18;
          if (config.difficulty === "ruthless") {
            sim[c] = 1;
            if (checkMiniWin(sim) === 1) score += 28;
          }
          score += Math.random() * (config.difficulty === "ruthless" ? 1 : 5);
          if (score > bestScore) {
            bestScore = score;
            chosen = [b, c];
          }
        }
      }
      playCell(chosen[0], chosen[1]);
      getOpponentComment(config, "Ultimate Tic-Tac-Toe", `Sent you to board #${chosen[1] + 1}.`, "move").then(onCommentary);
    }, humanThinkMs(config.difficulty, "normal"));

    return () => clearTimeout(timer);
  }, [isAiTurn, boards, macro, activeBoard, config, playCell, onCommentary]);

  return (
    <div className="flex flex-col items-center gap-4">
      <div className="grid grid-cols-3 gap-1.5 sm:gap-2.5 p-1.5 sm:p-2 border border-[#232734] bg-[#060b0a]">
        {boards.map((mini, bIdx) => {
          const mState = macro[bIdx];
          const isTarget = !winner && mState === 0 && (activeBoard === null || activeBoard === bIdx);
          return (
            <div
              key={bIdx}
              className="relative p-1 sm:p-1.5 border transition-all"
              style={{
                borderColor: isTarget ? "#34d399" : "#1c2623",
                backgroundColor: isTarget ? "rgba(52,211,153,0.06)" : "#070d0b",
              }}
            >
              <span className="absolute top-0.5 left-1 text-[8px] text-[#4b635a] pointer-events-none select-none">
                #{bIdx + 1}
              </span>
              {mState !== 0 ? (
                <div
                  className="w-[88px] h-[88px] sm:w-[116px] sm:h-[116px] flex items-center justify-center text-4xl sm:text-5xl font-bold"
                  style={{
                    color: mState === 1 ? "#34d399" : mState === 2 ? "#f472b6" : "#64748b",
                  }}
                >
                  {mState === 1 ? "X" : mState === 2 ? "O" : "≡"}
                </div>
              ) : (
                <div className="grid grid-cols-3 gap-0.5 sm:gap-1 pt-2">
                  {mini.map((cell, cIdx) => {
                    const clickable = isTarget && cell === 0 && !isAiTurn;
                    const isLast = lastCell && lastCell[0] === bIdx && lastCell[1] === cIdx;
                    return (
                      <button
                        key={cIdx}
                        type="button"
                        disabled={!clickable}
                        onClick={() => clickable && playCell(bIdx, cIdx)}
                        className={`w-7 h-7 sm:w-9 sm:h-9 border text-xs sm:text-sm font-bold flex items-center justify-center transition-colors ${
                          clickable ? "cursor-pointer hover:bg-emerald-500/15" : "cursor-default"
                        }`}
                        style={{
                          borderColor: isLast ? "#fef08a" : "#1a2521",
                          backgroundColor: isLast ? "rgba(254,240,138,0.1)" : undefined,
                          color: cell === 1 ? "#34d399" : cell === 2 ? "#f472b6" : "#2b3833",
                        }}
                      >
                        {cell === 1 ? "X" : cell === 2 ? "O" : "·"}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
