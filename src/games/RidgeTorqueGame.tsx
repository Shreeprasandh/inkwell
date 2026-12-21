"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { GameComponentProps } from "@/lib/ai/types";
import { emitAsciiFx, emitHudState } from "@/lib/ascii/fx";
import { useCanvasStage } from "@/lib/ascii/useCanvasStage";
import {
  createRidgeWorld,
  RIDGE_BIOMES,
  RIDGE_H,
  RIDGE_W,
  sampleTerrainY,
  stepRidgeWorld,
  WHEEL_HALF_BASE,
  WHEEL_RADIUS,
  type RidgeBiomeId,
  type RidgeEvent,
  type RidgeInput,
  type RidgeWorld,
} from "@/lib/games/ridgeTorqueEngine";
import { getMatchRng } from "@/lib/games/rng";
import { triggerHaptic, useWakeLock } from "@/lib/platform/device";
import { audioBus } from "@/lib/sound/audioBus";
import { sfx } from "@/lib/sound/sfx";

type ContinuousEngineVoice = ReturnType<typeof audioBus.createContinuousEngineVoice>;

interface FloatCallout {
  text: string;
  color: string;
  life: number;
  maxLife: number;
}

export function RidgeTorqueGame({
  config,
  onStatusChange,
  onMatchEnd,
  onScoreChange,
}: GameComponentProps) {
  const [biomeId, setBiomeId] = useState<RidgeBiomeId>("canyon");
  const [phase, setPhase] = useState<"playing" | "p1done" | "over">("playing");
  const [paused, setPaused] = useState(false);
  const [hud, setHud] = useState({
    score: 0,
    distM: 0,
    battery: 100,
    coins: 0,
    flips: 0,
    p1Score: 0,
    player: 1 as 1 | 2,
    reason: "",
  });

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const biomeRef = useRef<RidgeBiomeId>("canyon");
  const [initState] = useState(() => {
    const rng = getMatchRng("ridge-torque-canyon-p1");
    return { rng, world: createRidgeWorld("canyon", config.difficulty, rng) };
  });
  const rngRef = useRef<() => number>(initState.rng);
  const worldRef = useRef<RidgeWorld>(initState.world);
  const phaseRef = useRef<"playing" | "p1done" | "over">("playing");
  const pausedRef = useRef(false);
  const playerRef = useRef<1 | 2>(1);
  const p1ScoreRef = useRef(0);
  const lastHudSyncRef = useRef(0);
  const calloutsRef = useRef<FloatCallout[]>([]);

  const keysRef = useRef<Set<string>>(new Set());
  const pedalTouchRef = useRef<{ gas: boolean; brake: boolean }>({ gas: false, brake: false });
  const engineVoiceRef = useRef<ContinuousEngineVoice | null>(null);

  useWakeLock(phase === "playing" && !paused);

  useEffect(() => {
    const voice = audioBus.createContinuousEngineVoice();
    engineVoiceRef.current = voice;
    return () => {
      voice.dispose();
      engineVoiceRef.current = null;
    };
  }, []);

  const syncHud = useCallback(
    (w: RidgeWorld) => {
      setHud({
        score: w.score,
        distM: Math.floor(w.maxDistM),
        battery: Math.round(w.battery),
        coins: w.coins,
        flips: w.flips,
        p1Score: p1ScoreRef.current,
        player: playerRef.current,
        reason: w.overReason,
      });
      onScoreChange?.(w.score);
    },
    [onScoreChange],
  );

  const handleEvents = useCallback(
    (events: RidgeEvent[]) => {
      const w = worldRef.current;
      for (const ev of events) {
        if (ev.type === "coin") {
          sfx.coinStreak(w.coins % 8, 0);
        } else if (ev.type === "battery") {
          sfx.powerup();
          triggerHaptic(10);
          calloutsRef.current.push({ text: ev.label ?? "+BATTERY", color: "#34d399", life: 0, maxLife: 1.0 });
        } else if (ev.type === "flip") {
          sfx.combo(4);
          emitAsciiFx("combo", { label: ev.label });
          triggerHaptic([12, 16, 12]);
          calloutsRef.current.push({ text: ev.label ?? "FLIP +350!", color: "#fde047", life: 0, maxLife: 1.2 });
        } else if (ev.type === "airtime") {
          sfx.coinStreak(6, 0);
          calloutsRef.current.push({ text: ev.label ?? "AIR TIME!", color: "#7dd3fc", life: 0, maxLife: 1.0 });
        } else if (ev.type === "gameover") {
          engineVoiceRef.current?.update(0, false);
          sfx.explosion();
          emitAsciiFx("explosion", { label: ev.label, shake: true });
          triggerHaptic([28, 22, 36]);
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
              onMatchEnd?.({ kind: w.maxDistM >= 250 ? "win" : "lose", score: w.score });
            }
          }
        }
      }
    },
    [config.opponent, onMatchEnd],
  );

  const startRun = useCallback(
    (nextBiome: RidgeBiomeId = biomeRef.current, forPlayer: 1 | 2 = 1) => {
      biomeRef.current = nextBiome;
      setBiomeId(nextBiome);
      playerRef.current = forPlayer;
      if (forPlayer === 1) p1ScoreRef.current = 0;

      rngRef.current = getMatchRng(`ridge-torque-${nextBiome}-p${forPlayer}`);
      worldRef.current = createRidgeWorld(nextBiome, config.difficulty, rngRef.current);
      phaseRef.current = "playing";
      pausedRef.current = false;
      calloutsRef.current = [];
      pedalTouchRef.current = { gas: false, brake: false };

      setPhase("playing");
      setPaused(false);
      syncHud(worldRef.current);
    },
    [config.difficulty, syncHud],
  );

  useEffect(() => {
    const onBlur = () => {
      keysRef.current.clear();
      pedalTouchRef.current = { gas: false, brake: false };
      engineVoiceRef.current?.update(0, false);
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
      if (["arrowleft", "arrowright", "arrowup", "arrowdown", " "].includes(key)) {
        e.preventDefault();
      }
      if (key === "p" || key === "escape") {
        if (phaseRef.current === "playing") {
          const next = !pausedRef.current;
          pausedRef.current = next;
          setPaused(next);
          if (next) engineVoiceRef.current?.update(0, false);
        }
        return;
      }
      if (key === "r" && phaseRef.current === "over") {
        startRun(biomeRef.current, 1);
        return;
      }
      if ((key === "enter" || key === " ") && phaseRef.current === "p1done") {
        startRun(biomeRef.current, 2);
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
    if (paused && phase === "playing") {
      onStatusChange("PAUSED · PRESS P TO RESUME");
    } else if (phase === "p1done") {
      onStatusChange(`P1 SCORED ${hud.p1Score} · PASS TO PLAYER 2`);
    } else if (phase === "over") {
      onStatusChange(`${hud.reason || "RUN COMPLETE"} · ${hud.distM}M · SCORE ${hud.score}`);
    } else {
      onStatusChange(`${worldRef.current.biome.label} · ${hud.distM}M · CHARGE ${hud.battery}%`);
    }
    emitHudState({
      intensity: Math.min(1, hud.distM / 400),
      combo: hud.flips,
      buff: null,
      urgent: hud.battery <= 22 && phase === "playing",
    });
  }, [hud, onStatusChange, paused, phase]);

  const readInput = useCallback((): RidgeInput => {
    const k = keysRef.current;
    return {
      gas: k.has("arrowright") || k.has("d") || k.has("w") || k.has("arrowup") || pedalTouchRef.current.gas,
      brake: k.has("arrowleft") || k.has("a") || k.has("s") || k.has("arrowdown") || pedalTouchRef.current.brake,
    };
  }, []);

  useCanvasStage(canvasRef, {
    width: RIDGE_W,
    height: RIDGE_H,
    paused: paused || phase !== "playing",
    fixedStep: 1 / 60,
    onFixedStep: (fixedDt) => {
      const w = worldRef.current;
      const active = phaseRef.current === "playing" && !pausedRef.current;
      if (!active) {
        engineVoiceRef.current?.update(0, false);
        return;
      }
      const inp = readInput();
      const evs = stepRidgeWorld(w, inp, fixedDt, rngRef.current);
      engineVoiceRef.current?.update(w.rpm01, !w.over);
      if (evs.length > 0) {
        handleEvents(evs);
        syncHud(w);
      } else if (w.timeSec - lastHudSyncRef.current >= 0.1) {
        lastHudSyncRef.current = w.timeSec;
        syncHud(w);
      }
    },
    onFrame: (ctx, dt) => {
      const calls = calloutsRef.current;
      for (let i = calls.length - 1; i >= 0; i--) {
        calls[i].life += dt;
        if (calls[i].life >= calls[i].maxLife) calls.splice(i, 1);
      }
      renderRidgeScene(ctx, worldRef.current, readInput(), calls);
    },
  });

  const togglePause = () => {
    if (phase !== "playing") return;
    const next = !paused;
    pausedRef.current = next;
    setPaused(next);
    if (next) engineVoiceRef.current?.update(0, false);
  };

  return (
    <div className="flex w-full flex-col items-center gap-2 select-none">
      {/* 4-Biome Selector */}
      <div className="flex w-[min(100%,var(--inkwell-arcade-wide-max))] flex-wrap items-center justify-center gap-1 border border-[#242424] bg-[#0a0a0a] p-1 font-mono text-[10px]">
        {RIDGE_BIOMES.map((b) => (
          <button
            key={b.id}
            type="button"
            onClick={() => startRun(b.id, 1)}
            className={`rounded px-2.5 py-1 tracking-wider transition-colors ${
              biomeId === b.id
                ? "bg-amber-400/20 text-amber-200 ring-1 ring-amber-400/40"
                : "text-slate-400 hover:text-slate-200"
            }`}
          >
            {b.label}
          </button>
        ))}
      </div>

      {/* Telemetry Strip */}
      <div className="flex w-[min(100%,var(--inkwell-arcade-wide-max))] flex-wrap items-center justify-between gap-2 border border-[#242424] bg-[#0a0a0a]/95 px-3 py-1.5 font-mono text-[11px]">
        <div className="flex items-center gap-3">
          {config.opponent === "friend" && (
            <span className="rounded bg-amber-400/15 px-1.5 py-0.5 text-[10px] font-bold text-amber-200">
              P{hud.player}
            </span>
          )}
          <span className="text-slate-400">
            DIST <strong className="text-amber-300">{hud.distM}m</strong>
          </span>
          <span className="text-slate-400">
            SCORE <strong className="text-white">{hud.score}</strong>
          </span>
          <span className="text-slate-400">
            FLIPS <strong className="text-sky-300">{hud.flips}</strong>
          </span>
        </div>
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1.5">
            <span className="text-[10px] text-slate-400">BAT</span>
            <div className="h-2 w-16 overflow-hidden rounded bg-slate-800">
              <div
                className={`h-full transition-all ${
                  hud.battery <= 24 ? "bg-rose-500" : "bg-emerald-400"
                }`}
                style={{ width: `${hud.battery}%` }}
              />
            </div>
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

      {/* Interactive Terrain & Suspension Canvas */}
      <div className="relative w-[min(100%,var(--inkwell-arcade-wide-max),calc(var(--inkwell-arcade-wide-dvh)*640/420))]">
        <canvas
          ref={canvasRef}
          className="block w-full touch-none rounded-xl border border-white/15 bg-[#0a070d] shadow-2xl"
          style={{ aspectRatio: `${RIDGE_W} / ${RIDGE_H}` }}
        />

        {/* Dual Touch Pedals (BRAKE/PITCH-DOWN left, GAS/PITCH-UP right) */}
        {phase === "playing" && !paused && (
          <div className="pointer-events-none absolute inset-x-3 bottom-3 flex items-end justify-between">
            <button
              type="button"
              onPointerDown={(e) => {
                e.preventDefault();
                try {
                  e.currentTarget.setPointerCapture(e.pointerId);
                } catch {
                  // Ignore
                }
                pedalTouchRef.current.brake = true;
              }}
              onPointerUp={(e) => {
                pedalTouchRef.current.brake = false;
                try {
                  e.currentTarget.releasePointerCapture(e.pointerId);
                } catch {
                  // Ignore
                }
              }}
              onPointerCancel={() => {
                pedalTouchRef.current.brake = false;
              }}
              onLostPointerCapture={() => {
                pedalTouchRef.current.brake = false;
              }}
              className="pointer-events-auto min-h-[44px] rounded-lg border border-rose-400/40 bg-[#0b1018]/78 px-4 py-3 font-mono text-[11px] font-bold tracking-wider text-rose-200 active:scale-95 active:bg-rose-500/30"
            >
              BRAKE / REV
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
                pedalTouchRef.current.gas = true;
              }}
              onPointerUp={(e) => {
                pedalTouchRef.current.gas = false;
                try {
                  e.currentTarget.releasePointerCapture(e.pointerId);
                } catch {
                  // Ignore
                }
              }}
              onPointerCancel={() => {
                pedalTouchRef.current.gas = false;
              }}
              onLostPointerCapture={() => {
                pedalTouchRef.current.gas = false;
              }}
              className="pointer-events-auto min-h-[44px] rounded-lg border border-emerald-400/45 bg-[#0b1018]/78 px-5 py-3 font-mono text-[11px] font-bold tracking-wider text-emerald-200 active:scale-95 active:bg-emerald-500/30"
            >
              GAS / TORQUE
            </button>
          </div>
        )}

        {paused && phase === "playing" && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 rounded-xl bg-[#0a070d]/82 backdrop-blur-[2px]">
            <div className="font-mono text-xs tracking-[0.25em] text-amber-300 uppercase">
              ROVER PAUSED
            </div>
            <button
              type="button"
              onClick={togglePause}
              className="rounded-md border border-amber-400/50 bg-amber-400/15 px-4 py-1.5 font-mono text-xs font-semibold text-amber-200 hover:bg-amber-400/25"
            >
              RESUME CLIMB
            </button>
          </div>
        )}

        {phase === "p1done" && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 rounded-xl bg-[#0a070d]/86 p-6 text-center backdrop-blur-[2px]">
            <div className="font-mono text-xs tracking-[0.22em] text-amber-300 uppercase">
              PLAYER 1 FINISHED
            </div>
            <div className="font-mono text-2xl font-bold text-white">{hud.p1Score} PTS</div>
            <button
              type="button"
              onClick={() => startRun(biomeId, 2)}
              className="mt-1 rounded-md border border-sky-400/50 bg-sky-400/15 px-4 py-2 font-mono text-xs font-semibold tracking-wider text-sky-200 hover:bg-sky-400/25"
            >
              START PLAYER 2 RUN
            </button>
          </div>
        )}

        {phase === "over" && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 rounded-xl bg-[#0a070d]/86 p-6 text-center backdrop-blur-[2px]">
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
              {hud.distM}m ridge · {hud.flips} flips · {hud.coins} gold cells
            </div>
            <button
              type="button"
              onClick={() => startRun(biomeId, 1)}
              className="mt-1 rounded-md border border-amber-400/50 bg-amber-400/15 px-4 py-1.5 font-mono text-xs font-semibold tracking-wider text-amber-200 hover:bg-amber-400/25"
            >
              DRIVE AGAIN
            </button>
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 font-mono text-[10px] text-slate-400">
        <span>D / RIGHT: GAS & NOSE UP · A / LEFT: BRAKE & NOSE DOWN</span>
        <span>GRAB GREEN BATTERIES · LAND FLIPS FOR +350</span>
      </div>
    </div>
  );
}

function renderRidgeScene(
  ctx: CanvasRenderingContext2D,
  w: RidgeWorld,
  input: RidgeInput,
  callouts: readonly FloatCallout[],
) {
  const b = w.biome;
  const camX = w.x - 190;
  const camY = Math.min(0, w.y - 215);

  // Sky gradient
  const sky = ctx.createLinearGradient(0, 0, 0, RIDGE_H);
  sky.addColorStop(0, b.skyTop);
  sky.addColorStop(1, b.skyBot);
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, RIDGE_W, RIDGE_H);

  // Distant parallax mountain range silhouette
  ctx.fillStyle = "rgba(0, 0, 0, 0.34)";
  ctx.beginPath();
  ctx.moveTo(0, RIDGE_H);
  for (let sx = 0; sx <= RIDGE_W + 24; sx += 24) {
    const wx = sx + camX * 0.25;
    const my = 210 - Math.sin(wx * 0.004) * 58 - Math.sin(wx * 0.011 + 1.5) * 24;
    ctx.lineTo(sx, my);
  }
  ctx.lineTo(RIDGE_W, RIDGE_H);
  ctx.closePath();
  ctx.fill();

  ctx.save();
  ctx.translate(-camX, -camY);

  // Procedural multi-octave terrain polygon + glowing surface crust
  const startDrawX = Math.floor(camX / 10) * 10 - 20;
  const endDrawX = camX + RIDGE_W + 30;
  const terrGrad = ctx.createLinearGradient(0, camY + 140, 0, camY + RIDGE_H + 80);
  terrGrad.addColorStop(0, b.soilTop);
  terrGrad.addColorStop(1, b.soilDeep);

  ctx.beginPath();
  ctx.moveTo(startDrawX, camY + RIDGE_H + 120);
  for (let x = startDrawX; x <= endDrawX; x += 10) {
    ctx.lineTo(x, sampleTerrainY(b, w.seedPhase, x));
  }
  ctx.lineTo(endDrawX, camY + RIDGE_H + 120);
  ctx.closePath();
  ctx.fillStyle = terrGrad;
  ctx.fill();

  // Crisp surface crust highlight line
  ctx.strokeStyle = b.crust;
  ctx.lineWidth = 4;
  ctx.beginPath();
  for (let x = startDrawX; x <= endDrawX; x += 10) {
    const y = sampleTerrainY(b, w.seedPhase, x);
    if (x === startDrawX) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();

  // Distance milestone posts every 100m (1400px)
  const firstPost = Math.max(1, Math.floor((camX - 110) / 1400));
  for (let m = firstPost; m <= firstPost + 2; m++) {
    const px = 110 + m * 1400;
    const py = sampleTerrainY(b, w.seedPhase, px);
    ctx.strokeStyle = "#94a3b8";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(px, py);
    ctx.lineTo(px, py - 42);
    ctx.stroke();
    ctx.fillStyle = "#1e293b";
    ctx.fillRect(px - 22, py - 58, 44, 18);
    ctx.strokeStyle = b.accent;
    ctx.lineWidth = 1.2;
    ctx.strokeRect(px - 22, py - 58, 44, 18);
    ctx.fillStyle = "#f8fafc";
    ctx.font = "700 10px ui-monospace, monospace";
    ctx.textAlign = "center";
    ctx.fillText(`${m * 100}M`, px, py - 46);
  }

  // Pickups (gold coins & glowing emerald battery cells)
  for (const pk of w.pickups) {
    if (pk.taken || pk.x < camX - 40 || pk.x > camX + RIDGE_W + 40) continue;
    const bob = Math.sin(w.timeSec * 6 + pk.id) * 3;
    if (pk.kind === "coin") {
      ctx.fillStyle = "#f59e0b";
      ctx.strokeStyle = "#fef3c7";
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.arc(pk.x, pk.y + bob, 9, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    } else {
      ctx.save();
      ctx.translate(pk.x, pk.y + bob);
      ctx.fillStyle = "#064e3b";
      ctx.strokeStyle = "#34d399";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(-13, -15, 26, 30, 5);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = "#a7f3d0";
      ctx.font = "700 9px ui-monospace, monospace";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("BAT", 0, 1);
      ctx.restore();
    }
  }

  // Rooster-tail dust particles
  for (const p of w.particles) {
    ctx.globalAlpha = Math.max(0, 1 - p.life / p.maxLife);
    ctx.fillStyle = p.color;
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  // === ARTICULATED 2-WHEEL SPRING-DAMPER ROVER ===
  const cosA = Math.cos(w.angle);
  const sinA = Math.sin(w.angle);
  const rMountX = w.x - cosA * WHEEL_HALF_BASE;
  const rMountY = w.y - sinA * WHEEL_HALF_BASE;
  const fMountX = w.x + cosA * WHEEL_HALF_BASE;
  const fMountY = w.y + sinA * WHEEL_HALF_BASE;

  const rWheelX = rMountX - sinA * (22 * (1 - w.rearCompression * 0.55));
  const rWheelY = rMountY + cosA * (22 * (1 - w.rearCompression * 0.55));
  const fWheelX = fMountX - sinA * (22 * (1 - w.frontCompression * 0.55));
  const fWheelY = fMountY + cosA * (22 * (1 - w.frontCompression * 0.55));

  // Visibly compressing brass coil suspension struts!
  const drawCoil = (mx: number, my: number, wx: number, wy: number) => {
    ctx.strokeStyle = "#f5d796";
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.moveTo(mx, my);
    const segs = 5;
    const dx = wx - mx;
    const dy = wy - my;
    const nx = -dy * 0.14;
    const ny = dx * 0.14;
    for (let i = 1; i < segs; i++) {
      const f = i / segs;
      const side = i % 2 === 0 ? 1 : -1;
      ctx.lineTo(mx + dx * f + nx * side, my + dy * f + ny * side);
    }
    ctx.lineTo(wx, wy);
    ctx.stroke();
  };
  drawCoil(rMountX, rMountY, rWheelX, rWheelY);
  drawCoil(fMountX, fMountY, fWheelX, fWheelY);

  // Chassis body + protective roll cage
  ctx.save();
  ctx.translate(w.x, w.y);
  ctx.rotate(w.angle);

  // Roll cage bars
  ctx.strokeStyle = "#cbd5e1";
  ctx.lineWidth = 2.6;
  ctx.beginPath();
  ctx.moveTo(-24, -4);
  ctx.lineTo(-14, -24);
  ctx.lineTo(12, -24);
  ctx.lineTo(24, -4);
  ctx.stroke();

  // Pilot helmet silhouette inside roll cage (minimalist obsidian visor, zero cartoon cap!)
  ctx.fillStyle = "#0f172a";
  ctx.strokeStyle = "#f5d796";
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.arc(-2, -14, 7.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = "#38bdf8";
  ctx.fillRect(0, -16, 6, 3.5);

  // Lower armored rover tub
  ctx.fillStyle = "#182132";
  ctx.strokeStyle = b.accent;
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.moveTo(-38, -6);
  ctx.lineTo(34, -8);
  ctx.lineTo(42, 4);
  ctx.lineTo(36, 11);
  ctx.lineTo(-36, 11);
  ctx.lineTo(-42, 2);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Headlight beam & exhaust flame on Gas
  ctx.fillStyle = "rgba(254, 240, 138, 0.14)";
  ctx.beginPath();
  ctx.moveTo(40, -2);
  ctx.lineTo(145, -24);
  ctx.lineTo(145, 22);
  ctx.closePath();
  ctx.fill();

  if (input.gas && w.battery > 0) {
    ctx.fillStyle = "#fb923c";
    ctx.beginPath();
    ctx.moveTo(-42, 4);
    ctx.lineTo(-56 - (Math.sin(w.timeSec * 45) * 4 + 4), 1);
    ctx.lineTo(-42, 9);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();

  // Spinning treaded rubber tires!
  const drawTire = (wx: number, wy: number) => {
    ctx.save();
    ctx.translate(wx, wy);
    ctx.rotate(w.wheelSpin);
    ctx.fillStyle = "#0b0e14";
    ctx.strokeStyle = "#475569";
    ctx.lineWidth = 3.2;
    ctx.beginPath();
    ctx.arc(0, 0, WHEEL_RADIUS, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Rim spokes so rotation speed is immediately readable
    ctx.strokeStyle = "#f5d796";
    ctx.lineWidth = 2;
    for (let s = 0; s < 4; s++) {
      const a = (s * Math.PI) / 2;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * -9, Math.sin(a) * -9);
      ctx.lineTo(Math.cos(a) * 9, Math.sin(a) * 9);
      ctx.stroke();
    }
    ctx.fillStyle = "#1e293b";
    ctx.beginPath();
    ctx.arc(0, 0, 4.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  };
  drawTire(rWheelX, rWheelY);
  drawTire(fWheelX, fWheelY);

  ctx.restore();

  // Top floating trick callouts
  ctx.font = "700 14px ui-monospace, SFMono-Regular, Menlo, monospace";
  ctx.textAlign = "center";
  for (let i = 0; i < callouts.length; i++) {
    const c = callouts[i];
    ctx.globalAlpha = Math.max(0, 1 - c.life / c.maxLife);
    ctx.fillStyle = "#05060a";
    ctx.fillText(c.text, RIDGE_W / 2 + 1, 52 + i * 22 - c.life * 22 + 1);
    ctx.fillStyle = c.color;
    ctx.fillText(c.text, RIDGE_W / 2, 52 + i * 22 - c.life * 22);
  }
  ctx.globalAlpha = 1;
}
