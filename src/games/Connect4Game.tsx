"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Difficulty, GameComponentProps } from "@/lib/ai/types";
import { getOpponentComment } from "@/lib/ai/ollamaClient";
import { humanThinkMs } from "@/lib/ai/timing";
import { emitAsciiFx } from "@/lib/ascii/fx";
import { getMatchRng } from "@/lib/games/rng";
import { useRemoteGameSync } from "@/lib/net/useRemoteGameSync";
import { sfx } from "@/lib/sound/sfx";

const ROWS = 6;
const COLS = 7;
type Cell = 0 | 1 | 2;

function emptyBoard(): Cell[][] {
  return Array.from({ length: ROWS }, () => Array<Cell>(COLS).fill(0));
}

function cloneBoard(b: Cell[][]): Cell[][] {
  return b.map((r) => [...r]);
}

function getDropRow(b: Cell[][], col: number): number {
  for (let r = ROWS - 1; r >= 0; r--) {
    if (b[r][col] === 0) return r;
  }
  return -1;
}

function findWinCells(b: Cell[][]): Array<[number, number]> | null {
  const dirs = [
    [0, 1],
    [1, 0],
    [1, 1],
    [1, -1],
  ];
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      const p = b[r][c];
      if (!p) continue;
      for (const [dr, dc] of dirs) {
        const line: Array<[number, number]> = [[r, c]];
        for (let k = 1; k < 4; k++) {
          const nr = r + dr * k;
          const nc = c + dc * k;
          if (nr < 0 || nr >= ROWS || nc < 0 || nc >= COLS || b[nr][nc] !== p) break;
          line.push([nr, nc]);
        }
        if (line.length === 4) return line;
      }
    }
  }
  return null;
}

function scoreWindow(w: Cell[], ai: Cell, opp: Cell): number {
  let aiCnt = 0;
  let oppCnt = 0;
  let empty = 0;
  for (const x of w) {
    if (x === ai) aiCnt++;
    else if (x === opp) oppCnt++;
    else empty++;
  }
  if (aiCnt === 4) return 10000;
  if (oppCnt === 4) return -10000;
  if (aiCnt === 3 && empty === 1) return 18;
  if (aiCnt === 2 && empty === 2) return 4;
  if (oppCnt === 3 && empty === 1) return -22;
  return 0;
}

function evaluate(b: Cell[][], ai: Cell): number {
  const opp: Cell = ai === 1 ? 2 : 1;
  let score = 0;
  for (let r = 0; r < ROWS; r++) {
    if (b[r][3] === ai) score += 6;
  }
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c <= COLS - 4; c++) {
      score += scoreWindow([b[r][c], b[r][c + 1], b[r][c + 2], b[r][c + 3]], ai, opp);
    }
  }
  for (let c = 0; c < COLS; c++) {
    for (let r = 0; r <= ROWS - 4; r++) {
      score += scoreWindow([b[r][c], b[r + 1][c], b[r + 2][c], b[r + 3][c]], ai, opp);
    }
  }
  for (let r = 0; r <= ROWS - 4; r++) {
    for (let c = 0; c <= COLS - 4; c++) {
      score += scoreWindow([b[r][c], b[r + 1][c + 1], b[r + 2][c + 2], b[r + 3][c + 3]], ai, opp);
      score += scoreWindow([b[r + 3][c], b[r + 2][c + 1], b[r + 1][c + 2], b[r][c + 3]], ai, opp);
    }
  }
  return score;
}

function minimax(
  b: Cell[][],
  depth: number,
  alpha: number,
  beta: number,
  maximizing: boolean,
  ai: Cell,
): { col: number; score: number } {
  const validCols = [3, 2, 4, 1, 5, 0, 6].filter((c) => getDropRow(b, c) !== -1);
  const win = findWinCells(b);
  if (win) {
    const winner = b[win[0][0]][win[0][1]];
    return { col: -1, score: winner === ai ? 100000 + depth : -100000 - depth };
  }
  if (validCols.length === 0) {
    return { col: -1, score: 0 };
  }
  if (depth === 0) {
    return { col: validCols[0] ?? -1, score: evaluate(b, ai) };
  }

  const opp: Cell = ai === 1 ? 2 : 1;
  if (maximizing) {
    let bestScore = -Infinity;
    let bestCol = validCols[0];
    for (const c of validCols) {
      const r = getDropRow(b, c);
      b[r][c] = ai;
      const res = minimax(b, depth - 1, alpha, beta, false, ai);
      b[r][c] = 0;
      if (res.score > bestScore) {
        bestScore = res.score;
        bestCol = c;
      }
      alpha = Math.max(alpha, bestScore);
      if (alpha >= beta) break;
    }
    return { col: bestCol, score: bestScore };
  } else {
    let bestScore = Infinity;
    let bestCol = validCols[0];
    for (const c of validCols) {
      const r = getDropRow(b, c);
      b[r][c] = opp;
      const res = minimax(b, depth - 1, alpha, beta, true, ai);
      b[r][c] = 0;
      if (res.score < bestScore) {
        bestScore = res.score;
        bestCol = c;
      }
      beta = Math.min(beta, bestScore);
      if (alpha >= beta) break;
    }
    return { col: bestCol, score: bestScore };
  }
}

function pickAiCol(b: Cell[][], diff: Difficulty, rng: () => number): number {
  const valid = [0, 1, 2, 3, 4, 5, 6].filter((c) => getDropRow(b, c) !== -1);
  if (valid.length === 0) return -1;
  if (diff === "casual" && rng() < 0.35) {
    return valid[Math.floor(rng() * valid.length)];
  }
  const depth = diff === "casual" ? 2 : diff === "tactical" ? 4 : 6;
  return minimax(cloneBoard(b), depth, -Infinity, Infinity, true, 2).col;
}

interface Connect4Snapshot {
  board: Cell[][];
  turn: Cell;
  dropping?: { col: number; row: number; player: Cell } | null;
  winCells: Array<[number, number]> | null;
  isDraw: boolean;
}

export function Connect4Game({ config, remote, onStatusChange, onCommentary, onMatchEnd }: GameComponentProps) {
  const [board, setBoard] = useState<Cell[][]>(() => emptyBoard());
  const [turn, setTurn] = useState<Cell>(1);
  const [hoverCol, setHoverCol] = useState<number | null>(null);
  const [dropping, setDropping] = useState<{ col: number; row: number; player: Cell } | null>(null);
  const [winCells, setWinCells] = useState<Array<[number, number]> | null>(null);
  const [isDraw, setIsDraw] = useState(false);
  const dropTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const rngRef = useRef<(() => number) | null>(null);

  useEffect(() => {
    return () => {
      if (dropTimerRef.current) clearTimeout(dropTimerRef.current);
    };
  }, []);

  const isAiTurn = (config.opponent === "luna" || config.opponent === "ollama") && turn === 2 && !winCells && !isDraw;
  const rawSeat = remote?.localSeat ?? 1;
  const isSpectator = Boolean(remote && rawSeat > 2);
  const localSeat: Cell = rawSeat === 2 ? 2 : 1;
  const p1Name = remote?.seats?.[1]?.name || (remote?.role === "host" ? "YOU" : remote?.peerName || "P1");
  const p2Name = remote?.seats?.[2]?.name || (remote ? (rawSeat === 2 ? "YOU" : remote.peerName) : config.opponent === "friend" ? "P2 COBALT" : "LUNA COBALT");
  const canLocalAct =
    !isAiTurn &&
    !winCells &&
    !isDraw &&
    !dropping &&
    !isSpectator &&
    (!remote || (remote.status === "connected" && turn === localSeat));
  const remoteEndFiredRef = useRef(false);
  const pushRef = useRef<(s?: Connect4Snapshot) => void>(() => {});

  useEffect(() => {
    if (winCells) {
      const w = board[winCells[0][0]][winCells[0][1]];
      onStatusChange(
        remote
          ? isSpectator
            ? `${w === 1 ? p1Name : p2Name} CONNECTED FOUR!`
            : w === localSeat
              ? "YOU CONNECTED FOUR — VICTORY!"
              : `${remote.peerName} CONNECTED FOUR!`
          : w === 1
            ? "PLAYER 1 (AMBER) WINS!"
            : config.opponent === "friend"
              ? "PLAYER 2 (COBALT) WINS!"
              : "LUNA WINS!",
      );
    } else if (isDraw) {
      onStatusChange("DRAW — ALL CHUTES FULL");
    } else {
      onStatusChange(
        remote
          ? isSpectator
            ? `SPECTATING · ${turn === 1 ? p1Name : p2Name} TURN`
            : turn === localSeat
              ? `YOUR TURN [ ${localSeat === 1 ? "◉ AMBER" : "◉ COBALT"} ]`
              : `WAITING FOR ${remote.peerName}...`
          : turn === 1
            ? "PLAYER 1 TURN [ ◉ AMBER ]"
            : config.opponent === "friend"
              ? "PLAYER 2 TURN [ ◉ COBALT ]"
              : "LUNA THINKING...",
      );
    }
  }, [turn, winCells, isDraw, board, config.opponent, remote, localSeat, isSpectator, p1Name, p2Name, onStatusChange]);

  const executeHostDrop = useCallback(
    (col: number, player: Cell) => {
      const targetRow = getDropRow(board, col);
      if (targetRow === -1 || winCells || isDraw || dropping) return;

      let curRow = 0;
      setDropping({ col, row: 0, player });
      sfx.drop();

      const step = () => {
        if (curRow < targetRow) {
          curRow++;
          setDropping({ col, row: curRow, player });
          dropTimerRef.current = setTimeout(step, 34);
        } else {
          setDropping(null);
          const next = cloneBoard(board);
          next[targetRow][col] = player;
          setBoard(next);

          const win = findWinCells(next);
          if (win) {
            setWinCells(win);
            pushRef.current({ board: next, turn: player, winCells: win, isDraw: false });
            const localWon = remote ? player === localSeat : player === 1 || config.opponent === "friend";
            if (localWon) {
              emitAsciiFx("win");
              sfx.win();
            } else {
              sfx.lose();
            }
            onMatchEnd?.({ kind: localWon ? "win" : "lose" });
            if (!remote) {
              getOpponentComment(
                config,
                "Connect 4",
                player === 2 ? "Connected four!" : "Nice connect four.",
                player === 2 ? "win" : "lose",
              ).then(onCommentary);
            }
            return;
          }
          if (next[0].every((c) => c !== 0)) {
            setIsDraw(true);
            pushRef.current({ board: next, turn: player, winCells: null, isDraw: true });
            onMatchEnd?.({ kind: "draw" });
            if (player === 2 && !remote) {
              getOpponentComment(config, "Four in a Row", "All chutes filled — draw!", "draw").then(onCommentary);
            }
            return;
          }
          const nextTurn: Cell = player === 1 ? 2 : 1;
          setTurn(nextTurn);
          pushRef.current({ board: next, turn: nextTurn, dropping: null, winCells: null, isDraw: false });
          if (player === 2 && !remote) {
            getOpponentComment(config, "Four in a Row", `Dropped into column ${col + 1}.`).then(onCommentary);
          }
        }
      };
      dropTimerRef.current = setTimeout(step, 34);
    },
    [board, winCells, isDraw, dropping, config, remote, localSeat, onCommentary, onMatchEnd],
  );

  const { sendIntent, pushState } = useRemoteGameSync<Connect4Snapshot, { col: number }>({
    gameId: "connect4",
    remote,
    getSnapshot: () => ({ board, turn, dropping, winCells, isDraw }),
    applySnapshot: (snap) => {
      setBoard(snap.board);
      setTurn(snap.turn);
      setDropping(snap.dropping ?? null);
      setWinCells(snap.winCells);
      setIsDraw(snap.isDraw);
      sfx.drop();
      if (snap.winCells && !remoteEndFiredRef.current) {
        remoteEndFiredRef.current = true;
        if (!isSpectator) {
          const winner = snap.board[snap.winCells[0][0]][snap.winCells[0][1]];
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
      if (fromSeat === 2 && turn === 2 && Number.isInteger(act.col) && act.col >= 0 && act.col < COLS) {
        executeHostDrop(act.col, 2);
      }
    },
  });

  useEffect(() => {
    pushRef.current = pushState;
  }, [pushState]);

  const executeDrop = useCallback(
    (col: number, player: Cell) => {
      if (!canLocalAct) return;
      if (remote && remote.role === "guest") {
        sendIntent({ col });
        return;
      }
      executeHostDrop(col, player);
    },
    [remote, canLocalAct, sendIntent, executeHostDrop],
  );

  useEffect(() => {
    if (!isAiTurn || dropping) return;
    if (!rngRef.current) rngRef.current = getMatchRng("connect4");
    const rng = rngRef.current;
    const t = setTimeout(() => {
      const col = pickAiCol(board, config.difficulty, rng);
      if (col !== -1) executeHostDrop(col, 2);
    }, humanThinkMs(config.difficulty, "normal"));
    return () => clearTimeout(t);
  }, [isAiTurn, dropping, board, config.difficulty, executeHostDrop]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector('[role="dialog"]')) return;
      if (!canLocalAct) return;
      const num = Number(e.key);
      if (num >= 1 && num <= 7) {
        executeDrop(num - 1, turn);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [canLocalAct, turn, executeDrop]);

  const isWinCell = (r: number, c: number) => winCells?.some(([wr, wc]) => wr === r && wc === c) ?? false;

  return (
    <div className="flex flex-col items-center gap-5">
      <div className="flex items-center gap-6 text-xs text-[#a3a3a3]">
        <span className="text-[#fb923c] font-bold">◉ P1 {remote ? p1Name : "AMBER"}</span>
        <span>vs</span>
        <span className="text-[#60a5fa] font-bold">
          ◉ {remote ? p2Name : config.opponent === "friend" ? "P2 COBALT" : "LUNA COBALT"}
        </span>
      </div>

      {/* Column Hover Preview (matched to border-2 + p-1.5/p-3 of board) */}
      <div className="border-2 border-transparent px-1.5 sm:px-3">
        <div className="grid grid-cols-7 gap-1 sm:gap-2">
          {Array.from({ length: COLS }).map((_, c) => {
            const canDrop = getDropRow(board, c) !== -1 && canLocalAct;
            return (
              <button
                key={c}
                type="button"
                disabled={!canDrop}
                onMouseEnter={() => setHoverCol(c)}
                onMouseLeave={() => setHoverCol(null)}
                onClick={() => {
                  if (!canDrop) return;
                  setHoverCol(null);
                  executeDrop(c, turn);
                }}
                className="w-10 sm:w-14 md:w-[62px] h-7 text-center text-sm font-bold cursor-pointer disabled:cursor-default transition-transform"
                style={{
                  color: turn === 1 ? "#fb923c" : "#60a5fa",
                  opacity: hoverCol === c && canDrop ? 1 : 0.25,
                  transform: hoverCol === c && canDrop ? "translateY(3px)" : "none",
                }}
              >
                {hoverCol === c && canDrop ? "▼" : `${c + 1}`}
              </button>
            );
          })}
        </div>
      </div>

      {/* ASCII Chute Grid */}
      <div className="border-2 border-[#2e2e2e] bg-[#070707] p-1.5 sm:p-3">
        <div className="grid grid-cols-7 gap-1 sm:gap-2">
          {board.map((row, r) =>
            row.map((cell, c) => {
              const isDrop = dropping && dropping.col === c && dropping.row === r;
              const activeVal: Cell = isDrop ? dropping.player : cell;
              const won = isWinCell(r, c);
              const canDrop = getDropRow(board, c) !== -1 && canLocalAct;
              return (
                <button
                  key={`${r}-${c}`}
                  type="button"
                  disabled={!canDrop}
                  onMouseEnter={() => setHoverCol(c)}
                  onMouseLeave={() => setHoverCol(null)}
                  onClick={() => {
                    if (!canDrop) return;
                    setHoverCol(null);
                    executeDrop(c, turn);
                  }}
                  className={`w-10 h-10 sm:w-14 sm:h-14 md:w-[62px] md:h-[62px] border flex items-center justify-center text-xl sm:text-2xl md:text-3xl transition-all ${
                    canDrop ? "cursor-pointer hover:scale-[1.04] active:scale-95" : "cursor-default"
                  } ${won ? "scale-105 ring-1 ring-[#fef08a]" : ""}`}
                  style={{
                    borderColor: won
                      ? "#fef08a"
                      : hoverCol === c && canDrop
                        ? "#3c3c3c"
                        : "#1c1c1c",
                    backgroundColor:
                      activeVal === 1
                        ? "rgba(251, 146, 60, 0.14)"
                        : activeVal === 2
                          ? "rgba(96, 165, 250, 0.14)"
                          : "#0c0c0c",
                    color:
                      activeVal === 1
                        ? "#fb923c"
                        : activeVal === 2
                          ? "#60a5fa"
                          : "#242424",
                  }}
                >
                  {activeVal === 0 ? (
                    "·"
                  ) : (
                    <span
                      className={`w-6 h-6 sm:w-9 sm:h-9 md:w-10 md:h-10 rounded-full border-2 border-[#070707] shadow-[inset_0_2px_4px_rgba(255,255,255,0.28),0_2px_6px_rgba(0,0,0,0.85)] ${
                        won ? "ring-2 ring-[#fef08a]" : ""
                      }`}
                      style={{ backgroundColor: activeVal === 1 ? "#fb923c" : "#60a5fa" }}
                    />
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
