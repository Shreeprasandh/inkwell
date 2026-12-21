"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { GameComponentProps } from "@/lib/ai/types";
import { emitAsciiFx, emitHudState } from "@/lib/ascii/fx";
import { useCanvasStage } from "@/lib/ascii/useCanvasStage";
import { getMatchRng } from "@/lib/games/rng";
import {
  CORE_CX,
  CORE_CY,
  CORE_R,
  createRotorWorld,
  fireRotorPin,
  LAUNCH_Y,
  PIN_LEN,
  ROTOR_H,
  ROTOR_W,
  stepRotorWorld,
  type RotorEvent,
  type RotorWorld,
} from "@/lib/games/rotorSpikeEngine";
import { triggerHaptic, useWakeLock } from "@/lib/platform/device";
import { sfx } from "@/lib/sound/sfx";

export function RotorSpikeGame({
  config,
  onStatusChange,
  onMatchEnd,
  onScoreChange,
}: GameComponentProps) {
  const [phase, setPhase] = useState<"playing" | "p1done" | "over">("playing");
  const [paused, setPaused] = useState(false);
  const [hud, setHud] = useState({
    score: 0,
    stage: 1,
    stageName: "CORE CIRCUIT 1",
    isBoss: false,
    pinsLeft: 6,
    nodes: 0,
    p1Score: 0,
    player: 1 as 1 | 2,
    reason: "",
  });

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [initState] = useState(() => {
    const rng = getMatchRng("rotor-spike-p1");
    return { rng, world: createRotorWorld(config.difficulty, rng) };
  });
  const rngRef = useRef<() => number>(initState.rng);
  const worldRef = useRef<RotorWorld>(initState.world);
  const phaseRef = useRef<"playing" | "p1done" | "over">("playing");
  const pausedRef = useRef(false);
  const playerRef = useRef<1 | 2>(1);
  const p1ScoreRef = useRef(0);

  useWakeLock(phase === "playing" && !paused);

  const syncHud = useCallback(
    (w: RotorWorld) => {
      setHud({
        score: w.score,
        stage: w.stageSpec.stage,
        stageName: w.stageSpec.name,
        isBoss: w.stageSpec.isBoss,
        pinsLeft: w.pinsRemaining,
        nodes: w.nodesCollected,
        p1Score: p1ScoreRef.current,
        player: playerRef.current,
        reason: w.overReason,
      });
      onScoreChange?.(w.score);
    },
    [onScoreChange],
  );

  const handleEvents = useCallback(
    (events: RotorEvent[]) => {
      const w = worldRef.current;
      for (const ev of events) {
        if (ev.type === "fire") {
          sfx.laneWhoosh(0);
        } else if (ev.type === "stick") {
          sfx.pinStick(w.streak);
          triggerHaptic(7);
        } else if (ev.type === "node") {
          sfx.coinStreak(4, 0);
          emitAsciiFx("powerup", { label: ev.label });
          triggerHaptic(12);
        } else if (ev.type === "stage-clear") {
          sfx.win();
          emitAsciiFx("stage", { label: ev.label, shake: true });
          triggerHaptic([14, 18, 14]);
        } else if (ev.type === "deflect") {
          sfx.error();
          emitAsciiFx("damage", { label: ev.label, shake: true });
          triggerHaptic([24, 18, 28]);
        } else if (ev.type === "gameover") {
          sfx.explosion();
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
              onMatchEnd?.({ kind: w.stageSpec.stage >= 3 ? "win" : "lose", score: w.score });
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
      rngRef.current = getMatchRng(`rotor-spike-p${forPlayer}`);
      worldRef.current = createRotorWorld(config.difficulty, rngRef.current);
      phaseRef.current = "playing";
      pausedRef.current = false;
      setPhase("playing");
      setPaused(false);
      syncHud(worldRef.current);
    },
    [config.difficulty, syncHud],
  );

  const doFire = useCallback(() => {
    if (pausedRef.current || phaseRef.current !== "playing") return;
    const evs = fireRotorPin(worldRef.current, playerRef.current === 2 ? "#7dd3fc" : "#f5d796");
    if (evs.length > 0) handleEvents(evs);
  }, [handleEvents]);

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
      if (key === " " || key === "arrowup" || key === "w" || key === "enter") {
        e.preventDefault();
        doFire();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [doFire, startRun]);

  useEffect(() => {
    if (paused && phase === "playing") onStatusChange("PAUSED · PRESS P TO RESUME");
    else if (phase === "p1done") onStatusChange(`P1 SCORED ${hud.p1Score} · PASS TO PLAYER 2`);
    else if (phase === "over") onStatusChange(`${hud.reason || "RICOCHET!"} · SCORE ${hud.score}`);
    else onStatusChange(`${hud.stageName} · ${hud.pinsLeft} NEEDLES LEFT · SCORE ${hud.score}`);

    emitHudState({
      intensity: Math.min(1, hud.stage / 10),
      combo: hud.nodes,
      buff: hud.isBoss ? { label: "BOSS CORE", remainingSec: 5, totalSec: 5 } : null,
      urgent: hud.pinsLeft === 1 && phase === "playing",
    });
  }, [hud, onStatusChange, paused, phase]);

  useCanvasStage(canvasRef, {
    width: ROTOR_W,
    height: ROTOR_H,
    paused: paused || phase !== "playing",
    fixedStep: 1 / 60,
    onFixedStep: (fixedDt) => {
      if (pausedRef.current || phaseRef.current !== "playing") return;
      const w = worldRef.current;
      const evs = stepRotorWorld(w, fixedDt, rngRef.current);
      if (evs.length > 0) {
        handleEvents(evs);
        syncHud(w);
      }
    },
    onFrame: (ctx) => {
      renderRotorScene(ctx, worldRef.current);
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
            STAGE <strong className={hud.isBoss ? "text-rose-400" : "text-sky-300"}>{hud.stage}</strong>
          </span>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-slate-400">
            LEFT <strong className="text-white">{hud.pinsLeft}</strong>
          </span>
          <button
            type="button"
            onClick={togglePause}
            className="rounded border border-white/15 px-2 py-0.5 text-[10px] text-slate-300 hover:border-amber-400/50 hover:text-amber-200"
          >
            {paused ? "RESUME" : "PAUSE"}
          </button>
        </div>
      </div>

      {/* Rotating Core Canvas */}
      <div className="relative w-[min(100%,var(--inkwell-arcade-tall-max),calc(var(--inkwell-arcade-tall-dvh)*460/580))]">
        <canvas
          ref={canvasRef}
          onPointerDown={(e) => {
            e.preventDefault();
            doFire();
          }}
          className="block w-full cursor-pointer touch-none rounded-xl border border-white/15 bg-[#060910] shadow-2xl"
          style={{ aspectRatio: `${ROTOR_W} / ${ROTOR_H}` }}
        />

        {paused && phase === "playing" && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 rounded-xl bg-[#060910]/82 backdrop-blur-[2px]">
            <div className="font-mono text-xs tracking-[0.25em] text-amber-300 uppercase">
              ROTOR PAUSED
            </div>
            <button
              type="button"
              onClick={togglePause}
              className="rounded-md border border-amber-400/50 bg-amber-400/15 px-4 py-1.5 font-mono text-xs font-semibold text-amber-200 hover:bg-amber-400/25"
            >
              RESUME PINNING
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
              {hud.reason || "NEEDLE RICOCHET!"}
            </div>
            {config.opponent === "friend" ? (
              <div className="font-mono text-lg font-bold text-white">
                P1 {hud.p1Score} — P2 {hud.score}
              </div>
            ) : (
              <div className="font-mono text-2xl font-bold text-white">{hud.score} PTS</div>
            )}
            <div className="font-mono text-xs text-slate-400">
              Reached {hud.stageName} · {hud.nodes} gold nodes hit
            </div>
            <button
              type="button"
              onClick={() => startRun(1)}
              className="mt-1 rounded-md border border-amber-400/50 bg-amber-400/15 px-4 py-1.5 font-mono text-xs font-semibold tracking-wider text-amber-200 hover:bg-amber-400/25"
            >
              RETRY CORE
            </button>
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 font-mono text-[10px] text-slate-400">
        <span>TAP / CLICK / SPACE TO LAUNCH TUNGSTEN NEEDLE</span>
        <span>BOSS CORE EVERY 5TH STAGE</span>
      </div>
    </div>
  );
}

function drawNeedle(
  ctx: CanvasRenderingContext2D,
  color: string,
  len: number,
  isHazard: boolean,
) {
  // Shaft
  ctx.strokeStyle = isHazard ? "#64748b" : color;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(0, len);
  ctx.stroke();

  // Sharp arrowhead tip into rim
  ctx.fillStyle = "#f8fafc";
  ctx.beginPath();
  ctx.moveTo(0, -6);
  ctx.lineTo(-4, 6);
  ctx.lineTo(4, 6);
  ctx.closePath();
  ctx.fill();

  // Weighted brass / tungsten hilt pommel
  ctx.fillStyle = isHazard ? "#334155" : "#182132";
  ctx.strokeStyle = isHazard ? "#94a3b8" : color;
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.roundRect(-4.5, len - 12, 9, 14, 3);
  ctx.fill();
  ctx.stroke();
}

function renderRotorScene(ctx: CanvasRenderingContext2D, w: RotorWorld) {
  ctx.fillStyle = "#060910";
  ctx.fillRect(0, 0, ROTOR_W, ROTOR_H);

  // Subtle concentric telemetry rings
  ctx.strokeStyle = "rgba(148, 163, 184, 0.06)";
  ctx.lineWidth = 1;
  for (const r of [118, 168, 224]) {
    ctx.beginPath();
    ctx.arc(CORE_CX, CORE_CY, r, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Stage / Boss Header
  ctx.fillStyle = w.stageSpec.isBoss ? "#fb7185" : w.stageSpec.accent;
  ctx.font = "700 12px ui-monospace, SFMono-Regular, Menlo, monospace";
  ctx.textAlign = "center";
  ctx.fillText(w.stageSpec.name, ROTOR_W / 2, 34);

  const coreY = CORE_CY + w.coreRecoilY;
  const breaking = w.stageClearTimer > 0;
  const breakFrac = breaking ? 1 - w.stageClearTimer / 0.72 : 0;

  // Embedded pins & bonus rim nodes rotating with core
  ctx.save();
  ctx.translate(CORE_CX, coreY);
  if (!breaking) {
    for (const node of w.nodes) {
      if (node.taken) continue;
      const a = w.wheelAngle + node.angle;
      const nx = Math.cos(a) * (CORE_R + 14);
      const ny = Math.sin(a) * (CORE_R + 14);
      ctx.save();
      ctx.translate(nx, ny);
      ctx.rotate(a + Math.PI / 2);
      ctx.fillStyle = "#fbbf24";
      ctx.strokeStyle = "#fef3c7";
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.arc(0, 0, 8.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    for (const pin of w.pins) {
      const a = w.wheelAngle + pin.angle;
      ctx.save();
      ctx.rotate(a - Math.PI / 2);
      ctx.translate(0, CORE_R);
      drawNeedle(ctx, pin.color, PIN_LEN, pin.kind === "hazard");
      ctx.restore();
    }
  }

  // Sculpted Brass-Obsidian Core Disc (splits into 2 receding halves on Stage Clear!)
  const halves = breaking ? [-1, 1] : [0];
  for (const h of halves) {
    ctx.save();
    if (h !== 0) {
      ctx.translate(h * breakFrac * 70, breakFrac * 45);
      ctx.rotate(h * breakFrac * 0.6);
      ctx.globalAlpha = Math.max(0, 1 - breakFrac);
    }
    ctx.rotate(w.wheelAngle);

    // Core disc body
    const coreGrad = ctx.createRadialGradient(-18, -18, 6, 0, 0, CORE_R);
    coreGrad.addColorStop(0, "#243044");
    coreGrad.addColorStop(0.65, "#111827");
    coreGrad.addColorStop(1, "#070b12");
    ctx.fillStyle = coreGrad;
    ctx.beginPath();
    if (h === 0) {
      ctx.arc(0, 0, CORE_R, 0, Math.PI * 2);
    } else {
      ctx.arc(0, 0, CORE_R, h < 0 ? Math.PI / 2 : -Math.PI / 2, h < 0 ? (Math.PI * 3) / 2 : Math.PI / 2);
      ctx.closePath();
    }
    ctx.fill();

    ctx.strokeStyle = w.coreFlash > 0.1 ? "#ffffff" : w.stageSpec.accent;
    ctx.lineWidth = 3.2;
    ctx.stroke();

    // Machined spoke engravings so angular velocity & reversals read at a glance!
    ctx.strokeStyle = "rgba(245, 215, 150, 0.28)";
    ctx.lineWidth = 2;
    for (let s = 0; s < 6; s++) {
      const a = (s * Math.PI) / 3;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * 18, Math.sin(a) * 18);
      ctx.lineTo(Math.cos(a) * (CORE_R - 8), Math.sin(a) * (CORE_R - 8));
      ctx.stroke();
    }

    // Center hub badge
    ctx.fillStyle = "#090d16";
    ctx.strokeStyle = w.stageSpec.accent;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, 0, 18, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }
  ctx.restore();

  // Remaining needles quiver rack at left margin
  for (let i = 0; i < w.pinsRemaining; i++) {
    const ry = ROTOR_H - 36 - i * 13;
    ctx.fillStyle = i === 0 ? "#f5d796" : "#475569";
    ctx.fillRect(24, ry, 28, 4);
    ctx.fillStyle = i === 0 ? "#ffffff" : "#94a3b8";
    ctx.fillRect(52, ry - 1, 7, 6);
  }

  // Flying projectile needle OR ready launcher needle at bottom
  if (w.flying) {
    ctx.save();
    ctx.translate(w.flying.deflecting ? CORE_CX + w.flying.x : CORE_CX, w.flying.y);
    ctx.rotate(w.flying.rot);
    drawNeedle(ctx, w.flying.color, PIN_LEN, false);
    ctx.restore();
  } else if (w.pinsRemaining > 0 && w.stageClearTimer <= 0 && !w.over) {
    ctx.save();
    ctx.translate(CORE_CX, LAUNCH_Y);
    drawNeedle(ctx, "#f5d796", PIN_LEN, false);
    ctx.restore();
  }

  // Sparks & shards
  for (const s of w.shards) {
    ctx.globalAlpha = Math.max(0, 1 - s.life / s.maxLife);
    ctx.fillStyle = s.color;
    ctx.fillRect(s.x - s.size / 2, s.y - s.size / 2, s.size, s.size);
  }
  ctx.globalAlpha = 1;
}
