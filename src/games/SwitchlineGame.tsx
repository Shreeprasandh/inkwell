"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { GameComponentProps } from "@/lib/ai/types";
import { emitAsciiFx, emitHudState } from "@/lib/ascii/fx";
import { useCanvasStage } from "@/lib/ascii/useCanvasStage";
import { getMatchRng } from "@/lib/games/rng";
import {
  createSwitchWorld,
  HORIZON_Y,
  projectPoint,
  queueSwitchInput,
  stepSwitchWorld,
  SWITCH_H,
  SWITCH_W,
  type SwitchEvent,
  type SwitchObstacle,
  type SwitchPickup,
  type SwitchWorld,
} from "@/lib/games/switchlineEngine";
import { useSwipeGesture } from "@/lib/input/useSwipeGesture";
import { triggerHaptic, useWakeLock } from "@/lib/platform/device";
import { sfx } from "@/lib/sound/sfx";

const Z_FAR = 76;
const HALF_CAR_W = 0.39;

export function SwitchlineGame({
  config,
  onStatusChange,
  onMatchEnd,
  onScoreChange,
}: GameComponentProps) {
  const [phase, setPhase] = useState<"playing" | "p1done" | "over">("playing");
  const [paused, setPaused] = useState(false);
  const [hud, setHud] = useState({
    score: 0,
    coins: 0,
    dist: 0,
    speedKmh: 48,
    shield: false,
    buff: "",
    stumbleWarn: false,
    p1Score: 0,
    player: 1 as 1 | 2,
    reason: "",
  });

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [initState] = useState(() => {
    const rng = getMatchRng("switchline-p1");
    return { rng, world: createSwitchWorld(config.difficulty, rng) };
  });
  const rngRef = useRef<() => number>(initState.rng);
  const worldRef = useRef<SwitchWorld>(initState.world);
  const phaseRef = useRef<"playing" | "p1done" | "over">("playing");
  const pausedRef = useRef(false);
  const playerRef = useRef<1 | 2>(1);
  const p1ScoreRef = useRef(0);
  const lastHudSyncRef = useRef(0);

  useWakeLock(phase === "playing" && !paused);

  const syncHud = useCallback(
    (w: SwitchWorld) => {
      const buffs: string[] = [];
      if (w.timeSec < w.boostUntil) buffs.push("OVERDRIVE 2×");
      if (w.timeSec < w.magnetUntil) buffs.push("MAGNET");
      setHud({
        score: w.score,
        coins: w.coins,
        dist: Math.floor(w.distance),
        speedKmh: Math.round(w.speed * 3.8),
        shield: w.shield,
        buff: buffs.join(" · "),
        stumbleWarn: w.timeSec < w.stumbleUntil,
        p1Score: p1ScoreRef.current,
        player: playerRef.current,
        reason: w.overReason,
      });
      onScoreChange?.(w.score);
    },
    [onScoreChange],
  );

  const handleEvents = useCallback(
    (events: SwitchEvent[]) => {
      const w = worldRef.current;
      for (const ev of events) {
        if (ev.type === "lane") {
          sfx.laneWhoosh(ev.lane ?? 0);
          triggerHaptic(5);
        } else if (ev.type === "jump") {
          sfx.jump();
          triggerHaptic(7);
        } else if (ev.type === "slide") {
          sfx.laneWhoosh(0);
          triggerHaptic(6);
        } else if (ev.type === "coin") {
          sfx.coinStreak(ev.value ?? 1, (ev.lane ?? 0) * 0.55);
        } else if (ev.type === "powerup") {
          sfx.powerup();
          emitAsciiFx("powerup", { label: ev.label });
          triggerHaptic([10, 18, 12]);
        } else if (ev.type === "stumble") {
          sfx.error();
          emitAsciiFx("damage", { label: ev.label, shake: true });
          triggerHaptic([18, 14, 18]);
        } else if (ev.type === "shield-break") {
          sfx.explosion();
          emitAsciiFx("powerup", { label: ev.label, shake: true });
          triggerHaptic([24, 20, 24]);
        } else if (ev.type === "gameover") {
          sfx.explosion();
          emitAsciiFx("explosion", { label: "DERAILED!", shake: true });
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
              onMatchEnd?.({ kind: w.score >= 1500 ? "win" : "lose", score: w.score });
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
      rngRef.current = getMatchRng(`switchline-p${forPlayer}`);
      worldRef.current = createSwitchWorld(config.difficulty, rngRef.current);
      phaseRef.current = "playing";
      pausedRef.current = false;
      setPhase("playing");
      setPaused(false);
      syncHud(worldRef.current);
    },
    [config.difficulty, syncHud],
  );

  // Instant 4-way mobile swipe gestures
  useSwipeGesture(canvasRef, {
    enabled: phase === "playing" && !paused,
    onSwipe: (dir) => {
      if (dir === "left") queueSwitchInput(worldRef.current, "left");
      else if (dir === "right") queueSwitchInput(worldRef.current, "right");
      else if (dir === "up") queueSwitchInput(worldRef.current, "jump");
      else if (dir === "down") queueSwitchInput(worldRef.current, "slide");
    },
  });

  // Pause automatically on tab switch / blur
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

  // Keyboard controls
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

      if (key === "arrowleft" || key === "a") {
        e.preventDefault();
        queueSwitchInput(worldRef.current, "left");
      } else if (key === "arrowright" || key === "d") {
        e.preventDefault();
        queueSwitchInput(worldRef.current, "right");
      } else if (key === "arrowup" || key === "w" || key === " ") {
        e.preventDefault();
        queueSwitchInput(worldRef.current, "jump");
      } else if (key === "arrowdown" || key === "s") {
        e.preventDefault();
        queueSwitchInput(worldRef.current, "slide");
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [startRun]);

  // Status + HUD sync
  useEffect(() => {
    if (paused && phase === "playing") {
      onStatusChange("PAUSED · PRESS P TO RESUME");
    } else if (phase === "p1done") {
      onStatusChange(`PLAYER 1 SCORED ${hud.p1Score} · PASS TO PLAYER 2`);
    } else if (phase === "over") {
      onStatusChange(`RUN OVER · ${hud.reason || "DERAILED"} · SCORE ${hud.score}`);
    } else {
      const pfx = config.opponent === "friend" ? `P${hud.player} · ` : "";
      onStatusChange(`${pfx}${hud.dist}M · ${hud.speedKmh} KM/H · SCORE ${hud.score}`);
    }
    const w = worldRef.current;
    const buffObj =
      w.timeSec < w.boostUntil
        ? { label: "OVERDRIVE 2×", remainingSec: Math.max(0, w.boostUntil - w.timeSec), totalSec: 3.8 }
        : w.timeSec < w.magnetUntil
          ? { label: "MAGNET", remainingSec: Math.max(0, w.magnetUntil - w.timeSec), totalSec: 7.5 }
          : null;
    emitHudState({
      intensity: Math.min(1, (hud.speedKmh - 45) / 70 + (buffObj ? 0.25 : 0)),
      combo: hud.coins,
      buff: buffObj,
      urgent: hud.stumbleWarn && phase === "playing",
    });
  }, [config.opponent, hud, onStatusChange, paused, phase]);

  // 60Hz fixed-step physics + 2.5D painter's-algorithm renderer
  useCanvasStage(canvasRef, {
    width: SWITCH_W,
    height: SWITCH_H,
    paused: paused || phase !== "playing",
    fixedStep: 1 / 60,
    onFixedStep: (fixedDt) => {
      if (phaseRef.current !== "playing" || pausedRef.current) return;
      const w = worldRef.current;
      const evs = stepSwitchWorld(w, fixedDt, rngRef.current);
      if (evs.length > 0) {
        handleEvents(evs);
        syncHud(w);
      } else if (w.timeSec - lastHudSyncRef.current >= 0.12) {
        lastHudSyncRef.current = w.timeSec;
        syncHud(w);
      }
    },
    onFrame: (ctx) => {
      renderSwitchScene(ctx, worldRef.current);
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
      <div className="flex w-full max-w-[470px] items-center justify-between gap-2 rounded-lg border border-white/10 bg-[#0c111a]/90 px-3 py-2 font-mono text-[11px]">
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
            COINS <strong className="text-yellow-300">{hud.coins}</strong>
          </span>
        </div>
        <div className="flex items-center gap-2">
          {hud.shield && (
            <span className="rounded bg-sky-400/20 px-1.5 py-0.5 text-[10px] font-semibold text-sky-200">
              SHIELD
            </span>
          )}
          {hud.buff && (
            <span className="rounded bg-emerald-400/20 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-200">
              {hud.buff}
            </span>
          )}
          {hud.stumbleWarn && !hud.buff && (
            <span className="rounded bg-rose-500/25 px-1.5 py-0.5 text-[10px] font-semibold text-rose-200">
              STUMBLED
            </span>
          )}
          <span className="text-slate-400">{hud.dist}m</span>
          <button
            type="button"
            onClick={togglePause}
            className="rounded border border-white/15 px-2 py-0.5 text-[10px] text-slate-300 hover:border-amber-400/50 hover:text-amber-200"
          >
            {paused ? "RESUME" : "PAUSE"}
          </button>
        </div>
      </div>

      {/* 2.5D Perspective Canvas */}
      <div className="relative w-[min(100%,var(--inkwell-arcade-tall-max),calc(var(--inkwell-arcade-tall-dvh)*500/680))]">
        <canvas
          ref={canvasRef}
          className="block w-full touch-none rounded-xl border border-white/15 bg-[#05080f] shadow-2xl"
          style={{ aspectRatio: `${SWITCH_W} / ${SWITCH_H}` }}
        />

        {paused && phase === "playing" && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 rounded-xl bg-[#05080f]/82 backdrop-blur-[2px]">
            <div className="font-mono text-xs tracking-[0.25em] text-amber-300 uppercase">
              TRACK PAUSED
            </div>
            <button
              type="button"
              onClick={togglePause}
              className="rounded-md border border-amber-400/50 bg-amber-400/15 px-4 py-1.5 font-mono text-xs font-semibold text-amber-200 hover:bg-amber-400/25"
            >
              RESUME RUN
            </button>
          </div>
        )}

        {phase === "p1done" && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 rounded-xl bg-[#05080f]/86 p-6 text-center backdrop-blur-[2px]">
            <div className="font-mono text-xs tracking-[0.22em] text-amber-300 uppercase">
              PLAYER 1 FINISHED
            </div>
            <div className="font-mono text-2xl font-bold text-white">{hud.p1Score} PTS</div>
            <div className="font-mono text-xs text-slate-300">{hud.reason}</div>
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
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 rounded-xl bg-[#05080f]/86 p-6 text-center backdrop-blur-[2px]">
            <div className="font-mono text-xs tracking-[0.22em] text-rose-300 uppercase">
              {hud.reason || "DERAILED"}
            </div>
            {config.opponent === "friend" ? (
              <div className="font-mono text-lg font-bold text-white">
                P1 {hud.p1Score} — P2 {hud.score}
              </div>
            ) : (
              <div className="font-mono text-2xl font-bold text-white">{hud.score} PTS</div>
            )}
            <div className="font-mono text-xs text-slate-400">
              {hud.dist}m run · {hud.coins} coins · {hud.speedKmh} km/h
            </div>
            <button
              type="button"
              onClick={() => startRun(1)}
              className="mt-1 rounded-md border border-amber-400/50 bg-amber-400/15 px-4 py-1.5 font-mono text-xs font-semibold tracking-wider text-amber-200 hover:bg-amber-400/25"
            >
              RUN AGAIN
            </button>
          </div>
        )}
      </div>

      {/* Hint Strip */}
      <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 font-mono text-[10px] text-slate-400">
        <span>SWIPE OR WASD / ARROWS</span>
        <span>DOWN IN AIR: FAST-SLAM SLIDE</span>
        <span>CLIMB GOLDEN RAMPS ONTO ROOFS</span>
      </div>
    </div>
  );
}

function renderSwitchScene(ctx: CanvasRenderingContext2D, w: SwitchWorld) {
  const isBoost = w.timeSec < w.boostUntil;
  const boostRatio = isBoost ? 1 : 0;

  ctx.save();
  if (w.shakeTimer > 0) {
    const mag = w.shakeTimer * 18;
    ctx.translate(
      Math.sin(w.timeSec * 90) * mag,
      Math.cos(w.timeSec * 77) * mag * 0.7,
    );
  }

  // 1. Night Sky & Horizon Glow
  const skyGrad = ctx.createLinearGradient(0, 0, 0, HORIZON_Y + 24);
  skyGrad.addColorStop(0, "#05070d");
  skyGrad.addColorStop(0.65, "#0d1629");
  skyGrad.addColorStop(1, isBoost ? "#1e3a5f" : "#1c2233");
  ctx.fillStyle = skyGrad;
  ctx.fillRect(0, 0, SWITCH_W, HORIZON_Y + 24);

  // Subtle city skyline silhouettes at horizon
  const skylineParallax = -w.camX * 22;
  ctx.fillStyle = "#090f1d";
  const towers = [
    [-20, 44, 58],
    [32, 34, 86],
    [76, 48, 64],
    [130, 38, 102],
    [176, 52, 54],
    [238, 42, 92],
    [290, 56, 70],
    [354, 40, 108],
    [402, 46, 62],
    [454, 54, 78],
  ];
  for (const [tx, tw, th] of towers) {
    const bx = tx + skylineParallax;
    ctx.fillRect(bx, HORIZON_Y - th, tw, th + 6);
    // Tiny amber window accents
    ctx.fillStyle = "rgba(245, 215, 150, 0.24)";
    for (let wy = HORIZON_Y - th + 8; wy < HORIZON_Y - 12; wy += 12) {
      ctx.fillRect(bx + 6, wy, 4, 4);
      if (tw > 40) ctx.fillRect(bx + tw - 12, wy + 4, 4, 4);
    }
    ctx.fillStyle = "#090f1d";
  }

  // Horizon accent band
  ctx.fillStyle = isBoost ? "rgba(56, 189, 248, 0.28)" : "rgba(245, 215, 150, 0.16)";
  ctx.fillRect(0, HORIZON_Y - 2, SWITCH_W, 4);

  // 2. Ground Ballast Bed
  const groundGrad = ctx.createLinearGradient(0, HORIZON_Y, 0, SWITCH_H);
  groundGrad.addColorStop(0, "#0b101b");
  groundGrad.addColorStop(0.28, "#101725");
  groundGrad.addColorStop(1, "#0a0f19");
  ctx.fillStyle = groundGrad;
  ctx.fillRect(0, HORIZON_Y, SWITCH_W, SWITCH_H - HORIZON_Y);

  // Outer track deck trapezoid
  const farLeft = projectPoint(-1.68, 0, Z_FAR, w.camX, boostRatio);
  const farRight = projectPoint(1.68, 0, Z_FAR, w.camX, boostRatio);
  const nearLeft = projectPoint(-1.68, 0, -1.6, w.camX, boostRatio);
  const nearRight = projectPoint(1.68, 0, -1.6, w.camX, boostRatio);

  ctx.fillStyle = "#121a29";
  ctx.beginPath();
  ctx.moveTo(farLeft.sx, farLeft.sy);
  ctx.lineTo(farRight.sx, farRight.sy);
  ctx.lineTo(nearRight.sx, nearRight.sy);
  ctx.lineTo(nearLeft.sx, nearLeft.sy);
  ctx.closePath();
  ctx.fill();

  // Scrolling track sleepers & gantry pillars
  const tieSpacing = 1.65;
  const tieOffset = w.distance % tieSpacing;
  for (let z = Z_FAR - tieOffset; z >= -1.2; z -= tieSpacing) {
    if (z <= -2.1) continue;
    const pL = projectPoint(-1.55, 0, z, w.camX, boostRatio);
    const pR = projectPoint(1.55, 0, z, w.camX, boostRatio);
    const fog = Math.max(0.06, 1 - z / Z_FAR);
    ctx.strokeStyle = `rgba(148, 163, 184, ${0.14 * fog})`;
    ctx.lineWidth = Math.max(1, pL.scale * 2.4);
    ctx.beginPath();
    ctx.moveTo(pL.sx, pL.sy);
    ctx.lineTo(pR.sx, pR.sy);
    ctx.stroke();
  }

  // Overhead metro arch ribs every 14 units for velocity sensation
  const archSpacing = 14;
  const archOffset = w.distance % archSpacing;
  for (let z = Z_FAR - archOffset; z >= 0.4; z -= archSpacing) {
    const bl = projectPoint(-1.75, 0, z, w.camX, boostRatio);
    const tl = projectPoint(-1.75, 2.7, z, w.camX, boostRatio);
    const tr = projectPoint(1.75, 2.7, z, w.camX, boostRatio);
    const br = projectPoint(1.75, 0, z, w.camX, boostRatio);
    const fog = Math.max(0.05, 1 - z / Z_FAR);
    ctx.strokeStyle = isBoost
      ? `rgba(56, 189, 248, ${0.26 * fog})`
      : `rgba(245, 215, 150, ${0.14 * fog})`;
    ctx.lineWidth = Math.max(1, bl.scale * 3);
    ctx.beginPath();
    ctx.moveTo(bl.sx, bl.sy);
    ctx.lineTo(tl.sx, tl.sy);
    ctx.lineTo(tr.sx, tr.sy);
    ctx.lineTo(br.sx, br.sy);
    ctx.stroke();
  }

  // 3 Lane twin steel rails + dividers
  for (const lane of [-1, 0, 1] as const) {
    for (const railOff of [-0.26, 0.26]) {
      const f = projectPoint(lane + railOff, 0, Z_FAR, w.camX, boostRatio);
      const n = projectPoint(lane + railOff, 0, -1.6, w.camX, boostRatio);
      ctx.strokeStyle = "rgba(203, 213, 225, 0.28)";
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(f.sx, f.sy);
      ctx.lineTo(n.sx, n.sy);
      ctx.stroke();
    }
  }
  for (const divX of [-0.5, 0.5]) {
    const f = projectPoint(divX, 0, Z_FAR, w.camX, boostRatio);
    const n = projectPoint(divX, 0, -1.6, w.camX, boostRatio);
    ctx.strokeStyle = "rgba(245, 215, 150, 0.22)";
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(f.sx, f.sy);
    ctx.lineTo(n.sx, n.sy);
    ctx.stroke();
  }

  // 3. Depth-sorted draw list (obstacles + pickups + player at z=0)
  type DrawItem =
    | { kind: "obs"; zSort: number; obs: SwitchObstacle }
    | { kind: "pk"; zSort: number; pk: SwitchPickup }
    | { kind: "player"; zSort: number };

  const items: DrawItem[] = [{ kind: "player", zSort: 0 }];
  for (const obs of w.obstacles) {
    if (obs.z > Z_FAR || obs.z + obs.length < -1.8) continue;
    // Sort by front Z so trains behind the player draw behind, trains ahead draw behind player when player is on top
    const zSort =
      obs.z < 0 && obs.z + obs.length > 0 && w.y >= obs.height - 0.35
        ? 0.2
        : Math.max(-1.5, obs.z);
    items.push({ kind: "obs", zSort, obs });
  }
  for (const pk of w.pickups) {
    if (pk.collected || pk.z > Z_FAR || pk.z < -1.4) continue;
    items.push({ kind: "pk", zSort: pk.z, pk });
  }

  items.sort((a, b) => b.zSort - a.zSort);

  for (const item of items) {
    if (item.kind === "obs") {
      drawObstacle(ctx, item.obs, w.camX, boostRatio, w.timeSec);
    } else if (item.kind === "pk") {
      drawPickup(ctx, item.pk, w.camX, boostRatio, w.timeSec);
    } else {
      drawRunner(ctx, w, boostRatio);
    }
  }

  // 4. Radial Speed Lines during Boost or high speed
  if (isBoost || w.speed > 21) {
    const intensity = isBoost ? 0.55 : Math.min(0.28, (w.speed - 21) / 24);
    ctx.strokeStyle = isBoost
      ? `rgba(125, 211, 252, ${intensity})`
      : `rgba(245, 215, 150, ${intensity})`;
    ctx.lineWidth = 1.6;
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * Math.PI * 2 + Math.sin(w.timeSec * 3 + i) * 0.08;
      const r0 = 165 + ((w.timeSec * 320 + i * 53) % 90);
      const r1 = r0 + (isBoost ? 78 : 42);
      ctx.beginPath();
      ctx.moveTo(SWITCH_W / 2 + Math.cos(a) * r0, HORIZON_Y + 90 + Math.sin(a) * r0);
      ctx.lineTo(SWITCH_W / 2 + Math.cos(a) * r1, HORIZON_Y + 90 + Math.sin(a) * r1);
      ctx.stroke();
    }
  }

  ctx.restore();
}

function drawQuad(
  ctx: CanvasRenderingContext2D,
  p1: { sx: number; sy: number },
  p2: { sx: number; sy: number },
  p3: { sx: number; sy: number },
  p4: { sx: number; sy: number },
  fill: string,
  stroke?: string,
) {
  ctx.beginPath();
  ctx.moveTo(p1.sx, p1.sy);
  ctx.lineTo(p2.sx, p2.sy);
  ctx.lineTo(p3.sx, p3.sy);
  ctx.lineTo(p4.sx, p4.sy);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 1.2;
    ctx.stroke();
  }
}

function drawObstacle(
  ctx: CanvasRenderingContext2D,
  obs: SwitchObstacle,
  camX: number,
  boostRatio: number,
  clock: number,
) {
  const zFront = Math.max(-1.6, obs.z);
  const zBack = Math.min(Z_FAR, obs.z + obs.length);
  if (zBack <= zFront + 0.02) return;

  const fogAlpha = Math.max(0.18, Math.min(1, 1 - (zFront - 18) / (Z_FAR - 16)));
  ctx.save();
  ctx.globalAlpha = fogAlpha;

  const xL = obs.lane - HALF_CAR_W;
  const xR = obs.lane + HALF_CAR_W;

  if (obs.kind === "low-hurdle") {
    const flb = projectPoint(xL, 0, zFront, camX, boostRatio);
    const frb = projectPoint(xR, 0, zFront, camX, boostRatio);
    const frt = projectPoint(xR, obs.height, zFront, camX, boostRatio);
    const flt = projectPoint(xL, obs.height, zFront, camX, boostRatio);

    const blt = projectPoint(xL, obs.height, zBack, camX, boostRatio);
    const brt = projectPoint(xR, obs.height, zBack, camX, boostRatio);

    // Top cap + striped front barricade
    drawQuad(ctx, flt, frt, brt, blt, "#fbbf24");
    drawQuad(ctx, flb, frb, frt, flt, "#1e293b", "#f59e0b");

    // Bold amber top bar
    const barBotL = projectPoint(xL, obs.height * 0.48, zFront, camX, boostRatio);
    const barBotR = projectPoint(xR, obs.height * 0.48, zFront, camX, boostRatio);
    drawQuad(ctx, barBotL, barBotR, frt, flt, "#f59e0b");

    // Upward jump chevron
    const midX = (flb.sx + frb.sx) / 2;
    const midY = (flt.sy + barBotL.sy) / 2;
    const cw = Math.max(4, (frb.sx - flb.sx) * 0.14);
    ctx.strokeStyle = "#090d16";
    ctx.lineWidth = Math.max(1.5, flb.scale * 2.2);
    ctx.beginPath();
    ctx.moveTo(midX - cw, midY + cw * 0.45);
    ctx.lineTo(midX, midY - cw * 0.45);
    ctx.lineTo(midX + cw, midY + cw * 0.45);
    ctx.stroke();
    ctx.restore();
    return;
  }

  if (obs.kind === "high-gate") {
    const y0 = obs.bottomY;
    const y1 = obs.bottomY + obs.height;
    // Left & right support legs
    const llB = projectPoint(xL, 0, zFront, camX, boostRatio);
    const llT = projectPoint(xL, y1, zFront, camX, boostRatio);
    const rlB = projectPoint(xR, 0, zFront, camX, boostRatio);
    const rlT = projectPoint(xR, y1, zFront, camX, boostRatio);

    ctx.strokeStyle = "#475569";
    ctx.lineWidth = Math.max(2, llB.scale * 5);
    ctx.beginPath();
    ctx.moveTo(llB.sx, llB.sy);
    ctx.lineTo(llT.sx, llT.sy);
    ctx.moveTo(rlB.sx, rlB.sy);
    ctx.lineTo(rlT.sx, rlT.sy);
    ctx.stroke();

    // Overhead beam
    const flb = projectPoint(xL, y0, zFront, camX, boostRatio);
    const frb = projectPoint(xR, y0, zFront, camX, boostRatio);
    const frt = projectPoint(xR, y1, zFront, camX, boostRatio);
    const flt = projectPoint(xL, y1, zFront, camX, boostRatio);
    drawQuad(ctx, flb, frb, frt, flt, "#132130", "#10b981");

    // Emerald slide-under strip & downward chevron
    const stripTopL = projectPoint(xL, y0 + 0.32, zFront, camX, boostRatio);
    const stripTopR = projectPoint(xR, y0 + 0.32, zFront, camX, boostRatio);
    drawQuad(ctx, flb, frb, stripTopR, stripTopL, "#10b981");

    const midX = (flb.sx + frb.sx) / 2;
    const midY = (flb.sy + stripTopL.sy) / 2;
    const cw = Math.max(4, (frb.sx - flb.sx) * 0.14);
    ctx.strokeStyle = "#052e16";
    ctx.lineWidth = Math.max(1.5, flb.scale * 2.2);
    ctx.beginPath();
    ctx.moveTo(midX - cw, midY - cw * 0.35);
    ctx.lineTo(midX, midY + cw * 0.45);
    ctx.lineTo(midX + cw, midY - cw * 0.35);
    ctx.stroke();
    ctx.restore();
    return;
  }

  // Railcars: train-static, ramp-train, train-oncoming
  const bodyFrontZ =
    obs.kind === "ramp-train" ? Math.min(zBack, Math.max(zFront, obs.z + obs.rampLength)) : zFront;

  // Draw railcar body behind bodyFrontZ
  if (zBack > bodyFrontZ + 0.05) {
    const flb = projectPoint(xL, 0, bodyFrontZ, camX, boostRatio);
    const frb = projectPoint(xR, 0, bodyFrontZ, camX, boostRatio);
    const frt = projectPoint(xR, obs.height, bodyFrontZ, camX, boostRatio);
    const flt = projectPoint(xL, obs.height, bodyFrontZ, camX, boostRatio);

    const blb = projectPoint(xL, 0, zBack, camX, boostRatio);
    const brb = projectPoint(xR, 0, zBack, camX, boostRatio);
    const brt = projectPoint(xR, obs.height, zBack, camX, boostRatio);
    const blt = projectPoint(xL, obs.height, zBack, camX, boostRatio);

    // Visible flank (left or right depending on camera X)
    if (obs.lane > camX) {
      drawQuad(ctx, blb, flb, flt, blt, "#0f172a", "#334155");
    } else if (obs.lane < camX) {
      drawQuad(ctx, frb, brb, brt, frt, "#0f172a", "#334155");
    }

    // Roof deck (runnable surface!)
    drawQuad(ctx, flt, frt, brt, blt, "#1e293b", "#64748b");

    // Front cab face (only when not obscured by ramp)
    if (obs.kind !== "ramp-train") {
      const cabColor = obs.kind === "train-oncoming" ? "#291421" : "#151f33";
      drawQuad(ctx, flb, frb, frt, flt, cabColor, obs.accent);

      // Windshield
      const wLB = projectPoint(xL + 0.08, obs.height * 0.54, bodyFrontZ, camX, boostRatio);
      const wRB = projectPoint(xR - 0.08, obs.height * 0.54, bodyFrontZ, camX, boostRatio);
      const wRT = projectPoint(xR - 0.08, obs.height * 0.86, bodyFrontZ, camX, boostRatio);
      const wLT = projectPoint(xL + 0.08, obs.height * 0.86, bodyFrontZ, camX, boostRatio);
      drawQuad(ctx, wLB, wRB, wRT, wLT, "#090f1d", "#94a3b8");

      // Accent bumper stripe
      const sLB = projectPoint(xL + 0.04, obs.height * 0.25, bodyFrontZ, camX, boostRatio);
      const sRB = projectPoint(xR - 0.04, obs.height * 0.25, bodyFrontZ, camX, boostRatio);
      const sRT = projectPoint(xR - 0.04, obs.height * 0.39, bodyFrontZ, camX, boostRatio);
      const sLT = projectPoint(xL + 0.04, obs.height * 0.39, bodyFrontZ, camX, boostRatio);
      drawQuad(ctx, sLB, sRB, sRT, sLT, obs.accent);

      // Twin pulsing headlights for oncoming express trains
      if (obs.kind === "train-oncoming") {
        const pulse = 0.72 + 0.28 * Math.sin(clock * 18);
        const lh = projectPoint(xL + 0.12, obs.height * 0.16, bodyFrontZ, camX, boostRatio);
        const rh = projectPoint(xR - 0.12, obs.height * 0.16, bodyFrontZ, camX, boostRatio);
        const lr = Math.max(2.5, lh.scale * 7.5);
        ctx.fillStyle = `rgba(254, 240, 138, ${pulse})`;
        ctx.beginPath();
        ctx.arc(lh.sx, lh.sy, lr, 0, Math.PI * 2);
        ctx.arc(rh.sx, rh.sy, lr, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  // Draw glowing golden climb ramp for ramp-train
  if (obs.kind === "ramp-train" && bodyFrontZ > zFront) {
    const rFL = projectPoint(xL, 0, zFront, camX, boostRatio);
    const rFR = projectPoint(xR, 0, zFront, camX, boostRatio);
    const rBR = projectPoint(xR, obs.height, bodyFrontZ, camX, boostRatio);
    const rBL = projectPoint(xL, obs.height, bodyFrontZ, camX, boostRatio);
    drawQuad(ctx, rFL, rFR, rBR, rBL, "#b45309", "#fde68a");

    // 3 glowing chevron rungs along the ramp slope
    ctx.strokeStyle = "#fef3c7";
    ctx.lineWidth = Math.max(1.5, rFL.scale * 2.5);
    for (let k = 1; k <= 3; k++) {
      const f = k / 4;
      const zRung = zFront + (bodyFrontZ - zFront) * f;
      const yRung = obs.height * f;
      const pL = projectPoint(xL + 0.12, yRung, zRung, camX, boostRatio);
      const pC = projectPoint(obs.lane, yRung + 0.12, zRung + 0.25, camX, boostRatio);
      const pR = projectPoint(xR - 0.12, yRung, zRung, camX, boostRatio);
      ctx.beginPath();
      ctx.moveTo(pL.sx, pL.sy);
      ctx.lineTo(pC.sx, pC.sy);
      ctx.lineTo(pR.sx, pR.sy);
      ctx.stroke();
    }
  }

  ctx.restore();
}

function drawPickup(
  ctx: CanvasRenderingContext2D,
  pk: SwitchPickup,
  camX: number,
  boostRatio: number,
  clock: number,
) {
  const bob = Math.sin(clock * 6 + pk.id) * 0.08;
  const p = projectPoint(pk.x, pk.y + bob, pk.z, camX, boostRatio);
  const fog = Math.max(0.18, Math.min(1, 1 - (pk.z - 16) / (Z_FAR - 14)));
  const r = Math.max(2.5, p.scale * (pk.kind === "coin" ? 13 : 19));

  ctx.save();
  ctx.globalAlpha = fog;
  ctx.translate(p.sx, p.sy);

  if (pk.kind === "coin") {
    const spinW = Math.max(0.32, Math.abs(Math.cos(clock * 5 + pk.id * 0.5)));
    ctx.scale(spinW, 1);
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fillStyle = "#f59e0b";
    ctx.fill();
    ctx.lineWidth = Math.max(1.2, r * 0.18);
    ctx.strokeStyle = "#fef3c7";
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.45, 0, Math.PI * 2);
    ctx.fillStyle = "#fde68a";
    ctx.fill();
  } else {
    const color =
      pk.kind === "shield" ? "#38bdf8" : pk.kind === "magnet" ? "#f43f5e" : "#10b981";
    const label = pk.kind === "shield" ? "S" : pk.kind === "magnet" ? "M" : "B";
    ctx.beginPath();
    ctx.arc(0, 0, r * 1.12, 0, Math.PI * 2);
    ctx.fillStyle = "#090f1d";
    ctx.fill();
    ctx.lineWidth = Math.max(1.8, r * 0.16);
    ctx.strokeStyle = color;
    ctx.stroke();

    ctx.fillStyle = color;
    ctx.font = `700 ${Math.max(9, Math.round(r * 1.05))}px ui-monospace, monospace`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(label, 0, 1);
  }

  ctx.restore();
}

function drawRunner(ctx: CanvasRenderingContext2D, w: SwitchWorld, boostRatio: number) {
  const shadowP = projectPoint(w.laneX, w.groundY, 0, w.camX, boostRatio);
  const footP = projectPoint(w.laneX, w.y, 0, w.camX, boostRatio);
  const alt = Math.max(0, w.y - w.groundY);
  const shadowScale = Math.max(0.35, 1 - alt * 0.25);

  // Grounded contact shadow so landings read effortlessly
  ctx.fillStyle = "rgba(0, 0, 0, 0.55)";
  ctx.beginPath();
  ctx.ellipse(
    shadowP.sx,
    shadowP.sy + 2,
    24 * shadowScale,
    7.5 * shadowScale,
    0,
    0,
    Math.PI * 2,
  );
  ctx.fill();

  ctx.save();
  ctx.translate(footP.sx, footP.sy);
  ctx.rotate(w.laneRoll * 0.22);

  // Blink gently during brief post-stumble invulnerability
  const isInvuln = w.timeSec < w.invulnUntil && w.timeSec >= w.boostUntil;
  if (isInvuln && Math.floor(w.timeSec * 18) % 2 === 0) {
    ctx.globalAlpha = 0.5;
  }

  const sliding = w.slideTimer > 0;
  const stride = Math.sin(w.distance * 1.9);

  if (sliding) {
    // Low aerodynamic crouch silhouette
    ctx.fillStyle = "#0f172a";
    ctx.strokeStyle = "#f5d796";
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.roundRect(-22, -32, 44, 24, 10);
    ctx.fill();
    ctx.stroke();
    // Visor
    ctx.fillStyle = "#38bdf8";
    ctx.fillRect(-10, -28, 20, 6);
  } else {
    // Animated legs
    const leftLegY = w.grounded ? stride * 7 : -6;
    const rightLegY = w.grounded ? -stride * 7 : 4;
    ctx.strokeStyle = "#cbd5e1";
    ctx.lineWidth = 6;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(-7, -28);
    ctx.lineTo(-9, -4 + leftLegY);
    ctx.moveTo(7, -28);
    ctx.lineTo(9, -4 + rightLegY);
    ctx.stroke();

    // Torso coat (obsidian + gold trim)
    ctx.fillStyle = "#0f172a";
    ctx.strokeStyle = "#f5d796";
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.roundRect(-15, -62, 30, 38, 8);
    ctx.fill();
    ctx.stroke();

    // Flowing scarf/stripe accent
    ctx.fillStyle = w.timeSec < w.boostUntil ? "#38bdf8" : "#f59e0b";
    ctx.fillRect(-5, -56, 10, 26);

    // Head & visor
    ctx.beginPath();
    ctx.arc(0, -74, 12, 0, Math.PI * 2);
    ctx.fillStyle = "#0f172a";
    ctx.fill();
    ctx.strokeStyle = "#f5d796";
    ctx.stroke();
    ctx.fillStyle = "#38bdf8";
    ctx.fillRect(-7, -77, 14, 5);
  }

  // Shield aura ring
  if (w.shield) {
    ctx.strokeStyle = "#38bdf8";
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.ellipse(0, sliding ? -18 : -44, 30, sliding ? 24 : 46, 0, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Magnet field ring
  if (w.timeSec < w.magnetUntil) {
    const r = 34 + Math.sin(w.timeSec * 12) * 4;
    ctx.strokeStyle = "rgba(244, 63, 94, 0.72)";
    ctx.lineWidth = 1.8;
    ctx.setLineDash([6, 6]);
    ctx.beginPath();
    ctx.arc(0, sliding ? -18 : -44, r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  ctx.restore();
}
