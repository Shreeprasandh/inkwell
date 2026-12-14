"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { GameComponentProps, SeatNumber } from "@/lib/ai/types";
import { getOpponentComment } from "@/lib/ai/ollamaClient";
import { humanThinkMs } from "@/lib/ai/timing";
import { emitAsciiFx } from "@/lib/ascii/fx";
import { useRemoteGameSync } from "@/lib/net/useRemoteGameSync";
import { sfx } from "@/lib/sound/sfx";

// 5x5 dots -> 4x4 boxes
const DOTS = 5;
const BOXES = 4;

type Owner = 0 | 1 | 2;

interface DotsBoxesSnapshot {
  hEdges: Owner[][];
  vEdges: Owner[][];
  boxes: Owner[][];
  turn: 1 | 2;
  winner: 1 | 2 | "DRAW" | null;
}

type DotsBoxesIntent = { type: "CLAIM_EDGE"; kind: "h" | "v"; r: number; c: number };

export function DotsBoxesGame({
  config,
  remote,
  onStatusChange,
  onCommentary,
  onMatchEnd,
  onScoreChange,
}: GameComponentProps) {
  // hEdges[r][c]: 5 rows x 4 cols; vEdges[r][c]: 4 rows x 5 cols
  const [hEdges, setHEdges] = useState<Owner[][]>(() =>
    Array.from({ length: DOTS }, () => Array<Owner>(BOXES).fill(0)),
  );
  const [vEdges, setVEdges] = useState<Owner[][]>(() =>
    Array.from({ length: BOXES }, () => Array<Owner>(DOTS).fill(0)),
  );
  const [boxes, setBoxes] = useState<Owner[][]>(() =>
    Array.from({ length: BOXES }, () => Array<Owner>(BOXES).fill(0)),
  );
  const [turn, setTurn] = useState<1 | 2>(1);
  const [winner, setWinner] = useState<1 | 2 | "DRAW" | null>(null);
  const remoteEndFiredRef = useRef(false);
  const guestHandlerRef = useRef<(act: DotsBoxesIntent, fromSeat: SeatNumber) => void>(() => {});

  const scores = useMemo(() => {
    let p1 = 0;
    let p2 = 0;
    for (const row of boxes) {
      for (const b of row) {
        if (b === 1) p1++;
        else if (b === 2) p2++;
      }
    }
    return { p1, p2 };
  }, [boxes]);

  const localSeat = remote?.localSeat ?? 1;
  const isAiTurn = !remote && config.opponent !== "friend" && turn === 2 && !winner;
  const canLocalAct =
    !isAiTurn &&
    !winner &&
    (!remote || (remote.status === "connected" && localSeat <= 2 && turn === localSeat));

  const { sendIntent, pushState } = useRemoteGameSync<DotsBoxesSnapshot, DotsBoxesIntent>({
    gameId: "dots-boxes",
    remote,
    getSnapshot: () => ({
      hEdges,
      vEdges,
      boxes,
      turn,
      winner,
    }),
    applySnapshot: (snap) => {
      setHEdges(snap.hEdges);
      setVEdges(snap.vEdges);
      setBoxes(snap.boxes);
      setTurn(snap.turn);
      setWinner(snap.winner);
      let p1 = 0;
      let p2 = 0;
      for (const row of snap.boxes) {
        for (const b of row) {
          if (b === 1) p1++;
          else if (b === 2) p2++;
        }
      }
      const myScore = localSeat === 2 ? p2 : p1;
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
    const p1Name = remote ? (localSeat === 1 ? "YOU (CYAN)" : `${remote.peerName} (CYAN)`) : "P1 CYAN";
    const p2Name = remote
      ? localSeat === 2
        ? "YOU (AMBER)"
        : `${remote.peerName} (AMBER)`
      : config.opponent === "friend"
        ? "P2 AMBER"
        : "LUNA";
    if (winner === 1) onStatusChange(`${p1Name} WINS (${scores.p1} - ${scores.p2})!`);
    else if (winner === 2) onStatusChange(`${p2Name} WINS (${scores.p2} - ${scores.p1})!`);
    else if (winner === "DRAW") onStatusChange(`DRAW (${scores.p1} - ${scores.p2})!`);
    else
      onStatusChange(
        turn === 1
          ? `${p1Name} TURN · TRACE AN EDGE`
          : config.opponent === "friend" || remote
            ? `${p2Name} TURN · TRACE AN EDGE`
            : "LUNA SCANNING CHAINS...",
      );
  }, [winner, scores, turn, config.opponent, remote, localSeat, onStatusChange]);

  const countBoxSides = useCallback(
    (h: Owner[][], v: Owner[][], r: number, c: number) =>
      (h[r][c] ? 1 : 0) + (h[r + 1][c] ? 1 : 0) + (v[r][c] ? 1 : 0) + (v[r][c + 1] ? 1 : 0),
    [],
  );

  const claimHostEdge = useCallback(
    (kind: "h" | "v", r: number, c: number) => {
      if (winner) return;
      if (kind === "h") {
        if (r < 0 || r >= DOTS || c < 0 || c >= BOXES || hEdges[r][c] !== 0) return;
      } else {
        if (r < 0 || r >= BOXES || c < 0 || c >= DOTS || vEdges[r][c] !== 0) return;
      }

      const nextH = hEdges.map((row) => [...row]);
      const nextV = vEdges.map((row) => [...row]);
      const nextB = boxes.map((row) => [...row]);
      if (kind === "h") nextH[r][c] = turn;
      else nextV[r][c] = turn;

      let gained = 0;
      for (let br = 0; br < BOXES; br++) {
        for (let bc = 0; bc < BOXES; bc++) {
          if (nextB[br][bc] === 0 && countBoxSides(nextH, nextV, br, bc) === 4) {
            nextB[br][bc] = turn;
            gained++;
          }
        }
      }

      setHEdges(nextH);
      setVEdges(nextV);
      setBoxes(nextB);

      if (gained > 0) {
        sfx.capture();
        emitAsciiFx("capture");
      } else {
        sfx.click();
      }

      const allDone = nextB.every((row) => row.every((b) => b !== 0));
      if (allDone) {
        let p1 = 0;
        let p2 = 0;
        for (const row of nextB) {
          for (const b of row) {
            if (b === 1) p1++;
            else p2++;
          }
        }
        const w: 1 | 2 | "DRAW" = p1 > p2 ? 1 : p2 > p1 ? 2 : "DRAW";
        setWinner(w);
        const myScore = remote ? (localSeat === 2 ? p2 : p1) : p1;
        onScoreChange?.(myScore);
        pushState({
          hEdges: nextH,
          vEdges: nextV,
          boxes: nextB,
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
          onMatchEnd?.({ kind: localWon ? "win" : "lose", score: localWon ? Math.max(p1, p2) : myScore });
        }
        return;
      }

      const nextTurn: 1 | 2 = gained === 0 ? (turn === 1 ? 2 : 1) : turn;
      if (gained === 0) {
        setTurn(nextTurn);
      } else if (turn === localSeat || config.opponent === "friend") {
        onCommentary(`Box captured! Bonus turn.`);
      }
      onScoreChange?.(localSeat === 2 ? scores.p2 + (turn === 2 ? gained : 0) : scores.p1 + (turn === 1 ? gained : 0));
      pushState({
        hEdges: nextH,
        vEdges: nextV,
        boxes: nextB,
        turn: nextTurn,
        winner: null,
      });
    },
    [
      winner,
      hEdges,
      vEdges,
      boxes,
      turn,
      countBoxSides,
      remote,
      localSeat,
      onScoreChange,
      pushState,
      onMatchEnd,
      config.opponent,
      onCommentary,
      scores.p1,
      scores.p2,
    ],
  );

  useEffect(() => {
    guestHandlerRef.current = (act, fromSeat) => {
      if (fromSeat !== 2 || turn !== 2 || winner) return;
      if (act.type === "CLAIM_EDGE") {
        claimHostEdge(act.kind, act.r, act.c);
      }
    };
  }, [turn, winner, claimHostEdge]);

  const handleEdgeClick = useCallback(
    (kind: "h" | "v", r: number, c: number) => {
      if (!canLocalAct) return;
      if (remote?.role === "guest") {
        sendIntent({ type: "CLAIM_EDGE", kind, r, c });
        return;
      }
      claimHostEdge(kind, r, c);
    },
    [canLocalAct, remote?.role, sendIntent, claimHostEdge],
  );

  useEffect(() => {
    if (!isAiTurn) return;
    const allEdges: Array<{ kind: "h" | "v"; r: number; c: number }> = [];
    for (let r = 0; r < DOTS; r++) {
      for (let c = 0; c < BOXES; c++) {
        if (hEdges[r][c] === 0) allEdges.push({ kind: "h", r, c });
      }
    }
    for (let r = 0; r < BOXES; r++) {
      for (let c = 0; c < DOTS; c++) {
        if (vEdges[r][c] === 0) allEdges.push({ kind: "v", r, c });
      }
    }
    if (allEdges.length === 0) return;

    const t = setTimeout(() => {
      let chosen = allEdges[Math.floor(Math.random() * allEdges.length)];
      if (config.difficulty !== "casual") {
        let bestScore = -Infinity;
        for (const e of allEdges) {
          const simH = hEdges.map((row) => [...row]);
          const simV = vEdges.map((row) => [...row]);
          if (e.kind === "h") simH[e.r][e.c] = 2;
          else simV[e.r][e.c] = 2;
          let completed = 0;
          let givesThree = 0;
          for (let br = 0; br < BOXES; br++) {
            for (let bc = 0; bc < BOXES; bc++) {
              if (boxes[br][bc] !== 0) continue;
              const s = countBoxSides(simH, simV, br, bc);
              if (s === 4) completed++;
              else if (s === 3) givesThree++;
            }
          }
          const score =
            completed * 50 -
            (config.difficulty === "ruthless" ? givesThree * 22 : givesThree * 8) +
            Math.random() * 2;
          if (score > bestScore) {
            bestScore = score;
            chosen = e;
          }
        }
      }
      claimHostEdge(chosen.kind, chosen.r, chosen.c);
      getOpponentComment(config, "Dots & Boxes", "Edge claimed.", "move").then(onCommentary);
    }, humanThinkMs(config.difficulty, "normal"));
    return () => clearTimeout(t);
  }, [isAiTurn, hEdges, vEdges, boxes, config, countBoxSides, claimHostEdge, onCommentary]);

  const p1Display = remote ? (localSeat === 1 ? "YOU" : remote.peerName) : "P1 CYAN";
  const p2Display = remote
    ? localSeat === 2
      ? "YOU"
      : remote.peerName
    : config.opponent === "friend"
      ? "P2 AMBER"
      : "LUNA AI";
  const p1Active = !winner && turn === 1;
  const p2Active = !winner && turn === 2;

  return (
    <div className="flex flex-col items-center gap-4">
      <div className="w-full max-w-[440px] grid grid-cols-2 gap-2.5 text-xs tabular-nums">
        <div
          className={`px-3 py-2 border transition-all flex items-center justify-between gap-2 ${
            p1Active
              ? "border-[#38bdf8] bg-[#38bdf8]/12 shadow-[0_0_16px_-4px_rgba(56,189,248,0.45)]"
              : "border-[#1c242e] bg-[#070a0e] opacity-75"
          }`}
        >
          <div className="min-w-0">
            <div className="text-[10px] tracking-[0.14em] text-[#38bdf8] font-bold truncate">
              {p1Display}
            </div>
            <div className="text-[10px] font-bold text-[#bae6fd] mt-0.5">
              {p1Active ? (remote && localSeat === 1 ? "▸ YOUR CHANCE" : "▸ ACTIVE TURN") : "STANDBY"}
            </div>
          </div>
          <span className="text-lg font-black text-[#38bdf8]">{scores.p1}</span>
        </div>

        <div
          className={`px-3 py-2 border transition-all flex items-center justify-between gap-2 ${
            p2Active
              ? "border-[#fb923c] bg-[#fb923c]/12 shadow-[0_0_16px_-4px_rgba(251,146,60,0.45)]"
              : "border-[#1c242e] bg-[#070a0e] opacity-75"
          }`}
        >
          <div className="min-w-0">
            <div className="text-[10px] tracking-[0.14em] text-[#fb923c] font-bold truncate">
              {p2Display}
            </div>
            <div className="text-[10px] font-bold text-[#fed7aa] mt-0.5">
              {p2Active
                ? isAiTurn
                  ? "▸ THINKING..."
                  : remote && localSeat === 2
                    ? "▸ YOUR CHANCE"
                    : "▸ ACTIVE TURN"
                : "STANDBY"}
            </div>
          </div>
          <span className="text-lg font-black text-[#fb923c]">{scores.p2}</span>
        </div>
      </div>

      {!winner && (
        <div
          className="px-3.5 py-1 border text-[11px] font-bold tracking-[0.12em] transition-colors"
          style={{
            borderColor: turn === 1 ? "#38bdf8" : "#fb923c",
            backgroundColor: turn === 1 ? "rgba(56,189,248,0.1)" : "rgba(251,146,60,0.1)",
            color: turn === 1 ? "#bae6fd" : "#fed7aa",
          }}
        >
          {isAiTurn
            ? "▸ LUNA IS THINKING · SCANNING CHAINS..."
            : remote
              ? turn === localSeat
                ? "▸ YOUR CHANCE — CLICK ANY · · EDGE TO CLAIM"
                : `▸ WAITING FOR ${remote.peerName} TO TRACE AN EDGE...`
              : `▸ ${turn === 1 ? p1Display : p2Display} CHANCE — TRACE ANY EDGE · ·`}
        </div>
      )}

      <div
        className="border bg-[#06090f] p-3 sm:p-5 select-none max-w-full transition-colors"
        style={{
          borderColor: winner ? "#1c2b3a" : turn === 1 ? "rgba(56,189,248,0.45)" : "rgba(251,146,60,0.45)",
        }}
      >
        <div className="flex flex-col">
          {Array.from({ length: DOTS }).map((_, r) => (
            <div key={r}>
              {/* Dot + Horizontal Edge Row */}
              <div className="flex items-center">
                {Array.from({ length: DOTS }).map((__, c) => (
                  <div key={c} className="flex items-center">
                    <span className="w-4 h-4 sm:w-5 sm:h-5 flex items-center justify-center text-xs sm:text-sm font-bold text-[#e5e5e5]">
                      ●
                    </span>
                    {c < BOXES && (
                      <button
                        type="button"
                        disabled={hEdges[r][c] !== 0 || !canLocalAct}
                        onClick={() => handleEdgeClick("h", r, c)}
                        aria-label={`Horizontal edge ${r}-${c}`}
                        className={`w-13 sm:w-20 h-6 flex items-center justify-center text-xs font-bold transition-colors whitespace-nowrap overflow-hidden ${
                          hEdges[r][c] === 0 && canLocalAct
                            ? turn === 1
                              ? "cursor-pointer text-[#707070] hover:text-[#38bdf8]"
                              : "cursor-pointer text-[#707070] hover:text-[#fb923c]"
                            : "cursor-default"
                        }`}
                        style={{
                          color:
                            hEdges[r][c] === 1
                              ? "#38bdf8"
                              : hEdges[r][c] === 2
                                ? "#fb923c"
                                : undefined,
                        }}
                      >
                        {hEdges[r][c] ? (
                          <>
                            <span className="sm:hidden">━━━</span>
                            <span className="hidden sm:inline">━━━━━</span>
                          </>
                        ) : (
                          <>
                            <span className="sm:hidden">···</span>
                            <span className="hidden sm:inline">· · ·</span>
                          </>
                        )}
                      </button>
                    )}
                  </div>
                ))}
              </div>

              {/* Vertical Edge + Box Interior Row */}
              {r < BOXES && (
                <div className="flex items-center">
                  {Array.from({ length: DOTS }).map((__, c) => (
                    <div key={c} className="flex items-center">
                      <button
                        type="button"
                        disabled={vEdges[r][c] !== 0 || !canLocalAct}
                        onClick={() => handleEdgeClick("v", r, c)}
                        aria-label={`Vertical edge ${r}-${c}`}
                        className={`w-6 h-13 sm:h-20 flex items-center justify-center leading-none transition-colors ${
                          vEdges[r][c] === 0 && canLocalAct
                            ? turn === 1
                              ? "cursor-pointer text-[#707070] hover:text-[#38bdf8]"
                              : "cursor-pointer text-[#707070] hover:text-[#fb923c]"
                            : "cursor-default"
                        }`}
                        style={{
                          color:
                            vEdges[r][c] === 1
                              ? "#38bdf8"
                              : vEdges[r][c] === 2
                                ? "#fb923c"
                                : undefined,
                        }}
                      >
                        {vEdges[r][c] ? (
                          <pre className="text-[11px] leading-[1.05] font-bold">{"┃\n┃\n┃"}</pre>
                        ) : (
                          <pre className="text-[10px] leading-[1.05] opacity-65">{"┆\n┆\n┆"}</pre>
                        )}
                      </button>
                      {c < BOXES && (
                        <div
                          className={`w-13 sm:w-20 h-13 sm:h-20 flex items-center justify-center text-xs sm:text-sm font-bold transition-colors ${
                            boxes[r][c] ? "animate-card-slam" : ""
                          }`}
                          style={{
                            backgroundColor:
                              boxes[r][c] === 1
                                ? "rgba(56,189,248,0.16)"
                                : boxes[r][c] === 2
                                  ? "rgba(251,146,60,0.16)"
                                  : "transparent",
                            color: boxes[r][c] === 1 ? "#38bdf8" : "#fb923c",
                          }}
                        >
                          {boxes[r][c] === 1 ? "P1" : boxes[r][c] === 2 ? (config.opponent === "friend" || remote ? "P2" : "AI") : ""}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
