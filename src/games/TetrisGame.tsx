"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { GameComponentProps } from "@/lib/ai/types";
import { emitAsciiFx, emitHudState } from "@/lib/ascii/fx";
import { getMatchRng, shuffleInPlace } from "@/lib/games/rng";
import { useCanvasStage } from "@/lib/ascii/useCanvasStage";
import { ArcadeStage } from "@/components/ArcadeStage";
import { sfx } from "@/lib/sound/sfx";

type PieceId = "I" | "O" | "T" | "S" | "Z" | "J" | "L";

interface TetrominoDef {
  cells: Array<[number, number]>;
  color: string;
}

const SHAPES: Record<PieceId, TetrominoDef> = {
  I: { cells: [[0, 1], [1, 1], [2, 1], [3, 1]], color: "#22d3ee" },
  O: { cells: [[1, 0], [2, 0], [1, 1], [2, 1]], color: "#facc15" },
  T: { cells: [[1, 0], [0, 1], [1, 1], [2, 1]], color: "#c084fc" },
  S: { cells: [[1, 0], [2, 0], [0, 1], [1, 1]], color: "#4ade80" },
  Z: { cells: [[0, 0], [1, 0], [1, 1], [2, 1]], color: "#fb7185" },
  J: { cells: [[0, 0], [0, 1], [1, 1], [2, 1]], color: "#60a5fa" },
  L: { cells: [[2, 0], [0, 1], [1, 1], [2, 1]], color: "#fb923c" },
};

const COLS = 10;
const ROWS = 20;
const CELL = 20;
const SIDE_W = 148;
const W = COLS * CELL + SIDE_W;
const H = ROWS * CELL;

interface ActivePiece {
  id: PieceId;
  cells: Array<[number, number]>;
  x: number;
  y: number;
}

interface TetrisSim {
  board: Array<Array<string | null>>;
  bag: PieceId[];
  current: ActivePiece;
  nextId: PieceId;
  holdId: PieceId | null;
  canHold: boolean;
  score: number;
  lines: number;
  level: number;
  b2b: boolean;
  dropAccum: number;
  lockTimer: number;
  lockResets: number;
  softDrop: boolean;
  flashRows: number[];
  flashUntil: number;
  simTime: number;
  rng: () => number;
  ended: boolean;
}

function nextBag(rng: () => number): PieceId[] {
  return shuffleInPlace<PieceId>(["I", "O", "T", "S", "Z", "J", "L"], rng);
}

function spawnPiece(id: PieceId): ActivePiece {
  return {
    id,
    cells: SHAPES[id].cells.map(([cx, cy]) => [cx, cy] as [number, number]),
    x: 3,
    y: 0,
  };
}

function createSim(rng: () => number): TetrisSim {
  const bag = nextBag(rng);
  const first = bag.pop()!;
  const second = bag.pop()!;
  return {
    board: Array.from({ length: ROWS }, () => Array<string | null>(COLS).fill(null)),
    bag,
    current: spawnPiece(first),
    nextId: second,
    holdId: null,
    canHold: true,
    score: 0,
    lines: 0,
    level: 1,
    b2b: false,
    dropAccum: 0,
    lockTimer: 0,
    lockResets: 0,
    softDrop: false,
    flashRows: [],
    flashUntil: 0,
    simTime: 0,
    rng,
    ended: false,
  };
}

function collides(board: Array<Array<string | null>>, cells: Array<[number, number]>, px: number, py: number): boolean {
  for (const [cx, cy] of cells) {
    const x = px + cx;
    const y = py + cy;
    if (x < 0 || x >= COLS || y >= ROWS) return true;
    if (y >= 0 && board[y][x] !== null) return true;
  }
  return false;
}

function rotateCellsCW(cells: Array<[number, number]>, id: PieceId): Array<[number, number]> {
  if (id === "O") return cells.map(([x, y]) => [x, y]);
  const size = id === "I" ? 4 : 3;
  return cells.map(([x, y]) => [size - 1 - y, x]);
}

interface TetrisCallbacks {
  paused: boolean;
  phase: "playing" | "p1done" | "over";
  onFinishRun: (s: TetrisSim) => void;
  onSyncHud: (s: TetrisSim) => void;
  onCommentary: (t: string) => void;
}

function advancePieceAndLock(s: TetrisSim, simTime: number, cb: TetrisCallbacks) {
  const color = SHAPES[s.current.id].color;
  for (const [cx, cy] of s.current.cells) {
    const bx = s.current.x + cx;
    const by = s.current.y + cy;
    if (by < 0) {
      cb.onFinishRun(s);
      return;
    }
    s.board[by][bx] = color;
  }

  const fullRows: number[] = [];
  for (let r = 0; r < ROWS; r++) {
    if (s.board[r].every((c) => c !== null)) fullRows.push(r);
  }

  if (fullRows.length > 0) {
    s.flashRows = fullRows;
    s.flashUntil = simTime + 0.18;
    const kept = s.board.filter((_, idx) => !fullRows.includes(idx));
    while (kept.length < ROWS) kept.unshift(Array<string | null>(COLS).fill(null));
    s.board = kept;

    const basePts = [0, 100, 300, 500, 800][fullRows.length] ?? 800;
    const isTetris = fullRows.length === 4;
    const mult = isTetris && s.b2b ? 1.5 : 1;
    s.score += Math.round(basePts * mult * s.level);
    s.b2b = isTetris;
    s.lines += fullRows.length;
    const newLevel = 1 + Math.floor(s.lines / 10);
    if (newLevel > s.level) {
      s.level = newLevel;
      sfx.levelUp();
      cb.onCommentary(`Tetrad Level ${newLevel} reached!`);
      emitAsciiFx("stage", { label: `LEVEL ${newLevel} · SPEED UP!` });
    } else if (isTetris) {
      sfx.combo(mult > 1 ? 4 : 3);
      emitAsciiFx("combo", { label: mult > 1 ? "BACK-TO-BACK QUAD!" : "QUAD ×4!" });
    } else {
      sfx.clear();
      emitAsciiFx("clear", { label: fullRows.length >= 2 ? `${fullRows.length}× LINE CLEAR` : undefined });
    }
  } else {
    sfx.drop();
  }

  let highStack = false;
  for (let r = 0; r < 5; r++) {
    if (s.board[r].some((cell) => cell !== null)) {
      highStack = true;
      break;
    }
  }
  emitHudState({
    intensity: highStack ? 0.9 : Math.min(0.85, 0.42 + (s.level - 1) * 0.08),
    combo: s.b2b ? 2 : 0,
    urgent: highStack,
  });

  if (s.bag.length === 0) s.bag = nextBag(s.rng);
  const nextSpawn = spawnPiece(s.nextId);
  s.nextId = s.bag.pop()!;
  s.canHold = true;
  s.lockTimer = 0;
  s.lockResets = 0;
  s.dropAccum = 0;

  if (collides(s.board, nextSpawn.cells, nextSpawn.x, nextSpawn.y)) {
    s.current = nextSpawn;
    cb.onFinishRun(s);
    return;
  }
  s.current = nextSpawn;
  cb.onSyncHud(s);
}

function stepAndRenderTetris(
  s: TetrisSim,
  ctx: CanvasRenderingContext2D,
  dt: number,
  simTime: number,
  cb: TetrisCallbacks,
) {
  s.simTime = simTime;
  if (dt > 0 && cb.phase === "playing" && !s.ended) {
    const baseStep = Math.max(0.08, 0.72 - (s.level - 1) * 0.065);
    const stepInterval = s.softDrop ? Math.min(0.045, baseStep * 0.14) : baseStep;

    s.dropAccum += dt;
    if (s.dropAccum >= stepInterval) {
      s.dropAccum -= stepInterval;
      if (!collides(s.board, s.current.cells, s.current.x, s.current.y + 1)) {
        s.current.y++;
        if (s.softDrop) s.score += 1;
        s.lockTimer = 0;
      }
    }

    if (collides(s.board, s.current.cells, s.current.x, s.current.y + 1)) {
      s.lockTimer += dt;
      if (s.lockTimer >= 0.45) {
        advancePieceAndLock(s, simTime, cb);
      }
    }
  }

  let ghostY = s.current.y;
  while (!collides(s.board, s.current.cells, s.current.x, ghostY + 1)) {
    ghostY++;
  }

  ctx.fillStyle = "#080808";
  ctx.fillRect(0, 0, W, H);

  ctx.fillStyle = "rgba(148,163,184,0.1)";
  ctx.font = "11px ui-monospace, Menlo, monospace";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      ctx.fillText("·", c * CELL + CELL / 2, r * CELL + CELL / 2);
    }
  }

  ctx.font = "bold 14px ui-monospace, Menlo, monospace";
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      const col = s.board[r][c];
      if (!col) continue;
      ctx.fillStyle = `${col}30`;
      ctx.fillRect(c * CELL + 1, r * CELL + 1, CELL - 2, CELL - 2);
      ctx.fillStyle = col;
      ctx.fillText("██", c * CELL + CELL / 2, r * CELL + CELL / 2);
    }
  }

  const curColor = SHAPES[s.current.id].color;
  ctx.fillStyle = `${curColor}55`;
  for (const [cx, cy] of s.current.cells) {
    const y = ghostY + cy;
    if (y < 0) continue;
    ctx.fillText("░░", (s.current.x + cx) * CELL + CELL / 2, y * CELL + CELL / 2);
  }

  for (const [cx, cy] of s.current.cells) {
    const x = s.current.x + cx;
    const y = s.current.y + cy;
    if (y < 0) continue;
    ctx.fillStyle = `${curColor}38`;
    ctx.fillRect(x * CELL + 1, y * CELL + 1, CELL - 2, CELL - 2);
    ctx.fillStyle = curColor;
    ctx.fillText("▓▓", x * CELL + CELL / 2, y * CELL + CELL / 2);
  }

  // Visual lock-delay gauge right under piece when settling
  if (s.lockTimer > 0.04) {
    const lockRatio = Math.min(1, s.lockTimer / 0.45);
    ctx.fillStyle = "rgba(250, 204, 21, 0.25)";
    ctx.fillRect(s.current.x * CELL + 4, (s.current.y + 3) * CELL - 4, CELL * 3 - 8, 3);
    ctx.fillStyle = lockRatio > 0.72 ? "#fb7185" : "#facc15";
    ctx.fillRect(s.current.x * CELL + 4, (s.current.y + 3) * CELL - 4, (CELL * 3 - 8) * lockRatio, 3);
  }

  ctx.fillStyle = "#22d3ee";
  ctx.fillRect(COLS * CELL, 0, 2, H);

  const drawMiniPiece = (id: PieceId | null, title: string, baseX: number, baseY: number) => {
    ctx.fillStyle = "#858585";
    ctx.font = "bold 11px ui-monospace, Menlo, monospace";
    ctx.fillText(title, baseX + 54, baseY);
    ctx.strokeStyle = "#1f2636";
    ctx.strokeRect(baseX + 8, baseY + 10, 92, 68);
    if (!id) {
      ctx.fillStyle = "#3f4659";
      ctx.fillText("EMPTY", baseX + 54, baseY + 44);
      return;
    }
    const def = SHAPES[id];
    ctx.fillStyle = def.color;
    ctx.font = "bold 12px ui-monospace, Menlo, monospace";
    for (const [cx, cy] of def.cells) {
      ctx.fillText("█", baseX + 28 + cx * 16, baseY + 34 + cy * 16);
    }
  };

  const sx = COLS * CELL + 14;
  drawMiniPiece(s.nextId, "NEXT PIECE", sx, 22);
  drawMiniPiece(s.holdId, "HOLD [C]", sx, 126);

  ctx.fillStyle = "#999999";
  ctx.font = "bold 11px ui-monospace, Menlo, monospace";
  ctx.fillText(`LVL ${s.level}`, sx + 54, 240);
  ctx.fillText(`LINES ${s.lines}`, sx + 54, 260);
  ctx.fillStyle = "#facc15";
  ctx.fillText(`${s.score} PTS`, sx + 54, 286);

  if (simTime < s.flashUntil && s.flashRows.length > 0) {
    const flashFade = Math.max(0.15, (s.flashUntil - simTime) / 0.18);
    for (const fr of s.flashRows) {
      ctx.fillStyle = `rgba(253, 224, 71, ${(0.55 * flashFade).toFixed(2)})`;
      ctx.fillRect(0, fr * CELL, COLS * CELL, CELL);
      ctx.fillStyle = `rgba(255, 255, 255, ${(0.9 * flashFade).toFixed(2)})`;
      ctx.fillText("════════════", (COLS * CELL) / 2, fr * CELL + CELL / 2);
    }
  }
}

export function TetrisGame({
  config,
  onStatusChange,
  onCommentary,
  onMatchEnd,
  onScoreChange,
}: GameComponentProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const simRef = useRef<TetrisSim | null>(null);
  const touchRef = useRef<{ x: number; y: number; startX: number; startY: number; startAt: number; moved: boolean } | null>(null);
  const playerRef = useRef<1 | 2>(1);
  const p1ScoreRef = useRef(0);

  const [paused, setPaused] = useState(false);
  const [phase, setPhase] = useState<"playing" | "p1done" | "over">("playing");
  const [hud, setHud] = useState({
    score: 0,
    lines: 0,
    level: 1,
    p1Score: 0,
    player: 1 as 1 | 2,
  });

  useEffect(() => {
    if (phase === "over") {
      if (config.opponent === "friend") {
        onStatusChange(
          hud.p1Score > hud.score
            ? `P1 WINS TETRAD (${hud.p1Score} vs ${hud.score})!`
            : hud.score > hud.p1Score
              ? `P2 WINS TETRAD (${hud.score} vs ${hud.p1Score})!`
              : `DRAW (${hud.score} PTS)!`,
        );
      } else {
        onStatusChange(`STACK OVERFLOW ON LVL ${hud.level} · SCORE ${hud.score} · ${hud.lines} LINES`);
      }
    } else if (phase === "p1done") {
      onStatusChange(`P1 FINISHED (${hud.p1Score} PTS) — PASS TO PLAYER 2`);
    } else {
      onStatusChange(`P${hud.player} · LVL ${hud.level} (∞) · SCORE ${hud.score} · LINES ${hud.lines}`);
    }
  }, [phase, hud, config.opponent, onStatusChange]);

  useEffect(() => {
    if (phase === "playing") {
      simRef.current = createSim(getMatchRng(`tetris-p${playerRef.current}`));
    }
  }, [phase]);

  const finishRun = useCallback(
    (s: TetrisSim) => {
      s.ended = true;
      if (config.opponent === "friend" && playerRef.current === 1) {
        p1ScoreRef.current = s.score;
        setHud({ score: s.score, lines: s.lines, level: s.level, p1Score: s.score, player: 1 });
        setPhase("p1done");
      } else {
        setHud({ score: s.score, lines: s.lines, level: s.level, p1Score: p1ScoreRef.current, player: playerRef.current });
        setPhase("over");
        const best = config.opponent === "friend" ? Math.max(p1ScoreRef.current, s.score) : s.score;
        onScoreChange?.(best);
        onMatchEnd?.({
          kind:
            config.opponent === "friend"
              ? p1ScoreRef.current === s.score
                ? "draw"
                : "win"
              : "lose",
          score: best,
        });
        sfx.lose();
      }
    },
    [config.opponent, onMatchEnd, onScoreChange],
  );

  const syncHud = useCallback(
    (s: TetrisSim) => {
      onScoreChange?.(s.score);
      setHud({ score: s.score, lines: s.lines, level: s.level, p1Score: p1ScoreRef.current, player: playerRef.current });
    },
    [onScoreChange],
  );

  const tryMove = useCallback((dx: number, dy: number): boolean => {
    const s = simRef.current;
    if (!s || s.ended || paused || phase !== "playing") return false;
    if (!collides(s.board, s.current.cells, s.current.x + dx, s.current.y + dy)) {
      s.current.x += dx;
      s.current.y += dy;
      if (dx !== 0 && s.lockTimer > 0 && s.lockResets < 15) {
        s.lockTimer = 0;
        s.lockResets++;
      }
      if (dx !== 0) sfx.click();
      return true;
    }
    return false;
  }, [paused, phase]);

  const tryRotate = useCallback((ccw = false) => {
    const s = simRef.current;
    if (!s || s.ended || paused || phase !== "playing") return;
    let rotated = rotateCellsCW(s.current.cells, s.current.id);
    if (ccw) {
      rotated = rotateCellsCW(rotateCellsCW(rotated, s.current.id), s.current.id);
    }
    const kicks = s.current.id === "I" ? [0, -1, 1, -2, 2] : [0, -1, 1];
    for (const kx of kicks) {
      for (const ky of [0, -1]) {
        if (!collides(s.board, rotated, s.current.x + kx, s.current.y + ky)) {
          s.current.cells = rotated;
          s.current.x += kx;
          s.current.y += ky;
          if (s.lockTimer > 0 && s.lockResets < 15) {
            s.lockTimer = 0;
            s.lockResets++;
          }
          sfx.click();
          return;
        }
      }
    }
  }, [paused, phase]);

  const hardDrop = useCallback(() => {
    const s = simRef.current;
    if (!s || s.ended || paused || phase !== "playing") return;
    let dropped = 0;
    while (!collides(s.board, s.current.cells, s.current.x, s.current.y + 1)) {
      s.current.y++;
      dropped++;
    }
    s.score += dropped * 2;
    advancePieceAndLock(s, s.simTime, {
      paused,
      phase,
      onFinishRun: finishRun,
      onSyncHud: syncHud,
      onCommentary,
    });
  }, [paused, phase, finishRun, syncHud, onCommentary]);

  const holdPiece = useCallback(() => {
    const s = simRef.current;
    if (!s || s.ended || paused || phase !== "playing" || !s.canHold) return;
    const prevHold = s.holdId;
    s.holdId = s.current.id;
    s.canHold = false;
    if (prevHold) {
      s.current = spawnPiece(prevHold);
    } else {
      if (s.bag.length === 0) s.bag = nextBag(s.rng);
      s.current = spawnPiece(s.nextId);
      s.nextId = s.bag.pop()!;
    }
    s.lockTimer = 0;
    s.lockResets = 0;
    sfx.capture();
  }, [paused, phase]);

  useEffect(() => {
    const onDown = (e: KeyboardEvent) => {
      if (document.querySelector('[role="dialog"]')) return;
      if (phase === "playing" && (e.code === "KeyP" || e.code === "Escape")) {
        e.preventDefault();
        setPaused((p) => !p);
        return;
      }
      if (paused || phase !== "playing") return;
      if (e.code === "ArrowLeft" || e.code === "KeyA") {
        e.preventDefault();
        tryMove(-1, 0);
      } else if (e.code === "ArrowRight" || e.code === "KeyD") {
        e.preventDefault();
        tryMove(1, 0);
      } else if (e.code === "ArrowDown" || e.code === "KeyS") {
        e.preventDefault();
        if (simRef.current) simRef.current.softDrop = true;
      } else if (e.code === "ArrowUp" || e.code === "KeyW" || e.code === "KeyX") {
        e.preventDefault();
        tryRotate(false);
      } else if (e.code === "KeyZ") {
        e.preventDefault();
        tryRotate(true);
      } else if (e.code === "Space") {
        e.preventDefault();
        hardDrop();
      } else if (e.code === "KeyC" || e.code === "ShiftLeft") {
        e.preventDefault();
        holdPiece();
      }
    };
    const onUp = (e: KeyboardEvent) => {
      if ((e.code === "ArrowDown" || e.code === "KeyS") && simRef.current) {
        simRef.current.softDrop = false;
      }
    };
    const onBlur = () => {
      if (simRef.current) simRef.current.softDrop = false;
      if (phase === "playing") setPaused(true);
    };
    window.addEventListener("keydown", onDown);
    window.addEventListener("keyup", onUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onDown);
      window.removeEventListener("keyup", onUp);
      window.removeEventListener("blur", onBlur);
    };
  }, [paused, phase, tryMove, tryRotate, hardDrop, holdPiece]);

  const onFrame = useCallback(
    (ctx: CanvasRenderingContext2D, dt: number, simTime: number) => {
      const s = simRef.current;
      if (!s) return;
      stepAndRenderTetris(s, ctx, dt, simTime, {
        paused,
        phase,
        onFinishRun: finishRun,
        onSyncHud: syncHud,
        onCommentary,
      });
    },
    [paused, phase, finishRun, syncHud, onCommentary],
  );

  useCanvasStage(canvasRef, {
    width: W,
    height: H,
    paused: paused || phase !== "playing",
    onFrame,
  });

  const controls = (
    <div className="flex flex-col items-center gap-2 w-full max-w-[380px] select-none touch-none">
      <div className="flex items-center justify-between gap-1.5 w-full">
        <button
          type="button"
          onPointerDown={(e) => {
            e.preventDefault();
            tryMove(-1, 0);
          }}
          className="touch-none flex-1 min-h-[44px] py-2.5 text-xs font-bold border border-[#22d3ee] text-[#22d3ee] bg-[#070707] cursor-pointer active:scale-95"
        >
          {"[ < ]"}
        </button>
        <button
          type="button"
          onPointerDown={(e) => {
            e.preventDefault();
            try {
              e.currentTarget.setPointerCapture(e.pointerId);
            } catch {
              // Ignore
            }
            if (simRef.current) simRef.current.softDrop = true;
          }}
          onPointerUp={(e) => {
            if (simRef.current) simRef.current.softDrop = false;
            try {
              e.currentTarget.releasePointerCapture(e.pointerId);
            } catch {
              // Ignore
            }
          }}
          onPointerLeave={() => {
            if (simRef.current) simRef.current.softDrop = false;
          }}
          onPointerCancel={() => {
            if (simRef.current) simRef.current.softDrop = false;
          }}
          onLostPointerCapture={() => {
            if (simRef.current) simRef.current.softDrop = false;
          }}
          className="touch-none flex-1 min-h-[44px] py-2.5 text-xs font-bold border border-[#22d3ee] text-[#22d3ee] bg-[#070707] cursor-pointer active:scale-95"
        >
          [ v ]
        </button>
        <button
          type="button"
          onPointerDown={(e) => {
            e.preventDefault();
            tryMove(1, 0);
          }}
          className="touch-none flex-1 min-h-[44px] py-2.5 text-xs font-bold border border-[#22d3ee] text-[#22d3ee] bg-[#070707] cursor-pointer active:scale-95"
        >
          {"[ > ]"}
        </button>
        <button
          type="button"
          onPointerDown={(e) => {
            e.preventDefault();
            tryRotate(true);
          }}
          className="touch-none px-3 min-h-[44px] py-2.5 text-xs font-bold border border-[#c084fc] text-[#c084fc] bg-[#070707] cursor-pointer active:scale-95"
        >
          [ ↺ ]
        </button>
        <button
          type="button"
          onPointerDown={(e) => {
            e.preventDefault();
            tryRotate(false);
          }}
          className="touch-none px-3 min-h-[44px] py-2.5 text-xs font-bold border border-[#c084fc] text-[#c084fc] bg-[#070707] cursor-pointer active:scale-95"
        >
          [ ↻ ]
        </button>
      </div>
      <div className="flex items-center justify-center gap-2 w-full">
        <button
          type="button"
          onPointerDown={(e) => {
            e.preventDefault();
            holdPiece();
          }}
          className="touch-none flex-1 min-h-[44px] py-2 text-xs font-bold border border-[#fb923c] text-[#fb923c] bg-[#070707] cursor-pointer active:scale-95"
        >
          [ HOLD ]
        </button>
        <button
          type="button"
          onPointerDown={(e) => {
            e.preventDefault();
            hardDrop();
          }}
          className="touch-none flex-1 py-2 text-xs font-bold border border-[#facc15] text-[#facc15] bg-[#070707] cursor-pointer active:scale-95"
        >
          [ ⤓ HARD DROP ]
        </button>
      </div>
    </div>
  );

  return (
    <ArcadeStage
      accentColor="#22d3ee"
      paused={paused}
      onTogglePause={() => setPaused((p) => !p)}
      phase={phase}
      p1Score={hud.p1Score}
      onStartP2={() => {
        playerRef.current = 2;
        setPaused(false);
        setHud({ score: 0, lines: 0, level: 1, p1Score: p1ScoreRef.current, player: 2 });
        setPhase("playing");
      }}
      controls={controls}
      hint="Swipe/Tap board or ←/→ Move · ↑/Z Rotate · ↓ Soft Drop · Space Hard Drop · C Hold · P Pause"
    >
      <canvas
        ref={canvasRef}
        onTouchStart={(e) => {
          const t = e.touches[0];
          touchRef.current = {
            x: t.clientX,
            y: t.clientY,
            startX: t.clientX,
            startY: t.clientY,
            startAt: performance.now(),
            moved: false,
          };
        }}
        onTouchMove={(e) => {
          const tr = touchRef.current;
          if (!tr) return;
          const t = e.touches[0];
          const dx = t.clientX - tr.x;
          const dy = t.clientY - tr.y;
          if (Math.abs(dx) >= 24) {
            tryMove(dx > 0 ? 1 : -1, 0);
            tr.x = t.clientX;
            tr.moved = true;
          }
          if (dy >= 28 && simRef.current) {
            simRef.current.softDrop = true;
            tr.moved = true;
          }
        }}
        onTouchEnd={(e) => {
          const tr = touchRef.current;
          touchRef.current = null;
          if (simRef.current) simRef.current.softDrop = false;
          if (!tr) return;
          const t = e.changedTouches[0];
          const totalDx = t.clientX - tr.startX;
          const totalDy = t.clientY - tr.startY;
          const dtMs = performance.now() - tr.startAt;
          if (totalDy > 75 && Math.abs(totalDy) > Math.abs(totalDx) * 1.4 && dtMs < 260) {
            hardDrop();
          } else if (!tr.moved && Math.hypot(totalDx, totalDy) < 14) {
            tryRotate(false);
          }
        }}
        onTouchCancel={() => {
          touchRef.current = null;
          if (simRef.current) simRef.current.softDrop = false;
        }}
        className="w-[min(100%,var(--inkwell-arcade-tall-max),calc(var(--inkwell-arcade-tall-dvh)*348/400))] aspect-[348/400] border-2 border-[#242424] bg-[#070707] touch-none"
      />
    </ArcadeStage>
  );
}
