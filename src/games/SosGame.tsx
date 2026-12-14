"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { GameComponentProps, SeatNumber } from "@/lib/ai/types";
import { getOpponentComment } from "@/lib/ai/ollamaClient";
import { humanThinkMs } from "@/lib/ai/timing";
import { emitAsciiFx } from "@/lib/ascii/fx";
import { useRemoteGameSync } from "@/lib/net/useRemoteGameSync";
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

interface SosSnapshot {
  board: Letter[][];
  owners: Array<Array<0 | 1 | 2>>;
  lit: string[];
  scores: { p1: number; p2: number };
  turn: 1 | 2;
  winner: 1 | 2 | "DRAW" | null;
}

type SosIntent = { type: "PLACE"; r: number; c: number; ch: "S" | "O" };

export function SosGame({
  config,
  remote,
  onStatusChange,
  onCommentary,
  onMatchEnd,
  onScoreChange,
}: GameComponentProps) {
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
  const remoteEndFiredRef = useRef(false);
  const guestHandlerRef = useRef<(act: SosIntent, fromSeat: SeatNumber) => void>(() => {});

  const localSeat = remote?.localSeat ?? 1;
  const isAiTurn = !remote && config.opponent !== "friend" && turn === 2 && !winner;
  const canLocalAct =
    !isAiTurn &&
    !winner &&
    (!remote || (remote.status === "connected" && localSeat <= 2 && turn === localSeat));

  const { sendIntent, pushState } = useRemoteGameSync<SosSnapshot, SosIntent>({
    gameId: "sos",
    remote,
    getSnapshot: () => ({
      board,
      owners,
      lit: Array.from(lit),
      scores,
      turn,
      winner,
    }),
    applySnapshot: (snap) => {
      setBoard(snap.board);
      setOwners(snap.owners);
      setLit(new Set(snap.lit));
      setScores(snap.scores);
      setTurn(snap.turn);
      setWinner(snap.winner);
      const myScore = localSeat === 2 ? snap.scores.p2 : snap.scores.p1;
      onScoreChange?.(myScore);
      sfx.click();
      if (snap.winner && !remoteEndFiredRef.current) {
        remoteEndFiredRef.current = true;
        if (snap.winner === "DRAW") {
          onMatchEnd?.({ kind: "draw", score: myScore });
        } else {
          const won = snap.winner === localSeat;
          if (won) {
            emitAsciiFx("win");
            sfx.win();
          } else {
            sfx.lose();
          }
          onMatchEnd?.({ kind: won ? "win" : "lose", score: myScore });
        }
      }
    },
    onGuestIntent: (act, fromSeat) => guestHandlerRef.current(act, fromSeat),
  });

  useEffect(() => {
    const p1Label = remote ? (localSeat === 1 ? "YOU (VIOLET)" : `${remote.peerName} (VIOLET)`) : "P1 VIOLET";
    const p2Label = remote
      ? localSeat === 2
        ? "YOU (MINT)"
        : `${remote.peerName} (MINT)`
      : config.opponent === "friend"
        ? "P2 MINT"
        : "LUNA";
    if (winner === 1) onStatusChange(`${p1Label} WINS (${scores.p1} - ${scores.p2})!`);
    else if (winner === 2) onStatusChange(`${p2Label} WINS (${scores.p2} - ${scores.p1})!`);
    else if (winner === "DRAW") onStatusChange(`DRAW (${scores.p1} - ${scores.p2})!`);
    else
      onStatusChange(
        turn === 1
          ? `${p1Label} [${letter}] — FORM S-O-S`
          : config.opponent === "friend" || remote
            ? `${p2Label} [${letter}] — FORM S-O-S`
            : "LUNA SCANNING S-O-S LINES...",
      );
  }, [winner, scores, turn, letter, config.opponent, remote, localSeat, onStatusChange]);

  const placeHost = useCallback(
    (r: number, c: number, ch: "S" | "O") => {
      if (winner || r < 0 || r >= N || c < 0 || c >= N || board[r][c] !== "") return;
      if (ch !== "S" && ch !== "O") return;
      const next = board.map((row) => [...row]);
      next[r][c] = ch;
      const nextOwn = owners.map((row) => [...row]);
      nextOwn[r][c] = turn;

      const hits = countNewSos(next, r, c, ch);
      const pts = Math.floor(hits.length / 3);
      const nextLit = new Set(lit);
      if (pts > 0) {
        sfx.capture();
        emitAsciiFx("capture");
        hits.forEach(([hr, hc]) => nextLit.add(`${hr}-${hc}`));
      } else {
        sfx.click();
      }

      const nextScores = {
        p1: scores.p1 + (turn === 1 ? pts : 0),
        p2: scores.p2 + (turn === 2 ? pts : 0),
      };

      setBoard(next);
      setOwners(nextOwn);
      setLit(nextLit);
      setScores(nextScores);

      const myScore = localSeat === 2 ? nextScores.p2 : nextScores.p1;
      onScoreChange?.(myScore);

      const full = next.every((row) => row.every((cell) => cell !== ""));
      if (full) {
        const w: 1 | 2 | "DRAW" =
          nextScores.p1 > nextScores.p2 ? 1 : nextScores.p2 > nextScores.p1 ? 2 : "DRAW";
        setWinner(w);
        pushState({
          board: next,
          owners: nextOwn,
          lit: Array.from(nextLit),
          scores: nextScores,
          turn,
          winner: w,
        });
        if (w === "DRAW") {
          onMatchEnd?.({ kind: "draw", score: myScore });
        } else {
          const localWon = remote ? w === localSeat : w === 1 || config.opponent === "friend";
          if (localWon) {
            emitAsciiFx("win");
            sfx.win();
          } else {
            sfx.lose();
          }
          onMatchEnd?.({ kind: localWon ? "win" : "lose", score: localWon ? Math.max(nextScores.p1, nextScores.p2) : myScore });
        }
        return;
      }

      const nextTurn: 1 | 2 = pts === 0 ? (turn === 1 ? 2 : 1) : turn;
      if (pts === 0) {
        setTurn(nextTurn);
      } else if (turn === localSeat || config.opponent === "friend") {
        onCommentary(`+${pts} SOS! Bonus turn.`);
      }
      pushState({
        board: next,
        owners: nextOwn,
        lit: Array.from(nextLit),
        scores: nextScores,
        turn: nextTurn,
        winner: null,
      });
    },
    [
      winner,
      board,
      owners,
      turn,
      lit,
      scores,
      localSeat,
      onScoreChange,
      pushState,
      remote,
      config.opponent,
      onMatchEnd,
      onCommentary,
    ],
  );

  useEffect(() => {
    guestHandlerRef.current = (act, fromSeat) => {
      if (fromSeat !== 2 || turn !== 2 || winner) return;
      if (act.type === "PLACE") {
        placeHost(act.r, act.c, act.ch);
      }
    };
  }, [turn, winner, placeHost]);

  const handleCellClick = useCallback(
    (r: number, c: number) => {
      if (!canLocalAct) return;
      if (remote?.role === "guest") {
        sendIntent({ type: "PLACE", r, c, ch: letter });
        return;
      }
      placeHost(r, c, letter);
    },
    [canLocalAct, remote?.role, sendIntent, letter, placeHost],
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
      placeHost(chosen.r, chosen.c, chosen.ch);
      getOpponentComment(config, "SOS", `Placed ${chosen.ch}.`, "move").then(onCommentary);
    }, humanThinkMs(config.difficulty, "normal"));

    return () => clearTimeout(t);
  }, [isAiTurn, board, config, placeHost, onCommentary]);

  const p1Display = remote ? (localSeat === 1 ? "YOU" : remote.peerName) : "P1 VIOLET";
  const p2Display = remote
    ? localSeat === 2
      ? "YOU"
      : remote.peerName
    : config.opponent === "friend"
      ? "P2 MINT"
      : "LUNA AI";
  const p1Active = !winner && turn === 1;
  const p2Active = !winner && turn === 2;

  return (
    <div className="flex flex-col items-center gap-4">
      <div className="w-full max-w-[420px] grid grid-cols-2 gap-2.5 text-xs tabular-nums">
        <div
          className={`px-3 py-2 border transition-all flex items-center justify-between gap-2 ${
            p1Active
              ? "border-[#c084fc] bg-[#c084fc]/12 shadow-[0_0_16px_-4px_rgba(192,132,252,0.45)]"
              : "border-[#241b35] bg-[#08070d] opacity-75"
          }`}
        >
          <div className="min-w-0">
            <div className="text-[10px] tracking-[0.14em] text-[#c084fc] font-bold truncate">{p1Display}</div>
            <div className="text-[10px] font-bold text-[#e9d5ff] mt-0.5">
              {p1Active ? (remote && localSeat === 1 ? "▸ YOUR CHANCE" : "▸ ACTIVE TURN") : "STANDBY"}
            </div>
          </div>
          <span className="text-lg font-black text-[#c084fc]">{scores.p1}</span>
        </div>

        <div
          className={`px-3 py-2 border transition-all flex items-center justify-between gap-2 ${
            p2Active
              ? "border-[#34d399] bg-[#34d399]/12 shadow-[0_0_16px_-4px_rgba(52,211,153,0.45)]"
              : "border-[#241b35] bg-[#08070d] opacity-75"
          }`}
        >
          <div className="min-w-0">
            <div className="text-[10px] tracking-[0.14em] text-[#34d399] font-bold truncate">{p2Display}</div>
            <div className="text-[10px] font-bold text-[#a7f3d0] mt-0.5">
              {p2Active
                ? isAiTurn
                  ? "▸ THINKING..."
                  : remote && localSeat === 2
                    ? "▸ YOUR CHANCE"
                    : "▸ ACTIVE TURN"
                : "STANDBY"}
            </div>
          </div>
          <span className="text-lg font-black text-[#34d399]">{scores.p2}</span>
        </div>
      </div>

      {!winner && (
        <div
          className="px-3.5 py-1 border text-[11px] font-bold tracking-[0.12em] transition-colors"
          style={{
            borderColor: turn === 1 ? "#c084fc" : "#34d399",
            backgroundColor: turn === 1 ? "rgba(192,132,252,0.1)" : "rgba(52,211,153,0.1)",
            color: turn === 1 ? "#e9d5ff" : "#a7f3d0",
          }}
        >
          {isAiTurn
            ? "▸ LUNA IS THINKING · SCANNING SOS LINES..."
            : remote
              ? turn === localSeat
                ? "▸ YOUR CHANCE — PICK S OR O & PLACE"
                : `▸ WAITING FOR ${remote.peerName}...`
              : `▸ ${turn === 1 ? p1Display : p2Display} CHANCE — PICK S OR O & PLACE`}
        </div>
      )}

      {canLocalAct && (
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
              const canPlay = canLocalAct && cell === "";
              return (
                <button
                  key={`${r}-${c}`}
                  type="button"
                  disabled={!canPlay}
                  onClick={() => canPlay && handleCellClick(r, c)}
                  className={`w-11 h-11 sm:w-14 sm:h-14 border text-base sm:text-xl font-bold flex items-center justify-center transition-colors ${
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
