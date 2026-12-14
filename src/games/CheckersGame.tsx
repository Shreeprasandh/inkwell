"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { GameComponentProps } from "@/lib/ai/types";
import { getOpponentComment } from "@/lib/ai/ollamaClient";
import { humanThinkMs } from "@/lib/ai/timing";
import { emitAsciiFx } from "@/lib/ascii/fx";
import { getMatchRng } from "@/lib/games/rng";
import { useRemoteGameSync } from "@/lib/net/useRemoteGameSync";
import { sfx } from "@/lib/sound/sfx";
import { UiIcon } from "@/components/InkwellIcons";

type Piece = 0 | 1 | 2 | 3 | 4;

interface Move {
  fr: number;
  fc: number;
  tr: number;
  tc: number;
  captures: Array<[number, number]>;
}

const isP1 = (p: Piece) => p === 1 || p === 2;
const isP2 = (p: Piece) => p === 3 || p === 4;
const isKing = (p: Piece) => p === 2 || p === 4;

function initCheckers(): Piece[][] {
  const b: Piece[][] = Array.from({ length: 8 }, () => Array<Piece>(8).fill(0));
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      if ((r + c) % 2 === 1) {
        if (r < 3) b[r][c] = 3;
        else if (r > 4) b[r][c] = 1;
      }
    }
  }
  return b;
}

function getSingleJumps(b: Piece[][], r: number, c: number, player: 1 | 2): Move[] {
  const p = b[r][c];
  const owns = player === 1 ? isP1 : isP2;
  const enemy = player === 1 ? isP2 : isP1;
  if (!owns(p)) return [];

  const dirs = isKing(p) ? [-1, 1] : player === 1 ? [-1] : [1];
  const jumps: Move[] = [];
  for (const dr of dirs) {
    for (const dc of [-1, 1]) {
      const mr = r + dr;
      const mc = c + dc;
      const jr = r + dr * 2;
      const jc = c + dc * 2;
      if (jr >= 0 && jr < 8 && jc >= 0 && jc < 8 && enemy(b[mr][mc]) && b[jr][jc] === 0) {
        jumps.push({ fr: r, fc: c, tr: jr, tc: jc, captures: [[mr, mc]] });
      }
    }
  }
  return jumps;
}

function getFullJumpChains(b: Piece[][], r: number, c: number, player: 1 | 2): Move[] {
  const first = getSingleJumps(b, r, c, player);
  if (first.length === 0) return [];
  const chains: Move[] = [];

  for (const m of first) {
    const next = b.map((row) => [...row]);
    let piece = next[m.fr][m.fc];
    next[m.fr][m.fc] = 0;
    for (const [cr, cc] of m.captures) next[cr][cc] = 0;
    const crowned = (piece === 1 && m.tr === 0) || (piece === 3 && m.tr === 7);
    if (piece === 1 && m.tr === 0) piece = 2;
    if (piece === 3 && m.tr === 7) piece = 4;
    next[m.tr][m.tc] = piece;

    if (!crowned) {
      const sub = getFullJumpChains(next, m.tr, m.tc, player);
      if (sub.length > 0) {
        for (const s of sub) {
          chains.push({
            fr: m.fr,
            fc: m.fc,
            tr: s.tr,
            tc: s.tc,
            captures: [...m.captures, ...s.captures],
          });
        }
        continue;
      }
    }
    chains.push(m);
  }
  return chains;
}

function getAllMoves(b: Piece[][], player: 1 | 2, locked: [number, number] | null, fullChains = false): Move[] {
  if (locked) {
    return getSingleJumps(b, locked[0], locked[1], player);
  }
  const jumps: Move[] = [];
  const steps: Move[] = [];
  const owns = player === 1 ? isP1 : isP2;

  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const p = b[r][c];
      if (!owns(p)) continue;
      jumps.push(...(fullChains ? getFullJumpChains(b, r, c, player) : getSingleJumps(b, r, c, player)));
      const dirs = isKing(p) ? [-1, 1] : player === 1 ? [-1] : [1];
      for (const dr of dirs) {
        for (const dc of [-1, 1]) {
          const nr = r + dr;
          const nc = c + dc;
          if (nr >= 0 && nr < 8 && nc >= 0 && nc < 8 && b[nr][nc] === 0) {
            steps.push({ fr: r, fc: c, tr: nr, tc: nc, captures: [] });
          }
        }
      }
    }
  }
  return jumps.length > 0 ? jumps : steps;
}

interface CheckersSnapshot {
  board: Piece[][];
  turn: 1 | 2;
  lockedPiece: [number, number] | null;
  lastMove: [number, number] | null;
  winner: 1 | 2 | null;
}

export function CheckersGame({
  config,
  remote,
  onStatusChange,
  onCommentary,
  onMatchEnd,
  onScoreChange,
}: GameComponentProps) {
  const [board, setBoard] = useState<Piece[][]>(() => initCheckers());
  const [turn, setTurn] = useState<1 | 2>(1);
  const [lockedPiece, setLockedPiece] = useState<[number, number] | null>(null);
  const [selected, setSelected] = useState<[number, number] | null>(null);
  const [lastMove, setLastMove] = useState<[number, number] | null>(null);
  const [winner, setWinner] = useState<1 | 2 | null>(null);
  const rngRef = useRef<(() => number) | null>(null);

  const moves = useMemo(() => getAllMoves(board, turn, lockedPiece, false), [board, turn, lockedPiece]);
  const counts = useMemo(() => {
    let p1 = 0;
    let p2 = 0;
    for (const row of board) {
      for (const cell of row) {
        if (isP1(cell)) p1++;
        else if (isP2(cell)) p2++;
      }
    }
    return { p1, p2 };
  }, [board]);

  const effectiveWinner = winner ?? (moves.length === 0 ? (turn === 1 ? 2 : 1) : null);
  const isAiTurn = (config.opponent === "luna" || config.opponent === "ollama") && turn === 2 && !effectiveWinner;
  const localSeat = remote?.localSeat ?? 1;
  const isSpectator = Boolean(remote && localSeat > 2);
  const p1Name = remote?.seats?.[1]?.name || (remote?.role === "host" ? "YOU" : remote?.peerName || "P1");
  const p2Name = remote?.seats?.[2]?.name || (remote ? (localSeat === 2 ? "YOU" : remote.peerName) : config.opponent === "friend" ? "P2" : "LUNA");
  const canLocalAct =
    !isAiTurn &&
    !effectiveWinner &&
    !isSpectator &&
    (!remote || (remote.status === "connected" && turn === localSeat));
  const remoteEndFiredRef = useRef(false);
  const pushRef = useRef<(s?: CheckersSnapshot) => void>(() => {});

  useEffect(() => {
    if (effectiveWinner) {
      onStatusChange(
        remote
          ? isSpectator
            ? `${effectiveWinner === 1 ? p1Name : p2Name} WINS CHECKERS!`
            : effectiveWinner === localSeat
              ? "YOU WIN CHECKERS!"
              : `${remote.peerName} WINS CHECKERS!`
          : effectiveWinner === 1
            ? "PLAYER 1 (CRIMSON) WINS!"
            : config.opponent === "friend"
              ? "PLAYER 2 (GOLD) WINS!"
              : "LUNA WINS!",
      );
    } else if (lockedPiece) {
      onStatusChange(`MULTI-JUMP CHAIN ACTIVE — P${turn} MUST CONTINUE JUMPING`);
    } else {
      onStatusChange(
        remote
          ? isSpectator
            ? `SPECTATING · ${turn === 1 ? p1Name : p2Name} TURN`
            : turn === localSeat
              ? `YOUR TURN (${localSeat === 1 ? "CRIMSON" : "GOLD"})`
              : `WAITING FOR ${remote.peerName}...`
          : turn === 1
            ? "P1 CRIMSON TURN"
            : config.opponent === "friend"
              ? "P2 GOLD TURN"
              : "LUNA THINKING...",
      );
    }
  }, [effectiveWinner, lockedPiece, turn, config.opponent, remote, localSeat, isSpectator, p1Name, p2Name, onStatusChange]);

  const executeHostMove = useCallback(
    (m: Move, isFullChain = false) => {
      const next = board.map((r) => [...r]);
      let piece = next[m.fr][m.fc];
      next[m.fr][m.fc] = 0;
      for (const [cr, cc] of m.captures) next[cr][cc] = 0;

      let crowned = false;
      if (piece === 1 && m.tr === 0) {
        piece = 2;
        crowned = true;
      } else if (piece === 3 && m.tr === 7) {
        piece = 4;
        crowned = true;
      }
      next[m.tr][m.tc] = piece;
      const moveTarget: [number, number] = [m.tr, m.tc];
      setLastMove(moveTarget);

      if (m.captures.length > 0) {
        sfx.capture();
        emitAsciiFx("capture");
      } else {
        sfx.click();
      }

      setBoard(next);

      if (!isFullChain && m.captures.length > 0 && !crowned) {
        const chainJumps = getSingleJumps(next, m.tr, m.tc, turn);
        if (chainJumps.length > 0) {
          const nextLock: [number, number] = [m.tr, m.tc];
          setLockedPiece(nextLock);
          setSelected(nextLock);
          pushRef.current({ board: next, turn, lockedPiece: nextLock, lastMove: moveTarget, winner: null });
          return;
        }
      }

      setLockedPiece(null);
      setSelected(null);
      let nextP1 = 0;
      let nextP2 = 0;
      for (const row of next) {
        for (const c of row) {
          if (isP1(c)) nextP1++;
          else if (isP2(c)) nextP2++;
        }
      }
      onScoreChange?.(remote ? (localSeat === 1 ? nextP1 - nextP2 : nextP2 - nextP1) : nextP1 - nextP2);

      const nextPlayer: 1 | 2 = turn === 1 ? 2 : 1;
      const oppMoves = getAllMoves(next, nextPlayer, null, false);
      if (oppMoves.length === 0) {
        setWinner(turn);
        pushRef.current({ board: next, turn, lockedPiece: null, lastMove: moveTarget, winner: turn });
        const localWon = remote ? turn === localSeat : turn === 1 || config.opponent === "friend";
        if (localWon) {
          emitAsciiFx("win");
          sfx.win();
        } else {
          sfx.lose();
        }
        onMatchEnd?.({ kind: localWon ? "win" : "lose", score: localSeat === 1 ? nextP1 : nextP2 });
      } else {
        setTurn(nextPlayer);
        pushRef.current({ board: next, turn: nextPlayer, lockedPiece: null, lastMove: moveTarget, winner: null });
      }
    },
    [board, turn, config.opponent, remote, localSeat, onMatchEnd, onScoreChange],
  );

  const { sendIntent, pushState } = useRemoteGameSync<CheckersSnapshot, Move>({
    gameId: "checkers",
    remote,
    getSnapshot: () => ({ board, turn, lockedPiece, lastMove, winner }),
    applySnapshot: (snap) => {
      setBoard(snap.board);
      setTurn(snap.turn);
      setLockedPiece(snap.lockedPiece);
      setLastMove(snap.lastMove);
      setWinner(snap.winner);
      setSelected(snap.lockedPiece);
      let p1Count = 0;
      let p2Count = 0;
      for (const row of snap.board) {
        for (const cell of row) {
          if (isP1(cell)) p1Count++;
          else if (isP2(cell)) p2Count++;
        }
      }
      onScoreChange?.(isSpectator ? p1Count : localSeat === 1 ? p1Count : p2Count);
      sfx.click();
      if (snap.winner && !remoteEndFiredRef.current) {
        remoteEndFiredRef.current = true;
        if (!isSpectator) {
          const won = snap.winner === localSeat;
          if (won) {
            emitAsciiFx("win");
            sfx.win();
          } else {
            sfx.lose();
          }
          onMatchEnd?.({ kind: won ? "win" : "lose", score: localSeat === 1 ? p1Count : p2Count });
        }
      }
    },
    onGuestIntent: (m, fromSeat) => {
      if (fromSeat !== 2 || turn !== 2 || winner) return;
      const legal = moves.find(
        (lm) => lm.fr === m.fr && lm.fc === m.fc && lm.tr === m.tr && lm.tc === m.tc,
      );
      if (legal) executeHostMove(legal, false);
    },
  });

  useEffect(() => {
    pushRef.current = pushState;
  }, [pushState]);

  const executeMove = useCallback(
    (m: Move, isFullChain = false) => {
      if (!canLocalAct) return;
      if (remote && remote.role === "guest") {
        sendIntent(m);
        setSelected(null);
        return;
      }
      executeHostMove(m, isFullChain);
    },
    [remote, canLocalAct, sendIntent, executeHostMove],
  );

  useEffect(() => {
    if (!isAiTurn) return;
    const aiMoves = getAllMoves(board, 2, null, true);
    if (aiMoves.length === 0) return;
    if (!rngRef.current) rngRef.current = getMatchRng("checkers");
    const rng = rngRef.current;

    const t = setTimeout(() => {
      let chosen = aiMoves[0];
      if (config.difficulty === "casual") {
        chosen = aiMoves[Math.floor(rng() * aiMoves.length)];
      } else {
        let best = -Infinity;
        for (const m of aiMoves) {
          let score = m.captures.length * 30 + m.tr * 2;
          if (!isKing(board[m.fr][m.fc]) && m.tr === 7) score += 16;
          score += rng() * (config.difficulty === "ruthless" ? 1 : 5);
          if (score > best) {
            best = score;
            chosen = m;
          }
        }
      }
      executeHostMove(chosen, true);
      getOpponentComment(
        config,
        "Checkers",
        chosen.captures.length > 1
          ? `Multi-jump! Captured ${chosen.captures.length} pieces.`
          : chosen.captures.length === 1
            ? "Captured a piece."
            : "Advanced diagonally.",
        chosen.captures.length > 1 ? "big_play" : chosen.captures.length === 1 ? "capture" : "move",
      ).then(onCommentary);
    }, humanThinkMs(config.difficulty, "normal"));
    return () => clearTimeout(t);
  }, [isAiTurn, board, config, executeHostMove, onCommentary]);

  const legalTargets = useMemo(() => {
    const activeSel = lockedPiece ?? selected;
    if (!activeSel) return [];
    return moves.filter((m) => m.fr === activeSel[0] && m.fc === activeSel[1]);
  }, [lockedPiece, selected, moves]);

  const selColor = turn === 1 ? "#ef4444" : "#fde68a";
  const selBg = turn === 1 ? "rgba(239,68,68,0.25)" : "rgba(253,230,138,0.22)";

  return (
    <div className="flex flex-col items-center gap-4">
      <div className="flex items-center gap-6 text-xs">
        <span className="text-[#ef4444] font-bold">(●) P1 CRIMSON: {counts.p1}</span>
        <span className="text-[#7a7a7a]">|</span>
        <span className="text-[#fde68a] font-bold">
          (○) {remote ? p2Name : config.opponent === "friend" ? "P2" : "LUNA"} GOLD: {counts.p2}
        </span>
      </div>

      <div className="border border-[#3b2020] bg-[#080506]/90 p-1.5 sm:p-3">
        <div className="text-[10px] text-[#ef4444]/80 pb-1.5 border-b border-[#251515] mb-2 text-center">
          ╔══ CHECKERS BOARD · 8×8 ══╗
        </div>
        <div className="grid grid-cols-8 gap-0.5">
          {board.map((row, r) =>
            row.map((cell, c) => {
              const dark = (r + c) % 2 === 1;
              const activeSel = lockedPiece ?? selected;
              const isSel = activeSel && activeSel[0] === r && activeSel[1] === c;
              const isLast = lastMove && lastMove[0] === r && lastMove[1] === c;
              const targetMove = legalTargets.find((m) => m.tr === r && m.tc === c);
              const ownsTurn = (turn === 1 && isP1(cell)) || (turn === 2 && isP2(cell));
              const canSelect =
                canLocalAct && !lockedPiece && ownsTurn && moves.some((m) => m.fr === r && m.fc === c);

              return (
                <button
                  key={`${r}-${c}`}
                  type="button"
                  onClick={() => {
                    if (!canLocalAct) return;
                    if (targetMove) executeMove(targetMove, false);
                    else if (canSelect) {
                      sfx.click();
                      setSelected([r, c]);
                    } else if (!lockedPiece) {
                      setSelected(null);
                    }
                  }}
                  className={`w-9 h-9 sm:w-13 sm:h-13 md:w-[60px] md:h-[60px] flex items-center justify-center transition-all border ${
                    targetMove || canSelect ? "cursor-pointer hover:scale-[1.04] active:scale-95" : "cursor-default"
                  }`}
                  style={{
                    backgroundColor: isSel
                      ? selBg
                      : targetMove
                        ? "rgba(253,230,138,0.16)"
                        : isLast
                          ? "rgba(255,255,255,0.06)"
                          : dark
                            ? "#140c0d"
                            : "#080506",
                    borderColor: isSel ? selColor : targetMove ? "#fde68a" : "#221617",
                    color: isP1(cell) ? "#ef4444" : isP2(cell) ? "#fde68a" : "#3a2828",
                  }}
                >
                  {cell === 1 ? (
                    <span
                      className="w-6 h-6 sm:w-9 sm:h-9 md:w-10 md:h-10 rounded-full border-2 border-[#080506] bg-[#ef4444] shadow-[0_2px_6px_rgba(0,0,0,0.85)] flex items-center justify-center ring-1 ring-white/35"
                      title="P1 Crimson Piece"
                    >
                      <span className="w-[42%] h-[42%] rounded-full border border-[#080506]/60" />
                    </span>
                  ) : cell === 2 ? (
                    <span
                      className="w-6 h-6 sm:w-9 sm:h-9 md:w-10 md:h-10 rounded-full border-2 border-[#080506] bg-[#ef4444] text-[#080506] shadow-[0_2px_8px_rgba(0,0,0,0.9)] flex items-center justify-center ring-2 ring-[#fde68a] font-black text-xs sm:text-base md:text-lg leading-none"
                      title="P1 Crimson King"
                    >
                      <UiIcon kind="crown" className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                    </span>
                  ) : cell === 3 ? (
                    <span
                      className="w-6 h-6 sm:w-9 sm:h-9 md:w-10 md:h-10 rounded-full border-2 border-[#080506] bg-[#fde68a] shadow-[0_2px_6px_rgba(0,0,0,0.85)] flex items-center justify-center"
                      title="P2 Gold Piece"
                    >
                      <span className="w-[42%] h-[42%] rounded-full border border-[#080506]/45" />
                    </span>
                  ) : cell === 4 ? (
                    <span
                      className="w-6 h-6 sm:w-9 sm:h-9 md:w-10 md:h-10 rounded-full border-2 border-[#080506] bg-[#fde68a] text-[#080506] shadow-[0_2px_8px_rgba(0,0,0,0.9)] flex items-center justify-center ring-2 ring-[#ef4444]/80 font-black text-xs sm:text-base md:text-lg leading-none"
                      title="P2 Gold King"
                    >
                      <UiIcon kind="crown" className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                    </span>
                  ) : targetMove ? (
                    <span className="text-xs sm:text-base font-bold text-[#fde68a]">[◎]</span>
                  ) : dark ? (
                    <span className="text-[8px] sm:text-[10px] opacity-25">░░</span>
                  ) : null}
                </button>
              );
            }),
          )}
        </div>
      </div>
    </div>
  );
}
