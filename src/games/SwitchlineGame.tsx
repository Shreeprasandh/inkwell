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
  SWITCH_BIOMES,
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

const Z_FAR = 72;
const ROAD_HALF = 1.62;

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
    biome: SWITCH_BIOMES[0].name,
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
      if (w.timeSec < w.boostUntil) buffs.push("SURGE 2×");
      if (w.timeSec < w.magnetUntil) buffs.push("MAGNET");
      setHud({
        score: w.score,
        coins: w.coins,
        dist: Math.floor(w.distance),
        biome: SWITCH_BIOMES[w.biomeIdx]?.name ?? "DUSK CANYON",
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
        } else if (ev.type === "turn") {
          sfx.powerup();
          emitAsciiFx("stage", { label: ev.label ?? "CORNER TURN!" });
          triggerHaptic([10, 14, 10]);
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
          emitAsciiFx("explosion", { label: "FALLEN!", shake: true });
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

  useSwipeGesture(canvasRef, {
    enabled: phase === "playing" && !paused,
    onSwipe: (dir) => {
      if (dir === "left") queueSwitchInput(worldRef.current, "left");
      else if (dir === "right") queueSwitchInput(worldRef.current, "right");
      else if (dir === "up") queueSwitchInput(worldRef.current, "jump");
      else if (dir === "down") queueSwitchInput(worldRef.current, "slide");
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

  useEffect(() => {
    if (paused && phase === "playing") {
      onStatusChange("PAUSED · PRESS P TO RESUME");
    } else if (phase === "p1done") {
      onStatusChange(`PLAYER 1 SCORED ${hud.p1Score} · PASS TO PLAYER 2`);
    } else if (phase === "over") {
      onStatusChange(`RUN OVER · ${hud.reason || "FALLEN"} · SCORE ${hud.score}`);
    } else {
      const pfx = config.opponent === "friend" ? `P${hud.player} · ` : "";
      onStatusChange(`${pfx}${hud.biome} · ${hud.dist}M · SCORE ${hud.score}`);
    }
    const w = worldRef.current;
    const buffObj =
      w.timeSec < w.boostUntil
        ? { label: "SURGE 2×", remainingSec: Math.max(0, w.boostUntil - w.timeSec), totalSec: 4.0 }
        : w.timeSec < w.magnetUntil
          ? { label: "MAGNET", remainingSec: Math.max(0, w.magnetUntil - w.timeSec), totalSec: 8.0 }
          : null;
    emitHudState({
      intensity: Math.min(1, hud.dist / 350 + (buffObj ? 0.25 : 0)),
      combo: hud.coins,
      buff: buffObj,
      urgent: hud.stumbleWarn && phase === "playing",
    });
  }, [config.opponent, hud, onStatusChange, paused, phase]);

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
      renderTempleScene(ctx, worldRef.current);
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
            RELICS <strong className="text-yellow-300">{hud.coins}</strong>
          </span>
        </div>
        <div className="flex items-center gap-2">
          <span className="hidden rounded bg-white/5 px-1.5 py-0.5 text-[10px] text-amber-200/85 sm:inline">
            {hud.biome}
          </span>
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

      {/* 3rd-Person Ancient Causeway Canvas */}
      <div className="relative w-[min(100%,var(--inkwell-arcade-tall-max),calc(var(--inkwell-arcade-tall-dvh)*500/680))]">
        <canvas
          ref={canvasRef}
          className="block w-full touch-none rounded-xl border border-white/15 bg-[#09070d] shadow-2xl"
          style={{ aspectRatio: `${SWITCH_W} / ${SWITCH_H}` }}
        />

        {paused && phase === "playing" && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 rounded-xl bg-[#09070d]/82 backdrop-blur-[2px]">
            <div className="font-mono text-xs tracking-[0.25em] text-amber-300 uppercase">
              EXPEDITION PAUSED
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
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 rounded-xl bg-[#09070d]/86 p-6 text-center backdrop-blur-[2px]">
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
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 rounded-xl bg-[#09070d]/86 p-6 text-center backdrop-blur-[2px]">
            <div className="font-mono text-xs tracking-[0.22em] text-rose-300 uppercase">
              {hud.reason || "EXPEDITION ENDED"}
            </div>
            {config.opponent === "friend" ? (
              <div className="font-mono text-lg font-bold text-white">
                P1 {hud.p1Score} — P2 {hud.score}
              </div>
            ) : (
              <div className="font-mono text-2xl font-bold text-white">{hud.score} PTS</div>
            )}
            <div className="font-mono text-xs text-slate-400">
              {hud.dist}m · {hud.coins} gold relics · {hud.biome}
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

      <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 font-mono text-[10px] text-slate-400">
        <span>SWIPE OR WASD / ARROWS</span>
        <span>UP: JUMP LOGS & CHASMS · DOWN: SLIDE ARCHES</span>
        <span>TURN AT GLOWING 90° CORNERS</span>
      </div>
    </div>
  );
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
    ctx.lineWidth = 1.1;
    ctx.stroke();
  }
}

function renderTempleScene(ctx: CanvasRenderingContext2D, w: SwitchWorld) {
  const biome = SWITCH_BIOMES[w.biomeIdx] ?? SWITCH_BIOMES[0];
  const isBoost = w.timeSec < w.boostUntil;
  const boostRatio = isBoost ? 1 : 0;

  // Footstep subtle camera bob when running on stone
  const stepBob = w.grounded && w.slideTimer <= 0 ? Math.abs(Math.sin(w.distance * 1.9)) * 0.045 : 0;
  const camDip = w.camDip - stepBob;

  ctx.save();
  // Camera shake + silky 90-degree corner banking whip!
  if (w.shakeTimer > 0) {
    const mag = w.shakeTimer * 18;
    ctx.translate(
      Math.sin(w.timeSec * 90) * mag,
      Math.cos(w.timeSec * 77) * mag * 0.7,
    );
  }
  if (Math.abs(w.turnWhip) > 0.01) {
    ctx.translate(SWITCH_W / 2, SWITCH_H * 0.55);
    ctx.rotate(w.turnWhip * 0.11);
    ctx.translate(-SWITCH_W / 2 - w.turnWhip * 38, -SWITCH_H * 0.55);
  }

  // 1. Atmospheric Canyon & Temple Sky
  const sky = ctx.createLinearGradient(0, 0, 0, HORIZON_Y + 34);
  sky.addColorStop(0, biome.skyTop);
  sky.addColorStop(0.58, biome.skyMid);
  sky.addColorStop(1, biome.skyHorizon);
  ctx.fillStyle = sky;
  ctx.fillRect(-50, -30, SWITCH_W + 100, HORIZON_Y + 70);

  // Subtle celestial moon/sun orb glowing low behind temple ruins
  const sunX = SWITCH_W * 0.5 - w.camX * 14;
  ctx.fillStyle = "rgba(254, 243, 199, 0.14)";
  ctx.beginPath();
  ctx.arc(sunX, HORIZON_Y - 58, 56, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "rgba(254, 243, 199, 0.32)";
  ctx.beginPath();
  ctx.arc(sunX, HORIZON_Y - 58, 28, 0, Math.PI * 2);
  ctx.fill();

  // Far parallax stepped temple pyramid & jagged canyon cliffs
  const pxFar = -w.camX * 18;
  ctx.fillStyle = biome.ridgeFar;
  ctx.beginPath();
  ctx.moveTo(-60, HORIZON_Y + 12);
  ctx.lineTo(pxFar + 20, HORIZON_Y - 78);
  ctx.lineTo(pxFar + 95, HORIZON_Y - 46);
  ctx.lineTo(pxFar + 165, HORIZON_Y - 94);
  // Stepped temple ziggurat silhouette at center-right
  ctx.lineTo(pxFar + 218, HORIZON_Y - 94);
  ctx.lineTo(pxFar + 224, HORIZON_Y - 112);
  ctx.lineTo(pxFar + 266, HORIZON_Y - 112);
  ctx.lineTo(pxFar + 272, HORIZON_Y - 94);
  ctx.lineTo(pxFar + 318, HORIZON_Y - 62);
  ctx.lineTo(pxFar + 410, HORIZON_Y - 98);
  ctx.lineTo(pxFar + 540, HORIZON_Y - 48);
  ctx.lineTo(SWITCH_W + 60, HORIZON_Y + 12);
  ctx.closePath();
  ctx.fill();

  // Near canyon wall silhouettes framing both sides of the gorge
  ctx.fillStyle = biome.ridgeNear;
  ctx.beginPath();
  ctx.moveTo(-60, SWITCH_H);
  ctx.lineTo(-60, HORIZON_Y - 18);
  ctx.lineTo(92 - w.camX * 26, HORIZON_Y + 4);
  ctx.lineTo(148 - w.camX * 26, HORIZON_Y + 40);
  ctx.lineTo(-60, SWITCH_H);
  ctx.closePath();
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(SWITCH_W + 60, SWITCH_H);
  ctx.lineTo(SWITCH_W + 60, HORIZON_Y - 16);
  ctx.lineTo(SWITCH_W - 92 - w.camX * 26, HORIZON_Y + 4);
  ctx.lineTo(SWITCH_W - 148 - w.camX * 26, HORIZON_Y + 40);
  ctx.lineTo(SWITCH_W + 60, SWITCH_H);
  ctx.closePath();
  ctx.fill();

  // 2. Deep Misty Canyon Abyss below causeway
  const gorge = ctx.createLinearGradient(0, HORIZON_Y, 0, SWITCH_H);
  gorge.addColorStop(0, biome.skyHorizon);
  gorge.addColorStop(0.24, "#0d0f17");
  gorge.addColorStop(1, "#05060a");
  ctx.fillStyle = gorge;
  ctx.fillRect(-50, HORIZON_Y, SWITCH_W + 100, SWITCH_H - HORIZON_Y + 40);

  // Check if an upcoming 90-degree corner terminates the visible straightaway
  const activeCorner = w.obstacles.find(
    (o) => !o.resolved && (o.kind === "corner-left" || o.kind === "corner-right") && o.z < Z_FAR,
  );
  const maxTrackZ = activeCorner ? Math.min(Z_FAR, activeCorner.z + activeCorner.length) : Z_FAR;

  // 3. Elevated Ancient Stone Causeway — tiled slab-by-slab so CHASMS open cleanly into the gorge!
  const slabLen = 2.0;
  const slabShift = w.distance % slabLen;
  const chasms = w.obstacles.filter((o) => o.kind === "chasm");

  // Compute all visible slabs far -> near
  for (let zBack = Math.ceil((maxTrackZ + slabShift) / slabLen) * slabLen - slabShift; zBack >= -1.2; zBack -= slabLen) {
    const zFront = Math.max(-1.6, zBack - slabLen);
    if (zBack <= -1.5 || zFront > maxTrackZ) continue;
    const zMid = (zFront + zBack) * 0.5;

    // Skip causeway stone slabs over an open Broken Bridge Chasm!
    const isChasm = chasms.some((c) => zMid >= c.z && zMid <= c.z + c.length);
    if (isChasm) {
      // Glowing canyon mist wisps rising through the broken gap
      const mL = projectPoint(-ROAD_HALF, -0.45, zMid, w.camX, boostRatio, camDip);
      const mR = projectPoint(ROAD_HALF, -0.45, zMid, w.camX, boostRatio, camDip);
      ctx.strokeStyle = "rgba(254, 243, 199, 0.12)";
      ctx.lineWidth = Math.max(2, mL.scale * 16);
      ctx.beginPath();
      ctx.moveTo(mL.sx, mL.sy);
      ctx.lineTo(mR.sx, mR.sy);
      ctx.stroke();
      continue;
    }

    const slabIndex = Math.floor((w.distance + zMid) / slabLen);
    const fog = Math.max(0.18, Math.min(1, 1 - (zFront - 14) / (Z_FAR - 10)));
    ctx.globalAlpha = fog;

    // Stone deck quad
    const fL = projectPoint(-ROAD_HALF, 0, zFront, w.camX, boostRatio, camDip);
    const fR = projectPoint(ROAD_HALF, 0, zFront, w.camX, boostRatio, camDip);
    const bR = projectPoint(ROAD_HALF, 0, zBack, w.camX, boostRatio, camDip);
    const bL = projectPoint(-ROAD_HALF, 0, zBack, w.camX, boostRatio, camDip);

    // Side parapet walls giving the bridge real 3D height above the abyss
    const fLDeep = projectPoint(-ROAD_HALF, -0.85, zFront, w.camX, boostRatio, camDip);
    const bLDeep = projectPoint(-ROAD_HALF, -0.85, zBack, w.camX, boostRatio, camDip);
    const fRDeep = projectPoint(ROAD_HALF, -0.85, zFront, w.camX, boostRatio, camDip);
    const bRDeep = projectPoint(ROAD_HALF, -0.85, zBack, w.camX, boostRatio, camDip);
    drawQuad(ctx, fL, bL, bLDeep, fLDeep, "#141214");
    drawQuad(ctx, fR, bR, bRDeep, fRDeep, "#141214");

    // Weathered alternating stone slab
    drawQuad(
      ctx,
      fL,
      fR,
      bR,
      bL,
      slabIndex % 2 === 0 ? biome.stoneA : biome.stoneB,
      "rgba(0,0,0,0.34)",
    );

    // Subtle 3-track carved groove lines (helps align Left / Center / Right effortlessly)
    for (const gx of [-0.52, 0.52]) {
      const gF = projectPoint(gx, 0, zFront, w.camX, boostRatio, camDip);
      const gB = projectPoint(gx, 0, zBack, w.camX, boostRatio, camDip);
      ctx.strokeStyle = "rgba(245, 215, 150, 0.14)";
      ctx.lineWidth = Math.max(1, gF.scale * 1.3);
      ctx.beginPath();
      ctx.moveTo(gF.sx, gF.sy);
      ctx.lineTo(gB.sx, gB.sy);
      ctx.stroke();
    }

    // Raised stone edge curbs
    const cFLi = projectPoint(-ROAD_HALF + 0.14, 0.12, zFront, w.camX, boostRatio, camDip);
    const cFLo = projectPoint(-ROAD_HALF - 0.04, 0.12, zFront, w.camX, boostRatio, camDip);
    const cBLo = projectPoint(-ROAD_HALF - 0.04, 0.12, zBack, w.camX, boostRatio, camDip);
    const cBLi = projectPoint(-ROAD_HALF + 0.14, 0.12, zBack, w.camX, boostRatio, camDip);
    drawQuad(ctx, cFLo, cFLi, cBLi, cBLo, biome.curb);

    const cFRi = projectPoint(ROAD_HALF - 0.14, 0.12, zFront, w.camX, boostRatio, camDip);
    const cFRo = projectPoint(ROAD_HALF + 0.04, 0.12, zFront, w.camX, boostRatio, camDip);
    const cBRo = projectPoint(ROAD_HALF + 0.04, 0.12, zBack, w.camX, boostRatio, camDip);
    const cBRi = projectPoint(ROAD_HALF - 0.14, 0.12, zBack, w.camX, boostRatio, camDip);
    drawQuad(ctx, cFRi, cFRo, cBRo, cBRi, biome.curb);

    // Flickering Brass Torch Sconces every 6 slabs along both bridge parapets!
    if (slabIndex % 6 === 0 && zFront > 0.4) {
      const flicker = 0.8 + 0.2 * Math.sin(w.timeSec * 16 + slabIndex * 2.1);
      for (const side of [-1, 1] as const) {
        const tx = side * (ROAD_HALF + 0.04);
        const baseP = projectPoint(tx, 0.12, zMid, w.camX, boostRatio, camDip);
        const topP = projectPoint(tx, 1.15, zMid, w.camX, boostRatio, camDip);
        ctx.strokeStyle = "#57534e";
        ctx.lineWidth = Math.max(1.5, baseP.scale * 4);
        ctx.beginPath();
        ctx.moveTo(baseP.sx, baseP.sy);
        ctx.lineTo(topP.sx, topP.sy);
        ctx.stroke();

        // Warm outer firelight glow + flame core (no shadowBlur!)
        const fr = Math.max(2.5, topP.scale * 9 * flicker);
        ctx.fillStyle = "rgba(251, 191, 36, 0.24)";
        ctx.beginPath();
        ctx.arc(topP.sx, topP.sy - fr * 0.4, fr * 2.4, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = biome.torch;
        ctx.beginPath();
        ctx.arc(topP.sx, topP.sy - fr * 0.5, fr, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "#ffffff";
        ctx.beginPath();
        ctx.arc(topP.sx, topP.sy - fr * 0.35, fr * 0.42, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
  ctx.globalAlpha = 1;

  // 4. Painter's-algorithm depth-sorted Obstacles, Pickups, Dust Particles & Explorer Runner
  type DrawItem =
    | { kind: "obs"; zSort: number; obs: SwitchObstacle }
    | { kind: "pk"; zSort: number; pk: SwitchPickup }
    | { kind: "player"; zSort: number };

  const items: DrawItem[] = [{ kind: "player", zSort: 0 }];
  for (const obs of w.obstacles) {
    if (obs.resolved || obs.kind === "chasm") continue;
    if (obs.z > Z_FAR || obs.z + obs.length < -1.8) continue;
    items.push({ kind: "obs", zSort: Math.max(-1.4, obs.z), obs });
  }
  for (const pk of w.pickups) {
    if (pk.collected || pk.z > Z_FAR || pk.z < -1.4) continue;
    items.push({ kind: "pk", zSort: pk.z, pk });
  }
  items.sort((a, b) => b.zSort - a.zSort);

  for (const item of items) {
    if (item.kind === "obs") {
      drawTempleObstacle(ctx, item.obs, w.camX, boostRatio, camDip, w.timeSec, biome.accent);
    } else if (item.kind === "pk") {
      drawTemplePickup(ctx, item.pk, w.camX, boostRatio, camDip, w.timeSec);
    } else {
      drawExplorerRunner(ctx, w, boostRatio, camDip);
    }
  }

  // Dust & ember particles
  for (const p of w.particles) {
    const pt = projectPoint(p.x, p.y, p.z, w.camX, boostRatio, camDip);
    ctx.globalAlpha = Math.max(0, 1 - p.life / p.maxLife);
    ctx.fillStyle = p.color;
    const rad = Math.max(1.5, pt.scale * p.size);
    ctx.beginPath();
    ctx.arc(pt.sx, pt.sy, rad, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  // On-screen subtle directional turn prompt when approaching a 90-degree Temple Corner!
  if (activeCorner && activeCorner.z < 18 && activeCorner.z > -1.5) {
    const isLeft = activeCorner.kind === "corner-left";
    const pulse = 0.65 + 0.35 * Math.sin(w.timeSec * 14);
    ctx.save();
    ctx.globalAlpha = pulse;
    ctx.fillStyle = "rgba(9, 7, 13, 0.78)";
    ctx.strokeStyle = "#fbbf24";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(SWITCH_W / 2 - 108, 66, 216, 36, 8);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = "#fef08a";
    ctx.font = "700 14px ui-monospace, SFMono-Regular, Menlo, monospace";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(isLeft ? "◄  SWIPE / TURN LEFT" : "SWIPE / TURN RIGHT  ►", SWITCH_W / 2, 84);
    ctx.restore();
  }

  // Surge boost wind streaks
  if (isBoost) {
    ctx.strokeStyle = "rgba(254, 240, 138, 0.38)";
    ctx.lineWidth = 1.6;
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const r0 = 155 + ((w.timeSec * 360 + i * 47) % 85);
      ctx.beginPath();
      ctx.moveTo(SWITCH_W / 2 + Math.cos(a) * r0, HORIZON_Y + 80 + Math.sin(a) * r0);
      ctx.lineTo(SWITCH_W / 2 + Math.cos(a) * (r0 + 68), HORIZON_Y + 80 + Math.sin(a) * (r0 + 68));
      ctx.stroke();
    }
  }

  ctx.restore();
}

function drawTempleObstacle(
  ctx: CanvasRenderingContext2D,
  obs: SwitchObstacle,
  camX: number,
  boostRatio: number,
  camDip: number,
  clock: number,
  biomeAccent: string,
) {
  const zF = Math.max(-1.5, obs.z);
  const zB = Math.min(Z_FAR, obs.z + obs.length);
  if (zB <= zF + 0.02) return;

  const fog = Math.max(0.2, Math.min(1, 1 - (zF - 16) / (Z_FAR - 14)));
  ctx.save();
  ctx.globalAlpha = fog;

  const xL = obs.fullWidth ? -ROAD_HALF + 0.05 : obs.lane - 0.44;
  const xR = obs.fullWidth ? ROAD_HALF - 0.05 : obs.lane + 0.44;

  if (obs.kind === "low-hurdle") {
    // Fallen Blazing Flame Timber across the causeway (JUMP!)
    const flb = projectPoint(xL, 0.05, zF, camX, boostRatio, camDip);
    const frb = projectPoint(xR, 0.05, zF, camX, boostRatio, camDip);
    const frt = projectPoint(xR, obs.height, zF, camX, boostRatio, camDip);
    const flt = projectPoint(xL, obs.height, zF, camX, boostRatio, camDip);
    const blt = projectPoint(xL, obs.height, zB, camX, boostRatio, camDip);
    const brt = projectPoint(xR, obs.height, zB, camX, boostRatio, camDip);

    drawQuad(ctx, flt, frt, brt, blt, "#92400e", "#f59e0b");
    drawQuad(ctx, flb, frb, frt, flt, "#5c2d16", "#d97706");

    // Flickering flame tongues along top ridge
    const flameH = 0.24 + 0.1 * Math.sin(clock * 16);
    for (let k = 0; k < 5; k++) {
      const fx = xL + ((xR - xL) * (k + 0.5)) / 5;
      const pBase = projectPoint(fx, obs.height, zF, camX, boostRatio, camDip);
      const pTip = projectPoint(
        fx + Math.sin(clock * 14 + k) * 0.06,
        obs.height + flameH,
        zF,
        camX,
        boostRatio,
        camDip,
      );
      const rw = Math.max(3, pBase.scale * 11);
      ctx.fillStyle = "#f97316";
      ctx.beginPath();
      ctx.moveTo(pBase.sx - rw, pBase.sy);
      ctx.lineTo(pTip.sx, pTip.sy);
      ctx.lineTo(pBase.sx + rw, pBase.sy);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = "#fef08a";
      ctx.beginPath();
      ctx.moveTo(pBase.sx - rw * 0.45, pBase.sy);
      ctx.lineTo(pTip.sx, pTip.sy + (pBase.sy - pTip.sy) * 0.35);
      ctx.lineTo(pBase.sx + rw * 0.45, pBase.sy);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
    return;
  }

  if (obs.kind === "high-gate") {
    // Low Carved Stone Temple Archway (SLIDE UNDER!)
    const y0 = obs.bottomY;
    const y1 = obs.bottomY + obs.height;
    // Left & right carved pillars
    for (const px of [xL, xR - 0.24]) {
      const a = projectPoint(px, 0, zF, camX, boostRatio, camDip);
      const b = projectPoint(px + 0.24, 0, zF, camX, boostRatio, camDip);
      const c = projectPoint(px + 0.24, y1, zF, camX, boostRatio, camDip);
      const d = projectPoint(px, y1, zF, camX, boostRatio, camDip);
      drawQuad(ctx, a, b, c, d, "#2c2a29", "#57534e");
    }

    // Massive overhead carved stone lintel
    const flb = projectPoint(xL - 0.1, y0, zF, camX, boostRatio, camDip);
    const frb = projectPoint(xR + 0.1, y0, zF, camX, boostRatio, camDip);
    const frt = projectPoint(xR + 0.1, y1, zF, camX, boostRatio, camDip);
    const flt = projectPoint(xL - 0.1, y1, zF, camX, boostRatio, camDip);
    drawQuad(ctx, flb, frb, frt, flt, "#272422", "#78716c");

    // Glowing emerald vine/rune clearance strip + downward slide chevrons
    const sTopL = projectPoint(xL, y0 + 0.24, zF, camX, boostRatio, camDip);
    const sTopR = projectPoint(xR, y0 + 0.24, zF, camX, boostRatio, camDip);
    drawQuad(ctx, flb, frb, sTopR, sTopL, "#059669", "#34d399");

    const midX = (flb.sx + frb.sx) / 2;
    const midY = (flb.sy + sTopL.sy) / 2;
    const cw = Math.max(5, (frb.sx - flb.sx) * 0.08);
    ctx.strokeStyle = "#ecfdf5";
    ctx.lineWidth = Math.max(1.5, flb.scale * 2.2);
    ctx.beginPath();
    ctx.moveTo(midX - cw, midY - cw * 0.35);
    ctx.lineTo(midX, midY + cw * 0.45);
    ctx.lineTo(midX + cw, midY - cw * 0.35);
    ctx.stroke();
    ctx.restore();
    return;
  }

  if (obs.kind === "corner-left" || obs.kind === "corner-right") {
    // 90-Degree Temple Causeway Turn Barrier + Illuminated Side Terrace!
    const isLeft = obs.kind === "corner-left";
    // Draw side road extension jutting left or right to visually telegraph the 90-degree turn!
    const extStartX = isLeft ? -ROAD_HALF - 2.6 : ROAD_HALF;
    const extEndX = isLeft ? -ROAD_HALF : ROAD_HALF + 2.6;
    const eFL = projectPoint(extStartX, 0, zF - 0.8, camX, boostRatio, camDip);
    const eFR = projectPoint(extEndX, 0, zF - 0.8, camX, boostRatio, camDip);
    const eBR = projectPoint(extEndX, 0, zB, camX, boostRatio, camDip);
    const eBL = projectPoint(extStartX, 0, zB, camX, boostRatio, camDip);
    drawQuad(ctx, eFL, eFR, eBR, eBL, "#3a3129", "#f59e0b");

    // Solid ancient stone T-wall dead-ending the straightaway
    const wLB = projectPoint(-ROAD_HALF, 0, zB, camX, boostRatio, camDip);
    const wRB = projectPoint(ROAD_HALF, 0, zB, camX, boostRatio, camDip);
    const wRT = projectPoint(ROAD_HALF, 2.2, zB, camX, boostRatio, camDip);
    const wLT = projectPoint(-ROAD_HALF, 2.2, zB, camX, boostRatio, camDip);
    drawQuad(ctx, wLB, wRB, wRT, wLT, "#1f1b18", "#f59e0b");

    // Giant glowing carved directional turn chevron on the stone wall
    const cx = (wLB.sx + wRB.sx) / 2;
    const cy = (wLB.sy + wLT.sy) / 2;
    const aw = Math.max(8, (wRB.sx - wLB.sx) * 0.22);
    const dir = isLeft ? -1 : 1;
    ctx.strokeStyle = "#fde047";
    ctx.lineWidth = Math.max(2.5, wLB.scale * 4.5);
    ctx.beginPath();
    ctx.moveTo(cx - dir * aw * 0.5, cy);
    ctx.lineTo(cx + dir * aw * 0.65, cy);
    ctx.moveTo(cx + dir * aw * 0.15, cy - aw * 0.55);
    ctx.lineTo(cx + dir * aw * 0.72, cy);
    ctx.lineTo(cx + dir * aw * 0.15, cy + aw * 0.55);
    ctx.stroke();
    ctx.restore();
    return;
  }

  // Fallen Temple Monolith Pillar (pillar-block / train-static)
  const flb = projectPoint(xL, 0, zF, camX, boostRatio, camDip);
  const frb = projectPoint(xR, 0, zF, camX, boostRatio, camDip);
  const frt = projectPoint(xR, obs.height, zF, camX, boostRatio, camDip);
  const flt = projectPoint(xL, obs.height, zF, camX, boostRatio, camDip);

  const blb = projectPoint(xL, 0, zB, camX, boostRatio, camDip);
  const brb = projectPoint(xR, 0, zB, camX, boostRatio, camDip);
  const brt = projectPoint(xR, obs.height, zB, camX, boostRatio, camDip);
  const blt = projectPoint(xL, obs.height, zB, camX, boostRatio, camDip);

  if (obs.lane > camX) drawQuad(ctx, blb, flb, flt, blt, "#171412", "#44403c");
  else if (obs.lane < camX) drawQuad(ctx, frb, brb, brt, frt, "#171412", "#44403c");

  drawQuad(ctx, flt, frt, brt, blt, "#332d29", "#78716c");
  drawQuad(ctx, flb, frb, frt, flt, "#221e1b", biomeAccent);

  // Carved bronze warning diamond on front face
  const mX = (flb.sx + frb.sx) / 2;
  const mY = (flb.sy + flt.sy) / 2;
  const r = Math.max(4, (frb.sx - flb.sx) * 0.22);
  ctx.strokeStyle = biomeAccent;
  ctx.lineWidth = Math.max(1.5, flb.scale * 2);
  ctx.beginPath();
  ctx.moveTo(mX, mY - r);
  ctx.lineTo(mX + r, mY);
  ctx.lineTo(mX, mY + r);
  ctx.lineTo(mX - r, mY);
  ctx.closePath();
  ctx.stroke();

  ctx.restore();
}

function drawTemplePickup(
  ctx: CanvasRenderingContext2D,
  pk: SwitchPickup,
  camX: number,
  boostRatio: number,
  camDip: number,
  clock: number,
) {
  const bob = Math.sin(clock * 6 + pk.id) * 0.08;
  const p = projectPoint(pk.x, pk.y + bob, pk.z, camX, boostRatio, camDip);
  const fog = Math.max(0.2, Math.min(1, 1 - (pk.z - 14) / (Z_FAR - 12)));
  const r = Math.max(2.5, p.scale * (pk.kind === "coin" ? 13 : 19));

  ctx.save();
  ctx.globalAlpha = fog;
  ctx.translate(p.sx, p.sy);

  if (pk.kind === "coin") {
    // Gleaming Ancient Gold Coin Relic
    const spinW = Math.max(0.32, Math.abs(Math.cos(clock * 5.2 + pk.id * 0.6)));
    ctx.scale(spinW, 1);
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fillStyle = "#d97706";
    ctx.fill();
    ctx.lineWidth = Math.max(1.2, r * 0.2);
    ctx.strokeStyle = "#fef08a";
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
    ctx.fillStyle = "#111015";
    ctx.fill();
    ctx.lineWidth = Math.max(2, r * 0.16);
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

function drawExplorerRunner(
  ctx: CanvasRenderingContext2D,
  w: SwitchWorld,
  boostRatio: number,
  camDip: number,
) {
  const footP = projectPoint(w.laneX, Math.max(-2, w.y), 0, w.camX, boostRatio, camDip);

  // Ground contact shadow (only when above solid bridge, not over open chasm)
  if (w.groundY >= 0) {
    const shadowP = projectPoint(w.laneX, 0, 0, w.camX, boostRatio, camDip);
    const alt = Math.max(0, w.y);
    const sScale = Math.max(0.32, 1 - alt * 0.24);
    ctx.fillStyle = "rgba(0, 0, 0, 0.56)";
    ctx.beginPath();
    ctx.ellipse(shadowP.sx, shadowP.sy + 2, 26 * sScale, 8 * sScale, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.save();
  ctx.translate(footP.sx, footP.sy);
  ctx.rotate(w.laneRoll * 0.22);

  const isInvuln = w.timeSec < w.invulnUntil && w.timeSec >= w.boostUntil;
  if (isInvuln && Math.floor(w.timeSec * 18) % 2 === 0) ctx.globalAlpha = 0.5;

  const sliding = w.slideTimer > 0;
  const stride = Math.sin(w.distance * 2.0);
  const scarfFlutter = Math.sin(w.timeSec * 14) * 6;

  if (sliding) {
    // Low dust-kicking explorer slide pose!
    ctx.fillStyle = "#292524";
    ctx.strokeStyle = "#f5d796";
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.roundRect(-24, -30, 48, 22, 9);
    ctx.fill();
    ctx.stroke();
    // Trailing crimson-gold explorer scarf
    ctx.fillStyle = "#dc2626";
    ctx.beginPath();
    ctx.moveTo(-12, -24);
    ctx.lineTo(-34, -18 + scarfFlutter * 0.5);
    ctx.lineTo(-30, -10 + scarfFlutter * 0.5);
    ctx.lineTo(-8, -16);
    ctx.closePath();
    ctx.fill();
    // Head / explorer hat crown
    ctx.beginPath();
    ctx.arc(10, -28, 10, 0, Math.PI * 2);
    ctx.fillStyle = "#1c1917";
    ctx.fill();
    ctx.strokeStyle = "#f5d796";
    ctx.stroke();
  } else {
    // Articulated knees & legs
    const lLeg = w.grounded ? stride * 10 : -8;
    const rLeg = w.grounded ? -stride * 10 : 5;
    ctx.strokeStyle = "#57534e";
    ctx.lineWidth = 7;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(-7, -30);
    ctx.lineTo(-10, -14 + lLeg * 0.45);
    ctx.lineTo(-9, -3 + lLeg);
    ctx.moveTo(7, -30);
    ctx.lineTo(10, -14 + rLeg * 0.45);
    ctx.lineTo(9, -3 + rLeg);
    ctx.stroke();

    // Boots
    ctx.fillStyle = "#1c1917";
    ctx.beginPath();
    ctx.arc(-9, -2 + lLeg, 4.5, 0, Math.PI * 2);
    ctx.arc(9, -2 + rLeg, 4.5, 0, Math.PI * 2);
    ctx.fill();

    // Swinging arms
    ctx.strokeStyle = "#d6b88d";
    ctx.lineWidth = 5.5;
    ctx.beginPath();
    ctx.moveTo(-14, -56);
    ctx.lineTo(-20, -38 - stride * 7);
    ctx.moveTo(14, -56);
    ctx.lineTo(20, -38 + stride * 7);
    ctx.stroke();

    // Adventurer leather coat & brass backpack
    ctx.fillStyle = "#292524";
    ctx.strokeStyle = "#f5d796";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(-15, -66, 30, 38, 8);
    ctx.fill();
    ctx.stroke();

    // Cross-strap pack
    ctx.fillStyle = "#78350f";
    ctx.beginPath();
    ctx.roundRect(-10, -61, 20, 24, 5);
    ctx.fill();
    ctx.strokeStyle = "#d97706";
    ctx.lineWidth = 1.4;
    ctx.stroke();

    // Dynamic fluttering explorer scarf!
    ctx.fillStyle = w.timeSec < w.boostUntil ? "#38bdf8" : "#dc2626";
    ctx.beginPath();
    ctx.moveTo(-4, -64);
    ctx.lineTo(6, -64);
    ctx.lineTo(12 + scarfFlutter, -40);
    ctx.lineTo(2 + scarfFlutter * 0.7, -38);
    ctx.closePath();
    ctx.fill();

    // Head & silhouette
    ctx.beginPath();
    ctx.arc(0, -78, 11.5, 0, Math.PI * 2);
    ctx.fillStyle = "#1c1917";
    ctx.fill();
    ctx.strokeStyle = "#f5d796";
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  // Aegis Shield Aura
  if (w.shield) {
    ctx.strokeStyle = "#38bdf8";
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.ellipse(0, sliding ? -18 : -46, 32, sliding ? 24 : 48, 0, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Relic Magnet Field Ring
  if (w.timeSec < w.magnetUntil) {
    const r = 36 + Math.sin(w.timeSec * 12) * 4;
    ctx.strokeStyle = "rgba(244, 63, 94, 0.75)";
    ctx.lineWidth = 1.8;
    ctx.setLineDash([6, 6]);
    ctx.beginPath();
    ctx.arc(0, sliding ? -18 : -46, r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  ctx.restore();
}
