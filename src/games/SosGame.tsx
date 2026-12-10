"use client";

import { useCallback, useEffect, useState } from "react";
import type { MatchConfig } from "@/lib/ai/types";
import { getOpponentComment } from "@/lib/ai/ollamaClient";
import { humanThinkMs } from "@/lib/ai/timing";
import { emitAsciiFx } from "@/lib/ascii/fx";
import { sfx } from "@/lib/sound/sfx";

const N = 6;
type Letter = "" | "S" | "O";

const DIRS = [
  [-1, -1], [-1, 0], [-1, 1],
  [0, -1],           [0, 1],
  [1, -1],  [1, 0],  [1, 1],
];

function countNewSos(board: Letter[][], r: number, c: number, ch: "S" | "O"): Array<[number, number]> {
  const hits: Array<[number, number]> = [];
  const inB = (rr: number, cc: number) => rr >= 0 && rr < N && cc >= 0 && cc < N;

  if (ch === "O") {
    for (const [dr, dc] of [[-1, -1], [-1, 0], [-1, 1], [0, -1]]) {
      const r1 = r - dr;
      const c1 = c - dc;
      const r2 = r + dr;
      const c2 = c + dc;
      if (inB(r1, c1) && inB(r2, c2) && board[r1][c1] === "S" && board[r2][c2] === "S") {
        hits.push([r1, c1], [r, c], [r2, c2]);
      }
    }
  } else {
    for (const [dr, dc] of DIRS) {
      const rm = r + dr;
      const cm = c + dc;
      const re = r + dr * 2;
      const ce = c + dc * 2;
      if (inB(rm, cm) && inB(re, ce) && board[rm][cm] === "O" && board[re][ce] === "S") {
        hits.push([r, c], [rm, cm], [re, ce]);
      }
    }
  }
  return hits;
}

export function SosGame({
  config,
  onStatusChange,
  onCommentary,
  onMatchEnd,
  onScoreChange,
}: {
  config: MatchConfig;
  onStatusChange: (s: string) => void;
  onCommentary: (t: string) => void;
  onMatchEnd?: (outcome: { kind: "win" | "lose" | "draw"; score?: number }) => void;
  onScoreChange?: (score: number) => void;
}) {
  const [board, setBoard] = useState<Letter[][]>(() =>
    Array.from({ length: N }, () => Array<Letter>(N).fill("")),
  );
  const [owners, setOwners] = useState<Array<Array<0 | 1 | 2>>>(() =>
    Array.from({ length: N }, () => Array<0 | 1 | 2>(N).fill(0)),
  );
  const [lit, setLit] = useState<Set<string>>(new Set());
  const [letter, setLetter] = useState<"S" | "O">("S");
  const [scores, setScores] = useState<{ p1: number; p2: number }>({ p1: 0, p2: 0 });
  const [turn, setTurn] = useState<1 | 2>(1);
  const [winner, setWinner] = useState<1 | 2 | "DRAW" | null>(null);

  const isAiTurn = config.opponent !== "friend" && turn === 2 && !winner;

  useEffect(() => {
    if (winner === 1) onStatusChange(`P1 VIOLET WINS (${scores.p1} - ${scores.p2})!`);
    else if (winner === 2)
      onStatusChange(
        `${config.opponent === "friend" ? "P2 MINT" : "LUNA"} WINS (${scores.p2} - ${scores.p1})!`,
      );
    else if (winner === "DRAW") onStatusChange(`DRAW (${scores.p1} - ${scores.p2})!`);
    else
      onStatusChange(
        turn === 1
          ? `P1 TURN [${letter}] — FORM S-O-S`
          : config.opponent === "friend"
            ? `P2 TURN [${letter}] — FORM S-O-S`
            : "LUNA SCANNING S-O-S LINES...",
      );
  }, [winner, scores, turn, letter, config.opponent, onStatusChange]);

  const place = useCallback(
    (r: number, c: number, ch: "S" | "O") => {
      if (winner || board[r][c] !== "") return;
      const next = board.map((row) => [...row]);
      next[r][c] = ch;
      const nextOwn = owners.map((row) => [...row]);
      nextOwn[r][c] = turn;

      const hits = countNewSos(next, r, c, ch);
      const pts = Math.floor(hits.length / 3);

      setBoard(next);
      setOwners(nextOwn);

      if (pts > 0) {
        sfx.capture();
        emitAsciiFx("capture");
        const nextLit = new Set(lit);
        hits.forEach(([hr, hc]) => nextLit.add(`${hr}-${hc}`));
        setLit(nextLit);
      } else {
        sfx.click();
      }

      const nextScores = {
        p1: scores.p1 + (turn === 1 ? pts : 0),
        p2: scores.p2 + (turn === 2 ? pts : 0),
      };
      setScores(nextScores);

      const full = next.every((row) => row.every((cell) => cell !== ""));
      if (full) {
        const w = nextScores.p1 > nextScores.p2 ? 1 : nextScores.p2 > nextScores.p1 ? 2 : "DRAW";
        setWinner(w);
        onScoreChange?.(nextScores.p1);
        if (w === 1 || (config.opponent === "friend" && w === 2)) {
          emitAsciiFx("win");
          sfx.win();
          onMatchEnd?.({ kind: "win", score: Math.max(nextScores.p1, nextScores.p2) });
        } else if (w === 2) {
          sfx.lose();
          onMatchEnd?.({ kind: "lose", score: nextScores.p1 });
        } else {
          onMatchEnd?.({ kind: "draw", score: nextScores.p1 });
        }
        return;
      }

      if (pts === 0) {
        setTurn(turn === 1 ? 2 : 1);
      } else if (turn === 1 || config.opponent === "friend") {
        onCommentary(`+${pts} SOS! Bonus turn.`);
      }
    },
    [winner, board, owners, turn, lit, scores, config.opponent, onCommentary, onMatchEnd, onScoreChange],
  );

  useEffect(() => {
    if (!isAiTurn) return;
    const empty: Array<[number, number]> = [];
    for (let r = 0; r < N; r++) {
      for (let c = 0; c < N; c++) {
        if (board[r][c] === "") empty.push([r, c]);
      }
    }
    if (empty.length === 0) return;

    const t = setTimeout(() => {
      let chosen: { r: number; c: number; ch: "S" | "O" } = {
        r: empty[0][0],
        c: empty[0][1],
        ch: Math.random() < 0.5 ? "S" : "O",
      };

      if (config.difficulty === "casual") {
        const [r, c] = empty[Math.floor(Math.random() * empty.length)];
        chosen = { r, c, ch: Math.random() < 0.5 ? "S" : "O" };
      } else {
        let best = -Infinity;
        for (const [r, c] of empty) {
          for (const ch of ["S", "O"] as const) {
            const sim = board.map((row) => [...row]);
            sim[r][c] = ch;
            const pts = countNewSos(sim, r, c, ch).length / 3;
            let risk = 0;
            if (config.difficulty === "ruthless" && pts === 0) {
              // Avoid giving opponent easy SOS next turn
              for (const [er, ec] of empty) {
                if (er === r && ec === c) continue;
                for (const och of ["S", "O"] as const) {
                  sim[er][ec] = och;
                  if (countNewSos(sim, er, ec, och).length > 0) risk += 1;
                  sim[er][ec] = "";
                }
              }
            }
            const score = pts * 40 - risk * 5 + Math.random() * 2;
            if (score > best) {
              best = score;
              chosen = { r, c, ch };
            }
          }
        }
      }
      place(chosen.r, chosen.c, chosen.ch);
      getOpponentComment(config, "SOS", `Placed ${chosen.ch}.`, "move").then(onCommentary);
    }, humanThinkMs(config.difficulty, "normal"));

    return () => clearTimeout(t);
  }, [isAiTurn, board, config, place, onCommentary]);

  return (
    <div className="flex flex-col items-center gap-5">
      <div className="flex items-center gap-6 text-xs">
        <span className="text-[#c084fc] font-bold">P1 VIOLET: {scores.p1}</span>
        <span className="text-[#7a7a7a]">|</span>
        <span className="text-[#34d399] font-bold">
          {config.opponent === "friend" ? "P2 MINT" : "LUNA"}: {scores.p2}
        </span>
      </div>

      {!winner && !isAiTurn && (
        <div className="flex flex-wrap items-center justify-center gap-2 text-xs">
          <span className="text-[#858585]">SELECT LETTER:</span>
          {(["S", "O"] as const).map((ch) => {
            const turnCol = turn === 1 ? "#c084fc" : "#34d399";
            return (
              <button
                key={ch}
                type="button"
                onClick={() => {
                  sfx.click();
                  setLetter(ch);
                }}
                className="px-4 py-1.5 font-bold border cursor-pointer transition-colors"
                style={{
                  borderColor: letter === ch ? turnCol : "#27272a",
                  backgroundColor: letter === ch ? `${turnCol}22` : "transparent",
                  color: letter === ch ? turnCol : "#a3a3a3",
                }}
              >
                [ {ch} ]
              </button>
            );
          })}
        </div>
      )}

      <div className="border border-[#2e1e42] bg-[#08070d] p-2 sm:p-3 max-w-full">
        <div className="grid grid-cols-6 gap-1">
          {board.map((row, r) =>
            row.map((cell, c) => {
              const isLit = lit.has(`${r}-${c}`);
              const canPlay = !isAiTurn && !winner && cell === "";
              return (
                <button
                  key={`${r}-${c}`}
                  type="button"
                  disabled={!canPlay}
                  onClick={() => canPlay && place(r, c, letter)}
                  className={`w-10 h-10 sm:w-12 sm:h-12 border text-base sm:text-lg font-bold flex items-center justify-center transition-colors ${
                    canPlay
                      ? turn === 1
                        ? "cursor-pointer hover:border-[#c084fc] active:scale-95"
                        : "cursor-pointer hover:border-[#34d399] active:scale-95"
                      : "cursor-default"
                  } ${cell ? "animate-card-slam" : ""}`}
                  style={{
                    borderColor: isLit ? "#facc15" : "#241b35",
                    backgroundColor: isLit ? "rgba(250,204,21,0.14)" : "#0b0912",
                    color: owners[r][c] === 1 ? "#c084fc" : owners[r][c] === 2 ? "#34d399" : "#2d2440",
                  }}
                >
                  {cell || "·"}
                </button>
              );
            }),
          )}
        </div>
      </div>
    </div>
  );
}
