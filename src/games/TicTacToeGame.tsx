"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { GameComponentProps } from "@/lib/ai/types";
import { getOpponentComment } from "@/lib/ai/ollamaClient";
import { humanThinkMs } from "@/lib/ai/timing";
import { emitAsciiFx } from "@/lib/ascii/fx";
import { getMatchRng } from "@/lib/games/rng";
import { useRemoteGameSync } from "@/lib/net/useRemoteGameSync";
import { sfx } from "@/lib/sound/sfx";

type Cell = 0 | 1 | 2;
type Variant = "classic" | "infinity";

const WIN_LINES: ReadonlyArray<[number, number, number]> = [
  [0, 1, 2],
  [3, 4, 5],
  [6, 7, 8],
  [0, 3, 6],
  [1, 4, 7],
  [2, 5, 8],
  [0, 4, 8],
  [2, 4, 6],
];

const LINE_COORDS: ReadonlyArray<{ x1: number; y1: number; x2: number; y2: number }> = [
  { x1: 12, y1: 16.6, x2: 88, y2: 16.6 },
  { x1: 12, y1: 50, x2: 88, y2: 50 },
  { x1: 12, y1: 83.3, x2: 88, y2: 83.3 },
  { x1: 16.6, y1: 12, x2: 16.6, y2: 88 },
  { x1: 50, y1: 12, x2: 50, y2: 88 },
  { x1: 83.3, y1: 12, x2: 83.3, y2: 88 },
  { x1: 14, y1: 14, x2: 86, y2: 86 },
  { x1: 86, y1: 14, x2: 14, y2: 86 },
];

function findWinner(board: readonly Cell[]): { winner: 1 | 2; lineIdx: number } | null {
  for (let i = 0; i < WIN_LINES.length; i++) {
    const [a, b, c] = WIN_LINES[i];
    if (board[a] !== 0 && board[a] === board[b] && board[a] === board[c]) {
      return { winner: board[a] as 1 | 2, lineIdx: i };
    }
  }
  return null;
}

function buildBoard(p1Q: number[], p2Q: number[]): Cell[] {
  const b: Cell[] = Array(9).fill(0);
  for (const idx of p1Q) b[idx] = 1;
  for (const idx of p2Q) b[idx] = 2;
  return b;
}

function minimaxClassic(b: Cell[], depth: number, maximizing: boolean, ai: 1 | 2): number {
  const win = findWinner(b);
  if (win) return win.winner === ai ? 100 - depth : depth - 100;
  if (b.every((c) => c !== 0)) return 0;

  const opp: 1 | 2 = ai === 1 ? 2 : 1;
  let best = maximizing ? -Infinity : Infinity;
  for (let i = 0; i < 9; i++) {
    if (b[i] !== 0) continue;
    b[i] = maximizing ? ai : opp;
    const val = minimaxClassic(b, depth + 1, !maximizing, ai);
    b[i] = 0;
    best = maximizing ? Math.max(best, val) : Math.min(best, val);
  }
  return best;
}

function minimaxInfinity(p1Q: number[], p2Q: number[], depth: number, maximizing: boolean): number {
  const b = buildBoard(p1Q, p2Q);
  const win = findWinner(b);
  if (win) return win.winner === 2 ? 100 - depth : depth - 100;
  if (depth >= 6) return 0;

  let best = maximizing ? -Infinity : Infinity;
  for (let i = 0; i < 9; i++) {
    if (b[i] !== 0) continue;
    if (maximizing) {
      const nextP2 = [...p2Q, i];
      if (nextP2.length > 3) nextP2.shift();
      const val = minimaxInfinity(p1Q, nextP2, depth + 1, false);
      best = Math.max(best, val);
    } else {
      const nextP1 = [...p1Q, i];
      if (nextP1.length > 3) nextP1.shift();
      const val = minimaxInfinity(nextP1, p2Q, depth + 1, true);
      best = Math.min(best, val);
    }
  }
  return best;
}

interface TttSnapshot {
  variant: Variant;
  p1Q: number[];
  p2Q: number[];
  turn: 1 | 2;
  result: { winner: 1 | 2 | "DRAW"; lineIdx: number | null } | null;
  tally: { p1: number; draws: number; p2: number };
}

type TttIntent =
  | { type: "PLAY"; idx: number }
  | { type: "NEXT_ROUND" }
  | { type: "TOGGLE_VARIANT" };

export function TicTacToeGame({
  config,
  remote,
  onStatusChange,
  onCommentary,
  onMatchEnd,
  onScoreChange,
}: GameComponentProps) {
  const [variant, setVariant] = useState<Variant>("classic");
  const [p1Q, setP1Q] = useState<number[]>([]);
  const [p2Q, setP2Q] = useState<number[]>([]);
  const [turn, setTurn] = useState<1 | 2>(1);
  const [result, setResult] = useState<{ winner: 1 | 2 | "DRAW"; lineIdx: number | null } | null>(null);
  const [tally, setTally] = useState({ p1: 0, draws: 0, p2: 0 });
  const rngRef = useRef<(() => number) | null>(null);

  const board = useMemo(() => buildBoard(p1Q, p2Q), [p1Q, p2Q]);
  const fadingIdx = useMemo(() => {
    if (variant !== "infinity" || result) return null;
    const q = turn === 1 ? p1Q : p2Q;
    return q.length >= 3 ? q[0] : null;
  }, [variant, result, turn, p1Q, p2Q]);

  const isAiTurn = (config.opponent === "luna" || config.opponent === "ollama") && turn === 2 && !result;
  const started = p1Q.length > 0 || p2Q.length > 0;
  const localSeat = remote?.localSeat ?? 1;
  const isSpectator = Boolean(remote && localSeat > 2);
  const p1Name = remote?.seats?.[1]?.name || (remote?.role === "host" ? "YOU" : remote?.peerName || "P1");
  const p2Name = remote?.seats?.[2]?.name || (remote ? (localSeat === 2 ? "YOU" : remote.peerName) : config.opponent === "friend" ? "PLAYER 2" : "LUNA");
  const canLocalInput =
    !isAiTurn &&
    !result &&
    !isSpectator &&
    (!remote || (remote.status === "connected" && turn === localSeat));
  const remoteEndFiredRef = useRef(false);
  const pushRef = useRef<(snap?: TttSnapshot) => void>(() => {});

  useEffect(() => {
    if (result) {
      if (result.winner === 1) {
        onStatusChange(remote ? `${remote.role === "host" ? "YOU" : p1Name} (X) WIN X & O!` : "PLAYER 1 (X) WINS X & O!");
      } else if (result.winner === 2) {
        onStatusChange(
          remote
            ? `${localSeat === 2 ? "YOU" : p2Name} (O) WIN X & O!`
            : config.opponent === "friend"
              ? "PLAYER 2 (O) WINS X & O!"
              : "LUNA (O) WINS X & O!",
        );
      } else {
        onStatusChange("CLASSIC DRAW — NOBODY BLINKED");
      }
    } else {
      const modeTag = variant === "infinity" ? "BOLT 3-MARK" : "3×3 CLASSIC";
      onStatusChange(
        `${modeTag} · ${
          remote
            ? isSpectator
              ? `SPECTATING · ${turn === 1 ? p1Name : p2Name} [${turn === 1 ? "X" : "O"}]`
              : turn === localSeat
                ? `YOUR TURN [${localSeat === 1 ? "X" : "O"}]`
                : `WAITING FOR ${remote.peerName} [${turn === 1 ? "X" : "O"}]...`
            : turn === 1
              ? "P1 [X] TURN (KEYS 1-9)"
              : config.opponent === "friend"
                ? "P2 [O] TURN (KEYS 1-9)"
                : "LUNA [O] CALCULATING..."
        }`,
      );
    }
  }, [result, variant, turn, config.opponent, remote, localSeat, isSpectator, p1Name, p2Name, onStatusChange]);

  const playCellHost = useCallback(
    (idx: number): 1 | 2 | "DRAW" | null => {
      if (result || board[idx] !== 0) return null;
      const nextP1 = [...p1Q];
      const nextP2 = [...p2Q];
      if (turn === 1) {
        nextP1.push(idx);
        if (variant === "infinity" && nextP1.length > 3) nextP1.shift();
      } else {
        nextP2.push(idx);
        if (variant === "infinity" && nextP2.length > 3) nextP2.shift();
      }
      const nextBoard = buildBoard(nextP1, nextP2);
      setP1Q(nextP1);
      setP2Q(nextP2);

      const win = findWinner(nextBoard);
      if (win) {
        const resObj = { winner: win.winner, lineIdx: win.lineIdx };
        setResult(resObj);
        const nextTally = {
          ...tally,
          p1: win.winner === 1 ? tally.p1 + 1 : tally.p1,
          p2: win.winner === 2 ? tally.p2 + 1 : tally.p2,
        };
        setTally(nextTally);
        onScoreChange?.(remote ? (localSeat === 1 ? nextTally.p1 : nextTally.p2) : nextTally.p1);
        pushRef.current({ variant, p1Q: nextP1, p2Q: nextP2, turn, result: resObj, tally: nextTally });

        const localWon = remote ? win.winner === localSeat : win.winner === 1 || config.opponent === "friend";
        if (localWon) {
          emitAsciiFx("win");
          sfx.win();
        } else {
          sfx.lose();
        }
        onMatchEnd?.({
          kind: localWon ? "win" : "lose",
          score: localWon ? 100 : 0,
        });
        return win.winner;
      }

      if (variant === "classic" && nextBoard.every((c) => c !== 0)) {
        const resObj = { winner: "DRAW" as const, lineIdx: null };
        setResult(resObj);
        sfx.drop();
        const nextTally = { ...tally, draws: tally.draws + 1 };
        setTally(nextTally);
        pushRef.current({ variant, p1Q: nextP1, p2Q: nextP2, turn, result: resObj, tally: nextTally });
        onMatchEnd?.({ kind: "draw", score: 50 });
        return "DRAW";
      }

      const nextTurn: 1 | 2 = turn === 1 ? 2 : 1;
      sfx.click();
      setTurn(nextTurn);
      pushRef.current({ variant, p1Q: nextP1, p2Q: nextP2, turn: nextTurn, result: null, tally });
      return null;
    },
    [result, board, p1Q, p2Q, turn, variant, tally, config.opponent, remote, localSeat, onMatchEnd, onScoreChange],
  );

  const { sendIntent, pushState } = useRemoteGameSync<TttSnapshot, TttIntent>({
    gameId: "tictactoe",
    remote,
    getSnapshot: () => ({ variant, p1Q, p2Q, turn, result, tally }),
    applySnapshot: (snap) => {
      setVariant(snap.variant);
      setP1Q(snap.p1Q);
      setP2Q(snap.p2Q);
      setTurn(snap.turn);
      setResult(snap.result);
      setTally(snap.tally);
      if (!snap.result) {
        remoteEndFiredRef.current = false;
        sfx.click();
      } else if (!remoteEndFiredRef.current) {
        remoteEndFiredRef.current = true;
        if (!isSpectator) {
          if (snap.result.winner === "DRAW") {
            sfx.drop();
            onMatchEnd?.({ kind: "draw", score: 50 });
          } else {
            const won = snap.result.winner === localSeat;
            if (won) {
              emitAsciiFx("win");
              sfx.win();
            } else {
              sfx.lose();
            }
            onMatchEnd?.({ kind: won ? "win" : "lose", score: won ? 100 : 0 });
          }
        }
      }
    },
    onGuestIntent: (act, fromSeat) => {
      if (fromSeat !== 2) return;
      if (act.type === "PLAY" && turn === 2) {
        playCellHost(act.idx);
      } else if (act.type === "NEXT_ROUND" && result !== null) {
        setP1Q([]);
        setP2Q([]);
        setTurn(1);
        setResult(null);
        pushRef.current({ variant, p1Q: [], p2Q: [], turn: 1, result: null, tally });
      }
    },
  });

  useEffect(() => {
    pushRef.current = pushState;
  }, [pushState]);

  const playCell = useCallback(
    (idx: number): 1 | 2 | "DRAW" | null => {
      if (!canLocalInput || board[idx] !== 0) return null;
      if (remote && remote.role === "guest") {
        sendIntent({ type: "PLAY", idx });
        return null;
      }
      return playCellHost(idx);
    },
    [canLocalInput, board, remote, sendIntent, playCellHost],
  );

  useEffect(() => {
    if (!isAiTurn) return;
    if (!rngRef.current) rngRef.current = getMatchRng("tictactoe");
    const rng = rngRef.current;

    const legal: number[] = [];
    for (let i = 0; i < 9; i++) if (board[i] === 0) legal.push(i);
    if (legal.length === 0) return;

    const timer = setTimeout(() => {
      let chosen = legal[Math.floor(rng() * legal.length)];
      if (config.difficulty === "casual" && rng() < 0.55) {
        chosen = legal[Math.floor(rng() * legal.length)];
      } else {
        let bestScore = -Infinity;
        let candidates: number[] = [];
        for (const i of legal) {
          let score = 0;
          if (variant === "classic") {
            const sim = [...board];
            sim[i] = 2;
            score = minimaxClassic(sim, 0, false, 2);
            if (config.difficulty === "tactical" && i === 4) score += 1;
          } else {
            const nextP2 = [...p2Q, i];
            if (nextP2.length > 3) nextP2.shift();
            score = minimaxInfinity(p1Q, nextP2, 0, false);
          }
          if (score > bestScore) {
            bestScore = score;
            candidates = [i];
          } else if (score === bestScore) {
            candidates.push(i);
          }
        }
        chosen = candidates[Math.floor(rng() * candidates.length)];
      }

      const outcome = playCellHost(chosen);
      if (outcome === 2) {
        getOpponentComment(config, "X & O", "Three in a row!", "win").then(onCommentary);
      } else if (outcome === "DRAW") {
        getOpponentComment(config, "X & O", "All 9 squares claimed — clean draw.", "draw").then(onCommentary);
      } else {
        getOpponentComment(config, "X & O", `Marked square ${chosen + 1}.`, "move").then(onCommentary);
      }
    }, humanThinkMs(config.difficulty, "quick"));

    return () => clearTimeout(timer);
  }, [isAiTurn, board, p1Q, p2Q, variant, config, playCellHost, onCommentary]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector('[role="dialog"]')) return;
      if (!canLocalInput) return;
      const n = Number(e.key);
      if (n >= 1 && n <= 9) playCell(n - 1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [canLocalInput, playCell]);

  const nextSeriesRound = () => {
    if (isSpectator) return;
    sfx.click();
    if (remote && remote.role === "guest") {
      sendIntent({ type: "NEXT_ROUND" });
      return;
    }
    setP1Q([]);
    setP2Q([]);
    setTurn(1);
    setResult(null);
    pushRef.current({ variant, p1Q: [], p2Q: [], turn: 1, result: null, tally });
  };

  return (
    <div className="flex flex-col items-center gap-4">
      <div className="flex flex-wrap items-center justify-center gap-2 sm:gap-3 text-xs">
        <button
          type="button"
          disabled={(started && !result) || remote?.role === "guest"}
          onClick={() => {
            sfx.click();
            const nextVar: Variant = variant === "classic" ? "infinity" : "classic";
            setVariant(nextVar);
            setP1Q([]);
            setP2Q([]);
            setTurn(1);
            setResult(null);
            pushRef.current({ variant: nextVar, p1Q: [], p2Q: [], turn: 1, result: null, tally });
          }}
          className="px-2.5 py-1 border border-[#2e2e2e] bg-[#0c0c0c] text-[#ededed] hover:border-[#22d3ee] disabled:opacity-50 cursor-pointer"
        >
          MODE: {variant === "classic" ? "3×3 CLASSIC" : "BOLT 3-MARK (NO DRAWS)"}
        </button>

        <div className="flex items-center gap-3 px-2.5 py-1 border border-[#202020] bg-[#070707] text-[11px] tabular-nums">
          <span className="text-[#22d3ee] font-bold">X: {tally.p1}</span>
          <span className="text-[#7a7a7a]">D: {tally.draws}</span>
          <span className="text-[#fb7185] font-bold">O: {tally.p2}</span>
        </div>
      </div>

      <div className="relative p-2.5 sm:p-3 border-2 border-[#242424] bg-[#080808]">
        <div className="grid grid-cols-3 gap-2">
          {board.map((cell, idx) => {
            const isWinCell =
              result?.lineIdx !== null &&
              result?.lineIdx !== undefined &&
              WIN_LINES[result.lineIdx].includes(idx);
            const isFading = fadingIdx === idx;
            const clickable = canLocalInput && cell === 0;

            return (
              <button
                key={idx}
                type="button"
                aria-label={`Square ${idx + 1}${cell === 1 ? " X" : cell === 2 ? " O" : ""}`}
                disabled={!clickable}
                onClick={() => clickable && playCell(idx)}
                className={`relative w-20 h-20 sm:w-28 sm:h-28 border flex items-center justify-center transition-all ${
                  clickable
                    ? "cursor-pointer hover:border-[#22d3ee] hover:bg-[#22d3ee]/10 active:scale-95"
                    : "cursor-default"
                } ${isWinCell ? "ring-1 ring-[#facc15] bg-[#facc15]/10" : ""}`}
                style={{
                  borderColor: isWinCell
                    ? "#facc15"
                    : isFading
                      ? "#fb923c"
                      : cell === 1
                        ? "rgba(34,211,238,0.45)"
                        : cell === 2
                          ? "rgba(251,113,133,0.45)"
                          : "#1d222e",
                  backgroundColor: isWinCell ? "rgba(250,204,21,0.1)" : "#0c0c0c",
                  opacity: isFading ? 0.45 : 1,
                }}
              >
                <span className="absolute top-1 left-1.5 text-[9px] text-[#4b5264] select-none">{idx + 1}</span>
                {cell === 1 ? (
                  <pre className="text-lg sm:text-2xl font-bold leading-none text-[#22d3ee] animate-card-slap">
                    {"\\ /\n X \n/ \\"}
                  </pre>
                ) : cell === 2 ? (
                  <pre className="text-lg sm:text-2xl font-bold leading-none text-[#fb7185] animate-card-slap">
                    {"╔═╗\n║ ║\n╚═╝"}
                  </pre>
                ) : (
                  <span className="text-sm text-[#2e2e2e]">·</span>
                )}
              </button>
            );
          })}
        </div>

        {result?.lineIdx !== null && result?.lineIdx !== undefined && (
          <svg
            viewBox="0 0 100 100"
            className="absolute inset-0 w-full h-full pointer-events-none p-2.5 sm:p-3"
          >
            <line
              x1={LINE_COORDS[result.lineIdx].x1}
              y1={LINE_COORDS[result.lineIdx].y1}
              x2={LINE_COORDS[result.lineIdx].x2}
              y2={LINE_COORDS[result.lineIdx].y2}
              stroke="#facc15"
              strokeWidth="2.5"
              strokeLinecap="round"
              opacity="0.9"
            />
          </svg>
        )}
      </div>

      {result && !isSpectator && (
        <button
          type="button"
          onClick={nextSeriesRound}
          className="px-4 py-1.5 text-xs font-bold border border-[#22d3ee] text-[#22d3ee] hover:bg-[#22d3ee]/10 cursor-pointer"
        >
          [ PLAY ANOTHER ROUND ]
        </button>
      )}
    </div>
  );
}
