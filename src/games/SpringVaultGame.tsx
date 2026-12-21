"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { GameComponentProps } from "@/lib/ai/types";
import { emitAsciiFx, emitHudState } from "@/lib/ascii/fx";
import { useCanvasStage } from "@/lib/ascii/useCanvasStage";
import { getMatchRng } from "@/lib/games/rng";
import {
  createVaultWorld,
  getVaultAltitudeZone,
  stepVaultWorld,
  VAULT_H,
  VAULT_W,
  type VaultEvent,
  type VaultWorld,
} from "@/lib/games/springVaultEngine";
import { triggerHaptic, useWakeLock } from "@/lib/platform/device";
import { sfx } from "@/lib/sound/sfx";

export function SpringVaultGame({
  config,
  onStatusChange,
  onMatchEnd,
  onScoreChange,
}: GameComponentProps) {
  const [phase, setPhase] = useState<"playing" | "p1done" | "over">("playing");
  const [paused, setPaused] = useState(false);
  const [hud, setHud] = useState({
    score: 0,
    altitude: 0,
    zone: "TROPOSPHERE",
    jetpack: false,
    p1Score: 0,
    player: 1 as 1 | 2,
    reason: "",
  });

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [initState] = useState(() => {
    const rng = getMatchRng("spring-vault-p1");
    return { rng, world: createVaultWorld(config.difficulty, rng) };
  });
  const rngRef = useRef<() => number>(initState.rng);
  const worldRef = useRef<VaultWorld>(initState.world);
  const phaseRef = useRef<"playing" | "p1done" | "over">("playing");
  const pausedRef = useRef(false);
  const playerRef = useRef<1 | 2>(1);
  const p1ScoreRef = useRef(0);
  const lastHudSyncRef = useRef(0);

  const keysRef = useRef<Set<string>>(new Set());
  const pointerSteerRef = useRef<number | null>(null);

  useWakeLock(phase === "playing" && !paused);

  const syncHud = useCallback(
    (w: VaultWorld) => {
      setHud({
        score: w.score,
        altitude: w.altitudeM,
        zone: getVaultAltitudeZone(w.altitudeM).name,
        jetpack: w.timeSec < w.jetpackUntil,
        p1Score: p1ScoreRef.current,
        player: playerRef.current,
        reason: w.overReason,
      });
      onScoreChange?.(w.score);
    },
    [onScoreChange],
  );

  const handleEvents = useCallback(
    (events: VaultEvent[]) => {
      const w = worldRef.current;
      for (const ev of events) {
        if (ev.type === "bounce") {
          sfx.jump();
          triggerHaptic(5);
        } else if (ev.type === "spring") {
          sfx.powerup();
          emitAsciiFx("powerup", { label: ev.label });
          triggerHaptic(12);
        } else if (ev.type === "break") {
          sfx.drop();
          triggerHaptic(6);
        } else if (ev.type === "jetpack") {
          sfx.combo(4);
          emitAsciiFx("powerup", { label: ev.label });
          triggerHaptic([12, 16, 12]);
        } else if (ev.type === "gameover") {
          sfx.explosion();
          emitAsciiFx("explosion", { label: "FALL!", shake: true });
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
              onMatchEnd?.({ kind: w.altitudeM >= 350 ? "win" : "lose", score: w.score });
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
      rngRef.current = getMatchRng(`spring-vault-p${forPlayer}`);
      worldRef.current = createVaultWorld(config.difficulty, rngRef.current);
      phaseRef.current = "playing";
      pausedRef.current = false;
      pointerSteerRef.current = null;
      setPhase("playing");
      setPaused(false);
      syncHud(worldRef.current);
    },
    [config.difficulty, syncHud],
  );

  useEffect(() => {
    const onBlur = () => {
      keysRef.current.clear();
      pointerSteerRef.current = null;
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
      if (["arrowleft", "arrowright", " "].includes(key)) e.preventDefault();

      if (key === "p" || key === "escape") {
        if (phaseRef.current === "playing") {
          const next = !pausedRef.current;
          pausedRef.current = next;
          setPaused(next);
        }
        return;
      }
      if (key === "r" && phaseRef.current === "over") {
        startRun(1);
        return;
      }
      if ((key === "enter" || key === " ") && phaseRef.current === "p1done") {
        startRun(2);
        return;
      }
      keysRef.current.add(key);
    };
    const onKeyUp = (e: KeyboardEvent) => {
      keysRef.current.delete(e.key.toLowerCase());
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, [startRun]);

  useEffect(() => {
    if (paused && phase === "playing") onStatusChange("PAUSED · PRESS P TO RESUME");
    else if (phase === "p1done") onStatusChange(`P1 SCORED ${hud.p1Score} · PASS TO PLAYER 2`);
    else if (phase === "over") onStatusChange(`${hud.reason || "CLIMB ENDED"} · SCORE ${hud.score}`);
    else onStatusChange(`${hud.zone} · ${hud.altitude}M · SCORE ${hud.score}`);

    emitHudState({
      intensity: Math.min(1, hud.altitude / 1200),
      combo: Math.floor(hud.altitude / 100),
      buff: hud.jetpack ? { label: "THRUSTER", remainingSec: 2, totalSec: 2.5 } : null,
      urgent: false,
    });
  }, [hud, onStatusChange, paused, phase]);

  const readSteer = useCallback((): number => {
    const k = keysRef.current;
    let s = 0;
    if (k.has("arrowleft") || k.has("a")) s -= 1;
    if (k.has("arrowright") || k.has("d")) s += 1;
    if (s !== 0) return s;
    return pointerSteerRef.current ?? 0;
  }, []);

  const updatePointerSteer = (clientX: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    if (!rect.width) return;
    const lx = ((clientX - rect.left) / rect.width) * VAULT_W;
    const diff = lx - worldRef.current.px;
    pointerSteerRef.current = Math.max(-1, Math.min(1, diff / 65));
  };

  useCanvasStage(canvasRef, {
    width: VAULT_W,
    height: VAULT_H,
    paused: paused || phase !== "playing",
    fixedStep: 1 / 60,
    onFixedStep: (fixedDt) => {
      if (phaseRef.current !== "playing" || pausedRef.current) return;
      const w = worldRef.current;
      const evs = stepVaultWorld(w, readSteer(), fixedDt, rngRef.current);
      if (evs.length > 0) {
        handleEvents(evs);
        syncHud(w);
      } else if (w.timeSec - lastHudSyncRef.current >= 0.12) {
        lastHudSyncRef.current = w.timeSec;
        syncHud(w);
      }
    },
    onFrame: (ctx) => {
      renderVaultScene(ctx, worldRef.current);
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
            ALT <strong className="text-amber-300">{hud.altitude}m</strong>
          </span>
          <span className="text-slate-400">
            SCORE <strong className="text-white">{hud.score}</strong>
          </span>
        </div>
        <div className="flex items-center gap-2">
          <span className="rounded bg-white/5 px-1.5 py-0.5 text-[10px] text-sky-300">
            {hud.zone}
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

      {/* Vertical Climb Canvas */}
      <div className="relative w-[min(100%,var(--inkwell-arcade-tall-max),calc(var(--inkwell-arcade-tall-dvh)*440/640))]">
        <canvas
          ref={canvasRef}
          onPointerDown={(e) => {
            if (phaseRef.current !== "playing" || pausedRef.current) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            updatePointerSteer(e.clientX);
          }}
          onPointerMove={(e) => {
            if (pointerSteerRef.current === null) return;
            updatePointerSteer(e.clientX);
          }}
          onPointerUp={() => {
            pointerSteerRef.current = null;
          }}
          onPointerCancel={() => {
            pointerSteerRef.current = null;
          }}
          className="block w-full touch-none rounded-xl border border-white/15 bg-[#080c14] shadow-2xl"
          style={{ aspectRatio: `${VAULT_W} / ${VAULT_H}` }}
        />

        {paused && phase === "playing" && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 rounded-xl bg-[#080c14]/82 backdrop-blur-[2px]">
            <div className="font-mono text-xs tracking-[0.25em] text-amber-300 uppercase">
              CLIMB PAUSED
            </div>
            <button
              type="button"
              onClick={togglePause}
              className="rounded-md border border-amber-400/50 bg-amber-400/15 px-4 py-1.5 font-mono text-xs font-semibold text-amber-200 hover:bg-amber-400/25"
            >
              RESUME VAULT
            </button>
          </div>
        )}

        {phase === "p1done" && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 rounded-xl bg-[#080c14]/86 p-6 text-center backdrop-blur-[2px]">
            <div className="font-mono text-xs tracking-[0.22em] text-amber-300 uppercase">
              PLAYER 1 FINISHED
            </div>
            <div className="font-mono text-2xl font-bold text-white">{hud.p1Score} PTS</div>
            <button
              type="button"
              onClick={() => startRun(2)}
              className="mt-1 rounded-md border border-sky-400/50 bg-sky-400/15 px-4 py-2 font-mono text-xs font-semibold tracking-wider text-sky-200 hover:bg-sky-400/25"
            >
              START PLAYER 2 CLIMB
            </button>
          </div>
        )}

        {phase === "over" && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 rounded-xl bg-[#080c14]/86 p-6 text-center backdrop-blur-[2px]">
            <div className="font-mono text-xs tracking-[0.22em] text-rose-300 uppercase">
              {hud.reason || "CLIMB ENDED"}
            </div>
            {config.opponent === "friend" ? (
              <div className="font-mono text-lg font-bold text-white">
                P1 {hud.p1Score} — P2 {hud.score}
              </div>
            ) : (
              <div className="font-mono text-2xl font-bold text-white">{hud.score} PTS</div>
            )}
            <div className="font-mono text-xs text-slate-400">
              Peak Altitude: {hud.altitude}m ({hud.zone})
            </div>
            <button
              type="button"
              onClick={() => startRun(1)}
              className="mt-1 rounded-md border border-amber-400/50 bg-amber-400/15 px-4 py-1.5 font-mono text-xs font-semibold tracking-wider text-amber-200 hover:bg-amber-400/25"
            >
              CLIMB AGAIN
            </button>
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 font-mono text-[10px] text-slate-400">
        <span>A / D, ARROWS, OR TOUCH-DRAG TO STEER</span>
        <span>WRAP AROUND EDGES · HIT EMERALD SPRINGS & THRUSTERS</span>
      </div>
    </div>
  );
}

function renderVaultScene(ctx: CanvasRenderingContext2D, w: VaultWorld) {
  const zone = getVaultAltitudeZone(w.altitudeM);
  const sky = ctx.createLinearGradient(0, 0, 0, VAULT_H);
  sky.addColorStop(0, zone.skyTop);
  sky.addColorStop(1, zone.skyBot);
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, VAULT_W, VAULT_H);

  // Subtle vertical parallax starfield & altitude ticks
  ctx.fillStyle = "rgba(248, 250, 252, 0.25)";
  for (let i = 0; i < 28; i++) {
    const sx = (i * 73) % VAULT_W;
    const sy = (((i * 119 - w.maxCamY * 0.22) % VAULT_H) + VAULT_H) % VAULT_H;
    ctx.fillRect(sx, sy, 2, 2);
  }

  ctx.save();
  ctx.translate(0, -w.maxCamY);

  // Platforms
  for (const p of w.platforms) {
    if (p.broken || p.y < w.maxCamY - 40 || p.y > w.maxCamY + VAULT_H + 40) continue;

    if (p.kind === "fragile") {
      // Cracked amber glass slab
      ctx.fillStyle = "rgba(217, 119, 6, 0.26)";
      ctx.strokeStyle = "#f59e0b";
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.roundRect(p.x, p.y, p.w, 12, 4);
      ctx.fill();
      ctx.stroke();
      ctx.strokeStyle = "#fde68a";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(p.x + p.w * 0.35, p.y);
      ctx.lineTo(p.x + p.w * 0.48, p.y + 12);
      ctx.moveTo(p.x + p.w * 0.65, p.y + 12);
      ctx.lineTo(p.x + p.w * 0.56, p.y);
      ctx.stroke();
    } else if (p.kind === "moving") {
      // Motorized cyan steel rail
      ctx.fillStyle = "#0e2238";
      ctx.strokeStyle = "#38bdf8";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(p.x, p.y, p.w, 13, 5);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = "#7dd3fc";
      ctx.fillRect(p.x + 8, p.y + 5, p.w - 16, 3);
    } else {
      // Solid obsidian architectural ledge with gold rim
      ctx.fillStyle = "#161f30";
      ctx.strokeStyle = "#d4a84f";
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.roundRect(p.x, p.y, p.w, 13, 5);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = "rgba(245, 215, 150, 0.22)";
      ctx.fillRect(p.x + 6, p.y + 2, p.w - 12, 3);
    }

    // Mounted Emerald Mechanical Coil Spring
    if (p.hasSpring) {
      const sx = p.x + p.w * 0.5;
      const sh = 14 * (1 - p.springCompressed * 0.45);
      ctx.strokeStyle = "#34d399";
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(sx - 8, p.y);
      ctx.lineTo(sx + 8, p.y - sh * 0.35);
      ctx.lineTo(sx - 8, p.y - sh * 0.7);
      ctx.lineTo(sx + 8, p.y - sh);
      ctx.stroke();
      ctx.fillStyle = "#a7f3d0";
      ctx.fillRect(sx - 11, p.y - sh - 4, 22, 4);
    }

    // Plasma Thruster Pickup
    if (p.hasJetpack) {
      const jx = p.x + p.w * 0.5;
      const jy = p.y - 18 + Math.sin(w.timeSec * 6) * 3;
      ctx.fillStyle = "#1e293b";
      ctx.strokeStyle = "#fbbf24";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(jx - 10, jy - 11, 20, 22, 5);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = "#38bdf8";
      ctx.fillRect(jx - 5, jy - 6, 10, 10);
    }
  }

  // Particles
  for (const pt of w.particles) {
    ctx.globalAlpha = Math.max(0, 1 - pt.life / pt.maxLife);
    ctx.fillStyle = pt.color;
    ctx.fillRect(pt.x - pt.size / 2, pt.y - pt.size / 2, pt.size, pt.size);
  }
  ctx.globalAlpha = 1;

  // Articulated Squash-and-Stretch Vault Runner!
  ctx.save();
  ctx.translate(w.px, w.py);
  const sqX = 1 + w.squash * 0.24 - Math.min(0.14, Math.abs(w.vy) / 3800);
  const sqY = 1 - w.squash * 0.24 + Math.min(0.16, Math.abs(w.vy) / 3400);
  ctx.scale(sqX * w.facing, sqY);

  // Twin plasma flames if jetpack active
  if (w.timeSec < w.jetpackUntil) {
    ctx.fillStyle = "#f59e0b";
    ctx.beginPath();
    ctx.moveTo(-11, 14);
    ctx.lineTo(-15, 34 + Math.sin(w.timeSec * 50) * 6);
    ctx.lineTo(-4, 14);
    ctx.moveTo(4, 14);
    ctx.lineTo(15, 34 + Math.cos(w.timeSec * 50) * 6);
    ctx.lineTo(11, 14);
    ctx.fill();
  }

  // Spring boots
  ctx.strokeStyle = "#34d399";
  ctx.lineWidth = 4;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(-6, 10);
  ctx.lineTo(-8, 18);
  ctx.moveTo(6, 10);
  ctx.lineTo(8, 18);
  ctx.stroke();

  // Suit torso
  ctx.fillStyle = "#111827";
  ctx.strokeStyle = "#f5d796";
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.roundRect(-13, -14, 26, 26, 8);
  ctx.fill();
  ctx.stroke();

  // Visor & chevron emblem
  ctx.fillStyle = "#38bdf8";
  ctx.beginPath();
  ctx.roundRect(-2, -9, 13, 7, 3);
  ctx.fill();
  ctx.fillStyle = "#f59e0b";
  ctx.fillRect(-7, 2, 10, 4);

  ctx.restore();
  ctx.restore();
}
