"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { GameComponentProps } from "@/lib/ai/types";
import { emitAsciiFx, emitHudState } from "@/lib/ascii/fx";
import { useCanvasStage } from "@/lib/ascii/useCanvasStage";
import { getMatchRng } from "@/lib/games/rng";
import {
  createStackWorld,
  dropStackSlab,
  SLAB_THICKNESS,
  STACK_H,
  STACK_W,
  stepStackWorld,
  type StackEvent,
  type StackWorld,
} from "@/lib/games/spireStackEngine";
import { triggerHaptic, useWakeLock } from "@/lib/platform/device";
import { sfx } from "@/lib/sound/sfx";

export function SpireStackGame({
  config,
  onStatusChange,
  onMatchEnd,
  onScoreChange,
}: GameComponentProps) {
  const [phase, setPhase] = useState<"playing" | "p1done" | "over">("playing");
  const [paused, setPaused] = useState(false);
  const [hud, setHud] = useState({
    score: 0,
    floor: 0,
    combo: 0,
    bestCombo: 0,
    p1Score: 0,
    player: 1 as 1 | 2,
    reason: "",
  });

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [initState] = useState(() => {
    const rng = getMatchRng("spire-stack-p1");
    return createStackWorld(config.difficulty, Math.floor(rng() * 360));
  });
  const worldRef = useRef<StackWorld>(initState);
  const phaseRef = useRef<"playing" | "p1done" | "over">("playing");
  const pausedRef = useRef(false);
  const playerRef = useRef<1 | 2>(1);
  const p1ScoreRef = useRef(0);

  useWakeLock(phase === "playing" && !paused);

  const syncHud = useCallback(
    (w: StackWorld) => {
      setHud({
        score: w.score,
        floor: w.floor,
        combo: w.combo,
        bestCombo: w.bestCombo,
        p1Score: p1ScoreRef.current,
        player: playerRef.current,
        reason: w.overReason,
      });
      onScoreChange?.(w.score);
    },
    [onScoreChange],
  );

  const handleEvents = useCallback(
    (events: StackEvent[]) => {
      const w = worldRef.current;
      for (const ev of events) {
        if (ev.type === "place") {
          sfx.drop();
          triggerHaptic(6);
        } else if (ev.type === "perfect") {
          sfx.cascade(Math.min(10, ev.combo ?? 1));
          if ((ev.combo ?? 0) >= 3) {
            emitAsciiFx("combo", { label: ev.label });
          }
          triggerHaptic(10);
        } else if (ev.type === "widen") {
          sfx.powerup();
          emitAsciiFx("powerup", { label: ev.label });
          triggerHaptic([12, 14, 12]);
        } else if (ev.type === "gameover") {
          sfx.explosion();
          emitAsciiFx("explosion", { label: "MISSED!", shake: true });
          triggerHaptic([28, 22, 34]);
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
              onMatchEnd?.({ kind: w.floor >= 15 ? "win" : "lose", score: w.score });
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
      const rng = getMatchRng(`spire-stack-p${forPlayer}`);
      worldRef.current = createStackWorld(config.difficulty, Math.floor(rng() * 360));
      phaseRef.current = "playing";
      pausedRef.current = false;
      setPhase("playing");
      setPaused(false);
      syncHud(worldRef.current);
    },
    [config.difficulty, syncHud],
  );

  const doDrop = useCallback(() => {
    if (pausedRef.current || phaseRef.current !== "playing") return;
    const evs = dropStackSlab(worldRef.current);
    if (evs.length > 0) {
      handleEvents(evs);
      syncHud(worldRef.current);
    }
  }, [handleEvents, syncHud]);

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
      if (key === " " || key === "arrowdown" || key === "enter") {
        e.preventDefault();
        doDrop();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [doDrop, startRun]);

  useEffect(() => {
    if (paused && phase === "playing") onStatusChange("PAUSED · PRESS P TO RESUME");
    else if (phase === "p1done") onStatusChange(`P1 BUILT ${hud.p1Score} · PASS TO PLAYER 2`);
    else if (phase === "over") onStatusChange(`${hud.reason || "TOWER COMPLETE"} · SCORE ${hud.score}`);
    else {
      onStatusChange(
        `FLOOR ${hud.floor} · SCORE ${hud.score}${hud.combo >= 2 ? ` · PERFECT ×${hud.combo}` : ""}`,
      );
    }

    emitHudState({
      intensity: Math.min(1, hud.floor / 30),
      combo: hud.combo,
      buff: hud.combo >= 3 ? { label: `STREAK ×${hud.combo}`, remainingSec: 4, totalSec: 5 } : null,
      urgent: false,
    });
  }, [hud, onStatusChange, paused, phase]);

  useCanvasStage(canvasRef, {
    width: STACK_W,
    height: STACK_H,
    paused: paused || phase !== "playing",
    fixedStep: 1 / 60,
    onFixedStep: (fixedDt) => {
      if (pausedRef.current || phaseRef.current === "p1done") return;
      stepStackWorld(worldRef.current, fixedDt);
    },
    onFrame: (ctx) => {
      renderStackScene(ctx, worldRef.current);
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
            FLOOR <strong className="text-amber-300">{hud.floor}</strong>
          </span>
          <span className="text-slate-400">
            SCORE <strong className="text-white">{hud.score}</strong>
          </span>
        </div>
        <div className="flex items-center gap-2">
          {hud.combo >= 2 && (
            <span className="rounded bg-emerald-400/20 px-1.5 py-0.5 text-[10px] font-bold text-emerald-200">
              STREAK ×{hud.combo}
            </span>
          )}
          <button
            type="button"
            onClick={togglePause}
            className="rounded border border-white/15 px-2 py-0.5 text-[10px] text-slate-300 hover:border-amber-400/50 hover:text-amber-200"
          >
            {paused ? "RESUME" : "PAUSE"}
          </button>
        </div>
      </div>

      {/* Isometric Tower Canvas */}
      <div className="relative w-[min(100%,var(--inkwell-arcade-tall-max),calc(var(--inkwell-arcade-tall-dvh)*460/620))]">
        <canvas
          ref={canvasRef}
          onPointerDown={(e) => {
            e.preventDefault();
            doDrop();
          }}
          className="block w-full cursor-pointer touch-none rounded-xl border border-white/15 bg-[#060910] shadow-2xl"
          style={{ aspectRatio: `${STACK_W} / ${STACK_H}` }}
        />

        {paused && phase === "playing" && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 rounded-xl bg-[#060910]/82 backdrop-blur-[2px]">
            <div className="font-mono text-xs tracking-[0.25em] text-amber-300 uppercase">
              SPIRE PAUSED
            </div>
            <button
              type="button"
              onClick={togglePause}
              className="rounded-md border border-amber-400/50 bg-amber-400/15 px-4 py-1.5 font-mono text-xs font-semibold text-amber-200 hover:bg-amber-400/25"
            >
              RESUME STACKING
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
              START PLAYER 2 TOWER
            </button>
          </div>
        )}

        {phase === "over" && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 rounded-xl bg-[#060910]/86 p-6 text-center backdrop-blur-[2px]">
            <div className="font-mono text-xs tracking-[0.22em] text-amber-300 uppercase">
              SPIRE CONCLUDED
            </div>
            {config.opponent === "friend" ? (
              <div className="font-mono text-lg font-bold text-white">
                P1 {hud.p1Score} — P2 {hud.score}
              </div>
            ) : (
              <div className="font-mono text-2xl font-bold text-white">{hud.score} PTS</div>
            )}
            <div className="font-mono text-xs text-slate-400">
              Height: {hud.floor} floors · Best Streak: {hud.bestCombo}×
            </div>
            <button
              type="button"
              onClick={() => startRun(1)}
              className="mt-1 rounded-md border border-amber-400/50 bg-amber-400/15 px-4 py-1.5 font-mono text-xs font-semibold tracking-wider text-amber-200 hover:bg-amber-400/25"
            >
              BUILD AGAIN
            </button>
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 font-mono text-[10px] text-slate-400">
        <span>TAP / CLICK / SPACE TO DROP SLAB</span>
        <span>5× PERFECT STREAK EXPANDS PLATFORM</span>
      </div>
    </div>
  );
}

function isoProject(wx: number, wz: number, level: number, camLevel: number) {
  // Crisp 2:1 isometric projection
  const sx = STACK_W / 2 + (wx - wz) * 0.86;
  const sy = STACK_H * 0.66 + (wx + wz) * 0.43 - (level - camLevel) * SLAB_THICKNESS;
  return { sx, sy };
}

function drawIsoPrism(
  ctx: CanvasRenderingContext2D,
  x: number,
  z: number,
  w: number,
  d: number,
  level: number,
  camLevel: number,
  hue: number,
  alpha = 1,
) {
  const hw = w / 2;
  const hd = d / 2;

  const tN = isoProject(x - hw, z - hd, level, camLevel);
  const tE = isoProject(x + hw, z - hd, level, camLevel);
  const tS = isoProject(x + hw, z + hd, level, camLevel);
  const tW = isoProject(x - hw, z + hd, level, camLevel);

  const bW = { sx: tW.sx, sy: tW.sy + SLAB_THICKNESS };
  const bS = { sx: tS.sx, sy: tS.sy + SLAB_THICKNESS };
  const bE = { sx: tE.sx, sy: tE.sy + SLAB_THICKNESS };

  ctx.save();
  ctx.globalAlpha = alpha;

  // Left-front shaded face
  ctx.beginPath();
  ctx.moveTo(tW.sx, tW.sy);
  ctx.lineTo(tS.sx, tS.sy);
  ctx.lineTo(bS.sx, bS.sy);
  ctx.lineTo(bW.sx, bW.sy);
  ctx.closePath();
  ctx.fillStyle = `hsl(${hue}, 62%, 34%)`;
  ctx.fill();

  // Right-front darker face
  ctx.beginPath();
  ctx.moveTo(tS.sx, tS.sy);
  ctx.lineTo(tE.sx, tE.sy);
  ctx.lineTo(bE.sx, bE.sy);
  ctx.lineTo(bS.sx, bS.sy);
  ctx.closePath();
  ctx.fillStyle = `hsl(${hue}, 60%, 24%)`;
  ctx.fill();

  // Lit architectural top deck
  ctx.beginPath();
  ctx.moveTo(tN.sx, tN.sy);
  ctx.lineTo(tE.sx, tE.sy);
  ctx.lineTo(tS.sx, tS.sy);
  ctx.lineTo(tW.sx, tW.sy);
  ctx.closePath();
  ctx.fillStyle = `hsl(${hue}, 70%, 54%)`;
  ctx.fill();
  ctx.strokeStyle = `hsl(${hue}, 82%, 74%)`;
  ctx.lineWidth = 1.1;
  ctx.stroke();

  ctx.restore();
}

function renderStackScene(ctx: CanvasRenderingContext2D, w: StackWorld) {
  const skyHue = hslFromLevel(Math.floor(w.cameraLevel), 200);
  const sky = ctx.createLinearGradient(0, 0, 0, STACK_H);
  sky.addColorStop(0, `hsl(${skyHue}, 36%, 6%)`);
  sky.addColorStop(1, `hsl(${(skyHue + 28) % 360}, 30%, 14%)`);
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, STACK_W, STACK_H);

  // Subtle ambient stars high in tower sky
  ctx.fillStyle = "rgba(255, 255, 255, 0.2)";
  for (let i = 0; i < 20; i++) {
    const sx = (i * 89) % STACK_W;
    const sy = (i * 47 + Math.round(w.cameraLevel * 4)) % (STACK_H * 0.55);
    ctx.fillRect(sx, sy, 2, 2);
  }

  // Deep foundation plinth beneath floor 0
  if (w.cameraLevel < 7 && w.slabs.length > 0 && w.slabs[0].level === 0) {
    const base = w.slabs[0];
    for (let k = -1; k >= -4; k--) {
      drawIsoPrism(ctx, base.x, base.z, base.w, base.d, k, w.cameraLevel, base.hue, 0.75);
    }
  }

  // Stacked slabs bottom -> top
  for (const s of w.slabs) {
    drawIsoPrism(ctx, s.x, s.z, s.w, s.d, s.level, w.cameraLevel, s.hue, 1);
  }

  // Harmonic gold expansion ring pulses on PERFECT locks!
  for (const p of w.pulses) {
    const frac = p.life / p.maxLife;
    const grow = 1 + frac * 0.28;
    const hw = (p.w * grow) / 2;
    const hd = (p.d * grow) / 2;
    const n = isoProject(p.x - hw, p.z - hd, p.level, w.cameraLevel);
    const e = isoProject(p.x + hw, p.z - hd, p.level, w.cameraLevel);
    const s = isoProject(p.x + hw, p.z + hd, p.level, w.cameraLevel);
    const wPt = isoProject(p.x - hw, p.z + hd, p.level, w.cameraLevel);

    ctx.save();
    ctx.globalAlpha = Math.max(0, 1 - frac);
    ctx.strokeStyle = "#fef08a";
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.moveTo(n.sx, n.sy);
    ctx.lineTo(e.sx, e.sy);
    ctx.lineTo(s.sx, s.sy);
    ctx.lineTo(wPt.sx, wPt.sy);
    ctx.closePath();
    ctx.stroke();
    ctx.restore();
  }

  // Falling trimmed offcuts
  for (const d of w.debris) {
    drawIsoPrism(ctx, d.x, d.z, d.w, d.d, d.y, w.cameraLevel, d.hue, Math.max(0, d.alpha));
  }

  // Active sliding slab hovering above top
  if (w.mover) {
    const m = w.mover;
    drawIsoPrism(ctx, m.x, m.z, m.w, m.d, m.level, w.cameraLevel, m.hue, 1);
  }

  // Floating Floor Counter high center
  ctx.fillStyle = "rgba(248, 250, 252, 0.9)";
  ctx.font = "700 32px ui-monospace, SFMono-Regular, Menlo, monospace";
  ctx.textAlign = "center";
  ctx.fillText(String(w.floor), STACK_W / 2, 58);
}

function hslFromLevel(level: number, offset = 0): number {
  return (34 + level * 11 + offset) % 360;
}
