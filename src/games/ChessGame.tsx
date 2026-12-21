"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { GameComponentProps } from "@/lib/ai/types";
import { getOpponentComment, type DialogueMood } from "@/lib/ai/ollamaClient";
import { humanThinkMs } from "@/lib/ai/timing";
import { emitAsciiFx } from "@/lib/ascii/fx";
import { getMatchRng } from "@/lib/games/rng";
import { useRemoteGameSync } from "@/lib/net/useRemoteGameSync";
import { sfx } from "@/lib/sound/sfx";
import { ChessPieceSvg } from "@/components/InkwellIcons";

type Color = "w" | "b";
type PieceKind = "p" | "n" | "b" | "r" | "q" | "k";
interface ChessPiece {
  color: Color;
  kind: PieceKind;
}
type Square = ChessPiece | null;

interface CastlingRights {
  wK: boolean;
  wQ: boolean;
  bK: boolean;
  bQ: boolean;
}

interface ChessState {
  board: Square[][];
  turn: Color;
  castling: CastlingRights;
  ep: [number, number] | null;
  halfmove: number;
}

interface ChessMove {
  fr: number;
  fc: number;
  tr: number;
  tc: number;
  promo?: PieceKind;
  castle?: "K" | "Q";
  enPassant?: boolean;
}

const PIECE_CODES: Record<PieceKind, string> = {
  k: "K",
  q: "Q",
  r: "R",
  b: "B",
  n: "N",
  p: "P",
};

const ASCII_PIECES: Record<PieceKind, [string, string, string]> = {
  k: ["  +  ", " (K) ", "/___\\"],
  q: [" *.* ", " \\Q/ ", "/___\\"],
  r: [" [|] ", " |R| ", "/___\\"],
  b: [" /o\\ ", " (B) ", "/___\\"],
  n: [" /\"> ", " (N) ", "/___\\"],
  p: ["  o  ", " (p) ", " /_\\ "],
};

const VALS: Record<PieceKind, number> = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 20000 };

function createInitialState(): ChessState {
  const back: PieceKind[] = ["r", "n", "b", "q", "k", "b", "n", "r"];
  const board: Square[][] = Array.from({ length: 8 }, () => Array<Square>(8).fill(null));
  for (let c = 0; c < 8; c++) {
    board[0][c] = { color: "b", kind: back[c] };
    board[1][c] = { color: "b", kind: "p" };
    board[6][c] = { color: "w", kind: "p" };
    board[7][c] = { color: "w", kind: back[c] };
  }
  return {
    board,
    turn: "w",
    castling: { wK: true, wQ: true, bK: true, bQ: true },
    ep: null,
    halfmove: 0,
  };
}

function cloneBoard(b: Square[][]): Square[][] {
  return b.map((r) => r.map((sq) => (sq ? { ...sq } : null)));
}

function isSquareAttacked(b: Square[][], tr: number, tc: number, byColor: Color): boolean {
  const inB = (r: number, c: number) => r >= 0 && r < 8 && c >= 0 && c < 8;
  const pDir = byColor === "w" ? 1 : -1;
  for (const dc of [-1, 1]) {
    const pr = tr + pDir;
    const pc = tc + dc;
    if (inB(pr, pc) && b[pr][pc]?.color === byColor && b[pr][pc]?.kind === "p") return true;
  }
  for (const [dr, dc] of [[-2, -1], [-2, 1], [-1, -2], [-1, 2], [1, -2], [1, 2], [2, -1], [2, 1]]) {
    const nr = tr + dr;
    const nc = tc + dc;
    if (inB(nr, nc) && b[nr][nc]?.color === byColor && b[nr][nc]?.kind === "n") return true;
  }
  for (let dr = -1; dr <= 1; dr++) {
    for (let dc = -1; dc <= 1; dc++) {
      if (!dr && !dc) continue;
      const nr = tr + dr;
      const nc = tc + dc;
      if (inB(nr, nc) && b[nr][nc]?.color === byColor && b[nr][nc]?.kind === "k") return true;
    }
  }
  for (const [dr, dc] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
    let nr = tr + dr;
    let nc = tc + dc;
    while (inB(nr, nc)) {
      const sq = b[nr][nc];
      if (sq) {
        if (sq.color === byColor && (sq.kind === "r" || sq.kind === "q")) return true;
        break;
      }
      nr += dr;
      nc += dc;
    }
  }
  for (const [dr, dc] of [[-1, -1], [-1, 1], [1, -1], [1, 1]]) {
    let nr = tr + dr;
    let nc = tc + dc;
    while (inB(nr, nc)) {
      const sq = b[nr][nc];
      if (sq) {
        if (sq.color === byColor && (sq.kind === "b" || sq.kind === "q")) return true;
        break;
      }
      nr += dr;
      nc += dc;
    }
  }
  return false;
}

function findKing(b: Square[][], color: Color): [number, number] | null {
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      if (b[r][c]?.color === color && b[r][c]?.kind === "k") return [r, c];
    }
  }
  return null;
}

function inCheck(b: Square[][], color: Color): boolean {
  const k = findKing(b, color);
  if (!k) return true;
  return isSquareAttacked(b, k[0], k[1], color === "w" ? "b" : "w");
}

function pseudoMoves(st: ChessState): ChessMove[] {
  const { board: b, turn: color, castling, ep } = st;
  const moves: ChessMove[] = [];
  const inB = (r: number, c: number) => r >= 0 && r < 8 && c >= 0 && c < 8;
  const opp: Color = color === "w" ? "b" : "w";

  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const p = b[r][c];
      if (!p || p.color !== color) continue;

      if (p.kind === "p") {
        const dir = color === "w" ? -1 : 1;
        const start = color === "w" ? 6 : 1;
        const promoRow = color === "w" ? 0 : 7;
        if (inB(r + dir, c) && !b[r + dir][c]) {
          if (r + dir === promoRow) {
            moves.push({ fr: r, fc: c, tr: r + dir, tc: c, promo: "q" });
          } else {
            moves.push({ fr: r, fc: c, tr: r + dir, tc: c });
            if (r === start && !b[r + dir * 2][c]) {
              moves.push({ fr: r, fc: c, tr: r + dir * 2, tc: c });
            }
          }
        }
        for (const dc of [-1, 1]) {
          const nr = r + dir;
          const nc = c + dc;
          if (!inB(nr, nc)) continue;
          if (b[nr][nc] && b[nr][nc]!.color === opp) {
            moves.push({ fr: r, fc: c, tr: nr, tc: nc, promo: nr === promoRow ? "q" : undefined });
          } else if (ep && ep[0] === nr && ep[1] === nc) {
            moves.push({ fr: r, fc: c, tr: nr, tc: nc, enPassant: true });
          }
        }
      } else if (p.kind === "n") {
        for (const [dr, dc] of [[-2, -1], [-2, 1], [-1, -2], [-1, 2], [1, -2], [1, 2], [2, -1], [2, 1]]) {
          const nr = r + dr;
          const nc = c + dc;
          if (inB(nr, nc) && b[nr][nc]?.color !== color) {
            moves.push({ fr: r, fc: c, tr: nr, tc: nc });
          }
        }
      } else if (p.kind === "k") {
        for (let dr = -1; dr <= 1; dr++) {
          for (let dc = -1; dc <= 1; dc++) {
            if (!dr && !dc) continue;
            const nr = r + dr;
            const nc = c + dc;
            if (inB(nr, nc) && b[nr][nc]?.color !== color) {
              moves.push({ fr: r, fc: c, tr: nr, tc: nc });
            }
          }
        }
        const homeRow = color === "w" ? 7 : 0;
        if (r === homeRow && c === 4 && !inCheck(b, color)) {
          const canK = color === "w" ? castling.wK : castling.bK;
          const canQ = color === "w" ? castling.wQ : castling.bQ;
          if (
            canK &&
            !b[homeRow][5] &&
            !b[homeRow][6] &&
            b[homeRow][7]?.color === color &&
            b[homeRow][7]?.kind === "r" &&
            !isSquareAttacked(b, homeRow, 5, opp) &&
            !isSquareAttacked(b, homeRow, 6, opp)
          ) {
            moves.push({ fr: homeRow, fc: 4, tr: homeRow, tc: 6, castle: "K" });
          }
          if (
            canQ &&
            !b[homeRow][3] &&
            !b[homeRow][2] &&
            !b[homeRow][1] &&
            b[homeRow][0]?.color === color &&
            b[homeRow][0]?.kind === "r" &&
            !isSquareAttacked(b, homeRow, 3, opp) &&
            !isSquareAttacked(b, homeRow, 2, opp)
          ) {
            moves.push({ fr: homeRow, fc: 4, tr: homeRow, tc: 2, castle: "Q" });
          }
        }
      } else {
        const dirs =
          p.kind === "b"
            ? [[-1, -1], [-1, 1], [1, -1], [1, 1]]
            : p.kind === "r"
              ? [[-1, 0], [1, 0], [0, -1], [0, 1]]
              : [[-1, -1], [-1, 1], [1, -1], [1, 1], [-1, 0], [1, 0], [0, -1], [0, 1]];
        for (const [dr, dc] of dirs) {
          let nr = r + dr;
          let nc = c + dc;
          while (inB(nr, nc)) {
            if (!b[nr][nc]) {
              moves.push({ fr: r, fc: c, tr: nr, tc: nc });
            } else {
              if (b[nr][nc]!.color === opp) moves.push({ fr: r, fc: c, tr: nr, tc: nc });
              break;
            }
            nr += dr;
            nc += dc;
          }
        }
      }
    }
  }
  return moves;
}

function applyMove(st: ChessState, m: ChessMove, promoOverride?: PieceKind): { next: ChessState; captured: ChessPiece | null } {
  const b = cloneBoard(st.board);
  const p = b[m.fr][m.fc]!;
  let captured = b[m.tr][m.tc];
  b[m.fr][m.fc] = null;

  if (m.enPassant) {
    captured = b[m.fr][m.tc];
    b[m.fr][m.tc] = null;
  }

  const finalKind = promoOverride ?? m.promo ?? p.kind;
  b[m.tr][m.tc] = { color: p.color, kind: finalKind };

  if (m.castle === "K") {
    b[m.tr][5] = b[m.tr][7];
    b[m.tr][7] = null;
  } else if (m.castle === "Q") {
    b[m.tr][3] = b[m.tr][0];
    b[m.tr][0] = null;
  }

  const castling = { ...st.castling };
  if (p.kind === "k") {
    if (p.color === "w") {
      castling.wK = false;
      castling.wQ = false;
    } else {
      castling.bK = false;
      castling.bQ = false;
    }
  }
  if (m.fr === 7 && m.fc === 0) castling.wQ = false;
  if (m.fr === 7 && m.fc === 7) castling.wK = false;
  if (m.fr === 0 && m.fc === 0) castling.bQ = false;
  if (m.fr === 0 && m.fc === 7) castling.bK = false;
  if (m.tr === 7 && m.tc === 0) castling.wQ = false;
  if (m.tr === 7 && m.tc === 7) castling.wK = false;
  if (m.tr === 0 && m.tc === 0) castling.bQ = false;
  if (m.tr === 0 && m.tc === 7) castling.bK = false;

  const ep: [number, number] | null =
    p.kind === "p" && Math.abs(m.tr - m.fr) === 2 ? [(m.fr + m.tr) / 2, m.fc] : null;

  return {
    next: {
      board: b,
      turn: st.turn === "w" ? "b" : "w",
      castling,
      ep,
      halfmove: p.kind === "p" || captured ? 0 : st.halfmove + 1,
    },
    captured,
  };
}

function legalMoves(st: ChessState): ChessMove[] {
  const raw = pseudoMoves(st).filter((m) => !inCheck(applyMove(st, m).next.board, st.turn));
  return raw.sort((a, b) => {
    const capA = st.board[a.tr][a.tc] ? VALS[st.board[a.tr][a.tc]!.kind] : 0;
    const capB = st.board[b.tr][b.tc] ? VALS[st.board[b.tr][b.tc]!.kind] : 0;
    return capB + (b.promo ? 800 : 0) - (capA + (a.promo ? 800 : 0));
  });
}

function posKey(st: ChessState): string {
  const rows = st.board
    .map((r) => r.map((sq) => (sq ? `${sq.color}${sq.kind}` : ".")).join(""))
    .join("/");
  const c = st.castling;
  const cStr = `${c.wK ? "K" : ""}${c.wQ ? "Q" : ""}${c.bK ? "k" : ""}${c.bQ ? "q" : ""}`;
  const epStr = st.ep ? `${st.ep[0]},${st.ep[1]}` : "-";
  return `${rows}|${st.turn}|${cStr}|${epStr}`;
}

function insufficientMaterial(b: Square[][]): boolean {
  const minors: Array<{ piece: ChessPiece; sqColor: number }> = [];
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const p = b[r][c];
      if (!p || p.kind === "k") continue;
      if (p.kind === "p" || p.kind === "r" || p.kind === "q") return false;
      minors.push({ piece: p, sqColor: (r + c) % 2 });
    }
  }
  if (minors.length <= 1) return true;
  if (
    minors.length === 2 &&
    minors[0].piece.kind === "b" &&
    minors[1].piece.kind === "b" &&
    minors[0].piece.color !== minors[1].piece.color &&
    minors[0].sqColor === minors[1].sqColor
  ) {
    return true;
  }
  return false;
}

function evalBoard(b: Square[][]): number {
  let score = 0;
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const p = b[r][c];
      if (!p) continue;
      const centerBonus = (3.5 - Math.abs(3.5 - r)) * 4 + (3.5 - Math.abs(3.5 - c)) * 4;
      const v = VALS[p.kind] + centerBonus;
      score += p.color === "b" ? v : -v;
    }
  }
  return score;
}

function alphabeta(st: ChessState, depth: number, alpha: number, beta: number, maxing: boolean): number {
  const moves = legalMoves(st);
  if (moves.length === 0) return inCheck(st.board, st.turn) ? (maxing ? -99999 - depth : 99999 + depth) : 0;
  if (depth === 0) return evalBoard(st.board);

  if (maxing) {
    let best = -Infinity;
    for (const m of moves) {
      best = Math.max(best, alphabeta(applyMove(st, m).next, depth - 1, alpha, beta, false));
      alpha = Math.max(alpha, best);
      if (alpha >= beta) break;
    }
    return best;
  } else {
    let best = Infinity;
    for (const m of moves) {
      best = Math.min(best, alphabeta(applyMove(st, m).next, depth - 1, alpha, beta, true));
      beta = Math.min(beta, best);
      if (alpha >= beta) break;
    }
    return best;
  }
}

interface ChessSnapshot {
  state: ChessState;
  posCounts: Record<string, number>;
  lastMove: { fr: number; fc: number; tr: number; tc: number } | null;
  capturedW: string[];
  capturedB: string[];
  moveLog: string[];
  gameOver: string | null;
  winnerColor: Color | "draw" | null;
}

interface ChessIntent {
  fr: number;
  fc: number;
  tr: number;
  tc: number;
  promoChoice?: PieceKind;
}

export function ChessGame({
  config,
  remote,
  onStatusChange,
  onCommentary,
  onMatchEnd,
}: GameComponentProps) {
  const [state, setState] = useState<ChessState>(() => createInitialState());
  const [posCounts, setPosCounts] = useState<Record<string, number>>(() => ({
    [posKey(createInitialState())]: 1,
  }));
  const [selected, setSelected] = useState<[number, number] | null>(null);
  const [lastMove, setLastMove] = useState<{ fr: number; fc: number; tr: number; tc: number } | null>(null);
  const [pendingPromo, setPendingPromo] = useState<ChessMove | null>(null);
  const [capturedW, setCapturedW] = useState<string[]>([]);
  const [capturedB, setCapturedB] = useState<string[]>([]);
  const [moveLog, setMoveLog] = useState<string[]>([]);
  const [gameOver, setGameOver] = useState<string | null>(null);
  const [winnerColor, setWinnerColor] = useState<Color | "draw" | null>(null);
  const [pieceMode, setPieceMode] = useState<"ascii" | "glyph">("ascii");
  const rngRef = useRef<(() => number) | null>(null);
  const remoteEndFiredRef = useRef(false);
  const guestHandlerRef = useRef<(act: ChessIntent) => void>(() => {});

  const moves = useMemo(() => legalMoves(state), [state]);
  const isCheck = useMemo(() => inCheck(state.board, state.turn), [state.board, state.turn]);
  const kingSquare = useMemo(() => (isCheck ? findKing(state.board, state.turn) : null), [isCheck, state.board, state.turn]);
  const isAiTurn = (config.opponent === "luna" || config.opponent === "ollama") && state.turn === "b" && !gameOver;
  const rawSeat = remote?.localSeat ?? 1;
  const isSpectator = Boolean(remote && rawSeat > 2);
  const localColor: Color = rawSeat === 2 ? "b" : "w";
  const p1Name = remote?.seats?.[1]?.name || (remote?.role === "host" ? "YOU" : remote?.peerName || "HOST");
  const p2Name = remote?.seats?.[2]?.name || (remote ? (rawSeat === 2 ? "YOU" : remote.peerName) : config.opponent === "friend" ? "BLACK" : "LUNA");
  const canLocalAct =
    !isAiTurn &&
    !gameOver &&
    !isSpectator &&
    (!remote || (remote.status === "connected" && state.turn === localColor));
  const canSelectBoard = canLocalAct && !pendingPromo;

  const { sendIntent, pushState } = useRemoteGameSync<ChessSnapshot, ChessIntent>({
    gameId: "chess",
    remote,
    getSnapshot: () => ({
      state,
      posCounts,
      lastMove,
      capturedW,
      capturedB,
      moveLog,
      gameOver,
      winnerColor,
    }),
    applySnapshot: (snap) => {
      setState(snap.state);
      setPosCounts(snap.posCounts);
      setLastMove(snap.lastMove);
      setCapturedW(snap.capturedW);
      setCapturedB(snap.capturedB);
      setMoveLog(snap.moveLog);
      setGameOver(snap.gameOver);
      setWinnerColor(snap.winnerColor);
      setSelected(null);
      setPendingPromo(null);
      sfx.click();
      if (snap.gameOver && snap.winnerColor && !remoteEndFiredRef.current) {
        remoteEndFiredRef.current = true;
        if (!isSpectator) {
          if (snap.winnerColor === "draw") {
            onMatchEnd?.({ kind: "draw" });
          } else {
            const won = snap.winnerColor === localColor;
            if (won) {
              emitAsciiFx("win");
              sfx.win();
            } else {
              sfx.lose();
            }
            onMatchEnd?.({ kind: won ? "win" : "lose" });
          }
        }
      }
    },
    onGuestIntent: (act, fromSeat) => {
      if (fromSeat !== 2) return;
      guestHandlerRef.current(act);
    },
  });

  useEffect(() => {
    if (gameOver) {
      onStatusChange(gameOver);
    } else {
      onStatusChange(
        remote
          ? isSpectator
            ? `SPECTATING · ${state.turn === "w" ? p1Name : p2Name} (${state.turn === "w" ? "WHITE" : "BLACK"})${isCheck ? " · CHECK!" : ""}`
            : `${state.turn === localColor ? "YOUR TURN" : `WAITING FOR ${remote.peerName}`} (${state.turn === "w" ? "WHITE" : "BLACK"})${isCheck ? " · CHECK!" : ""}`
          : `${state.turn === "w" ? "WHITE (GOLD)" : config.opponent === "friend" ? "BLACK (IVORY)" : "LUNA (BLACK)"} TO MOVE${isCheck ? " · CHECK!" : ""}`,
      );
    }
  }, [gameOver, state.turn, isCheck, config.opponent, remote, isSpectator, p1Name, p2Name, localColor, onStatusChange]);

  const commitHostMove = useCallback(
    (m: ChessMove, promoChoice?: PieceKind): string => {
      const movingPiece = state.board[m.fr][m.fc]!;
      const { next, captured } = applyMove(state, m, promoChoice);
      let nextCapW = capturedW;
      let nextCapB = capturedB;
      if (captured) {
        sfx.capture();
        emitAsciiFx("capture");
        const glyph = PIECE_CODES[captured.kind];
        if (captured.color === "w") {
          nextCapW = [...capturedW, glyph];
          setCapturedW(nextCapW);
        } else {
          nextCapB = [...capturedB, glyph];
          setCapturedB(nextCapB);
        }
      } else {
        sfx.click();
      }

      const files = "abcdefgh";
      const notation = m.castle
        ? m.castle === "K"
          ? "O-O"
          : "O-O-O"
        : `${PIECE_CODES[movingPiece.kind]} ${files[m.fc]}${8 - m.fr}->${files[m.tc]}${8 - m.tr}${
            promoChoice ? `=${promoChoice.toUpperCase()}` : ""
          }`;
      const nextLog = [notation, ...moveLog.slice(0, 15)];
      const nextLast = { fr: m.fr, fc: m.fc, tr: m.tr, tc: m.tc };
      setMoveLog(nextLog);
      setLastMove(nextLast);
      setState(next);
      const nextKey = posKey(next);
      const nextRep = (posCounts[nextKey] ?? 0) + 1;
      const nextCounts = { ...posCounts, [nextKey]: nextRep };
      setPosCounts(nextCounts);
      setSelected(null);
      setPendingPromo(null);

      let endMsg: string | null = null;
      let winSide: Color | "draw" | null = null;
      const nextMoves = legalMoves(next);
      const nextInCheck = inCheck(next.board, next.turn);
      if (nextMoves.length === 0) {
        if (nextInCheck) {
          const winnerLabel =
            remote
              ? state.turn === "w"
                ? remote.role === "host"
                  ? "WHITE (YOU)"
                  : `WHITE (${p1Name})`
                : rawSeat === 2
                  ? "BLACK (YOU)"
                  : `BLACK (${p2Name})`
              : state.turn === "w"
                ? "WHITE"
                : config.opponent === "friend"
                  ? "BLACK"
                  : "LUNA";
          endMsg = `CHECKMATE! ${winnerLabel} WINS!`;
          winSide = state.turn;
        } else {
          endMsg = "STALEMATE — DRAW";
          winSide = "draw";
        }
      } else if (insufficientMaterial(next.board)) {
        endMsg = "DRAW — INSUFFICIENT MATERIAL";
        winSide = "draw";
      } else if (next.halfmove >= 100) {
        endMsg = "DRAW — 50-MOVE RULE";
        winSide = "draw";
      } else if (nextRep >= 3) {
        endMsg = "DRAW — THREEFOLD REPETITION";
        winSide = "draw";
      }

      if (endMsg) {
        setGameOver(endMsg);
        setWinnerColor(winSide);
        pushState({
          state: next,
          posCounts: nextCounts,
          lastMove: nextLast,
          capturedW: nextCapW,
          capturedB: nextCapB,
          moveLog: nextLog,
          gameOver: endMsg,
          winnerColor: winSide,
        });
        if (winSide === "draw") {
          onMatchEnd?.({ kind: "draw" });
        } else {
          const localWon = remote ? winSide === localColor : winSide === "w" || config.opponent === "friend";
          if (localWon) {
            emitAsciiFx("win");
            sfx.win();
          } else {
            sfx.lose();
          }
          onMatchEnd?.({ kind: localWon ? "win" : "lose" });
        }
        return endMsg;
      }

      pushState({
        state: next,
        posCounts: nextCounts,
        lastMove: nextLast,
        capturedW: nextCapW,
        capturedB: nextCapB,
        moveLog: nextLog,
        gameOver: null,
        winnerColor: null,
      });
      if (nextInCheck) return `${notation} — Check!`;
      if (captured) return `Captured with ${notation}.`;
      return `Played ${notation}.`;
    },
    [state, posCounts, capturedW, capturedB, moveLog, config.opponent, remote, p1Name, p2Name, rawSeat, localColor, onMatchEnd, pushState],
  );

  useEffect(() => {
    guestHandlerRef.current = (act) => {
      if (state.turn !== "b" || gameOver) return;
      const validPromo =
        act.promoChoice && (["q", "r", "b", "n"] as readonly PieceKind[]).includes(act.promoChoice)
          ? act.promoChoice
          : undefined;
      const legal = moves.find(
        (m) =>
          m.fr === act.fr &&
          m.fc === act.fc &&
          m.tr === act.tr &&
          m.tc === act.tc &&
          (m.promo ? Boolean(validPromo) : !validPromo),
      );
      if (legal) commitHostMove(legal, validPromo);
    };
  }, [state.turn, gameOver, moves, commitHostMove]);

  const commitMove = useCallback(
    (m: ChessMove, promoChoice?: PieceKind): string => {
      if (!canLocalAct) return "";
      if (remote && remote.role === "guest") {
        sendIntent({ fr: m.fr, fc: m.fc, tr: m.tr, tc: m.tc, promoChoice });
        setSelected(null);
        setPendingPromo(null);
        return "Sent move.";
      }
      return commitHostMove(m, promoChoice);
    },
    [remote, canLocalAct, sendIntent, commitHostMove],
  );

  useEffect(() => {
    if (!isAiTurn || moves.length === 0) return;
    if (!rngRef.current) rngRef.current = getMatchRng("chess");
    const rng = rngRef.current;
    const timer = setTimeout(() => {
      let chosen = moves[0];
      if (config.difficulty === "casual" && rng() < 0.45) {
        chosen = moves[Math.floor(rng() * moves.length)];
      } else {
        const depth = config.difficulty === "casual" ? 1 : config.difficulty === "tactical" ? 2 : 3;
        let alpha = -Infinity;
        for (const m of moves) {
          const score = alphabeta(applyMove(state, m).next, depth - 1, alpha, Infinity, false);
          if (score > alpha) {
            alpha = score;
            chosen = m;
          }
        }
      }
      const context = commitHostMove(chosen, chosen.promo);
      const mood: DialogueMood = context.includes("Checkmate")
        ? "win"
        : context.includes("Check!")
          ? "big_play"
          : context.includes("Captured")
            ? "capture"
            : "move";
      getOpponentComment(config, "Chess", context, mood).then(onCommentary);
    }, humanThinkMs(config.difficulty, "deep"));
    return () => clearTimeout(timer);
  }, [isAiTurn, moves, state, config, commitHostMove, onCommentary]);

  const selectedTargets = useMemo(() => {
    if (!selected) return [];
    return moves.filter((m) => m.fr === selected[0] && m.fc === selected[1]);
  }, [selected, moves]);

  useEffect(() => {
    if (!pendingPromo) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setPendingPromo(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pendingPromo]);

  const files = ["a", "b", "c", "d", "e", "f", "g", "h"];
  const flipBoard = Boolean(remote && remote.localSeat === 2);
  const rowIndices = flipBoard ? [7, 6, 5, 4, 3, 2, 1, 0] : [0, 1, 2, 3, 4, 5, 6, 7];
  const colIndices = flipBoard ? [7, 6, 5, 4, 3, 2, 1, 0] : [0, 1, 2, 3, 4, 5, 6, 7];

  return (
    <div className="flex flex-col lg:flex-row items-center justify-center gap-6 w-full">
      <div className="relative border border-[#3a3220] bg-[#070707]/90 p-1.5 sm:p-3">
        {/* ASCII Box-Drawn Board Header */}
        <div className="flex items-center justify-between text-[10px] text-[#f5c451]/80 pb-1.5 border-b border-[#252218] mb-2">
          <span>╔══ CHESS BOARD · 8×8 ══╗</span>
          <button
            type="button"
            onClick={() => {
              sfx.click();
              setPieceMode((m) => (m === "ascii" ? "glyph" : "ascii"));
            }}
            className="border border-[#3a3220] px-2 py-0.5 text-[10px] text-[#e2dfd5] hover:border-[#f5c451] cursor-pointer"
          >
            {pieceMode === "ascii" ? "[ ART: ASCII ]" : "[ ART: GLYPH ]"}
          </button>
        </div>

        <div className="flex">
          <div className="flex flex-col justify-around pr-1 sm:pr-2 text-[10px] sm:text-[11px] text-[#6b7280] select-none">
            {rowIndices.map((r) => (
              <span key={r} className="h-9 sm:h-13 md:h-[60px] flex items-center">{8 - r}</span>
            ))}
          </div>
          <div>
            <div className="grid grid-cols-8 gap-0.5">
              {rowIndices.map((r) =>
                colIndices.map((c) => {
                  const sq = state.board[r][c];
                  const dark = (r + c) % 2 === 1;
                  const isSel = selected && selected[0] === r && selected[1] === c;
                  const isLast =
                    lastMove &&
                    ((lastMove.fr === r && lastMove.fc === c) || (lastMove.tr === r && lastMove.tc === c));
                  const isKingCheck = kingSquare && kingSquare[0] === r && kingSquare[1] === c;
                  const target = selectedTargets.find((m) => m.tr === r && m.tc === c);
                  const canPick = canLocalAct && sq?.color === state.turn;
                  const isCaptureTarget = Boolean(target && sq);

                  return (
                    <button
                      key={`${r}-${c}`}
                      type="button"
                      aria-label={`${files[c]}${8 - r}${sq ? ` ${sq.color === "w" ? "White" : "Black"} ${sq.kind}` : ""}`}
                      onClick={() => {
                        if (!canSelectBoard) return;
                        if (target) {
                          if (target.promo) {
                            setPendingPromo(target);
                          } else {
                            commitMove(target);
                          }
                        } else if (canPick) {
                          sfx.click();
                          setSelected([r, c]);
                        } else {
                          setSelected(null);
                        }
                      }}
                      className={`relative w-9 h-9 sm:w-13 sm:h-13 md:w-[60px] md:h-[60px] border flex items-center justify-center transition-all ${
                        target || canPick ? "cursor-pointer hover:scale-[1.04] active:scale-95" : "cursor-default"
                      } ${isKingCheck ? "ring-2 ring-[#ef4444]" : ""}`}
                      style={{
                        backgroundColor: isKingCheck
                          ? "rgba(239,68,68,0.3)"
                          : isSel
                            ? "rgba(245,196,81,0.22)"
                            : isCaptureTarget
                              ? "rgba(251,113,133,0.18)"
                              : target
                                ? "rgba(245,196,81,0.11)"
                                : isLast
                                  ? "rgba(245,196,81,0.07)"
                                  : dark
                                    ? "#101218"
                                    : "#070707",
                        borderColor: isKingCheck
                          ? "#ef4444"
                          : isSel
                            ? "#f5c451"
                            : isCaptureTarget
                              ? "#fb7185"
                              : target
                                ? "rgba(245,196,81,0.65)"
                                : "#1e212b",
                        color:
                          sq?.color === "w"
                            ? "#f5c451"
                            : sq?.color === "b"
                              ? "#7dd3fc"
                              : isCaptureTarget
                                ? "#fb7185"
                                : target
                                  ? "#f5c451"
                                  : "#2d3242",
                      }}
                    >
                      {/* Subtle ASCII dither backdrop on dark empty squares */}
                      {!sq && !target && dark && (
                        <span className="text-[10px] opacity-25 select-none pointer-events-none">░░</span>
                      )}
                      {sq ? (
                        pieceMode === "ascii" ? (
                          <pre className="text-[8px] sm:text-[10px] md:text-[11px] leading-none font-bold whitespace-pre select-none">
                            {ASCII_PIECES[sq.kind].join("\n")}
                          </pre>
                        ) : (
                          <ChessPieceSvg
                            kind={sq.kind}
                            className="w-6 h-6 sm:w-9 sm:h-9 md:w-11 md:h-11 drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)]"
                          />
                        )
                      ) : target ? (
                        <span className="text-xs sm:text-sm font-bold">[·]</span>
                      ) : null}
                    </button>
                  );
                }),
              )}
            </div>
            <div className="grid grid-cols-8 gap-0.5 pt-1 text-[10px] sm:text-[11px] text-[#6b7280] text-center select-none">
              {colIndices.map((c) => (
                <span key={files[c]}>{files[c]}</span>
              ))}
            </div>
          </div>
        </div>

        {pendingPromo && (
          <div className="absolute inset-0 bg-black/85 flex flex-col items-center justify-center gap-3 z-10">
            <span className="text-xs font-bold text-[#f5c451]">PROMOTE PAWN TO:</span>
            <div className="flex gap-2">
              {(
                [
                  ["q", "Queen"],
                  ["r", "Rook"],
                  ["b", "Bishop"],
                  ["n", "Knight"],
                ] as const
              ).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  aria-label={`Promote pawn to ${label}`}
                  title={label}
                  onClick={() => commitMove(pendingPromo, k)}
                  style={{ color: state.turn === "w" ? "#f5c451" : "#7dd3fc" }}
                  className="w-12 h-12 border border-[#f5c451] bg-[#09090d] hover:bg-[#f5c451]/15 cursor-pointer flex items-center justify-center"
                >
                  <ChessPieceSvg kind={k} className="w-7 h-7" />
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => setPendingPromo(null)}
              className="text-[11px] text-[#a3a3a3] hover:text-[#ededed] border border-[#2e2e2e] px-3 py-1 cursor-pointer"
            >
              [ CANCEL ]
            </button>
          </div>
        )}
      </div>

      {/* Tactical Side Console */}
      <div className="w-full max-w-xs border border-[#242424] bg-[#070707]/90 p-4 text-xs space-y-4">
        <div className="text-[10px] text-[#7a7a7a] tracking-widest border-b border-[#1c202c] pb-2">
          ┌── MATCH SUMMARY ──┐
        </div>
        <div className="flex items-center justify-between text-[11px]">
          <span className="text-[#f5c451] font-bold">WHITE · GOLD</span>
          <span className="text-[#7dd3fc] font-bold">BLACK · CYAN</span>
        </div>
        <div>
          <div className="text-[10px] text-[#7a7a7a] mb-1">CAPTURED PIECES</div>
          <div className="text-sm text-[#7dd3fc] min-h-5">{capturedB.join(" ") || "—"}</div>
          <div className="text-sm text-[#f5c451] min-h-5">{capturedW.join(" ") || "—"}</div>
        </div>
        <div className="text-[11px] text-[#f5c451] font-bold border-b border-[#242424] pb-1.5">
          MOVE LOG
        </div>
        <div className="space-y-1 max-h-60 overflow-y-auto text-[#a3a3a3]">
          {moveLog.length === 0 ? (
            <div className="opacity-50">Waiting for 1. White...</div>
          ) : (
            moveLog.map((m, i) => <div key={i}>{m}</div>)
          )}
        </div>
      </div>
    </div>
  );
}
