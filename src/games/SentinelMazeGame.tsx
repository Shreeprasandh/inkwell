"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { GameComponentProps } from "@/lib/ai/types";
import { emitAsciiFx, emitHudState } from "@/lib/ascii/fx";
import { useCanvasStage } from "@/lib/ascii/useCanvasStage";
import { getMatchRng } from "@/lib/games/rng";
import {
  createSentinelWorld,
  MAZE_COLS,
  MAZE_H,
  MAZE_ROWS,
  MAZE_TILE,
  MAZE_W,
  queueSentinelDir,
  stepSentinelWorld,
  type MazeEvent,
  type SentinelDrone,
  type SentinelWorld,
} from "@/lib/games/sentinelMazeEngine";
import { useSwipeGesture } from "@/lib/input/useSwipeGesture";
import { triggerHaptic, useWakeLock } from "@/lib/platform/device";
import { sfx } from "@/lib/sound/sfx";

export function SentinelMazeGame({
  config,
  onStatusChange,
  onMatchEnd,
  onScoreChange,
}: GameComponentProps) {
  const [phase, setPhase] = useState<"playing" | "p1done" | "over">("playing");
  const [paused, setPaused] = useState(false);
  const [hud, setHud] = useState({
    score: 0,
    lives: 3,
    sector: 1,
    sectorName: "SECTOR I · CITADEL",
    dotsLeft: 0,
    surgeLeft: 0,
    aiPhase: "scatter" as "scatter" | "chase",
    p1Score: 0,
    player: 1 as 1 | 2,
    reason: "",
  });

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [initState] = useState(() => ({
    rng: getMatchRng("sentinel-maze-p1"),
    world: createSentinelWorld(config.difficulty, 1),
  }));
  const rngRef = useRef<() => number>(initState.rng);
  const worldRef = useRef<SentinelWorld>(initState.world);
  const phaseRef = useRef<"playing" | "p1done" | "over">("playing");
  const pausedRef = useRef(false);
  const playerRef = useRef<1 | 2>(1);
  const p1ScoreRef = useRef(0);
  const lastHudSyncRef = useRef(0);
  const dotToneIdxRef = useRef(0);

  useWakeLock(phase === "playing" && !paused);

  const syncHud = useCallback(
    (w: SentinelWorld) => {
      setHud({
        score: w.score,
        lives: w.lives,
        sector: w.sectorNum,
        sectorName: w.sectorName,
        dotsLeft: w.dotsLeft,
        surgeLeft: Math.max(0, Math.ceil(w.surgeUntil - w.timeSec)),
        aiPhase: w.aiPhase,
        p1Score: p1ScoreRef.current,
        player: playerRef.current,
        reason: w.overReason,
      });
      onScoreChange?.(w.score);
    },
    [onScoreChange],
  );

  const handleEvents = useCallback(
    (events: MazeEvent[]) => {
      const w = worldRef.current;
      for (const ev of events) {
        if (ev.type === "dot") {
          dotToneIdxRef.current = (dotToneIdxRef.current + 1) % 6;
          if (dotToneIdxRef.current % 2 === 0) sfx.click();
        } else if (ev.type === "power") {
          sfx.powerup();
          emitAsciiFx("powerup", { label: ev.label });
          triggerHaptic([12, 16, 12]);
        } else if (ev.type === "drone-eat") {
          sfx.capture();
          emitAsciiFx("capture", { label: ev.label });
          triggerHaptic(14);
        } else if (ev.type === "relic") {
          sfx.coinStreak(5, 0);
          emitAsciiFx("powerup", { label: ev.label });
          triggerHaptic(12);
        } else if (ev.type === "sector-clear") {
          sfx.win();
          emitAsciiFx("stage", { label: ev.label });
          triggerHaptic([14, 18, 14]);
        } else if (ev.type === "hit") {
          sfx.explosion();
          emitAsciiFx("damage", { label: ev.label, shake: true });
          triggerHaptic([26, 20, 26]);
        } else if (ev.type === "gameover") {
          sfx.explosion();
          emitAsciiFx("explosion", { label: "INTERCEPTED!", shake: true });
          triggerHaptic([35, 25, 45]);
          if (config.opponent === "friend" && playerRef.current === 1) {
            p1ScoreRef.current = w.score;
            phaseRef.current = "p1done";
            setPhase("p1done");
            sfx.banner();
          } else {
            phaseRef.current = "over";
            setPhase("over");
            if (config.opponent === "friend") {
              const win = w.score > p1ScoreRef.current;
              const draw = w.score === p1ScoreRef.current;
              onMatchEnd?.({
                kind: draw ? "draw" : win ? "win" : "lose",
                score: Math.max(w.score, p1ScoreRef.current),
              });
            } else {
              onMatchEnd?.({ kind: w.score >= 1200 ? "win" : "lose", score: w.score });
            }
          }
        }
      }
    },
    [config.opponent, onMatchEnd],
  );

  const startRun = useCallback(
    (forPlayer: 1 | 2) => {
      playerRef.current = forPlayer;
      if (forPlayer === 1) p1ScoreRef.current = 0;
      rngRef.current = getMatchRng(`sentinel-maze-p${forPlayer}`);
      worldRef.current = createSentinelWorld(config.difficulty, 1);
      phaseRef.current = "playing";
      pausedRef.current = false;
      setPhase("playing");
      setPaused(false);
      syncHud(worldRef.current);
    },
    [config.difficulty, syncHud],
  );

  useSwipeGesture(canvasRef, {
    enabled: phase === "playing" && !paused,
    onSwipe: (dir) => {
      queueSentinelDir(worldRef.current, dir);
    },
  });

  useEffect(() => {
    const onBlur = () => {
      if (phaseRef.current === "playing" && !pausedRef.current) {
        pausedRef.current = true;
        setPaused(true);
      }
    };
    const onVis = () => {
      if (document.hidden) onBlur();
    };
    window.addEventListener("blur", onBlur);
    document.addEventListener("visibilitychange", onVis);
    return () => {
      window.removeEventListener("blur", onBlur);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) return;
      const key = e.key.toLowerCase();

      if (key === "p" || key === "escape") {
        if (phaseRef.current === "playing") {
          e.preventDefault();
          const next = !pausedRef.current;
          pausedRef.current = next;
          setPaused(next);
        }
        return;
      }
      if (key === "r" && phaseRef.current === "over") {
        e.preventDefault();
        startRun(1);
        return;
      }
      if ((key === "enter" || key === " ") && phaseRef.current === "p1done") {
        e.preventDefault();
        startRun(2);
        return;
      }
      if (phaseRef.current !== "playing" || pausedRef.current) return;

      if (key === "arrowup" || key === "w") {
        e.preventDefault();
        queueSentinelDir(worldRef.current, "up");
      } else if (key === "arrowdown" || key === "s") {
        e.preventDefault();
        queueSentinelDir(worldRef.current, "down");
      } else if (key === "arrowleft" || key === "a") {
        e.preventDefault();
        queueSentinelDir(worldRef.current, "left");
      } else if (key === "arrowright" || key === "d") {
        e.preventDefault();
        queueSentinelDir(worldRef.current, "right");
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [startRun]);

  useEffect(() => {
    if (paused && phase === "playing") {
      onStatusChange("PAUSED · PRESS P TO RESUME");
    } else if (phase === "p1done") {
      onStatusChange(`P1 SCORED ${hud.p1Score} · PASS TO PLAYER 2`);
    } else if (phase === "over") {
      onStatusChange(`${hud.reason || "MAZE RUN OVER"} · SCORE ${hud.score}`);
    } else {
      onStatusChange(
        `${hud.sectorName} · NODES ${hud.dotsLeft} · SCORE ${hud.score}${
          hud.surgeLeft > 0 ? ` · SURGE ${hud.surgeLeft}S` : ""
        }`,
      );
    }
    const w = worldRef.current;
    emitHudState({
      intensity: Math.min(1, 1 - hud.dotsLeft / Math.max(1, w.totalDots)),
      combo: hud.sector,
      buff:
        hud.surgeLeft > 0
          ? { label: "POLARITY SURGE", remainingSec: hud.surgeLeft, totalSec: 8 }
          : null,
      urgent: hud.lives === 1 && phase === "playing",
    });
  }, [hud, onStatusChange, paused, phase]);

  useCanvasStage(canvasRef, {
    width: MAZE_W,
    height: MAZE_H,
    paused: paused || phase !== "playing",
    fixedStep: 1 / 60,
    onFixedStep: (fixedDt) => {
      if (phaseRef.current !== "playing" || pausedRef.current) return;
      const w = worldRef.current;
      const evs = stepSentinelWorld(w, fixedDt, rngRef.current);
      if (evs.length > 0) {
        handleEvents(evs);
        syncHud(w);
      } else if (w.timeSec - lastHudSyncRef.current >= 0.14) {
        lastHudSyncRef.current = w.timeSec;
        syncHud(w);
      }
    },
    onFrame: (ctx) => {
      renderSentinelMaze(ctx, worldRef.current);
    },
  });

  const togglePause = () => {
    if (phase !== "playing") return;
    const next = !paused;
    pausedRef.current = next;
    setPaused(next);
  };

  return (
    <div className="flex w-full flex-col items-center gap-2.5 select-none">
      {/* Telemetry Strip */}
      <div className="flex w-[min(100%,var(--inkwell-arcade-tall-max))] flex-wrap items-center justify-between gap-2 border border-[#242424] bg-[#0a0a0a]/95 px-3 py-2 font-mono text-[11px]">
        <div className="flex items-center gap-3">
          {config.opponent === "friend" && (
            <span className="rounded bg-amber-400/15 px-1.5 py-0.5 text-[10px] font-bold text-amber-200">
              P{hud.player}
            </span>
          )}
          <span className="text-slate-400">
            SCORE <strong className="text-amber-300">{hud.score}</strong>
          </span>
          <span className="text-slate-400">
            SEC <strong className="text-sky-300">{hud.sector}</strong>
          </span>
        </div>
        <div className="flex items-center gap-2">
          {hud.surgeLeft > 0 ? (
            <span className="rounded bg-sky-400/20 px-1.5 py-0.5 text-[10px] font-bold text-sky-200">
              SURGE {hud.surgeLeft}S
            </span>
          ) : (
            <span
              className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                hud.aiPhase === "scatter"
                  ? "bg-emerald-400/15 text-emerald-300"
                  : "bg-amber-400/15 text-amber-300"
              }`}
            >
              {hud.aiPhase === "scatter" ? "PATROL" : "HUNT"}
            </span>
          )}
          <div className="flex items-center gap-1" title="Lives">
            {[0, 1, 2].map((i) => (
              <span
                key={i}
                className={`inline-block h-2 w-2 rounded-full ${
                  i < hud.lives ? "bg-amber-400" : "bg-slate-700"
                }`}
              />
            ))}
          </div>
          <button
            type="button"
            onClick={togglePause}
            className="rounded border border-white/15 px-2 py-0.5 text-[10px] text-slate-300 hover:border-amber-400/50 hover:text-amber-200"
          >
            {paused ? "RESUME" : "PAUSE"}
          </button>
        </div>
      </div>

      {/* Maze Canvas */}
      <div className="relative w-[min(100%,var(--inkwell-arcade-sq-max),calc(var(--inkwell-arcade-sq-dvh)*494/546))]">
        <canvas
          ref={canvasRef}
          className="block w-full touch-none rounded-xl border border-white/15 bg-[#060910] shadow-2xl"
          style={{ aspectRatio: `${MAZE_W} / ${MAZE_H}` }}
        />

        {paused && phase === "playing" && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 rounded-xl bg-[#060910]/82 backdrop-blur-[2px]">
            <div className="font-mono text-xs tracking-[0.25em] text-amber-300 uppercase">
              SECTOR PAUSED
            </div>
            <button
              type="button"
              onClick={togglePause}
              className="rounded-md border border-amber-400/50 bg-amber-400/15 px-4 py-1.5 font-mono text-xs font-semibold text-amber-200 hover:bg-amber-400/25"
            >
              RESUME HARVEST
            </button>
          </div>
        )}

        {phase === "p1done" && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 rounded-xl bg-[#060910]/86 p-6 text-center backdrop-blur-[2px]">
            <div className="font-mono text-xs tracking-[0.22em] text-amber-300 uppercase">
              PLAYER 1 FINISHED
            </div>
            <div className="font-mono text-2xl font-bold text-white">{hud.p1Score} PTS</div>
            <button
              type="button"
              onClick={() => startRun(2)}
              className="mt-1 rounded-md border border-sky-400/50 bg-sky-400/15 px-4 py-2 font-mono text-xs font-semibold tracking-wider text-sky-200 hover:bg-sky-400/25"
            >
              START PLAYER 2 RUN
            </button>
          </div>
        )}

        {phase === "over" && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 rounded-xl bg-[#060910]/86 p-6 text-center backdrop-blur-[2px]">
            <div className="font-mono text-xs tracking-[0.22em] text-rose-300 uppercase">
              {hud.reason || "INTERCEPTED"}
            </div>
            {config.opponent === "friend" ? (
              <div className="font-mono text-lg font-bold text-white">
                P1 {hud.p1Score} — P2 {hud.score}
              </div>
            ) : (
              <div className="font-mono text-2xl font-bold text-white">{hud.score} PTS</div>
            )}
            <div className="font-mono text-xs text-slate-400">
              Reached {hud.sectorName}
            </div>
            <button
              type="button"
              onClick={() => startRun(1)}
              className="mt-1 rounded-md border border-amber-400/50 bg-amber-400/15 px-4 py-1.5 font-mono text-xs font-semibold tracking-wider text-amber-200 hover:bg-amber-400/25"
            >
              PLAY AGAIN
            </button>
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 font-mono text-[10px] text-slate-400">
        <span>SWIPE OR WASD / ARROWS · EARLY CORNER BUFFERING</span>
        <span>PULSE NODES FLIP DRONES VULNERABLE</span>
      </div>
    </div>
  );
}

function renderSentinelMaze(ctx: CanvasRenderingContext2D, w: SentinelWorld) {
  ctx.fillStyle = "#060910";
  ctx.fillRect(0, 0, MAZE_W, MAZE_H);

  // Subtle circuit grid background
  ctx.strokeStyle = "rgba(148, 163, 184, 0.04)";
  ctx.lineWidth = 1;
  for (let c = 0; c <= MAZE_COLS; c++) {
    ctx.beginPath();
    ctx.moveTo(c * MAZE_TILE, 0);
    ctx.lineTo(c * MAZE_TILE, MAZE_H);
    ctx.stroke();
  }
  for (let r = 0; r <= MAZE_ROWS; r++) {
    ctx.beginPath();
    ctx.moveTo(0, r * MAZE_TILE);
    ctx.lineTo(MAZE_W, r * MAZE_TILE);
    ctx.stroke();
  }

  // Render chamfered architectural walls, door gate, energy nodes & polarity surges
  for (let r = 0; r < MAZE_ROWS; r++) {
    for (let c = 0; c < MAZE_COLS; c++) {
      const cell = w.cells[r][c];
      const x = c * MAZE_TILE;
      const y = r * MAZE_TILE;

      if (cell === "wall") {
        ctx.fillStyle = w.wallFill;
        ctx.beginPath();
        ctx.roundRect(x + 2, y + 2, MAZE_TILE - 4, MAZE_TILE - 4, 4);
        ctx.fill();
        ctx.strokeStyle = w.wallStroke;
        ctx.lineWidth = 1.4;
        ctx.stroke();
      } else if (cell === "door") {
        ctx.fillStyle = "rgba(245, 215, 150, 0.55)";
        ctx.fillRect(x + 2, y + MAZE_TILE / 2 - 2, MAZE_TILE - 4, 4);
      } else if (cell === "dot") {
        ctx.fillStyle = "#f5d796";
        ctx.beginPath();
        ctx.arc(x + MAZE_TILE / 2, y + MAZE_TILE / 2, 2.7, 0, Math.PI * 2);
        ctx.fill();
      } else if (cell === "power") {
        const pulse = 0.72 + 0.28 * Math.sin(w.timeSec * 8 + c);
        ctx.strokeStyle = "#38bdf8";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(x + MAZE_TILE / 2, y + MAZE_TILE / 2, 7.2 * pulse, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = "#e0f2fe";
        ctx.beginPath();
        ctx.arc(x + MAZE_TILE / 2, y + MAZE_TILE / 2, 3.2, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  // Bonus Golden Core Relic at (9, 11)
  if (w.relicActive) {
    const rx = 9 * MAZE_TILE + MAZE_TILE / 2;
    const ry = 11 * MAZE_TILE + MAZE_TILE / 2;
    const spin = w.timeSec * 3.2;
    ctx.save();
    ctx.translate(rx, ry);
    ctx.rotate(spin);
    ctx.fillStyle = "#fbbf24";
    ctx.strokeStyle = "#fef9c3";
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(0, -9);
    ctx.lineTo(9, 0);
    ctx.lineTo(0, 9);
    ctx.lineTo(-9, 0);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  // Geometric Chevron Runner (100% original — zero yellow chomp circle!)
  const px = w.px * MAZE_TILE + MAZE_TILE / 2;
  const py = w.py * MAZE_TILE + MAZE_TILE / 2;
  const rot =
    w.pDir === "right"
      ? 0
      : w.pDir === "down"
        ? Math.PI / 2
        : w.pDir === "left"
          ? Math.PI
          : -Math.PI / 2;
  const pulse = 1 + Math.sin(w.timeSec * 14) * 0.08;

  ctx.save();
  ctx.translate(px, py);
  ctx.rotate(rot);
  ctx.scale(pulse, pulse);
  ctx.fillStyle = w.timeSec < w.surgeUntil ? "#7dd3fc" : "#f5c451";
  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(10, 0);
  ctx.lineTo(-8, -8.5);
  ctx.lineTo(-3.5, 0);
  ctx.lineTo(-8, 8.5);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.restore();

  // Polygonal Sentinel Drones (distinct shapes per AI role!)
  const surgeRem = w.surgeUntil - w.timeSec;
  for (const d of w.drones) {
    drawSentinelDrone(ctx, d, w.timeSec, surgeRem);
  }
}

function drawSentinelDrone(
  ctx: CanvasRenderingContext2D,
  d: SentinelDrone,
  clock: number,
  surgeRem: number,
) {
  const dx = d.x * MAZE_TILE + MAZE_TILE / 2;
  const dy = d.y * MAZE_TILE + MAZE_TILE / 2;
  const isVuln = d.state === "vulnerable";
  const isRet = d.state === "returning";
  const blinkEnd = isVuln && surgeRem < 2.0 && Math.floor(clock * 12) % 2 === 0;

  ctx.save();
  ctx.translate(dx, dy);

  if (isRet) {
    // Wireframe reboot core returning to dock
    ctx.strokeStyle = "#94a3b8";
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(0, 0, 6, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = "#38bdf8";
    ctx.fillRect(-2, -2, 4, 4);
    ctx.restore();
    return;
  }

  const col = isVuln ? (blinkEnd ? "#f8fafc" : "#38bdf8") : d.color;
  const r = 9.5;
  const sides =
    d.role === "pursuer" ? 4 : d.role === "interceptor" ? 3 : d.role === "flanker" ? 6 : 5;

  ctx.beginPath();
  for (let i = 0; i < sides; i++) {
    const a = -Math.PI / 2 + (i * Math.PI * 2) / sides + (isVuln ? clock * 2 : 0);
    const vx = Math.cos(a) * r;
    const vy = Math.sin(a) * r;
    if (i === 0) ctx.moveTo(vx, vy);
    else ctx.lineTo(vx, vy);
  }
  ctx.closePath();

  ctx.fillStyle = isVuln ? "#0c1e35" : "#111827";
  ctx.fill();
  ctx.lineWidth = 2.2;
  ctx.strokeStyle = col;
  ctx.stroke();

  // Inner scanner eye core
  ctx.fillStyle = col;
  ctx.beginPath();
  ctx.arc(0, 0, isVuln ? 2.5 : 3.4, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}
