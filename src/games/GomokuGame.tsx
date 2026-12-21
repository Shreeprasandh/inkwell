"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { GameComponentProps } from "@/lib/ai/types";
import { getOpponentComment } from "@/lib/ai/ollamaClient";
import { humanThinkMs } from "@/lib/ai/timing";
import { emitAsciiFx } from "@/lib/ascii/fx";
import { getMatchRng } from "@/lib/games/rng";
import { useRemoteGameSync } from "@/lib/net/useRemoteGameSync";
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

interface GomokuSnapshot {
  board: Stone[][];
  turn: 1 | 2;
  lastMove: [number, number] | null;
  winLine: Array<[number, number]> | null;
  isDraw: boolean;
}

export function GomokuGame({
  config,
  remote,
  onStatusChange,
  onCommentary,
  onMatchEnd,
}: GameComponentProps) {
  const [board, setBoard] = useState<Stone[][]>(() =>
    Array.from({ length: N }, () => Array<Stone>(N).fill(0)),
  );
  const [turn, setTurn] = useState<1 | 2>(1);
  const [lastMove, setLastMove] = useState<[number, number] | null>(null);
  const [winLine, setWinLine] = useState<Array<[number, number]> | null>(null);
  const [isDraw, setIsDraw] = useState(false);
  const rngRef = useRef<(() => number) | null>(null);

  const isAiTurn = (config.opponent === "luna" || config.opponent === "ollama") && turn === 2 && !winLine && !isDraw;
  const localSeat = remote?.localSeat ?? 1;
  const isSpectator = Boolean(remote && localSeat > 2);
  const p1Name = remote?.seats?.[1]?.name || (remote?.role === "host" ? "YOU" : remote?.peerName || "P1");
  const p2Name = remote?.seats?.[2]?.name || (remote ? (localSeat === 2 ? "YOU" : remote.peerName) : config.opponent === "friend" ? "P2" : "LUNA");
  const canLocalAct =
    !isAiTurn &&
    !winLine &&
    !isDraw &&
    !isSpectator &&
    (!remote || (remote.status === "connected" && turn === localSeat));
  const remoteEndFiredRef = useRef(false);
  const pushRef = useRef<(s?: GomokuSnapshot) => void>(() => {});

  useEffect(() => {
    if (winLine) {
      const w = board[winLine[0][0]][winLine[0][1]];
      onStatusChange(
        remote
          ? isSpectator
            ? `${w === 1 ? p1Name : p2Name} CONNECTS FIVE!`
            : w === localSeat
              ? "YOU CONNECT FIVE — VICTORY!"
              : `${remote.peerName} CONNECTS FIVE!`
          : w === 1
            ? "P1 GOLD CONNECTS FIVE!"
            : config.opponent === "friend"
              ? "P2 IVORY WINS!"
              : "LUNA CONNECTS FIVE!",
      );
    } else if (isDraw) {
      onStatusChange("BOARD FULL — DRAW");
    } else {
      onStatusChange(
        remote
          ? isSpectator
            ? `SPECTATING · ${turn === 1 ? p1Name : p2Name} TURN`
            : turn === localSeat
              ? "YOUR TURN — PLACE STONE"
              : `WAITING FOR ${remote.peerName}...`
          : turn === 1
            ? "P1 GOLD TURN — PLACE STONE"
            : config.opponent === "friend"
              ? "P2 IVORY TURN — PLACE STONE"
              : "LUNA READING INTERSECTIONS...",
      );
    }
  }, [winLine, isDraw, board, turn, config.opponent, remote, localSeat, isSpectator, p1Name, p2Name, onStatusChange]);

  const placeHostStone = useCallback(
    (r: number, c: number): "win" | "draw" | "continue" | "noop" => {
      if (winLine || isDraw || board[r][c] !== 0) return "noop";
      const next = board.map((row) => [...row]);
      next[r][c] = turn;
      const move: [number, number] = [r, c];
      setBoard(next);
      setLastMove(move);

      const win = findFive(next);
      if (win) {
        setWinLine(win);
        pushRef.current({ board: next, turn, lastMove: move, winLine: win, isDraw: false });
        const localWon = remote ? turn === localSeat : turn === 1 || config.opponent === "friend";
        if (localWon) {
          emitAsciiFx("win");
          sfx.win();
        } else {
          sfx.lose();
        }
        onMatchEnd?.({ kind: localWon ? "win" : "lose" });
        return "win";
      }
      if (next.every((row) => row.every((s) => s !== 0))) {
        setIsDraw(true);
        pushRef.current({ board: next, turn, lastMove: move, winLine: null, isDraw: true });
        onMatchEnd?.({ kind: "draw" });
        return "draw";
      }
      const nextTurn: 1 | 2 = turn === 1 ? 2 : 1;
      sfx.drop();
      setTurn(nextTurn);
      pushRef.current({ board: next, turn: nextTurn, lastMove: move, winLine: null, isDraw: false });
      return "continue";
    },
    [winLine, isDraw, board, turn, config.opponent, remote, localSeat, onMatchEnd],
  );

  const { sendIntent, pushState } = useRemoteGameSync<GomokuSnapshot, { r: number; c: number }>({
    gameId: "gomoku",
    remote,
    getSnapshot: () => ({ board, turn, lastMove, winLine, isDraw }),
    applySnapshot: (snap) => {
      setBoard(snap.board);
      setTurn(snap.turn);
      setLastMove(snap.lastMove);
      setWinLine(snap.winLine);
      setIsDraw(snap.isDraw);
      sfx.drop();
      if (snap.winLine && !remoteEndFiredRef.current) {
        remoteEndFiredRef.current = true;
        if (!isSpectator) {
          const winner = snap.board[snap.winLine[0][0]][snap.winLine[0][1]];
          const won = winner === localSeat;
          if (won) {
            emitAsciiFx("win");
            sfx.win();
          } else {
            sfx.lose();
          }
          onMatchEnd?.({ kind: won ? "win" : "lose" });
        }
      } else if (snap.isDraw && !remoteEndFiredRef.current) {
        remoteEndFiredRef.current = true;
        if (!isSpectator) onMatchEnd?.({ kind: "draw" });
      }
    },
    onGuestIntent: (act, fromSeat) => {
      if (fromSeat === 2 && turn === 2) placeHostStone(act.r, act.c);
    },
  });

  useEffect(() => {
    pushRef.current = pushState;
  }, [pushState]);

  const placeStone = useCallback(
    (r: number, c: number): "win" | "draw" | "continue" | "noop" => {
      if (!canLocalAct || board[r][c] !== 0) return "noop";
      if (remote && remote.role === "guest") {
        sendIntent({ r, c });
        return "continue";
      }
      return placeHostStone(r, c);
    },
    [remote, canLocalAct, board, sendIntent, placeHostStone],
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
    if (!rngRef.current) rngRef.current = getMatchRng("gomoku");
    const rng = rngRef.current;

    const t = setTimeout(() => {
      let chosen: [number, number] = [6, 6];
      if (candidates.length === N * N) {
        chosen = [6, 6];
      } else if (config.difficulty === "casual" && rng() < 0.45) {
        chosen = candidates[Math.floor(rng() * candidates.length)];
      } else {
        let best = -Infinity;
        for (const [r, c] of candidates) {
          const atk = linePotential(board, r, c, 2);
          const def = linePotential(board, r, c, 1) * (config.difficulty === "ruthless" ? 1.08 : 0.9);
          const center = (6 - Math.abs(6 - r)) + (6 - Math.abs(6 - c));
          const score = Math.max(atk, def) + (atk + def) * 0.25 + center * 0.5 + rng() * 2;
          if (score > best) {
            best = score;
            chosen = [r, c];
          }
        }
      }
      const outcome = placeHostStone(chosen[0], chosen[1]);
      if (outcome === "win") {
        getOpponentComment(config, "Gomoku", "Connected five stones in a row!", "win").then(onCommentary);
      } else if (outcome === "draw") {
        getOpponentComment(config, "Gomoku", "Board filled — draw!", "draw").then(onCommentary);
      } else {
        getOpponentComment(config, "Gomoku", `Stone at (${chosen[0] + 1}, ${chosen[1] + 1}).`, "move").then(onCommentary);
      }
    }, humanThinkMs(config.difficulty, "deep"));

    return () => clearTimeout(t);
  }, [isAiTurn, board, config, placeHostStone, onCommentary]);

  const isWin = (r: number, c: number) => winLine?.some(([wr, wc]) => wr === r && wc === c) ?? false;

  return (
    <div className="flex flex-col items-center gap-4">
      <div className="flex items-center gap-6 text-xs">
        <span className="text-[#eab308] font-bold">● P1 GOLD</span>
        <span className="text-[#7a7a7a]">|</span>
        <span className="text-[#f5f5f5] font-bold">
          ○ {remote ? p2Name : config.opponent === "friend" ? "P2" : "LUNA"} IVORY
        </span>
      </div>

      <div className="border border-[#362f16] bg-[#0a0906]/90 p-1 sm:p-3 max-w-full">
        <div
          className="grid gap-px sm:gap-0.5"
          style={{ gridTemplateColumns: "repeat(13, minmax(0, 1fr))" }}
        >
          {board.map((row, r) =>
            row.map((cell, c) => {
              const won = isWin(r, c);
              const isLast = lastMove && lastMove[0] === r && lastMove[1] === c;
              const clickable = canLocalAct && cell === 0;
              return (
                <button
                  key={`${r}-${c}`}
                  type="button"
                  disabled={!clickable}
                  onClick={() => clickable && placeStone(r, c)}
                  className={`w-[min(25px,6.8vw)] h-[min(25px,6.8vw)] sm:w-9 sm:h-9 border flex items-center justify-center text-[11px] sm:text-base font-bold transition-all ${
                    clickable ? "cursor-pointer hover:border-[#eab308] hover:scale-110" : "cursor-default"
                  } ${won ? "scale-105 ring-1 ring-[#fde047]" : ""}`}
                  style={{
                    borderColor: won ? "#fde047" : isLast ? "#eab308" : "#1f1c12",
                    backgroundColor: won ? "rgba(250,204,21,0.18)" : "#0d0c08",
                    color: cell === 1 ? "#eab308" : cell === 2 ? "#f5f5f5" : "#3a3524",
                  }}
                >
                  {cell === 1 || cell === 2 ? (
                    <span
                      className={`w-4 h-4 sm:w-6 sm:h-6 md:w-7 md:h-7 rounded-full border border-[#0a0906] shadow-[0_1px_5px_rgba(0,0,0,0.9)] flex items-center justify-center ${
                        won ? "ring-1 ring-[#fef08a]" : ""
                      }`}
                      style={{ backgroundColor: cell === 1 ? "#eab308" : "#f5f5f5" }}
                    >
                      {isLast && <span className="w-1.5 h-1.5 sm:w-2 sm:h-2 rounded-full bg-[#0a0906]" />}
                    </span>
                  ) : (
                    "┼"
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
