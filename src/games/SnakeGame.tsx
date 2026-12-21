"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { GameComponentProps } from "@/lib/ai/types";
import { emitAsciiFx, emitHudState } from "@/lib/ascii/fx";
import { getMatchRng } from "@/lib/games/rng";
import { useCanvasStage } from "@/lib/ascii/useCanvasStage";
import { ArcadeStage } from "@/components/ArcadeStage";
import { DPadControls } from "@/components/ArcadeControls";
import { sfx } from "@/lib/sound/sfx";

interface Point {
  x: number;
  y: number;
}

interface Spark {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  ch: string;
  color: string;
}

interface Popup {
  x: number;
  y: number;
  text: string;
  color: string;
  life: number;
}

const COLS = 28;
const ROWS = 18;
const CELL = 22;
const W = COLS * CELL;
const H = ROWS * CELL;

function buildStageObstacles(stage: number): Point[] {
  const walls: Point[] = [];
  if (stage <= 1) return walls;

  const pattern = stage % 4;
  if (pattern === 2) {
    for (let i = 3; i <= 7; i++) {
      walls.push({ x: i, y: 3 }, { x: COLS - 1 - i, y: 3 });
      walls.push({ x: i, y: ROWS - 4 }, { x: COLS - 1 - i, y: ROWS - 4 });
    }
  } else if (pattern === 3) {
    for (let y = 3; y <= 6; y++) {
      walls.push({ x: 8, y }, { x: COLS - 9, y });
    }
    for (let y = ROWS - 7; y <= ROWS - 4; y++) {
      walls.push({ x: 8, y }, { x: COLS - 9, y });
    }
  } else if (pattern === 0) {
    for (let x = 9; x <= COLS - 10; x++) {
      if (x !== 14) walls.push({ x, y: 4 }, { x, y: ROWS - 5 });
    }
  } else {
    walls.push(
      { x: 6, y: 5 },
      { x: 7, y: 5 },
      { x: COLS - 7, y: 5 },
      { x: COLS - 8, y: 5 },
      { x: 6, y: ROWS - 6 },
      { x: 7, y: ROWS - 6 },
      { x: COLS - 7, y: ROWS - 6 },
      { x: COLS - 8, y: ROWS - 6 },
    );
  }
  return walls;
}

function buildSafeSpawnSnake(len: number): Point[] {
  // Always keeps every segment strictly within [2..COLS-1, 9..11]
  return Array.from({ length: Math.min(len, 10) }, (_, idx) => ({
    x: 12 - idx,
    y: 9,
  }));
}

function randomFreeCell(snake: Point[], walls: Point[], rng: () => number, avoid?: Point | null): Point {
  const blocked = new Set<string>();
  snake.forEach((p) => blocked.add(`${p.x},${p.y}`));
  walls.forEach((w) => blocked.add(`${w.x},${w.y}`));
  if (avoid) blocked.add(`${avoid.x},${avoid.y}`);

  for (let tries = 0; tries < 250; tries++) {
    const x = 1 + Math.floor(rng() * (COLS - 2));
    const y = 1 + Math.floor(rng() * (ROWS - 2));
    if (!blocked.has(`${x},${y}`)) return { x, y };
  }
  for (let y = 0; y < ROWS; y++) {
    for (let x = 0; x < COLS; x++) {
      if (!blocked.has(`${x},${y}`)) return { x, y };
    }
  }
  return { x: 2, y: 2 };
}

interface SnakeSim {
  stage: number;
  score: number;
  applesEatenInStage: number;
  lastAppleAt: number;
  combo: number;
  walls: Point[];
  snake: Point[];
  dir: Point;
  growPending: number;
  apple: Point;
  bonusFruit: { pos: Point; expiresAt: number } | null;
  stageFreezeUntil: number;
  stageBanner: string;
  stageBannerUntil: number;
  crashTimer: number;
  lastFruitTickSec: number;
  sparks: Spark[];
  popups: Popup[];
  stepAccum: number;
  rng: () => number;
  ended: boolean;
}

function createSnakeSim(rng: () => number): SnakeSim {
  const walls = buildStageObstacles(1);
  const snake = [
    { x: 7, y: 9 },
    { x: 6, y: 9 },
    { x: 5, y: 9 },
    { x: 4, y: 9 },
  ];
  return {
    stage: 1,
    score: 0,
    applesEatenInStage: 0,
    lastAppleAt: 0.9,
    combo: 1,
    walls,
    snake,
    dir: { x: 1, y: 0 },
    growPending: 0,
    apple: randomFreeCell(snake, walls, rng),
    bonusFruit: null,
    stageFreezeUntil: 0.9,
    stageBanner: "STAGE 1 · CLASSIC ARENA",
    stageBannerUntil: 1.6,
    crashTimer: 0,
    lastFruitTickSec: -1,
    sparks: [],
    popups: [],
    stepAccum: 0,
    rng,
    ended: false,
  };
}

export function SnakeGame({
  config,
  onStatusChange,
  onCommentary,
  onMatchEnd,
  onScoreChange,
}: GameComponentProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const dirQueueRef = useRef<Point[]>([]);
  const simRef = useRef<SnakeSim | null>(null);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const playerRef = useRef<1 | 2>(1);
  const p1ScoreRef = useRef(0);

  const [paused, setPaused] = useState(false);
  const [hud, setHud] = useState({
    score: 0,
    stage: 1,
    length: 4,
    applesLeft: 8,
    p1Score: 0,
    player: 1 as 1 | 2,
    combo: 1,
  });
  const [phase, setPhase] = useState<"playing" | "p1done" | "over">("playing");

  const queueDirection = useCallback((next: Point) => {
    const q = dirQueueRef.current;
    const last = q.length > 0 ? q[q.length - 1] : null;
    if (last && last.x === next.x && last.y === next.y) return;
    if (q.length < 3) q.push(next);
  }, []);

  useEffect(() => {
    if (phase === "over") {
      if (config.opponent === "friend") {
        onStatusChange(
          hud.p1Score > hud.score
            ? `P1 WINS SNAKE (${hud.p1Score} vs ${hud.score})!`
            : hud.score > hud.p1Score
              ? `P2 WINS SNAKE (${hud.score} vs ${hud.p1Score})!`
              : `DRAW (${hud.score} PTS)!`,
        );
      } else {
        onStatusChange(`SNAKE CRASHED ON STAGE ${hud.stage} · LENGTH ${hud.length} — FINAL SCORE: ${hud.score}`);
      }
    } else if (phase === "p1done") {
      onStatusChange(`P1 FINISHED (${hud.p1Score} PTS) — PASS TO PLAYER 2`);
    } else {
      onStatusChange(
        `P${hud.player} · STAGE ${hud.stage} (∞) · SCORE ${hud.score} · LENGTH ${hud.length} · ${hud.applesLeft} TO WARP`,
      );
    }
  }, [phase, hud, config.opponent, onStatusChange]);

  useEffect(() => {
    if (phase === "playing") {
      dirQueueRef.current = [];
      simRef.current = createSnakeSim(getMatchRng(`snake-p${playerRef.current}`));
    }
  }, [phase]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector('[role="dialog"]')) return;
      if (phase === "playing" && (e.code === "KeyP" || e.code === "Escape")) {
        e.preventDefault();
        setPaused((p) => !p);
        return;
      }
      if (paused || phase !== "playing") return;
      if (e.code === "ArrowUp" || e.code === "KeyW") {
        e.preventDefault();
        queueDirection({ x: 0, y: -1 });
      } else if (e.code === "ArrowDown" || e.code === "KeyS") {
        e.preventDefault();
        queueDirection({ x: 0, y: 1 });
      } else if (e.code === "ArrowLeft" || e.code === "KeyA") {
        e.preventDefault();
        queueDirection({ x: -1, y: 0 });
      } else if (e.code === "ArrowRight" || e.code === "KeyD") {
        e.preventDefault();
        queueDirection({ x: 1, y: 0 });
      }
    };
    const onBlur = () => {
      if (phase === "playing") setPaused(true);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("blur", onBlur);
    };
  }, [queueDirection, paused, phase]);

  const onFrame = useCallback(
    (ctx: CanvasRenderingContext2D, dt: number, simTime: number) => {
      const s = simRef.current;
      if (!s) return;

      const burst = (gx: number, gy: number, color: string, n = 12) => {
        const cx = gx * CELL + CELL / 2;
        const cy = gy * CELL + CELL / 2;
        for (let i = 0; i < n; i++) {
          const a = s.rng() * Math.PI * 2;
          const sp = 45 + s.rng() * 110;
          s.sparks.push({
            x: cx,
            y: cy,
            vx: Math.cos(a) * sp,
            vy: Math.sin(a) * sp,
            life: 0.45,
            ch: ["*", "+", "·", "×"][i % 4],
            color,
          });
        }
      };

      const spawnPopup = (gx: number, gy: number, text: string, color: string) => {
        s.popups.push({
          x: gx * CELL + CELL / 2,
          y: gy * CELL + CELL / 2 - 8,
          text,
          color,
          life: 0.95,
        });
      };

      if (dt > 0 && phase === "playing" && !s.ended) {
        const tickInterval = Math.max(0.062, 0.132 - (s.stage - 1) * 0.008);
        if (simTime >= s.stageFreezeUntil) {
          s.stepAccum += dt;
          if (s.stepAccum >= tickInterval) {
            s.stepAccum -= tickInterval;

            while (dirQueueRef.current.length > 0) {
              const cand = dirQueueRef.current.shift()!;
              const same = cand.x === s.dir.x && cand.y === s.dir.y;
              const reverse = cand.x === -s.dir.x && cand.y === -s.dir.y;
              if (!same && !reverse) {
                s.dir = cand;
                break;
              }
            }

            const head = s.snake[0];
            const nx = head.x + s.dir.x;
            const ny = head.y + s.dir.y;
            const hitOuter = nx < 0 || nx >= COLS || ny < 0 || ny >= ROWS;
            const hitWall = s.walls.some((w) => w.x === nx && w.y === ny);
            const bodyToCheck = s.growPending > 0 ? s.snake : s.snake.slice(0, s.snake.length - 1);
            const hitSelf = bodyToCheck.some((seg) => seg.x === nx && seg.y === ny);

            if (hitOuter || hitWall || hitSelf) {
              s.ended = true;
              s.crashTimer = 0.28;
              sfx.explosion();
              burst(head.x, head.y, "#f43f5e", 26);
              emitAsciiFx("damage", { label: "SERPENT CRASH!", shake: true });
              return;
            }

            const nextHead = { x: nx, y: ny };
            s.snake = [nextHead, ...s.snake];
            if (s.growPending > 0) {
              s.growPending--;
            } else {
              s.snake.pop();
            }

            if (s.bonusFruit && simTime >= s.bonusFruit.expiresAt) {
              s.bonusFruit = null;
            }

            if (nextHead.x === s.apple.x && nextHead.y === s.apple.y) {
              s.combo = simTime - s.lastAppleAt < 3.4 ? Math.min(5, s.combo + 1) : 1;
              s.lastAppleAt = simTime;
              const pts = 10 * s.combo;
              s.score += pts;
              s.growPending += 1;
              s.applesEatenInStage++;
              if (s.combo > 1) {
                sfx.combo(s.combo);
                emitAsciiFx("combo", { label: `SERPENT ×${s.combo}` });
              } else {
                sfx.capture();
                emitAsciiFx("capture");
              }
              burst(s.apple.x, s.apple.y, "#4ade80", 14);
              spawnPopup(s.apple.x, s.apple.y, s.combo > 1 ? `+${pts} ×${s.combo}!` : `+${pts}`, "#4ade80");
              onScoreChange?.(s.score);

              if (!s.bonusFruit && s.rng() < 0.28) {
                s.bonusFruit = {
                  pos: randomFreeCell(s.snake, s.walls, s.rng, s.apple),
                  expiresAt: simTime + 6.5,
                };
              }

              if (s.applesEatenInStage >= 8) {
                s.stage++;
                s.applesEatenInStage = 0;
                s.score += 100 * s.stage;
                s.walls = buildStageObstacles(s.stage);
                s.snake = buildSafeSpawnSnake(s.snake.length);
                s.dir = { x: 1, y: 0 };
                dirQueueRef.current = [];
                s.apple = randomFreeCell(s.snake, s.walls, s.rng);
                s.bonusFruit = null;
                s.stageFreezeUntil = simTime + 0.95;
                s.lastAppleAt = s.stageFreezeUntil;
                s.stageBanner = `STAGE ${s.stage} · SPEED UP! (+${100 * s.stage} PTS)`;
                s.stageBannerUntil = simTime + 2.0;
                sfx.levelUp();
                sfx.warp();
                emitAsciiFx("stage", { label: `STAGE ${s.stage} · SPEED UP!` });
                onCommentary(`Stage ${s.stage} reached! Serpent speed increasing!`);
                onScoreChange?.(s.score);
              } else {
                s.apple = randomFreeCell(s.snake, s.walls, s.rng, s.bonusFruit?.pos);
              }

              setHud({
                score: s.score,
                stage: s.stage,
                length: s.snake.length + s.growPending,
                applesLeft: Math.max(0, 8 - s.applesEatenInStage),
                p1Score: p1ScoreRef.current,
                player: playerRef.current,
                combo: s.combo,
              });
            } else if (s.bonusFruit && nextHead.x === s.bonusFruit.pos.x && nextHead.y === s.bonusFruit.pos.y) {
              s.score += 50 * s.combo;
              s.growPending += 2;
              sfx.powerup();
              burst(s.bonusFruit.pos.x, s.bonusFruit.pos.y, "#facc15", 18);
              emitAsciiFx("powerup", { label: `★ BONUS +${50 * s.combo}` });
              spawnPopup(s.bonusFruit.pos.x, s.bonusFruit.pos.y, `+${50 * s.combo} ★`, "#facc15");
              s.bonusFruit = null;
              onScoreChange?.(s.score);
              setHud({
                score: s.score,
                stage: s.stage,
                length: s.snake.length + s.growPending,
                applesLeft: Math.max(0, 8 - s.applesEatenInStage),
                p1Score: p1ScoreRef.current,
                player: playerRef.current,
                combo: s.combo,
              });
            }
          }
        }

        for (let i = s.sparks.length - 1; i >= 0; i--) {
          s.sparks[i].x += s.sparks[i].vx * dt;
          s.sparks[i].y += s.sparks[i].vy * dt;
          s.sparks[i].life -= dt;
          if (s.sparks[i].life <= 0) s.sparks.splice(i, 1);
        }
        for (let i = s.popups.length - 1; i >= 0; i--) {
          s.popups[i].y -= 26 * dt;
          s.popups[i].life -= dt;
          if (s.popups[i].life <= 0) s.popups.splice(i, 1);
        }
      }

      // Render crisp 60fps ASCII Serpent Grid
      ctx.fillStyle = "#060a07";
      ctx.fillRect(0, 0, W, H);

      ctx.fillStyle = "rgba(74, 222, 128, 0.08)";
      ctx.font = "11px ui-monospace, Menlo, monospace";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      for (let y = 0; y < ROWS; y++) {
        for (let x = 0; x < COLS; x++) {
          ctx.fillText("·", x * CELL + CELL / 2, y * CELL + CELL / 2);
        }
      }

      ctx.font = "bold 14px ui-monospace, Menlo, monospace";
      for (const w of s.walls) {
        ctx.fillStyle = "rgba(244, 63, 94, 0.22)";
        ctx.fillRect(w.x * CELL + 2, w.y * CELL + 2, CELL - 4, CELL - 4);
        ctx.fillStyle = "#fb7185";
        ctx.fillText("#", w.x * CELL + CELL / 2, w.y * CELL + CELL / 2);
      }

      const applePulse = Math.sin(simTime * 7) > 0;
      ctx.fillStyle = applePulse ? "#ef4444" : "#fb7185";
      ctx.fillText(applePulse ? "◉" : "●", s.apple.x * CELL + CELL / 2, s.apple.y * CELL + CELL / 2);

      if (s.ended && s.crashTimer > 0 && dt > 0) {
        s.crashTimer -= dt;
        if (s.crashTimer <= 0) {
          s.crashTimer = 0;
          if (config.opponent === "friend" && playerRef.current === 1) {
            p1ScoreRef.current = s.score;
            setHud({
              score: s.score,
              stage: s.stage,
              length: s.snake.length,
              applesLeft: Math.max(0, 8 - s.applesEatenInStage),
              p1Score: s.score,
              player: 1,
              combo: s.combo,
            });
            setPhase("p1done");
          } else {
            setHud({
              score: s.score,
              stage: s.stage,
              length: s.snake.length,
              applesLeft: Math.max(0, 8 - s.applesEatenInStage),
              p1Score: p1ScoreRef.current,
              player: playerRef.current,
              combo: s.combo,
            });
            setPhase("over");
            const finalBest = config.opponent === "friend" ? Math.max(p1ScoreRef.current, s.score) : s.score;
            onScoreChange?.(finalBest);
            onMatchEnd?.({
              kind:
                config.opponent === "friend"
                  ? p1ScoreRef.current === s.score
                    ? "draw"
                    : "win"
                  : "lose",
              score: finalBest,
            });
            sfx.lose();
          }
        }
      }

      if (phase === "playing" && !s.ended) {
        const fruitRem = s.bonusFruit ? Math.max(0, s.bonusFruit.expiresAt - simTime) : 0;
        const fruitUrgent = Boolean(s.bonusFruit && fruitRem > 0 && fruitRem < 2.2);
        if (fruitUrgent) {
          const secCeil = Math.ceil(fruitRem);
          if (s.lastFruitTickSec !== secCeil) {
            s.lastFruitTickSec = secCeil;
            sfx.tickUrgent();
          }
        } else {
          s.lastFruitTickSec = -1;
        }
        emitHudState({
          intensity: Math.min(1, 0.36 + (s.stage - 1) * 0.1 + (s.combo > 1 ? 0.15 : 0) + (fruitUrgent ? 0.22 : 0)),
          combo: s.combo,
          buff: s.bonusFruit && fruitRem > 0
            ? { label: "★ BONUS FRUIT", remainingSec: fruitRem, totalSec: 6.5, urgent: fruitUrgent }
            : null,
          urgent: fruitUrgent,
        });
      }

      if (s.bonusFruit) {
        const rem = Math.max(0, s.bonusFruit.expiresAt - simTime);
        ctx.fillStyle = Math.floor(simTime * (rem < 2.2 ? 16 : 10)) % 2 === 0 ? "#facc15" : "#fde047";
        ctx.fillText("★", s.bonusFruit.pos.x * CELL + CELL / 2, s.bonusFruit.pos.y * CELL + CELL / 2);
        ctx.font = "bold 9px ui-monospace, Menlo, monospace";
        ctx.fillStyle = rem < 2.2 ? "#fb7185" : "#fde047";
        ctx.fillText(`${Math.ceil(rem)}s`, s.bonusFruit.pos.x * CELL + CELL / 2, s.bonusFruit.pos.y * CELL - 4);
        ctx.font = "bold 14px ui-monospace, Menlo, monospace";
      }

      for (let i = s.snake.length - 1; i >= 0; i--) {
        const seg = s.snake[i];
        const ratio = 1 - i / Math.max(1, s.snake.length);
        const cx = seg.x * CELL + CELL / 2;
        const cy = seg.y * CELL + CELL / 2;

        if (i === 0) {
          ctx.fillStyle = "#86efac";
          const headGlyph = s.dir.x > 0 ? "▸" : s.dir.x < 0 ? "◂" : s.dir.y > 0 ? "▾" : "▴";
          ctx.fillText(headGlyph, cx, cy);
        } else {
          ctx.fillStyle = ratio > 0.65 ? "#4ade80" : ratio > 0.35 ? "#22c55e" : "#15803d";
          ctx.fillText(ratio > 0.65 ? "█" : ratio > 0.35 ? "▓" : "▒", cx, cy);
        }
      }

      ctx.font = "bold 12px ui-monospace, Menlo, monospace";
      for (const sp of s.sparks) {
        ctx.fillStyle = sp.color;
        ctx.fillText(sp.ch, sp.x, sp.y);
      }
      for (const p of s.popups) {
        ctx.fillStyle = p.color;
        ctx.fillText(p.text, p.x, p.y);
      }

      if (simTime < s.stageBannerUntil) {
        ctx.font = "bold 14px ui-monospace, Menlo, monospace";
        ctx.fillStyle = "#facc15";
        ctx.fillText(`══ ${s.stageBanner} ══`, W / 2, 26);
      }
    },
    [phase, config.opponent, onCommentary, onMatchEnd, onScoreChange],
  );

  useCanvasStage(canvasRef, {
    width: W,
    height: H,
    paused: paused || phase !== "playing",
    onFrame,
  });

  return (
    <ArcadeStage
      accentColor="#4ade80"
      paused={paused}
      onTogglePause={() => setPaused((p) => !p)}
      phase={phase}
      p1Score={hud.p1Score}
      onStartP2={() => {
        playerRef.current = 2;
        setPaused(false);
        setHud({
          score: 0,
          stage: 1,
          length: 4,
          applesLeft: 8,
          p1Score: p1ScoreRef.current,
          player: 2,
          combo: 1,
        });
        setPhase("playing");
      }}
      controls={<DPadControls accentColor="#4ade80" onDirection={(dx, dy) => queueDirection({ x: dx, y: dy })} />}
      hint="Arrows / WASD or Swipe on board · P to Pause · Eat 8 apples quickly for combo & warp!"
    >
      <canvas
        ref={canvasRef}
        onTouchStart={(e) => {
          const t = e.touches[0];
          touchStartRef.current = { x: t.clientX, y: t.clientY };
        }}
        onTouchMove={(e) => {
          if (!touchStartRef.current) return;
          const t = e.touches[0];
          const dx = t.clientX - touchStartRef.current.x;
          const dy = t.clientY - touchStartRef.current.y;
          if (Math.hypot(dx, dy) < 22) return;
          if (Math.abs(dx) > Math.abs(dy)) {
            queueDirection({ x: dx > 0 ? 1 : -1, y: 0 });
          } else {
            queueDirection({ x: 0, y: dy > 0 ? 1 : -1 });
          }
          touchStartRef.current = { x: t.clientX, y: t.clientY };
        }}
        onTouchEnd={() => {
          touchStartRef.current = null;
        }}
        className="w-[min(100%,var(--inkwell-arcade-wide-max),calc(var(--inkwell-arcade-wide-dvh)*28/18))] aspect-[28/18] border-2 border-[#1b432b] bg-[#070707] touch-none"
      />
    </ArcadeStage>
  );
}
