"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { GameComponentProps } from "@/lib/ai/types";
import { emitAsciiFx, emitHudState } from "@/lib/ascii/fx";
import { useCanvasStage } from "@/lib/ascii/useCanvasStage";
import {
  computeLaunchVelocity,
  createSiegeStage,
  launchSiegeShot,
  MAX_PULL_RADIUS,
  SIEGE_GROUND_Y,
  SIEGE_H,
  SIEGE_STAGES,
  SIEGE_W,
  SLING_ANCHOR_X,
  SLING_ANCHOR_Y,
  stepSiegeWorld,
  triggerProjectileAbility,
  type SiegeAmmoType,
  type SiegeState,
} from "@/lib/games/siegeSlingEngine";
import { triggerHaptic, useWakeLock } from "@/lib/platform/device";
import { sfx } from "@/lib/sound/sfx";

const AMMO_META: Record<SiegeAmmoType, { label: string; color: string }> = {
  iron: { label: "IRON", color: "#e2e8f0" },
  split: { label: "SPLIT", color: "#38bdf8" },
  blast: { label: "BLAST", color: "#f5c451" },
};

export function SiegeSlingGame({
  config,
  onStatusChange,
  onMatchEnd,
  onScoreChange,
}: GameComponentProps) {
  const [phase, setPhase] = useState<SiegeState["phase"] | "p1done">("aiming");
  const [paused, setPaused] = useState(false);
  const [hud, setHud] = useState({
    score: 0,
    stage: 1,
    stageName: SIEGE_STAGES[0].name,
    ammo: SIEGE_STAGES[0].ammo,
    targetsLeft: SIEGE_STAGES[0].targets.length,
    p1Score: 0,
    player: 1 as 1 | 2,
  });

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [initWorld] = useState(() => createSiegeStage(0, 0));
  const stateRef = useRef<SiegeState>(initWorld);
  const pausedRef = useRef(false);
  const dragRef = useRef<{ active: boolean; x: number; y: number }>({
    active: false,
    x: SLING_ANCHOR_X,
    y: SLING_ANCHOR_Y,
  });
  const playerRef = useRef<1 | 2>(1);
  const p1ScoreRef = useRef(0);
  const p1DoneRef = useRef(false);

  useWakeLock(!paused && (phase === "aiming" || phase === "flight" || phase === "settling"));

  const syncHud = useCallback(
    (s: SiegeState) => {
      setHud({
        score: s.score,
        stage: s.stageIndex + 1,
        stageName: s.stageName,
        ammo: [...s.ammoQueue],
        targetsLeft: s.targets.filter((t) => t.alive).length,
        p1Score: p1ScoreRef.current,
        player: playerRef.current,
      });
      onScoreChange?.(s.score);
    },
    [onScoreChange],
  );

  const startStage = useCallback(
    (idx: number, cumScore: number) => {
      const next = createSiegeStage(idx, cumScore);
      stateRef.current = next;
      dragRef.current = { active: false, x: SLING_ANCHOR_X, y: SLING_ANCHOR_Y };
      p1DoneRef.current = false;
      pausedRef.current = false;
      setPaused(false);
      setPhase(next.phase);
      syncHud(next);
    },
    [syncHud],
  );

  const startFullRun = useCallback(
    (forPlayer: 1 | 2) => {
      playerRef.current = forPlayer;
      if (forPlayer === 1) p1ScoreRef.current = 0;
      startStage(0, 0);
    },
    [startStage],
  );

  useEffect(() => {
    if (phase === "p1done") {
      onStatusChange?.(`P1 finished (${hud.p1Score} pts) — Player 2 ready`);
    } else if (paused) {
      onStatusChange?.("Paused");
    } else if (phase === "victory") {
      onStatusChange?.(`All 5 fortresses breached · ${hud.score} pts`);
    } else if (phase === "failed") {
      onStatusChange?.(`Fortress held on Stage ${hud.stage}`);
    } else {
      onStatusChange?.(
        `Stage ${hud.stage}/${SIEGE_STAGES.length} · ${hud.stageName} · ${hud.targetsLeft} targets`,
      );
    }
  }, [hud.p1Score, hud.score, hud.stage, hud.stageName, hud.targetsLeft, onStatusChange, paused, phase]);

  useEffect(() => {
    const onBlur = () => {
      dragRef.current.active = false;
      if (!pausedRef.current && (stateRef.current.phase === "aiming" || stateRef.current.phase === "flight")) {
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
        if (!p1DoneRef.current && (stateRef.current.phase === "aiming" || stateRef.current.phase === "flight")) {
          e.preventDefault();
          const next = !pausedRef.current;
          pausedRef.current = next;
          setPaused(next);
        }
        return;
      }

      if (key === " " && !pausedRef.current && stateRef.current.phase === "flight") {
        e.preventDefault();
        const used = triggerProjectileAbility(stateRef.current);
        if (used === "split") {
          sfx.coinStreak(5, 0);
          emitAsciiFx("powerup", { label: "TRI-SPLIT" });
        } else if (used === "blast") {
          sfx.explosion();
          emitAsciiFx("stage", { label: "DETONATE", shake: true });
          triggerHaptic([20, 12, 20]);
        }
        return;
      }

      if (key === "r" && !pausedRef.current) {
        if (stateRef.current.phase === "failed" || stateRef.current.phase === "aiming") {
          e.preventDefault();
          startStage(stateRef.current.stageIndex, stateRef.current.score - stateRef.current.stageScore);
        }
        return;
      }

      if (key === "enter" || key === " ") {
        if (p1DoneRef.current) {
          e.preventDefault();
          startFullRun(2);
        } else if (stateRef.current.phase === "stageClear") {
          e.preventDefault();
          startStage(stateRef.current.stageIndex + 1, stateRef.current.score);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [startFullRun, startStage]);

  useCanvasStage(canvasRef, {
    width: SIEGE_W,
    height: SIEGE_H,
    paused: paused || phase === "p1done",
    fixedStep: 1 / 60,
    onFixedStep: (fixedDt) => {
      if (pausedRef.current || p1DoneRef.current) return;
      const s = stateRef.current;
      const prevPhase = s.phase;
      const ev = stepSiegeWorld(s, fixedDt);

      if (ev.blockBroken) {
        sfx.pinStick(2);
        triggerHaptic(8);
      }
      if (ev.targetEliminated) {
        sfx.coinStreak(6, 0);
        emitAsciiFx("combo", { label: "CORE SHATTER" });
        triggerHaptic(14);
      }
      if (ev.impact && !ev.blockBroken) {
        sfx.click();
      }
      if (ev.stageCleared) {
        sfx.win();
        emitAsciiFx("stage", { label: `${s.stageName} BREACHED`, shake: true });
        triggerHaptic([16, 18, 16]);

        if (s.phase === "victory") {
          if (config.opponent === "friend" && playerRef.current === 1) {
            p1ScoreRef.current = s.score;
            p1DoneRef.current = true;
            setPhase("p1done");
            sfx.banner();
          } else {
            setPhase("victory");
            if (config.opponent === "friend") {
              const win = s.score > p1ScoreRef.current;
              const draw = s.score === p1ScoreRef.current;
              onMatchEnd?.({
                kind: draw ? "draw" : win ? "win" : "lose",
                score: Math.max(s.score, p1ScoreRef.current),
              });
            } else {
              onMatchEnd?.({ kind: "win", score: s.score });
            }
          }
        } else {
          setPhase("stageClear");
        }
      }
      if (ev.stageFailed) {
        sfx.lose();
        if (config.opponent === "friend" && playerRef.current === 1) {
          p1ScoreRef.current = s.score;
          p1DoneRef.current = true;
          setPhase("p1done");
          sfx.banner();
        } else {
          setPhase("failed");
          if (config.opponent === "friend") {
            const win = s.score > p1ScoreRef.current;
            const draw = s.score === p1ScoreRef.current;
            onMatchEnd?.({
              kind: draw ? "draw" : win ? "win" : "lose",
              score: Math.max(s.score, p1ScoreRef.current),
            });
          } else {
            onMatchEnd?.({ kind: s.stageIndex >= 2 ? "win" : "lose", score: s.score });
          }
        }
      }

      if (prevPhase !== s.phase && !ev.stageCleared && !ev.stageFailed) {
        setPhase(s.phase);
      }

      emitHudState({
        intensity: s.phase === "flight" ? 0.55 : 0.15,
        combo: s.targets.filter((t) => !t.alive).length,
      });

      syncHud(s);
    },
    onFrame: (ctx) => {
      renderSiegeScene(ctx, stateRef.current, dragRef.current);
    },
  });

  const toCanvasCoords = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: SLING_ANCHOR_X, y: SLING_ANCHOR_Y };
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((clientX - rect.left) / rect.width) * SIEGE_W,
      y: ((clientY - rect.top) / rect.height) * SIEGE_H,
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (pausedRef.current || p1DoneRef.current) return;
    const s = stateRef.current;
    if (s.phase === "flight") {
      const used = triggerProjectileAbility(s);
      if (used === "split") {
        sfx.coinStreak(5, 0);
        emitAsciiFx("powerup", { label: "TRI-SPLIT" });
      } else if (used === "blast") {
        sfx.explosion();
        emitAsciiFx("stage", { label: "DETONATE", shake: true });
        triggerHaptic([20, 12, 20]);
      }
      return;
    }

    if (s.phase !== "aiming" || s.ammoQueue.length === 0) return;
    const pt = toCanvasCoords(e.clientX, e.clientY);
    if (Math.hypot(pt.x - SLING_ANCHOR_X, pt.y - SLING_ANCHOR_Y) <= 105) {
      (e.currentTarget as HTMLDivElement).setPointerCapture(e.pointerId);
      const dx = pt.x - SLING_ANCHOR_X;
      const dy = pt.y - SLING_ANCHOR_Y;
      const dist = Math.hypot(dx, dy);
      const clampedX =
        dist > MAX_PULL_RADIUS ? SLING_ANCHOR_X + (dx / dist) * MAX_PULL_RADIUS : pt.x;
      const clampedY =
        dist > MAX_PULL_RADIUS ? SLING_ANCHOR_Y + (dy / dist) * MAX_PULL_RADIUS : pt.y;
      dragRef.current = { active: true, x: clampedX, y: Math.min(SIEGE_GROUND_Y - 14, clampedY) };
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current.active) return;
    const pt = toCanvasCoords(e.clientX, e.clientY);
    const dx = pt.x - SLING_ANCHOR_X;
    const dy = pt.y - SLING_ANCHOR_Y;
    const dist = Math.hypot(dx, dy);
    const clampedX =
      dist > MAX_PULL_RADIUS ? SLING_ANCHOR_X + (dx / dist) * MAX_PULL_RADIUS : pt.x;
    const clampedY =
      dist > MAX_PULL_RADIUS ? SLING_ANCHOR_Y + (dy / dist) * MAX_PULL_RADIUS : pt.y;
    dragRef.current = { active: true, x: clampedX, y: Math.min(SIEGE_GROUND_Y - 14, clampedY) };
  };

  const handlePointerUp = () => {
    if (!dragRef.current.active) return;
    const { x, y } = dragRef.current;
    dragRef.current.active = false;
    if (launchSiegeShot(stateRef.current, x, y)) {
      sfx.laneWhoosh(-1);
      triggerHaptic(12);
      setPhase("flight");
      syncHud(stateRef.current);
    }
  };

  const togglePause = () => {
    if (p1DoneRef.current || stateRef.current.phase === "victory" || stateRef.current.phase === "failed") {
      return;
    }
    const next = !paused;
    pausedRef.current = next;
    setPaused(next);
  };

  return (
    <div className="flex w-full flex-col items-center gap-2.5 select-none">
      {/* Telemetry Strip */}
      <div className="flex w-[min(100%,var(--inkwell-arcade-wide-max),calc(var(--inkwell-arcade-wide-dvh)*680/440))] flex-wrap items-center justify-between gap-2 border border-[#242424] bg-[#0a0a0a]/95 px-3 py-2 font-mono text-[11px]">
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
            STAGE <strong className="text-sky-300">{hud.stage}/{SIEGE_STAGES.length}</strong>
          </span>
          <span className="hidden text-slate-500 sm:inline">{hud.stageName}</span>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1">
            {hud.ammo.map((type, idx) => (
              <span
                key={`${type}-${idx}`}
                className="rounded border px-1.5 py-0.5 text-[10px] font-semibold"
                style={{
                  borderColor: `${AMMO_META[type].color}66`,
                  color: AMMO_META[type].color,
                  opacity: idx === 0 ? 1 : 0.6,
                }}
              >
                {AMMO_META[type].label}
              </span>
            ))}
          </div>
          <button
            type="button"
            onClick={() => startStage(hud.stage - 1, Math.max(0, stateRef.current.score - stateRef.current.stageScore))}
            className="rounded border border-white/15 px-2 py-0.5 text-[10px] text-slate-300 hover:border-sky-400/50 hover:text-sky-200"
          >
            RETRY STAGE
          </button>
          <button
            type="button"
            onClick={togglePause}
            className="rounded border border-white/15 px-2 py-0.5 text-[10px] text-slate-300 hover:border-amber-400/50 hover:text-amber-200"
          >
            {paused ? "RESUME" : "PAUSE"}
          </button>
        </div>
      </div>

      {/* Stage Canvas */}
      <div
        className="relative w-[min(100%,var(--inkwell-arcade-wide-max),calc(var(--inkwell-arcade-wide-dvh)*680/440))] overflow-hidden rounded-xl border border-white/12 bg-[#080c13] shadow-2xl"
        style={{ aspectRatio: `${SIEGE_W} / ${SIEGE_H}`, touchAction: "none" }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
      >
        <canvas ref={canvasRef} className="block h-full w-full" />

        {paused && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-[#080c13]/82 backdrop-blur-xs">
            <span className="font-mono text-xs tracking-[0.26em] text-amber-300">SIEGE PAUSED</span>
            <button
              type="button"
              onClick={togglePause}
              className="rounded-lg border border-amber-400/50 bg-amber-400/15 px-4 py-1.5 font-mono text-xs font-semibold text-amber-100 hover:bg-amber-400/25"
            >
              RESUME (P)
            </button>
          </div>
        )}

        {phase === "stageClear" && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-[#080c13]/82 px-6 text-center backdrop-blur-xs">
            <span className="font-mono text-[11px] tracking-[0.24em] text-emerald-300">
              FORTRESS BREACHED
            </span>
            <div className="font-mono text-2xl font-bold text-amber-300">{hud.score} PTS</div>
            <button
              type="button"
              onClick={() => startStage(stateRef.current.stageIndex + 1, stateRef.current.score)}
              className="rounded-lg border border-emerald-400/50 bg-emerald-400/20 px-5 py-2 font-mono text-xs font-semibold text-emerald-100 hover:bg-emerald-400/30"
            >
              NEXT FORTRESS (ENTER)
            </button>
          </div>
        )}

        {phase === "p1done" && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-[#080c13]/86 px-6 text-center backdrop-blur-xs">
            <span className="font-mono text-[11px] tracking-[0.22em] text-amber-300">
              PLAYER 1 SCORE: {hud.p1Score}
            </span>
            <h3 className="text-lg font-semibold text-white">Hand Over Catapult to Player 2</h3>
            <button
              type="button"
              onClick={() => startFullRun(2)}
              className="rounded-lg border border-sky-400/50 bg-sky-400/20 px-5 py-2 font-mono text-xs font-semibold text-sky-100 hover:bg-sky-400/30"
            >
              START PLAYER 2 CAMPAIGN
            </button>
          </div>
        )}

        {(phase === "failed" || phase === "victory") && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-[#080c13]/86 px-6 text-center backdrop-blur-xs">
            <span
              className={`font-mono text-[11px] tracking-[0.24em] ${
                phase === "victory" ? "text-emerald-300" : "text-rose-400"
              }`}
            >
              {phase === "victory" ? "CAMPAIGN COMPLETE" : "OUT OF ORDNANCE"}
            </span>
            <div className="font-mono text-2xl font-bold text-amber-300">{hud.score} PTS</div>
            {config.opponent === "friend" && (
              <p className="font-mono text-xs text-sky-300">
                P1: {hud.p1Score} · P2: {hud.score} —{" "}
                {hud.score === hud.p1Score
                  ? "DRAW"
                  : hud.score > hud.p1Score
                    ? "PLAYER 2 WINS"
                    : "PLAYER 1 WINS"}
              </p>
            )}
            <button
              type="button"
              onClick={() => startFullRun(1)}
              className="rounded-lg border border-amber-400/50 bg-amber-400/20 px-5 py-2 font-mono text-xs font-semibold text-amber-100 hover:bg-amber-400/30"
            >
              NEW CAMPAIGN
            </button>
          </div>
        )}
      </div>

      <p className="text-center font-mono text-[11px] text-slate-400">
        Drag back from the slingshot to aim · Click / Space mid-flight to trigger Split or Blast shot · P pauses
      </p>
    </div>
  );
}

function renderSiegeScene(
  ctx: CanvasRenderingContext2D,
  s: SiegeState,
  drag: { active: boolean; x: number; y: number },
): void {
  ctx.fillStyle = "#0a0f18";
  ctx.fillRect(0, 0, SIEGE_W, SIEGE_H);

  // Blueprint drafting grid
  ctx.strokeStyle = "rgba(148, 163, 184, 0.06)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = 40; x < SIEGE_W; x += 40) {
    ctx.moveTo(x, 0);
    ctx.lineTo(x, SIEGE_GROUND_Y);
  }
  for (let y = 40; y < SIEGE_GROUND_Y; y += 40) {
    ctx.moveTo(0, y);
    ctx.lineTo(SIEGE_W, y);
  }
  ctx.stroke();

  // Ground terrace
  ctx.fillStyle = "#161f2e";
  ctx.fillRect(0, SIEGE_GROUND_Y, SIEGE_W, SIEGE_H - SIEGE_GROUND_Y);
  ctx.fillStyle = "#334155";
  ctx.fillRect(0, SIEGE_GROUND_Y, SIEGE_W, 3);

  // Catapult pedestal & fork
  ctx.fillStyle = "#475569";
  ctx.fillRect(SLING_ANCHOR_X - 6, SLING_ANCHOR_Y, 12, SIEGE_GROUND_Y - SLING_ANCHOR_Y);
  ctx.strokeStyle = "#cbd5e1";
  ctx.lineWidth = 4;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(SLING_ANCHOR_X - 10, SLING_ANCHOR_Y - 12);
  ctx.lineTo(SLING_ANCHOR_X, SLING_ANCHOR_Y + 6);
  ctx.lineTo(SLING_ANCHOR_X + 10, SLING_ANCHOR_Y - 10);
  ctx.stroke();

  // Parabolic prediction trajectory while aiming
  const currentAmmo = s.ammoQueue[0];
  if (s.phase === "aiming" && currentAmmo) {
    const px = drag.active ? drag.x : SLING_ANCHOR_X;
    const py = drag.active ? drag.y : SLING_ANCHOR_Y;

    // Tension bands
    ctx.strokeStyle = "#f5c451";
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(SLING_ANCHOR_X - 9, SLING_ANCHOR_Y - 10);
    ctx.lineTo(px, py);
    ctx.lineTo(SLING_ANCHOR_X + 9, SLING_ANCHOR_Y - 9);
    ctx.stroke();

    if (drag.active) {
      const { vx, vy } = computeLaunchVelocity(px, py);
      if (Math.hypot(vx, vy) >= 95) {
        ctx.fillStyle = "rgba(245, 196, 81, 0.55)";
        for (let step = 1; step <= 14; step++) {
          const t = step * 0.055;
          const tx = SLING_ANCHOR_X + vx * t;
          const ty = SLING_ANCHOR_Y + vy * t + 0.5 * 640 * t * t;
          if (ty >= SIEGE_GROUND_Y) break;
          ctx.beginPath();
          ctx.arc(tx, ty, Math.max(1.8, 3.6 - step * 0.14), 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    // Chambered projectile
    ctx.fillStyle = AMMO_META[currentAmmo].color;
    ctx.beginPath();
    ctx.arc(px, py, currentAmmo === "iron" ? 13 : currentAmmo === "blast" ? 12 : 10, 0, Math.PI * 2);
    ctx.fill();
  }

  // Structural blocks
  for (const b of s.blocks) {
    const hpRatio = Math.max(0.25, b.hp / b.maxHp);
    if (b.material === "glass") {
      ctx.fillStyle = `rgba(125, 211, 252, ${0.22 + hpRatio * 0.25})`;
      ctx.strokeStyle = "#7dd3fc";
    } else if (b.material === "timber") {
      ctx.fillStyle = hpRatio > 0.55 ? "#92400e" : "#78350f";
      ctx.strokeStyle = "#f59e0b";
    } else {
      ctx.fillStyle = hpRatio > 0.55 ? "#475569" : "#334155";
      ctx.strokeStyle = "#94a3b8";
    }
    ctx.lineWidth = 1.5;
    ctx.fillRect(b.x, b.y, b.w, b.h);
    ctx.strokeRect(b.x + 0.5, b.y + 0.5, b.w - 1, b.h - 1);
  }

  // Red Core Sentinels
  for (const t of s.targets) {
    if (!t.alive) continue;
    ctx.fillStyle = "rgba(251, 113, 133, 0.22)";
    ctx.beginPath();
    ctx.arc(t.x, t.y, t.r + 4, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "#fb7185";
    ctx.beginPath();
    ctx.arc(t.x, t.y, t.r, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "#080c13";
    ctx.beginPath();
    ctx.arc(t.x, t.y, 4.5, 0, Math.PI * 2);
    ctx.fill();
  }

  // Active flight projectiles & trails
  for (const p of s.projectiles) {
    if (p.trail.length > 1) {
      ctx.strokeStyle = "rgba(226, 232, 240, 0.25)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(p.trail[0].x, p.trail[0].y);
      for (let i = 1; i < p.trail.length; i++) {
        ctx.lineTo(p.trail[i].x, p.trail[i].y);
      }
      ctx.stroke();
    }

    ctx.fillStyle = AMMO_META[p.type].color;
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#080c13";
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }

  // Fracture shards
  for (const sh of s.shards) {
    ctx.globalAlpha = Math.max(0, sh.life / sh.maxLife);
    ctx.fillStyle = sh.color;
    ctx.fillRect(sh.x - sh.size * 0.5, sh.y - sh.size * 0.5, sh.size, sh.size);
  }
  ctx.globalAlpha = 1;
}
