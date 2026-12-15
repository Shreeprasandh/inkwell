"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { GameComponentProps, SeatNumber } from "@/lib/ai/types";
import { getOpponentComment } from "@/lib/ai/ollamaClient";
import { humanThinkMs } from "@/lib/ai/timing";
import { emitAsciiFx, emitHudState } from "@/lib/ascii/fx";
import { useCanvasStage } from "@/lib/ascii/useCanvasStage";
import {
  areAdjacent,
  clonePrismBoard,
  createPrismBoard,
  findAllValidMoves,
  isValidSwap,
  pickBestPrismMove,
  PRISM_COLS,
  PRISM_ROWS,
  PRISM_SPECS,
  resolveSwap,
  type BeamEffect,
  type CascadeStep,
  type PrismBoard,
  type PrismGameMode,
  type PrismMove,
  type PrismTile,
} from "@/lib/games/prismCascadeEngine";
import { getMatchRng } from "@/lib/games/rng";
import { useRemoteGameSync } from "@/lib/net/useRemoteGameSync";
import { triggerHaptic, useWakeLock } from "@/lib/platform/device";
import { sfx } from "@/lib/sound/sfx";

const CANVAS_W = 520;
const CANVAS_H = 544;
const BOARD_PAD = 18;
const CELL = Math.floor((CANVAS_W - BOARD_PAD * 2) / PRISM_COLS); // 60px
const BOARD_ORIGIN_X = Math.floor((CANVAS_W - CELL * PRISM_COLS) / 2);
const BOARD_ORIGIN_Y = 20;

const CLASSIC_MOVES = 30;
const BLITZ_SEC = 90;
const DUEL_MOVES_PER_PLAYER = 12;

interface ShardParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: string;
  life: number;
  maxLife: number;
}

interface FloatText {
  x: number;
  y: number;
  text: string;
  color: string;
  life: number;
  maxLife: number;
}

type AnimState =
  | { kind: "idle" }
  | {
      kind: "swap-invalid";
      r1: number;
      c1: number;
      r2: number;
      c2: number;
      t: number;
      dur: number;
    }
  | {
      kind: "swap-valid";
      r1: number;
      c1: number;
      r2: number;
      c2: number;
      t: number;
      dur: number;
      steps: CascadeStep[];
      finalBoard: PrismBoard;
      onDone: () => void;
    }
  | {
      kind: "step-clear";
      stepIdx: number;
      steps: CascadeStep[];
      boardBefore: PrismBoard;
      finalBoard: PrismBoard;
      t: number;
      dur: number;
      onDone: () => void;
    }
  | {
      kind: "step-fall";
      stepIdx: number;
      steps: CascadeStep[];
      finalBoard: PrismBoard;
      t: number;
      dur: number;
      onDone: () => void;
    };

interface PrismRemoteSnapshot {
  board: PrismBoard;
  turn: 1 | 2;
  scores: [number, number];
  movesLeft: [number, number];
  over: boolean;
  banner: string;
  lastSwap?: { r1: number; c1: number; r2: number; c2: number; bySeat: 1 | 2; pts: number; bonus: boolean };
}

interface PrismGuestIntent {
  r1: number;
  c1: number;
  r2: number;
  c2: number;
}

function easeOutCubic(t: number): number {
  const u = Math.max(0, Math.min(1, t));
  return 1 - (1 - u) * (1 - u) * (1 - u);
}

function drawPolygon(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  sides: number,
  rotRad: number,
) {
  ctx.beginPath();
  for (let i = 0; i < sides; i++) {
    const a = rotRad + (i * Math.PI * 2) / sides;
    const x = cx + Math.cos(a) * radius;
    const y = cy + Math.sin(a) * radius;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

function drawStar(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  outerR: number,
  innerR: number,
  points: number,
) {
  ctx.beginPath();
  for (let i = 0; i < points * 2; i++) {
    const r = i % 2 === 0 ? outerR : innerR;
    const a = -Math.PI / 2 + (i * Math.PI) / points;
    const x = cx + Math.cos(a) * r;
    const y = cy + Math.sin(a) * r;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

function drawGem(
  ctx: CanvasRenderingContext2D,
  tile: PrismTile,
  cx: number,
  cy: number,
  scale: number,
  clock: number,
  isSelected: boolean,
  isHint: boolean,
) {
  const r = CELL * 0.36 * scale;
  if (r <= 1) return;

  ctx.save();
  ctx.translate(cx, cy);

  if (isSelected) {
    const pulse = 1 + Math.sin(clock * 10) * 0.06;
    ctx.scale(pulse, pulse);
    ctx.strokeStyle = "#f5d796";
    ctx.lineWidth = 2.2;
    ctx.strokeRect(-CELL * 0.44, -CELL * 0.44, CELL * 0.88, CELL * 0.88);
  } else if (isHint) {
    const pulse = 0.5 + 0.5 * Math.sin(clock * 7);
    ctx.strokeStyle = `rgba(245, 215, 150, ${0.35 + pulse * 0.55})`;
    ctx.lineWidth = 2;
    ctx.strokeRect(-CELL * 0.43, -CELL * 0.43, CELL * 0.86, CELL * 0.86);
  }

  if (tile.special === "prism") {
    // Chromatic Prism Crystal — rotating faceted octagon with concentric rings
    const spin = clock * 1.4;
    const hues = ["#f43f5e", "#f59e0b", "#10b981", "#38bdf8", "#c084fc", "#fb923c"];
    drawPolygon(ctx, 0, 0, r * 1.08, 8, spin);
    ctx.fillStyle = "#0f172a";
    ctx.fill();
    ctx.lineWidth = 2.2;
    ctx.strokeStyle = "#f8fafc";
    ctx.stroke();

    for (let i = 0; i < 6; i++) {
      const a0 = spin + (i * Math.PI) / 3;
      const a1 = a0 + Math.PI / 3;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(Math.cos(a0) * r * 0.86, Math.sin(a0) * r * 0.86);
      ctx.lineTo(Math.cos(a1) * r * 0.86, Math.sin(a1) * r * 0.86);
      ctx.closePath();
      ctx.fillStyle = hues[i];
      ctx.fill();
    }
    drawPolygon(ctx, 0, 0, r * 0.42, 4, -spin * 1.5);
    ctx.fillStyle = "#ffffff";
    ctx.fill();
    ctx.restore();
    return;
  }

  const spec = PRISM_SPECS[tile.color] ?? PRISM_SPECS[0];

  // Outer silhouette per shape (distinct for colorblind clarity)
  if (spec.shape === "diamond") {
    drawPolygon(ctx, 0, 0, r * 1.06, 4, -Math.PI / 2);
  } else if (spec.shape === "hex") {
    drawPolygon(ctx, 0, 0, r * 1.0, 6, -Math.PI / 6);
  } else if (spec.shape === "triangle") {
    drawPolygon(ctx, 0, 2, r * 1.12, 3, -Math.PI / 2);
  } else if (spec.shape === "square") {
    const s = r * 1.58;
    ctx.beginPath();
    ctx.roundRect(-s / 2, -s / 2, s, s, 6);
  } else if (spec.shape === "orb") {
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.94, 0, Math.PI * 2);
  } else {
    drawStar(ctx, 0, 0, r * 1.08, r * 0.56, 5);
  }

  ctx.fillStyle = spec.fill;
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = spec.rim;
  ctx.stroke();

  // Inner luminous facet
  if (spec.shape === "diamond") {
    drawPolygon(ctx, 0, -2, r * 0.56, 4, -Math.PI / 2);
  } else if (spec.shape === "hex") {
    drawPolygon(ctx, 0, -1, r * 0.54, 6, -Math.PI / 6);
  } else if (spec.shape === "triangle") {
    drawPolygon(ctx, 0, 2, r * 0.54, 3, -Math.PI / 2);
  } else if (spec.shape === "square") {
    const s = r * 0.84;
    ctx.beginPath();
    ctx.roundRect(-s / 2, -s / 2 - 1, s, s, 3);
  } else if (spec.shape === "orb") {
    ctx.beginPath();
    ctx.arc(-r * 0.2, -r * 0.22, r * 0.36, 0, Math.PI * 2);
  } else {
    drawStar(ctx, 0, 0, r * 0.52, r * 0.28, 5);
  }
  ctx.fillStyle = spec.hi;
  ctx.globalAlpha = 0.62;
  ctx.fill();
  ctx.globalAlpha = 1;

  // Special overlays
  if (tile.special === "line-h" || tile.special === "line-v") {
    const pulse = 0.72 + 0.28 * Math.sin(clock * 8);
    ctx.strokeStyle = `rgba(255,255,255,${pulse})`;
    ctx.lineWidth = 2.6;
    if (tile.special === "line-h") {
      ctx.beginPath();
      ctx.moveTo(-r * 0.95, 0);
      ctx.lineTo(r * 0.95, 0);
      // Left/right chevrons
      ctx.moveTo(-r * 0.58, -r * 0.32);
      ctx.lineTo(-r * 0.96, 0);
      ctx.lineTo(-r * 0.58, r * 0.32);
      ctx.moveTo(r * 0.58, -r * 0.32);
      ctx.lineTo(r * 0.96, 0);
      ctx.lineTo(r * 0.58, r * 0.32);
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.moveTo(0, -r * 0.95);
      ctx.lineTo(0, r * 0.95);
      ctx.moveTo(-r * 0.32, -r * 0.58);
      ctx.lineTo(0, -r * 0.96);
      ctx.lineTo(r * 0.32, -r * 0.58);
      ctx.moveTo(-r * 0.32, r * 0.58);
      ctx.lineTo(0, r * 0.96);
      ctx.lineTo(r * 0.32, r * 0.58);
      ctx.stroke();
    }
  } else if (tile.special === "radial-bomb") {
    const pulse = 0.8 + 0.2 * Math.sin(clock * 11);
    ctx.strokeStyle = "#fef08a";
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.62 * pulse, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.24, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();
}

export function PrismCascadeGame({
  config,
  remote,
  onStatusChange,
  onCommentary,
  onMatchEnd,
  onScoreChange,
}: GameComponentProps) {
  const initialMode: PrismGameMode =
    remote || config.opponent === "friend" ? "duel" : "classic";

  const [mode, setMode] = useState<PrismGameMode>(initialMode);
  const [phase, setPhase] = useState<"playing" | "over">("playing");
  const [turn, setTurn] = useState<1 | 2>(1);
  const [scores, setScores] = useState<[number, number]>([0, 0]);
  const [movesLeft, setMovesLeft] = useState<[number, number]>(
    initialMode === "duel"
      ? [DUEL_MOVES_PER_PLAYER, DUEL_MOVES_PER_PLAYER]
      : [CLASSIC_MOVES, 0],
  );
  const [blitzTime, setBlitzTime] = useState(BLITZ_SEC);
  const [bestCascade, setBestCascade] = useState(0);
  const [banner, setBanner] = useState("SWAP ADJACENT PRISMS");

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [initState] = useState(() => {
    const rng = getMatchRng("prism-cascade");
    const init = createPrismBoard(rng, 1);
    return { rng, board: init.board, nextId: init.nextId };
  });
  const rngRef = useRef<() => number>(initState.rng);
  const nextIdRef = useRef(initState.nextId);
  const boardRef = useRef<PrismBoard>(initState.board);

  const modeRef = useRef<PrismGameMode>(initialMode);
  const phaseRef = useRef<"playing" | "over">("playing");
  const turnRef = useRef<1 | 2>(1);
  const scoresRef = useRef<[number, number]>([0, 0]);
  const movesRef = useRef<[number, number]>(
    initialMode === "duel"
      ? [DUEL_MOVES_PER_PLAYER, DUEL_MOVES_PER_PLAYER]
      : [CLASSIC_MOVES, 0],
  );
  const blitzRef = useRef(BLITZ_SEC);
  const bestCascadeRef = useRef(0);
  const bannerRef = useRef("SWAP ADJACENT PRISMS");

  const selectedRef = useRef<[number, number] | null>(null);
  const cursorRef = useRef<[number, number]>([3, 3]);
  const dragOriginRef = useRef<{ r: number; c: number; x: number; y: number; fired: boolean } | null>(null);
  const animRef = useRef<AnimState>({ kind: "idle" });
  const shardsRef = useRef<ShardParticle[]>([]);
  const floatsRef = useRef<FloatText[]>([]);
  const clockRef = useRef(0);
  const idleTimeRef = useRef(0);
  const hintRef = useRef<PrismMove | null>(null);
  const remoteEndFiredRef = useRef(false);
  const aiTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pushRef = useRef<(snap?: PrismRemoteSnapshot) => void>(() => {});

  const isDuelMode = mode === "duel";
  const p1Name = remote ? (remote.role === "host" ? "YOU" : remote.peerName) : "P1";
  const p2Name = remote
    ? remote.role === "guest"
      ? "YOU"
      : remote.peerName
    : config.opponent === "friend"
      ? "P2"
      : "LUNA";

  useWakeLock(phase === "playing");

  const spawnShardsForStep = useCallback((step: CascadeStep) => {
    for (const cl of step.cleared) {
      const cx = BOARD_ORIGIN_X + cl.c * CELL + CELL / 2;
      const cy = BOARD_ORIGIN_Y + cl.r * CELL + CELL / 2;
      const spec = PRISM_SPECS[cl.color] ?? PRISM_SPECS[0];
      const col = cl.special === "prism" ? "#ffffff" : spec.hi;
      for (let i = 0; i < 6; i++) {
        const ang = (Math.PI * 2 * i) / 6 + (cl.id % 7) * 0.25;
        const spd = 70 + ((cl.id * 19 + i * 37) % 115);
        shardsRef.current.push({
          x: cx,
          y: cy,
          vx: Math.cos(ang) * spd,
          vy: Math.sin(ang) * spd - 35,
          size: 3.5 + (i % 3) * 1.4,
          color: i % 2 === 0 ? col : spec.fill,
          life: 0,
          maxLife: 0.34 + (i % 3) * 0.08,
        });
      }
    }
    if (step.cleared.length > 0) {
      const avgX =
        step.cleared.reduce((acc, c) => acc + (BOARD_ORIGIN_X + c.c * CELL + CELL / 2), 0) /
        step.cleared.length;
      const avgY =
        step.cleared.reduce((acc, c) => acc + (BOARD_ORIGIN_Y + c.r * CELL + CELL / 2), 0) /
        step.cleared.length;
      floatsRef.current.push({
        x: Math.max(76, Math.min(CANVAS_W - 76, avgX)),
        y: Math.max(46, Math.min(CANVAS_H - 46, avgY)),
        text: step.comboKind
          ? `${step.comboKind} +${step.points}`
          : step.depth >= 2
            ? `${step.depth}× CASCADE +${step.points}`
            : `+${step.points}`,
        color: step.comboKind ? "#f5d796" : step.depth >= 2 ? "#6ee7b7" : "#f8fafc",
        life: 0,
        maxLife: 0.95,
      });
    }
  }, []);

  const triggerMatchEnd = useCallback(
    (finalScores: [number, number]) => {
      phaseRef.current = "over";
      setPhase("over");
      const m = modeRef.current;

      if (m !== "duel") {
        const s = finalScores[0];
        const won = s >= (m === "blitz" ? 2800 : 2500);
        if (won) {
          emitAsciiFx("win", { label: `SCORE ${s}` });
          sfx.win();
        } else {
          sfx.banner();
        }
        onMatchEnd?.({ kind: won ? "win" : "lose", score: s });
        return;
      }

      const [s1, s2] = finalScores;
      if (s1 === s2) {
        sfx.banner();
        onMatchEnd?.({ kind: "draw", score: s1 });
      if (!remote && config.opponent !== "friend") {
        getOpponentComment(config, "Prism Cascade", `Deadlocked at ${s1} points!`, "draw").then(
          onCommentary,
        );
      }
        return;
      }

      const winnerSeat: SeatNumber = s1 > s2 ? 1 : 2;
      const localSeat: SeatNumber = remote?.localSeat ?? 1;
      const localWon = remote
        ? winnerSeat === localSeat
        : winnerSeat === 1 || config.opponent === "friend";

      if (localWon) {
        emitAsciiFx("win", { label: `${Math.max(s1, s2)} PTS` });
        sfx.win();
      } else {
        sfx.lose();
      }
      onMatchEnd?.({ kind: localWon ? "win" : "lose", score: remote ? finalScores[localSeat - 1] : s1 });

      if (!remote && config.opponent !== "friend") {
        getOpponentComment(
          config,
          "Prism Cascade",
          winnerSeat === 2
            ? `Outscored you ${s2} to ${s1}!`
            : `You beat me ${s1} to ${s2} with clean cascades.`,
          winnerSeat === 2 ? "win" : "lose",
        ).then(onCommentary);
      }
    },
    [config, onCommentary, onMatchEnd, remote],
  );

  const startStepClear = useCallback(
    (
      steps: CascadeStep[],
      stepIdx: number,
      boardBefore: PrismBoard,
      finalBoard: PrismBoard,
      onDone: () => void,
    ) => {
      const step = steps[stepIdx];
      if (!step) {
        boardRef.current = finalBoard;
        animRef.current = { kind: "idle" };
        onDone();
        return;
      }

      const avgCol =
        step.cleared.length > 0
          ? step.cleared.reduce((acc, c) => acc + c.c, 0) / step.cleared.length
          : 3.5;
      const pan = (avgCol / (PRISM_COLS - 1)) * 2 - 1;
      sfx.cascade(step.depth, pan);
      if (step.comboKind) {
        sfx.combo(Math.max(3, step.depth + 2));
        emitAsciiFx("combo", { label: step.comboKind, shake: true });
        triggerHaptic([14, 18, 16]);
      } else if (step.depth >= 3) {
        emitAsciiFx("combo", { label: `${step.depth}× CASCADE!`, shake: true });
        triggerHaptic(12);
      } else {
        triggerHaptic(7);
      }

      spawnShardsForStep(step);
      animRef.current = {
        kind: "step-clear",
        stepIdx,
        steps,
        boardBefore,
        finalBoard,
        t: 0,
        dur: step.beams.length > 0 ? 0.21 : 0.16,
        onDone,
      };
    },
    [spawnShardsForStep],
  );

  const executeSwapInternal = useCallback(
    (r1: number, c1: number, r2: number, c2: number, actorSeat: 1 | 2) => {
      if (phaseRef.current !== "playing" || animRef.current.kind !== "idle") return;
      if (!areAdjacent(r1, c1, r2, c2)) return;

      idleTimeRef.current = 0;
      hintRef.current = null;
      selectedRef.current = null;

      if (!isValidSwap(boardRef.current, r1, c1, r2, c2)) {
        sfx.error();
        triggerHaptic(6);
        animRef.current = { kind: "swap-invalid", r1, c1, r2, c2, t: 0, dur: 0.17 };
        return;
      }

      const resolution = resolveSwap(
        boardRef.current,
        r1,
        c1,
        r2,
        c2,
        rngRef.current,
        nextIdRef.current,
      );
      if (!resolution.valid) return;
      nextIdRef.current = resolution.nextId;

      if (resolution.maxCascade > bestCascadeRef.current) {
        bestCascadeRef.current = resolution.maxCascade;
        setBestCascade(resolution.maxCascade);
      }

      // Compute post-swap scores, moves, and turn deterministically
      const nextScores: [number, number] = [...scoresRef.current] as [number, number];
      const nextMoves: [number, number] = [...movesRef.current] as [number, number];
      const idx = modeRef.current === "duel" ? actorSeat - 1 : 0;
      nextScores[idx] += resolution.totalScore;

      if (modeRef.current === "classic") {
        nextMoves[0] = Math.max(0, nextMoves[0] - 1);
      } else if (modeRef.current === "blitz") {
        // Big cascades add +1s in Blitz!
        if (resolution.maxCascade >= 3) {
          blitzRef.current = Math.min(BLITZ_SEC, blitzRef.current + 1);
          setBlitzTime(Math.ceil(blitzRef.current));
        }
      } else {
        // Duel mode
        nextMoves[idx] = Math.max(0, nextMoves[idx] - 1);
      }

      let nextTurn: 1 | 2 = actorSeat;
      let nextBanner =
        resolution.maxCascade >= 2
          ? `${resolution.maxCascade}× CASCADE (+${resolution.totalScore})`
          : `+${resolution.totalScore} PTS`;

      if (resolution.reshuffled) {
        nextBanner = "NO MOVES — BOARD RESHUFFLED";
        sfx.cardSlap();
      }

      let isOver = false;
      if (modeRef.current === "classic" && nextMoves[0] <= 0) {
        isOver = true;
        nextBanner = `RUN COMPLETE · ${nextScores[0]} PTS`;
      } else if (modeRef.current === "duel") {
        const otherIdx = idx === 0 ? 1 : 0;
        const canKeepTurn = resolution.bonusTurn && nextMoves[idx] > 0;
        if (nextMoves[0] <= 0 && nextMoves[1] <= 0) {
          isOver = true;
          nextBanner =
            nextScores[0] === nextScores[1]
              ? `DRAW · ${nextScores[0]} - ${nextScores[1]}`
              : nextScores[0] > nextScores[1]
                ? `${p1Name} WINS · ${nextScores[0]} - ${nextScores[1]}`
                : `${p2Name} WINS · ${nextScores[1]} - ${nextScores[0]}`;
        } else if (canKeepTurn) {
          nextTurn = actorSeat;
          nextBanner = `BONUS TURN! (+${resolution.totalScore})`;
          sfx.powerup();
        } else if (nextMoves[otherIdx] > 0) {
          nextTurn = actorSeat === 1 ? 2 : 1;
        } else {
          nextTurn = actorSeat;
        }
      }

      sfx.click();
      animRef.current = {
        kind: "swap-valid",
        r1,
        c1,
        r2,
        c2,
        t: 0,
        dur: 0.125,
        steps: resolution.steps,
        finalBoard: resolution.finalBoard,
        onDone: () => {
          scoresRef.current = nextScores;
          movesRef.current = nextMoves;
          turnRef.current = nextTurn;
          bannerRef.current = nextBanner;
          setScores(nextScores);
          setMovesLeft(nextMoves);
          setTurn(nextTurn);
          setBanner(nextBanner);
          onScoreChange?.(remote ? nextScores[(remote.localSeat ?? 1) - 1] : nextScores[0]);

          if (remote && remote.role === "host") {
            pushRef.current({
              board: resolution.finalBoard,
              turn: nextTurn,
              scores: nextScores,
              movesLeft: nextMoves,
              over: isOver,
              banner: nextBanner,
              lastSwap: {
                r1,
                c1,
                r2,
                c2,
                bySeat: actorSeat,
                pts: resolution.totalScore,
                bonus: resolution.bonusTurn,
              },
            });
          }

          if (isOver) {
            triggerMatchEnd(nextScores);
          } else if (
            !remote &&
            modeRef.current === "duel" &&
            config.opponent !== "friend" &&
            actorSeat === 2 &&
            resolution.maxCascade >= 2
          ) {
            getOpponentComment(
              config,
              "Prism Cascade",
              `Landed a ${resolution.maxCascade}x cascade for +${resolution.totalScore} points.`,
            ).then(onCommentary);
          }
        },
      };
    },
    [config, onCommentary, onScoreChange, p1Name, p2Name, remote, triggerMatchEnd],
  );

  const { sendIntent, pushState, localSeat, isSpectator } = useRemoteGameSync<
    PrismRemoteSnapshot,
    PrismGuestIntent
  >({
    gameId: "prism-cascade",
    remote,
    getSnapshot: () => ({
      board: boardRef.current,
      turn: turnRef.current,
      scores: scoresRef.current,
      movesLeft: movesRef.current,
      over: phaseRef.current === "over",
      banner: bannerRef.current,
    }),
    applySnapshot: (snap) => {
      boardRef.current = clonePrismBoard(snap.board);
      turnRef.current = snap.turn;
      scoresRef.current = [...snap.scores] as [number, number];
      movesRef.current = [...snap.movesLeft] as [number, number];
      bannerRef.current = snap.banner;
      animRef.current = { kind: "idle" };
      setTurn(snap.turn);
      setScores([...snap.scores] as [number, number]);
      setMovesLeft([...snap.movesLeft] as [number, number]);
      setBanner(snap.banner);
      onScoreChange?.(snap.scores[(remote?.localSeat ?? 1) - 1] ?? snap.scores[0]);
      if (snap.lastSwap) {
        sfx.cascade(snap.lastSwap.bonus ? 2 : 1);
        const cx = BOARD_ORIGIN_X + snap.lastSwap.c2 * CELL + CELL / 2;
        const cy = BOARD_ORIGIN_Y + snap.lastSwap.r2 * CELL + CELL / 2;
        floatsRef.current.push({
          x: Math.max(76, Math.min(CANVAS_W - 76, cx)),
          y: Math.max(46, Math.min(CANVAS_H - 46, cy)),
          text: snap.lastSwap.bonus
            ? `BONUS +${snap.lastSwap.pts}`
            : `+${snap.lastSwap.pts}`,
          color: snap.lastSwap.bonus ? "#f5d796" : "#6ee7b7",
          life: 0,
          maxLife: 0.9,
        });
      }
      if (snap.over && !remoteEndFiredRef.current) {
        remoteEndFiredRef.current = true;
        if (!isSpectator) triggerMatchEnd(snap.scores);
        else {
          phaseRef.current = "over";
          setPhase("over");
        }
      }
    },
    onGuestIntent: (act, fromSeat) => {
      if (
        fromSeat === 2 &&
        turnRef.current === 2 &&
        phaseRef.current === "playing" &&
        Number.isInteger(act.r1) &&
        Number.isInteger(act.c1) &&
        Number.isInteger(act.r2) &&
        Number.isInteger(act.c2)
      ) {
        executeSwapInternal(act.r1, act.c1, act.r2, act.c2, 2);
      }
    },
  });

  useEffect(() => {
    pushRef.current = pushState;
  }, [pushState]);

  const canHumanInteract = useCallback((): boolean => {
    if (phaseRef.current !== "playing" || animRef.current.kind !== "idle") return false;
    if (remote) {
      if (isSpectator || remote.status !== "connected") return false;
      return turnRef.current === localSeat;
    }
    if (modeRef.current === "duel" && config.opponent !== "friend" && turnRef.current === 2) {
      return false;
    }
    return true;
  }, [config.opponent, isSpectator, localSeat, remote]);

  const requestSwap = useCallback(
    (r1: number, c1: number, r2: number, c2: number) => {
      if (!canHumanInteract()) return;
      if (!areAdjacent(r1, c1, r2, c2)) return;

      if (remote && remote.role === "guest") {
        if (!isValidSwap(boardRef.current, r1, c1, r2, c2)) {
          sfx.error();
          animRef.current = { kind: "swap-invalid", r1, c1, r2, c2, t: 0, dur: 0.17 };
          return;
        }
        sendIntent({ r1, c1, r2, c2 });
        return;
      }

      const actor: 1 | 2 = modeRef.current === "duel" ? turnRef.current : 1;
      executeSwapInternal(r1, c1, r2, c2, actor);
    },
    [canHumanInteract, executeSwapInternal, remote, sendIntent],
  );

  const resetGame = useCallback(
    (nextMode: PrismGameMode = modeRef.current) => {
      if (aiTimerRef.current) clearTimeout(aiTimerRef.current);
      modeRef.current = nextMode;
      setMode(nextMode);
      rngRef.current = getMatchRng(`prism-cascade-${nextMode}`);
      const init = createPrismBoard(rngRef.current, 1);
      boardRef.current = init.board;
      nextIdRef.current = init.nextId;

      phaseRef.current = "playing";
      turnRef.current = 1;
      scoresRef.current = [0, 0];
      movesRef.current =
        nextMode === "duel"
          ? [DUEL_MOVES_PER_PLAYER, DUEL_MOVES_PER_PLAYER]
          : [CLASSIC_MOVES, 0];
      blitzRef.current = BLITZ_SEC;
      bestCascadeRef.current = 0;
      bannerRef.current =
        nextMode === "duel"
          ? "SHARED BOARD · MATCH-4 GRANTS BONUS TURN"
          : nextMode === "blitz"
            ? "90S BLITZ · 3× CASCADES ADD +1S"
            : "30 MOVES · FORGE LINE, BOMB & PRISM GEMS";

      selectedRef.current = null;
      animRef.current = { kind: "idle" };
      shardsRef.current = [];
      floatsRef.current = [];
      idleTimeRef.current = 0;
      hintRef.current = null;
      remoteEndFiredRef.current = false;

      setPhase("playing");
      setTurn(1);
      setScores([0, 0]);
      setMovesLeft(movesRef.current);
      setBlitzTime(BLITZ_SEC);
      setBestCascade(0);
      setBanner(bannerRef.current);
      onScoreChange?.(0);

      if (remote && remote.role === "host") {
        pushRef.current({
          board: init.board,
          turn: 1,
          scores: [0, 0],
          movesLeft: movesRef.current,
          over: false,
          banner: bannerRef.current,
        });
      }
    },
    [onScoreChange, remote],
  );

  // Status & HUD sync
  useEffect(() => {
    if (phase === "over") {
      onStatusChange(banner);
    } else if (mode === "duel") {
      if (remote) {
        onStatusChange(
          isSpectator
            ? `SPECTATING · ${turn === 1 ? p1Name : p2Name} TURN`
            : turn === localSeat
              ? `YOUR TURN · ${movesLeft[localSeat - 1]} MOVES LEFT`
              : `WAITING FOR ${remote.peerName}...`,
        );
      } else {
        onStatusChange(
          turn === 1
            ? `${p1Name} TURN · ${movesLeft[0]} MOVES LEFT`
            : config.opponent !== "friend"
              ? "LUNA ANALYZING CASCADES..."
              : `${p2Name} TURN · ${movesLeft[1]} MOVES LEFT`,
        );
      }
    } else if (mode === "blitz") {
      onStatusChange(`BLITZ · ${blitzTime}S LEFT · SCORE ${scores[0]}`);
    } else {
      onStatusChange(`CLASSIC · ${movesLeft[0]} MOVES LEFT · SCORE ${scores[0]}`);
    }

    emitHudState({
      intensity: Math.min(1, bestCascade / 5 + (mode === "blitz" && blitzTime <= 15 ? 0.35 : 0)),
      combo: bestCascade,
      buff: null,
      urgent: mode === "blitz" ? blitzTime <= 10 && phase === "playing" : mode === "classic" && movesLeft[0] <= 3 && phase === "playing",
    });
  }, [
    banner,
    bestCascade,
    blitzTime,
    config.opponent,
    isSpectator,
    localSeat,
    mode,
    movesLeft,
    onStatusChange,
    p1Name,
    p2Name,
    phase,
    remote,
    scores,
    turn,
  ]);

  // Luna AI turn driver in local Duel mode
  useEffect(() => {
    if (remote || mode !== "duel" || config.opponent === "friend") return;
    if (phase !== "playing" || turn !== 2) return;

    const thinkDelay = humanThinkMs(config.difficulty, "quick");
    aiTimerRef.current = setTimeout(() => {
      if (phaseRef.current !== "playing" || turnRef.current !== 2) return;
      if (animRef.current.kind !== "idle") return;
      const mv = pickBestPrismMove(boardRef.current, config.difficulty, rngRef.current);
      if (mv) {
        executeSwapInternal(mv.r1, mv.c1, mv.r2, mv.c2, 2);
      } else {
        boardRef.current = createPrismBoard(rngRef.current, nextIdRef.current).board;
      }
    }, thinkDelay);

    return () => {
      if (aiTimerRef.current) clearTimeout(aiTimerRef.current);
    };
  }, [config.difficulty, config.opponent, executeSwapInternal, mode, movesLeft, phase, remote, turn]);

  // Keyboard navigation & swap
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) return;

      const key = e.key.toLowerCase();
      if (key === "r" && phaseRef.current === "over" && (!remote || remote.role === "host")) {
        e.preventDefault();
        resetGame();
        return;
      }
      if (!canHumanInteract()) return;

      const [cr, cc] = cursorRef.current;
      let dr = 0;
      let dc = 0;
      if (key === "arrowup" || key === "w") dr = -1;
      else if (key === "arrowdown" || key === "s") dr = 1;
      else if (key === "arrowleft" || key === "a") dc = -1;
      else if (key === "arrowright" || key === "d") dc = 1;

      if (dr !== 0 || dc !== 0) {
        e.preventDefault();
        const nr = Math.max(0, Math.min(PRISM_ROWS - 1, cr + dr));
        const nc = Math.max(0, Math.min(PRISM_COLS - 1, cc + dc));
        if (selectedRef.current) {
          const [sr, sc] = selectedRef.current;
          if (areAdjacent(sr, sc, sr + dr, sc + dc)) {
            requestSwap(sr, sc, sr + dr, sc + dc);
            cursorRef.current = [sr + dr, sc + dc];
          }
          selectedRef.current = null;
        } else {
          cursorRef.current = [nr, nc];
        }
      } else if (key === " " || key === "enter") {
        e.preventDefault();
        if (
          selectedRef.current &&
          selectedRef.current[0] === cr &&
          selectedRef.current[1] === cc
        ) {
          selectedRef.current = null;
        } else {
          selectedRef.current = [cr, cc];
          sfx.click();
        }
      } else if (key === "escape") {
        selectedRef.current = null;
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [canHumanInteract, remote, requestSwap, resetGame]);

  // Pointer drag-swap & tap-tap
  const pointerToCell = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const lx = ((clientX - rect.left) / rect.width) * CANVAS_W;
    const ly = ((clientY - rect.top) / rect.height) * CANVAS_H;
    const c = Math.floor((lx - BOARD_ORIGIN_X) / CELL);
    const r = Math.floor((ly - BOARD_ORIGIN_Y) / CELL);
    if (r < 0 || r >= PRISM_ROWS || c < 0 || c >= PRISM_COLS) return null;
    return { r, c, lx, ly };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!canHumanInteract()) return;
    const hit = pointerToCell(e.clientX, e.clientY);
    if (!hit) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    cursorRef.current = [hit.r, hit.c];
    dragOriginRef.current = { r: hit.r, c: hit.c, x: hit.lx, y: hit.ly, fired: false };

    if (selectedRef.current) {
      const [sr, sc] = selectedRef.current;
      if (sr === hit.r && sc === hit.c) {
        selectedRef.current = null;
      } else if (areAdjacent(sr, sc, hit.r, hit.c)) {
        dragOriginRef.current.fired = true;
        requestSwap(sr, sc, hit.r, hit.c);
      } else {
        selectedRef.current = [hit.r, hit.c];
        sfx.click();
      }
    } else {
      selectedRef.current = [hit.r, hit.c];
      sfx.click();
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const origin = dragOriginRef.current;
    if (!origin || origin.fired || !canHumanInteract()) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const lx = ((e.clientX - rect.left) / rect.width) * CANVAS_W;
    const ly = ((e.clientY - rect.top) / rect.height) * CANVAS_H;
    const dx = lx - origin.x;
    const dy = ly - origin.y;
    const threshold = CELL * 0.36;
    if (Math.hypot(dx, dy) < threshold) return;

    origin.fired = true;
    const dr = Math.abs(dy) > Math.abs(dx) ? Math.sign(dy) : 0;
    const dc = Math.abs(dx) >= Math.abs(dy) ? Math.sign(dx) : 0;
    const nr = origin.r + dr;
    const nc = origin.c + dc;
    if (areAdjacent(origin.r, origin.c, nr, nc)) {
      requestSwap(origin.r, origin.c, nr, nc);
    }
  };

  const handlePointerUp = () => {
    dragOriginRef.current = null;
  };

  // Main 60fps render & animation loop
  useCanvasStage(canvasRef, {
    width: CANVAS_W,
    height: CANVAS_H,
    paused: false,
    onFrame: (ctx, dt) => {
    clockRef.current += dt;
    const clock = clockRef.current;

    // Blitz countdown timer
    if (modeRef.current === "blitz" && phaseRef.current === "playing") {
      const prevSec = Math.ceil(blitzRef.current);
      blitzRef.current = Math.max(0, blitzRef.current - dt);
      const nextSec = Math.ceil(blitzRef.current);
      if (nextSec !== prevSec) setBlitzTime(nextSec);
      if (blitzRef.current <= 0 && animRef.current.kind === "idle") {
        bannerRef.current = `TIME UP · ${scoresRef.current[0]} PTS`;
        setBanner(bannerRef.current);
        triggerMatchEnd(scoresRef.current);
      }
    }

    // Idle hint detection after 4.5s
    if (phaseRef.current === "playing" && animRef.current.kind === "idle") {
      idleTimeRef.current += dt;
      if (idleTimeRef.current >= 4.5 && !hintRef.current) {
        const moves = findAllValidMoves(boardRef.current);
        hintRef.current = moves[0] ?? null;
      }
    } else {
      idleTimeRef.current = 0;
      hintRef.current = null;
    }

    // Advance animation state machine
    const anim = animRef.current;
    if (anim.kind === "swap-invalid") {
      anim.t += dt;
      if (anim.t >= anim.dur) {
        animRef.current = { kind: "idle" };
      }
    } else if (anim.kind === "swap-valid") {
      anim.t += dt;
      if (anim.t >= anim.dur) {
        // Apply visual swap before first clear step
        const swapped = clonePrismBoard(boardRef.current);
        const tmp = swapped[anim.r1][anim.c1];
        swapped[anim.r1][anim.c1] = swapped[anim.r2][anim.c2];
        swapped[anim.r2][anim.c2] = tmp;
        boardRef.current = swapped;
        startStepClear(anim.steps, 0, swapped, anim.finalBoard, anim.onDone);
      }
    } else if (anim.kind === "step-clear") {
      anim.t += dt;
      if (anim.t >= anim.dur) {
        const step = anim.steps[anim.stepIdx];
        boardRef.current = step.boardAfter;
        animRef.current = {
          kind: "step-fall",
          stepIdx: anim.stepIdx,
          steps: anim.steps,
          finalBoard: anim.finalBoard,
          t: 0,
          dur: 0.165,
          onDone: anim.onDone,
        };
      }
    } else if (anim.kind === "step-fall") {
      anim.t += dt;
      if (anim.t >= anim.dur) {
        const nextIdx = anim.stepIdx + 1;
        if (nextIdx < anim.steps.length) {
          startStepClear(
            anim.steps,
            nextIdx,
            boardRef.current,
            anim.finalBoard,
            anim.onDone,
          );
        } else {
          boardRef.current = anim.finalBoard;
          animRef.current = { kind: "idle" };
          anim.onDone();
        }
      }
    }

    // Update particles & floating text
    const shards = shardsRef.current;
    for (let i = shards.length - 1; i >= 0; i--) {
      const p = shards[i];
      p.life += dt;
      if (p.life >= p.maxLife) {
        shards.splice(i, 1);
      } else {
        p.vy += 320 * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
      }
    }
    const floats = floatsRef.current;
    for (let i = floats.length - 1; i >= 0; i--) {
      const f = floats[i];
      f.life += dt;
      if (f.life >= f.maxLife) floats.splice(i, 1);
      else f.y -= 36 * dt;
    }

    // === RENDER ===
    ctx.fillStyle = "#070a0f";
    ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

    // Subtle framed prism tray
    const boardW = CELL * PRISM_COLS;
    const boardH = CELL * PRISM_ROWS;
    ctx.fillStyle = "#0c121c";
    ctx.fillRect(BOARD_ORIGIN_X - 6, BOARD_ORIGIN_Y - 6, boardW + 12, boardH + 12);
    ctx.strokeStyle = "#1f2b3d";
    ctx.lineWidth = 1.5;
    ctx.strokeRect(BOARD_ORIGIN_X - 6, BOARD_ORIGIN_Y - 6, boardW + 12, boardH + 12);

    // Checkerboard cells
    for (let r = 0; r < PRISM_ROWS; r++) {
      for (let c = 0; c < PRISM_COLS; c++) {
        ctx.fillStyle = (r + c) % 2 === 0 ? "#0e1522" : "#121b2b";
        ctx.fillRect(
          BOARD_ORIGIN_X + c * CELL + 1,
          BOARD_ORIGIN_Y + r * CELL + 1,
          CELL - 2,
          CELL - 2,
        );
      }
    }

    // Subtle keyboard cursor focus outline
    const [curR, curC] = cursorRef.current;
    ctx.strokeStyle = "rgba(148, 163, 184, 0.25)";
    ctx.lineWidth = 1.2;
    ctx.strokeRect(
      BOARD_ORIGIN_X + curC * CELL + 3,
      BOARD_ORIGIN_Y + curR * CELL + 3,
      CELL - 6,
      CELL - 6,
    );

    // Clip gems cleanly inside the board tray during top-edge drop-in
    ctx.save();
    ctx.beginPath();
    ctx.rect(BOARD_ORIGIN_X - 2, BOARD_ORIGIN_Y - 2, boardW + 4, boardH + 4);
    ctx.clip();

    const curAnim = animRef.current;
    const hint = hintRef.current;
    const sel = selectedRef.current;

    const isHintCell = (r: number, c: number) =>
      Boolean(hint && ((hint.r1 === r && hint.c1 === c) || (hint.r2 === r && hint.c2 === c)));

    if (curAnim.kind === "step-clear") {
      const step = curAnim.steps[curAnim.stepIdx];
      const clearSet = new Set(step.cleared.map((cl) => cl.r * PRISM_COLS + cl.c));
      const p = Math.min(1, curAnim.t / curAnim.dur);

      for (let r = 0; r < PRISM_ROWS; r++) {
        for (let c = 0; c < PRISM_COLS; c++) {
          const tile = curAnim.boardBefore[r][c];
          if (!tile) continue;
          const cx = BOARD_ORIGIN_X + c * CELL + CELL / 2;
          const cy = BOARD_ORIGIN_Y + r * CELL + CELL / 2;
          if (clearSet.has(r * PRISM_COLS + c)) {
            const scale = Math.max(0.05, 1 + 0.28 * Math.sin(p * Math.PI) - p * 0.92);
            ctx.globalAlpha = Math.max(0, 1 - p * 0.85);
            drawGem(ctx, tile, cx, cy, scale, clock, false, false);
            ctx.globalAlpha = 1;
          } else {
            drawGem(ctx, tile, cx, cy, 1, clock, false, false);
          }
        }
      }

      // Render special laser / radial / prism beams (no shadowBlur!)
      drawBeams(ctx, step.beams, p);
    } else if (curAnim.kind === "step-fall") {
      const step = curAnim.steps[curAnim.stepIdx];
      const fallMap = new Map<number, { fromR: number; toR: number }>();
      for (const fl of step.falls) {
        fallMap.set(fl.id, { fromR: fl.fromR, toR: fl.toR });
      }
      const p = easeOutCubic(curAnim.t / curAnim.dur);

      for (let r = 0; r < PRISM_ROWS; r++) {
        for (let c = 0; c < PRISM_COLS; c++) {
          const tile = step.boardAfter[r][c];
          if (!tile) continue;
          const f = fallMap.get(tile.id);
          const drawR = f ? f.fromR + (f.toR - f.fromR) * p : r;
          const cx = BOARD_ORIGIN_X + c * CELL + CELL / 2;
          const cy = BOARD_ORIGIN_Y + drawR * CELL + CELL / 2;
          drawGem(ctx, tile, cx, cy, 1, clock, false, false);
        }
      }
    } else {
      // Idle or Swap-Valid or Swap-Invalid
      const board = boardRef.current;
      for (let r = 0; r < PRISM_ROWS; r++) {
        for (let c = 0; c < PRISM_COLS; c++) {
          const tile = board[r][c];
          if (!tile) continue;
          let ox = 0;
          let oy = 0;
          if (curAnim.kind === "swap-valid") {
            const p = easeOutCubic(curAnim.t / curAnim.dur);
            if (r === curAnim.r1 && c === curAnim.c1) {
              ox = (curAnim.c2 - curAnim.c1) * CELL * p;
              oy = (curAnim.r2 - curAnim.r1) * CELL * p;
            } else if (r === curAnim.r2 && c === curAnim.c2) {
              ox = (curAnim.c1 - curAnim.c2) * CELL * p;
              oy = (curAnim.r1 - curAnim.r2) * CELL * p;
            }
          } else if (curAnim.kind === "swap-invalid") {
            const p = Math.sin((curAnim.t / curAnim.dur) * Math.PI) * 0.45;
            if (r === curAnim.r1 && c === curAnim.c1) {
              ox = (curAnim.c2 - curAnim.c1) * CELL * p;
              oy = (curAnim.r2 - curAnim.r1) * CELL * p;
            } else if (r === curAnim.r2 && c === curAnim.c2) {
              ox = (curAnim.c1 - curAnim.c2) * CELL * p;
              oy = (curAnim.r1 - curAnim.r2) * CELL * p;
            }
          }
          const cx = BOARD_ORIGIN_X + c * CELL + CELL / 2 + ox;
          const cy = BOARD_ORIGIN_Y + r * CELL + CELL / 2 + oy;
          const isSel = Boolean(sel && sel[0] === r && sel[1] === c);
          drawGem(ctx, tile, cx, cy, 1, clock, isSel, isHintCell(r, c));
        }
      }
    }

    ctx.restore();

    // Particles
    for (const p of shards) {
      const alpha = Math.max(0, 1 - p.life / p.maxLife);
      ctx.globalAlpha = alpha;
      ctx.fillStyle = p.color;
      ctx.fillRect(p.x - p.size / 2, p.y - p.size / 2, p.size, p.size);
    }
    ctx.globalAlpha = 1;

    // Floating score callouts
    ctx.font = "700 13px ui-monospace, SFMono-Regular, Menlo, monospace";
    ctx.textAlign = "center";
    for (const f of floats) {
      const alpha = Math.max(0, 1 - f.life / f.maxLife);
      ctx.globalAlpha = alpha;
      ctx.fillStyle = "#04060a";
      ctx.fillText(f.text, f.x + 1, f.y + 1);
      ctx.fillStyle = f.color;
      ctx.fillText(f.text, f.x, f.y);
    }
    ctx.globalAlpha = 1;

    // Bottom ticker caption inside canvas footer strip
    ctx.fillStyle = "#94a3b8";
    ctx.font = "600 11px ui-monospace, SFMono-Regular, Menlo, monospace";
    ctx.textAlign = "center";
    ctx.fillText(bannerRef.current.slice(0, 52), CANVAS_W / 2, CANVAS_H - 12);
    },
  });

  const showModeTabs = !remote && config.opponent !== "friend";
  const canRematch = !remote || remote.role === "host";

  return (
    <div className="flex w-full flex-col items-center gap-2.5 select-none">
      {/* Compact HUD Bar */}
      <div className="flex w-full max-w-[520px] flex-wrap items-center justify-between gap-2 rounded-lg border border-white/10 bg-[#0c111a]/90 px-3 py-2 font-mono text-[11px]">
        {isDuelMode ? (
          <>
            <div
              className={`flex items-center gap-2 rounded px-2 py-0.5 ${
                turn === 1 && phase === "playing"
                  ? "bg-amber-400/15 text-amber-200 ring-1 ring-amber-400/40"
                  : "text-slate-400"
              }`}
            >
              <span className="font-semibold">{p1Name}</span>
              <span className="text-white">{scores[0]}</span>
              <span className="text-[10px] opacity-75">({movesLeft[0]}m)</span>
            </div>
            <div className="text-[10px] tracking-widest text-amber-300/80 uppercase">
              {phase === "over" ? "FINAL" : `MAX ${Math.max(1, bestCascade)}×`}
            </div>
            <div
              className={`flex items-center gap-2 rounded px-2 py-0.5 ${
                turn === 2 && phase === "playing"
                  ? "bg-sky-400/15 text-sky-200 ring-1 ring-sky-400/40"
                  : "text-slate-400"
              }`}
            >
              <span className="font-semibold">{p2Name}</span>
              <span className="text-white">{scores[1]}</span>
              <span className="text-[10px] opacity-75">({movesLeft[1]}m)</span>
            </div>
          </>
        ) : (
          <>
            <div className="flex items-center gap-3">
              <span className="text-slate-400">
                SCORE <strong className="text-amber-300">{scores[0]}</strong>
              </span>
              <span className="text-slate-400">
                {mode === "blitz" ? "TIME" : "MOVES"}{" "}
                <strong className={mode === "blitz" && blitzTime <= 10 ? "text-rose-400" : "text-emerald-300"}>
                  {mode === "blitz" ? `${blitzTime}s` : movesLeft[0]}
                </strong>
              </span>
            </div>
            <div className="text-slate-400">
              CHAIN <strong className="text-sky-300">{Math.max(1, bestCascade)}×</strong>
            </div>
          </>
        )}
      </div>

      {/* Mode Switcher (Solo / Blitz / vs Luna) */}
      {showModeTabs && (
        <div className="flex items-center gap-1 rounded-md border border-white/10 bg-[#0b1018] p-1 font-mono text-[10px]">
          {(
            [
              ["classic", "30 MOVES"],
              ["blitz", "90S BLITZ"],
              ["duel", "VS LUNA"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => resetGame(id)}
              className={`rounded px-2.5 py-1 tracking-wider transition-colors ${
                mode === id
                  ? "bg-amber-400/20 text-amber-200 ring-1 ring-amber-400/40"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      )}

      {/* Responsive Interactive Canvas */}
      <div className="relative w-[min(100%,var(--inkwell-arcade-sq-max),calc(var(--inkwell-arcade-sq-dvh)*520/544))]">
        <canvas
          ref={canvasRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          className="block w-full touch-none rounded-xl border border-white/15 bg-[#070a0f] shadow-2xl"
          style={{ aspectRatio: `${CANVAS_W} / ${CANVAS_H}` }}
        />

        {phase === "over" && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 rounded-xl bg-[#070a0f]/82 p-5 text-center backdrop-blur-[2px]">
            <div className="font-mono text-xs tracking-[0.22em] text-amber-300/90 uppercase">
              {isDuelMode ? "PRISM DUEL COMPLETE" : "CASCADE COMPLETE"}
            </div>
            <div className="font-mono text-lg font-bold text-white">{banner}</div>
            <div className="font-mono text-xs text-slate-300">
              Peak Cascade: {Math.max(1, bestCascade)}×
            </div>
            {canRematch && (
              <button
                type="button"
                onClick={() => resetGame(mode)}
                className="mt-1 rounded-md border border-amber-400/50 bg-amber-400/15 px-4 py-1.5 font-mono text-xs font-semibold tracking-wider text-amber-200 transition-colors hover:bg-amber-400/25"
              >
                PLAY AGAIN
              </button>
            )}
          </div>
        )}
      </div>

      {/* Compact Legend */}
      <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 font-mono text-[10px] text-slate-400">
        <span>4-IN-ROW: LINE LASER</span>
        <span>L / T: RADIAL BOMB</span>
        <span>5-IN-ROW: PRISM CRYSTAL</span>
        <span>SWIPE OR CLICK TO SWAP</span>
      </div>
    </div>
  );
}

function drawBeams(
  ctx: CanvasRenderingContext2D,
  beams: BeamEffect[],
  progress: number,
) {
  const alpha = Math.max(0, 1 - progress * 0.9);
  const thick = Math.max(2, (1 - progress) * 18);

  ctx.save();
  ctx.globalAlpha = alpha;
  for (const b of beams) {
    const cx = BOARD_ORIGIN_X + b.c * CELL + CELL / 2;
    const cy = BOARD_ORIGIN_Y + b.r * CELL + CELL / 2;
    const spec = PRISM_SPECS[b.color];
    const outerColor = spec ? spec.fill : "#f5d796";

    if (b.kind === "h") {
      ctx.fillStyle = outerColor;
      ctx.fillRect(BOARD_ORIGIN_X, cy - thick / 2, CELL * PRISM_COLS, thick);
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(BOARD_ORIGIN_X, cy - thick * 0.22, CELL * PRISM_COLS, thick * 0.44);
    } else if (b.kind === "v") {
      ctx.fillStyle = outerColor;
      ctx.fillRect(cx - thick / 2, BOARD_ORIGIN_Y, thick, CELL * PRISM_ROWS);
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(cx - thick * 0.22, BOARD_ORIGIN_Y, thick * 0.44, CELL * PRISM_ROWS);
    } else if (b.kind === "radial" || b.kind === "supernova") {
      const maxR = b.kind === "supernova" ? CELL * 3.1 : CELL * 1.75;
      const curR = maxR * (0.25 + progress * 0.75);
      ctx.strokeStyle = outerColor;
      ctx.lineWidth = Math.max(2, (1 - progress) * 12);
      ctx.beginPath();
      ctx.arc(cx, cy, curR, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = Math.max(1.5, (1 - progress) * 4);
      ctx.beginPath();
      ctx.arc(cx, cy, curR * 0.85, 0, Math.PI * 2);
      ctx.stroke();
    } else if (b.kind === "prism" && b.targets) {
      for (const [tr, tc] of b.targets) {
        const tx = BOARD_ORIGIN_X + tc * CELL + CELL / 2;
        const ty = BOARD_ORIGIN_Y + tr * CELL + CELL / 2;
        ctx.strokeStyle = outerColor;
        ctx.lineWidth = 4.5 * (1 - progress * 0.6);
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(tx, ty);
        ctx.stroke();
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(tx, ty);
        ctx.stroke();
      }
    }
  }
  ctx.restore();
}
