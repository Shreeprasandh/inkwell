"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { GameComponentProps } from "@/lib/ai/types";
import { emitAsciiFx, emitHudState } from "@/lib/ascii/fx";
import { useCanvasStage } from "@/lib/ascii/useCanvasStage";
import {
  createCurbWorld,
  CURB_H,
  CURB_MISSIONS,
  CURB_W,
  DASH_H,
  getRoadCenterX,
  LANE_COUNT,
  LANE_W,
  PLAYER_ROAD_Y,
  ROAD_VIEW_H,
  ROAD_WIDTH,
  stepCurbWorld,
  toggleCurbGear,
  type CurbEvent,
  type CurbGear,
  type CurbInput,
  type CurbMission,
  type CurbWorld,
  type TrafficCar,
} from "@/lib/games/curbControlEngine";
import { getMatchRng } from "@/lib/games/rng";
import { triggerHaptic, useWakeLock } from "@/lib/platform/device";
import { audioBus } from "@/lib/sound/audioBus";

type ContinuousEngineVoice = ReturnType<typeof audioBus.createContinuousEngineVoice>;
import { sfx } from "@/lib/sound/sfx";

interface BannerCallout {
  text: string;
  color: string;
  life: number;
  maxLife: number;
}

export function CurbControlGame({
  config,
  onStatusChange,
  onMatchEnd,
  onScoreChange,
}: GameComponentProps) {
  const [mission, setMission] = useState<CurbMission>("highway");
  const [phase, setPhase] = useState<"playing" | "p1done" | "over">("playing");
  const [paused, setPaused] = useState(false);
  const [gear, setGear] = useState<CurbGear>("D");
  const [hud, setHud] = useState({
    score: 0,
    kmh: 80,
    distM: 0,
    integrity: 3,
    fuel: 100,
    quota: 0,
    timeLeft: 60,
    nearMisses: 0,
    parkStage: 1,
    p1Score: 0,
    player: 1 as 1 | 2,
    reason: "",
    cleared: false,
  });

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const missionRef = useRef<CurbMission>("highway");
  const [initState] = useState(() => {
    const rng = getMatchRng("curb-control-highway-p1");
    return { rng, world: createCurbWorld("highway", config.difficulty, rng) };
  });
  const rngRef = useRef<() => number>(initState.rng);
  const worldRef = useRef<CurbWorld>(initState.world);
  const phaseRef = useRef<"playing" | "p1done" | "over">("playing");
  const pausedRef = useRef(false);
  const playerRef = useRef<1 | 2>(1);
  const p1ScoreRef = useRef(0);
  const lastHudSyncRef = useRef(0);
  const lastScreechRef = useRef(0);
  const calloutsRef = useRef<BannerCallout[]>([]);

  // Keyboard & touch input tracking
  const keysRef = useRef<Set<string>>(new Set());
  const touchZonesRef = useRef<Map<number, { zone: "left" | "right" | "gas" | "brake"; xNorm: number }>>(
    new Map(),
  );
  const engineVoiceRef = useRef<ContinuousEngineVoice | null>(null);

  useWakeLock(phase === "playing" && !paused);

  // Mount / cleanly dispose continuous WebAudio engine voice
  useEffect(() => {
    const voice = audioBus.createContinuousEngineVoice();
    engineVoiceRef.current = voice;
    return () => {
      voice.dispose();
      engineVoiceRef.current = null;
    };
  }, []);

  const syncHud = useCallback(
    (w: CurbWorld) => {
      setGear(w.gear);
      setHud({
        score: w.score,
        kmh: Math.round(w.mission === "park" ? w.speed * 0.35 : w.speed / 3.1),
        distM: Math.floor(w.distanceM),
        integrity: w.integrity,
        fuel: Math.round(w.fuel),
        quota: Math.round(w.speedQuota),
        timeLeft: Math.ceil(w.timeLeftSec),
        nearMisses: w.nearMissCount,
        parkStage: w.parkStageIdx + 1,
        p1Score: p1ScoreRef.current,
        player: playerRef.current,
        reason: w.overReason,
        cleared: w.missionCleared,
      });
      onScoreChange?.(w.score);
    },
    [onScoreChange],
  );

  const handleEvents = useCallback(
    (events: CurbEvent[]) => {
      const w = worldRef.current;
      for (const ev of events) {
        if (ev.type === "near-miss") {
          sfx.nearMiss(ev.pan ?? 0);
          triggerHaptic(9);
          calloutsRef.current.push({
            text: ev.label ?? "NEAR MISS!",
            color: "#f5d796",
            life: 0,
            maxLife: 0.95,
          });
        } else if (ev.type === "fuel") {
          sfx.powerup();
          triggerHaptic(12);
          calloutsRef.current.push({
            text: ev.label ?? "+28% FUEL",
            color: "#34d399",
            life: 0,
            maxLife: 1.0,
          });
        } else if (ev.type === "bump") {
          sfx.explosion();
          emitAsciiFx("damage", { label: ev.label, shake: true });
          triggerHaptic([24, 18, 28]);
          calloutsRef.current.push({
            text: ev.label ?? "IMPACT!",
            color: "#fb7185",
            life: 0,
            maxLife: 1.0,
          });
        } else if (ev.type === "stage-clear") {
          sfx.win();
          emitAsciiFx("powerup", { label: ev.label });
          triggerHaptic([14, 18, 14]);
          calloutsRef.current.push({
            text: ev.label ?? "PARKED!",
            color: "#34d399",
            life: 0,
            maxLife: 1.35,
          });
        } else if (ev.type === "mission-clear" || ev.type === "gameover") {
          const isWin = ev.type === "mission-clear";
          if (isWin) {
            sfx.win();
            emitAsciiFx("win", { label: ev.label });
          } else {
            sfx.explosion();
            emitAsciiFx("explosion", { label: ev.label, shake: true });
          }
          if (w.over) {
            engineVoiceRef.current?.update(0, false);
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
                const passed = w.missionCleared || w.score >= 1600;
                onMatchEnd?.({ kind: passed ? "win" : "lose", score: w.score });
              }
            }
          }
        }
      }
    },
    [config.opponent, onMatchEnd],
  );

  const startRun = useCallback(
    (nextMission: CurbMission = missionRef.current, forPlayer: 1 | 2 = 1) => {
      missionRef.current = nextMission;
      setMission(nextMission);
      playerRef.current = forPlayer;
      if (forPlayer === 1) p1ScoreRef.current = 0;

      rngRef.current = getMatchRng(`curb-control-${nextMission}-p${forPlayer}`);
      worldRef.current = createCurbWorld(nextMission, config.difficulty, rngRef.current);
      phaseRef.current = "playing";
      pausedRef.current = false;
      calloutsRef.current = [];
      touchZonesRef.current.clear();

      setPhase("playing");
      setPaused(false);
      syncHud(worldRef.current);
    },
    [config.difficulty, syncHud],
  );

  const handleToggleGear = useCallback(() => {
    if (phaseRef.current !== "playing" || pausedRef.current) return;
    if (worldRef.current.mission !== "park") return;
    const g = toggleCurbGear(worldRef.current);
    setGear(g);
    sfx.click();
    triggerHaptic(8);
  }, []);

  // Auto-pause & silence engine on window blur / tab switch
  useEffect(() => {
    const onBlur = () => {
      keysRef.current.clear();
      touchZonesRef.current.clear();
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

  // Keyboard bindings
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) return;
      const key = e.key.toLowerCase();

      if (["arrowup", "arrowdown", "arrowleft", "arrowright", " "].includes(key)) {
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
        startRun(missionRef.current, 1);
        return;
      }
      if ((key === "enter" || key === " ") && phaseRef.current === "p1done") {
        startRun(missionRef.current, 2);
        return;
      }

      if ((key === "g" || key === "e") && worldRef.current.mission === "park") {
        handleToggleGear();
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
  }, [handleToggleGear, startRun]);

  // Status + HUD sync
  useEffect(() => {
    if (paused && phase === "playing") {
      onStatusChange("IGNITION PAUSED · PRESS P TO RESUME");
    } else if (phase === "p1done") {
      onStatusChange(`P1 SCORED ${hud.p1Score} · PASS TO PLAYER 2`);
    } else if (phase === "over") {
      onStatusChange(`${hud.reason || "RUN COMPLETE"} · SCORE ${hud.score}`);
    } else if (mission === "park") {
      onStatusChange(`BAY ${hud.parkStage}/3 · GEAR ${gear} · ${hud.timeLeft}S LEFT`);
    } else if (mission === "fuel") {
      onStatusChange(`FUEL ${hud.fuel}% · ${hud.distM}M · ${hud.kmh} KM/H`);
    } else if (mission === "speed") {
      onStatusChange(`SPEED QUOTA ${hud.quota}% · ${hud.kmh} KM/H · ${hud.timeLeft}S`);
    } else {
      onStatusChange(`${mission.toUpperCase()} · ${hud.kmh} KM/H · SCORE ${hud.score}`);
    }
    emitHudState({
      intensity: Math.min(1, hud.kmh / 200),
      combo: hud.nearMisses,
      buff: null,
      urgent:
        (mission === "fuel" && hud.fuel <= 25) ||
        ((mission === "speed" || mission === "park") && hud.timeLeft <= 10) ||
        hud.integrity === 1,
    });
  }, [gear, hud, mission, onStatusChange, paused, phase]);

  // Build composite CurbInput from keyboard + multi-touch canvas zones
  const readInput = useCallback((): CurbInput => {
    const keys = keysRef.current;
    let steer = 0;
    if (keys.has("arrowleft") || keys.has("a")) steer -= 1;
    if (keys.has("arrowright") || keys.has("d")) steer += 1;
    let throttle = keys.has("arrowup") || keys.has("w");
    let brake = keys.has("arrowdown") || keys.has("s");
    let drift = keys.has(" ") || keys.has("shift");

    let leftTouch = false;
    let rightTouch = false;
    for (const tz of touchZonesRef.current.values()) {
      if (tz.zone === "left") leftTouch = true;
      else if (tz.zone === "right") rightTouch = true;
      else if (tz.zone === "gas") throttle = true;
      else if (tz.zone === "brake") brake = true;
    }

    if (leftTouch && rightTouch) {
      // Holding both road sides = brake/drift!
      if (worldRef.current.mission === "drift") drift = true;
      else brake = true;
    } else if (leftTouch) {
      steer = -1;
    } else if (rightTouch) {
      steer = 1;
    }

    return { steer, throttle, brake, drift };
  }, []);

  // Multi-touch pointer controls directly on the canvas & cockpit pedals
  const classifyCanvasPointer = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const lx = ((clientX - rect.left) / rect.width) * CURB_W;
    const ly = ((clientY - rect.top) / rect.height) * CURB_H;

    // Cockpit bottom dashboard interactive zones
    if (ly >= ROAD_VIEW_H) {
      // Park gear button in center-right cockpit
      if (
        worldRef.current.mission === "park" &&
        lx >= 280 &&
        lx <= 338 &&
        ly >= ROAD_VIEW_H + 22 &&
        ly <= CURB_H - 18
      ) {
        return { action: "gear" as const, xNorm: 0 };
      }
      if (lx >= 344 && lx <= 406) return { action: "brake" as const, xNorm: 0 };
      if (lx > 406) return { action: "gas" as const, xNorm: 0 };
      // Symmetric wheel hitbox around wheelCx = 84 (wheelR = 44)
      if (lx < 84) return { action: "left" as const, xNorm: -1 };
      if (lx <= 148) return { action: "right" as const, xNorm: 1 };
      return null;
    }

    return {
      action: lx < CURB_W / 2 ? ("left" as const) : ("right" as const),
      xNorm: (lx / CURB_W) * 2 - 1,
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (phaseRef.current !== "playing" || pausedRef.current) return;
    const hit = classifyCanvasPointer(e.clientX, e.clientY);
    if (!hit) return;
    if (hit.action === "gear") {
      handleToggleGear();
      return;
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    touchZonesRef.current.set(e.pointerId, { zone: hit.action, xNorm: hit.xNorm });
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!touchZonesRef.current.has(e.pointerId)) return;
    const hit = classifyCanvasPointer(e.clientX, e.clientY);
    if (!hit || hit.action === "gear") return;
    touchZonesRef.current.set(e.pointerId, { zone: hit.action, xNorm: hit.xNorm });
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    touchZonesRef.current.delete(e.pointerId);
  };

  // 60Hz fixed-step physics + night-noir top-down & cockpit render loop
  useCanvasStage(canvasRef, {
    width: CURB_W,
    height: CURB_H,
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
      const evs = stepCurbWorld(w, inp, fixedDt, rngRef.current);
      engineVoiceRef.current?.update(w.rpm01, !w.over);

      if (
        Math.abs(w.driftSlip) > 0.25 &&
        w.timeSec - lastScreechRef.current > 0.32
      ) {
        lastScreechRef.current = w.timeSec;
        sfx.tireScreech(0.14);
      }

      if (evs.length > 0) {
        handleEvents(evs);
        syncHud(w);
      } else if (w.timeSec - lastHudSyncRef.current >= 0.1) {
        lastHudSyncRef.current = w.timeSec;
        syncHud(w);
      }
    },
    onFrame: (ctx, dt) => {
      const w = worldRef.current;
      // Decay banner callouts
      const calls = calloutsRef.current;
      for (let i = calls.length - 1; i >= 0; i--) {
        calls[i].life += dt;
        if (calls[i].life >= calls[i].maxLife) calls.splice(i, 1);
      }
      renderCurbCanvas(ctx, w, readInput(), calls);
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
      {/* 5-Mission Selector Bar */}
      <div className="flex w-[min(100%,var(--inkwell-arcade-tall-max))] flex-wrap items-center justify-center gap-1 border border-[#242424] bg-[#0a0a0a] p-1 font-mono text-[10px]">
        {CURB_MISSIONS.map((m) => (
          <button
            key={m.id}
            type="button"
            onClick={() => startRun(m.id, 1)}
            className={`rounded px-2 py-1 tracking-wider transition-colors ${
              mission === m.id
                ? "bg-amber-400/20 text-amber-200 ring-1 ring-amber-400/40"
                : "text-slate-400 hover:text-slate-200"
            }`}
          >
            {m.label}
          </button>
        ))}
      </div>

      {/* Compact Top Telemetry Bar */}
      <div className="flex w-[min(100%,var(--inkwell-arcade-tall-max))] flex-wrap items-center justify-between gap-2 border border-[#242424] bg-[#0a0a0a]/95 px-3 py-1.5 font-mono text-[11px]">
        <div className="flex items-center gap-3">
          {config.opponent === "friend" && (
            <span className="rounded bg-amber-400/15 px-1.5 py-0.5 text-[10px] font-bold text-amber-200">
              P{hud.player}
            </span>
          )}
          <span className="text-slate-400">
            SCORE <strong className="text-amber-300">{hud.score}</strong>
          </span>
          {mission === "fuel" ? (
            <span className="text-slate-400">
              FUEL{" "}
              <strong className={hud.fuel <= 25 ? "text-rose-400" : "text-emerald-300"}>
                {hud.fuel}%
              </strong>
            </span>
          ) : mission === "speed" ? (
            <span className="text-slate-400">
              QUOTA <strong className="text-sky-300">{hud.quota}%</strong> ({hud.timeLeft}s)
            </span>
          ) : mission === "park" ? (
            <span className="text-slate-400">
              BAY <strong className="text-amber-300">{hud.parkStage}/3</strong> ({hud.timeLeft}s)
            </span>
          ) : (
            <span className="text-slate-400">
              GRAZE <strong className="text-emerald-300">{hud.nearMisses}</strong>
            </span>
          )}
        </div>
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1" title="Hull Integrity">
            {[0, 1, 2].map((i) => (
              <span
                key={i}
                className={`inline-block h-2 w-2 rounded-full ${
                  i < hud.integrity ? "bg-emerald-400" : "bg-slate-700"
                }`}
              />
            ))}
          </div>
          {mission === "park" && (
            <button
              type="button"
              onClick={handleToggleGear}
              className={`rounded border px-2 py-0.5 text-[10px] font-bold ${
                gear === "R"
                  ? "border-rose-400/60 bg-rose-500/20 text-rose-200"
                  : "border-emerald-400/50 bg-emerald-500/15 text-emerald-200"
              }`}
            >
              GEAR {gear}
            </button>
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

      {/* Interactive Road + Cockpit Canvas */}
      <div className="relative w-[min(100%,var(--inkwell-arcade-tall-max),calc(var(--inkwell-arcade-tall-dvh)*480/680))]">
        <canvas
          ref={canvasRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          className="block w-full touch-none rounded-xl border border-white/15 bg-[#060910] shadow-2xl"
          style={{ aspectRatio: `${CURB_W} / ${CURB_H}` }}
        />

        {paused && phase === "playing" && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 rounded-xl bg-[#060910]/84 backdrop-blur-[2px]">
            <div className="font-mono text-xs tracking-[0.25em] text-amber-300 uppercase">
              IGNITION PAUSED
            </div>
            <button
              type="button"
              onClick={togglePause}
              className="rounded-md border border-amber-400/50 bg-amber-400/15 px-4 py-1.5 font-mono text-xs font-semibold text-amber-200 hover:bg-amber-400/25"
            >
              RESUME DRIVE
            </button>
          </div>
        )}

        {phase === "p1done" && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 rounded-xl bg-[#060910]/88 p-6 text-center backdrop-blur-[2px]">
            <div className="font-mono text-xs tracking-[0.22em] text-amber-300 uppercase">
              PLAYER 1 FINISHED
            </div>
            <div className="font-mono text-2xl font-bold text-white">{hud.p1Score} PTS</div>
            <div className="font-mono text-xs text-slate-300">{hud.reason}</div>
            <button
              type="button"
              onClick={() => startRun(mission, 2)}
              className="mt-1 rounded-md border border-sky-400/50 bg-sky-400/15 px-4 py-2 font-mono text-xs font-semibold tracking-wider text-sky-200 hover:bg-sky-400/25"
            >
              START PLAYER 2 RUN
            </button>
          </div>
        )}

        {phase === "over" && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 rounded-xl bg-[#060910]/88 p-6 text-center backdrop-blur-[2px]">
            <div
              className={`font-mono text-xs tracking-[0.22em] uppercase ${
                hud.cleared ? "text-emerald-300" : "text-rose-300"
              }`}
            >
              {hud.reason || "DRIVE COMPLETE"}
            </div>
            {config.opponent === "friend" ? (
              <div className="font-mono text-lg font-bold text-white">
                P1 {hud.p1Score} — P2 {hud.score}
              </div>
            ) : (
              <div className="font-mono text-2xl font-bold text-white">{hud.score} PTS</div>
            )}
            <div className="font-mono text-xs text-slate-400">
              {mission === "park"
                ? `Bay ${hud.parkStage}/3 · Integrity ${hud.integrity}/3`
                : `${hud.distM}m driven · ${hud.nearMisses} near-misses`}
            </div>
            <button
              type="button"
              onClick={() => startRun(mission, 1)}
              className="mt-1 rounded-md border border-amber-400/50 bg-amber-400/15 px-4 py-1.5 font-mono text-xs font-semibold tracking-wider text-amber-200 hover:bg-amber-400/25"
            >
              DRIVE AGAIN
            </button>
          </div>
        )}
      </div>

      {/* Control Hint */}
      <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 font-mono text-[10px] text-slate-400">
        {mission === "park" ? (
          <>
            <span>A/D OR TAP SIDES TO STEER</span>
            <span>W/GAS · S/BRAKE · G: TOGGLE D/R GEAR</span>
          </>
        ) : (
          <>
            <span>A/D OR TAP LEFT/RIGHT TO STEER</span>
            <span>W/GAS · S/BRAKE · SPACE: DRIFT</span>
          </>
        )}
      </div>
    </div>
  );
}

function renderCurbCanvas(
  ctx: CanvasRenderingContext2D,
  w: CurbWorld,
  input: CurbInput,
  callouts: readonly BannerCallout[],
) {
  ctx.fillStyle = "#060910";
  ctx.fillRect(0, 0, CURB_W, CURB_H);

  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, CURB_W, ROAD_VIEW_H);
  ctx.clip();

  if (w.mission === "park") {
    renderParkPlaza(ctx, w, input);
  } else {
    renderHighwayScene(ctx, w, input);
  }

  // Top floating callouts
  ctx.font = "700 13px ui-monospace, SFMono-Regular, Menlo, monospace";
  ctx.textAlign = "center";
  for (let i = 0; i < callouts.length; i++) {
    const c = callouts[i];
    const alpha = Math.max(0, 1 - c.life / c.maxLife);
    const cy = 62 + i * 22 - c.life * 20;
    ctx.globalAlpha = alpha;
    ctx.fillStyle = "#04060a";
    ctx.fillText(c.text, CURB_W / 2 + 1, cy + 1);
    ctx.fillStyle = c.color;
    ctx.fillText(c.text, CURB_W / 2, cy);
  }
  ctx.globalAlpha = 1;
  ctx.restore();

  // Bottom 140px Cockpit Dashboard
  renderCockpitDash(ctx, w, input);
}

function renderHighwayScene(
  ctx: CanvasRenderingContext2D,
  w: CurbWorld,
  input: CurbInput,
) {
  // Night city verge background
  ctx.fillStyle = "#0a0f18";
  ctx.fillRect(0, 0, CURB_W, ROAD_VIEW_H);

  const distPx = w.distanceM * 14;
  const sliceH = 18;

  // Render asphalt strips (supports curved Drift Alley cleanly!)
  for (let y = -sliceH; y < ROAD_VIEW_H + sliceH; y += sliceH) {
    const worldDistAtY = distPx + (PLAYER_ROAD_Y - y);
    const cx = getRoadCenterX(w.mission, worldDistAtY);
    const leftEdge = cx - ROAD_WIDTH / 2;

    // Sidewalks / luminous street verges
    ctx.fillStyle = "#0d1422";
    ctx.fillRect(leftEdge - 14, y, ROAD_WIDTH + 28, sliceH + 1);

    // Main asphalt roadbed
    ctx.fillStyle = "#161d29";
    ctx.fillRect(leftEdge, y, ROAD_WIDTH, sliceH + 1);

    // Alternating red/amber or gold/slate curb rumble blocks
    const curbIdx = Math.floor(worldDistAtY / 36);
    const curbColor =
      w.mission === "drift"
        ? curbIdx % 2 === 0
          ? "#f59e0b"
          : "#334155"
        : curbIdx % 2 === 0
          ? "#475569"
          : "#1e293b";
    ctx.fillStyle = curbColor;
    ctx.fillRect(leftEdge - 7, y, 7, sliceH + 1);
    ctx.fillRect(leftEdge + ROAD_WIDTH, y, 7, sliceH + 1);

    // Subtle streetlight pools every 260px
    if (Math.floor(worldDistAtY / 260) !== Math.floor((worldDistAtY - sliceH) / 260)) {
      ctx.fillStyle = "rgba(245, 215, 150, 0.06)";
      ctx.fillRect(leftEdge, y - 20, ROAD_WIDTH, 52);
      ctx.fillStyle = "#f5d796";
      ctx.fillRect(leftEdge - 12, y, 4, 4);
      ctx.fillRect(leftEdge + ROAD_WIDTH + 8, y, 4, 4);
    }

    // Dashed lane dividers
    if (Math.floor(worldDistAtY / 42) % 2 === 0) {
      ctx.fillStyle = "rgba(226, 232, 240, 0.34)";
      for (let l = 1; l < LANE_COUNT; l++) {
        const lx = leftEdge + l * LANE_W;
        ctx.fillRect(lx - 1.5, y, 3, sliceH + 1);
      }
    }
  }

  // Skid marks ribbon
  ctx.lineWidth = 4;
  ctx.lineCap = "round";
  for (const sk of w.skids) {
    ctx.strokeStyle = `rgba(5, 7, 12, ${Math.max(0, sk.alpha)})`;
    ctx.beginPath();
    ctx.moveTo(sk.x1, sk.y1);
    ctx.lineTo(sk.x2, sk.y2);
    ctx.stroke();
  }

  // Green Fuel Canisters (Fuel Eco mission)
  for (const fp of w.fuelPickups) {
    if (fp.collected) continue;
    const roadCx = getRoadCenterX(w.mission, distPx + (PLAYER_ROAD_Y - fp.y));
    const fx = roadCx + fp.latX;
    ctx.save();
    ctx.translate(fx, fp.y);
    ctx.fillStyle = "#064e3b";
    ctx.strokeStyle = "#34d399";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(-15, -18, 30, 36, 6);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = "#a7f3d0";
    ctx.font = "700 10px ui-monospace, monospace";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("FUEL", 0, 1);
    ctx.restore();
  }

  // AI Traffic cars
  for (const car of w.traffic) {
    const roadCx = getRoadCenterX(w.mission, distPx + (PLAYER_ROAD_Y - car.y));
    drawTrafficCar(ctx, car, roadCx + car.latX, w.timeSec);
  }

  // Player GT Coupe
  const playerCx = getRoadCenterX(w.mission, distPx) + w.playerLatX;
  const blinkInvuln = w.timeSec < w.invulnUntil && Math.floor(w.timeSec * 16) % 2 === 0;
  if (!blinkInvuln) {
    drawPlayerCar(ctx, playerCx, PLAYER_ROAD_Y, -Math.PI / 2 + w.playerHeading, input.brake, false, w.steerAngle);
  }
}

function drawTrafficCar(
  ctx: CanvasRenderingContext2D,
  car: TrafficCar,
  cx: number,
  clock: number,
) {
  ctx.save();
  ctx.translate(cx, car.y);

  // Subtle shadow
  ctx.fillStyle = "rgba(0,0,0,0.45)";
  ctx.beginPath();
  ctx.roundRect(-car.w / 2 + 3, -car.h / 2 + 4, car.w, car.h, 8);
  ctx.fill();

  // Chassis
  ctx.fillStyle = car.color;
  ctx.strokeStyle = "#94a3b8";
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.roundRect(-car.w / 2, -car.h / 2, car.w, car.h, car.kind === "truck" ? 5 : 9);
  ctx.fill();
  ctx.stroke();

  if (car.kind === "truck") {
    // Cargo trailer seams + cab windshield
    ctx.fillStyle = "#1e293b";
    ctx.fillRect(-car.w / 2 + 4, -car.h / 2 + 6, car.w - 8, 16);
    ctx.strokeStyle = "#475569";
    ctx.strokeRect(-car.w / 2 + 4, -car.h / 2 + 26, car.w - 8, car.h - 32);
  } else {
    // Front & rear windshields
    ctx.fillStyle = "#090f1d";
    ctx.beginPath();
    ctx.roundRect(-car.w / 2 + 5, -car.h / 2 + 12, car.w - 10, 14, 3);
    ctx.roundRect(-car.w / 2 + 6, car.h / 2 - 20, car.w - 12, 10, 2);
    ctx.fill();
  }

  // Headlights (top) & red tail lamps (bottom)
  ctx.fillStyle = "#fef08a";
  ctx.fillRect(-car.w / 2 + 4, -car.h / 2 - 1, 7, 3);
  ctx.fillRect(car.w / 2 - 11, -car.h / 2 - 1, 7, 3);

  ctx.fillStyle = "#ef4444";
  ctx.fillRect(-car.w / 2 + 4, car.h / 2 - 2, 8, 3);
  ctx.fillRect(car.w / 2 - 12, car.h / 2 - 2, 8, 3);

  // 1.1s Blinking Amber Turn-Signal Telegraph!
  if (car.signalTimer > 0 && car.signalDir !== 0) {
    const blink = Math.floor(clock * 10) % 2 === 0;
    if (blink) {
      const sx = car.signalDir < 0 ? -car.w / 2 - 4 : car.w / 2 - 2;
      ctx.fillStyle = "#fbbf24";
      ctx.fillRect(sx, -car.h / 2 + 3, 6, 9);
      ctx.fillRect(sx, car.h / 2 - 12, 6, 9);
      // Clear directional chevron arrow beside car
      const ax = car.signalDir < 0 ? -car.w / 2 - 14 : car.w / 2 + 14;
      ctx.strokeStyle = "#fbbf24";
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(ax - car.signalDir * 4, -5);
      ctx.lineTo(ax + car.signalDir * 4, 0);
      ctx.lineTo(ax - car.signalDir * 4, 5);
      ctx.stroke();
    }
  }

  ctx.restore();
}

function drawPlayerCar(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  angleRad: number,
  braking: boolean,
  reversing: boolean,
  steerAngle: number,
) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angleRad + Math.PI / 2);

  // Soft twin forward headlight cones (zero shadowBlur!)
  ctx.fillStyle = "rgba(254, 240, 138, 0.11)";
  ctx.beginPath();
  ctx.moveTo(-12, -32);
  ctx.lineTo(-42, -165);
  ctx.lineTo(-2, -165);
  ctx.closePath();
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(12, -32);
  ctx.lineTo(2, -165);
  ctx.lineTo(42, -165);
  ctx.closePath();
  ctx.fill();

  // Visible front steered wheels (especially intuitive in Bay Park mode!)
  for (const wx of [-18, 18]) {
    ctx.save();
    ctx.translate(wx, -17);
    ctx.rotate(steerAngle * 0.45);
    ctx.fillStyle = "#0f172a";
    ctx.fillRect(-3, -7, 6, 14);
    ctx.restore();
  }

  // Chassis shadow
  ctx.fillStyle = "rgba(0, 0, 0, 0.55)";
  ctx.beginPath();
  ctx.roundRect(-16, -31, 36, 66, 9);
  ctx.fill();

  // Inkwell Obsidian & Gold GT Body
  ctx.fillStyle = "#182132";
  ctx.strokeStyle = "#f5d796";
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.roundRect(-18, -33, 36, 66, 10);
  ctx.fill();
  ctx.stroke();

  // Twin racing stripes
  ctx.fillStyle = "rgba(245, 215, 150, 0.35)";
  ctx.fillRect(-4, -31, 3, 62);
  ctx.fillRect(1, -31, 3, 62);

  // Cockpit glass
  ctx.fillStyle = "#090f1d";
  ctx.beginPath();
  ctx.roundRect(-13, -15, 26, 15, 4);
  ctx.roundRect(-11, 10, 22, 10, 3);
  ctx.fill();

  // Headlamps
  ctx.fillStyle = "#fef9c3";
  ctx.fillRect(-14, -34, 8, 4);
  ctx.fillRect(6, -34, 8, 4);

  // Brake / Reverse lamps
  if (reversing) {
    ctx.fillStyle = "#f8fafc";
    ctx.fillRect(-14, 31, 9, 4);
    ctx.fillRect(5, 31, 9, 4);
  } else {
    ctx.fillStyle = braking ? "#ff3b5c" : "#991b1b";
    ctx.fillRect(-14, 31, 10, braking ? 5 : 3);
    ctx.fillRect(4, 31, 10, braking ? 5 : 3);
  }

  ctx.restore();
}

function renderParkPlaza(
  ctx: CanvasRenderingContext2D,
  w: CurbWorld,
  input: CurbInput,
) {
  // Architectural parking lot asphalt
  ctx.fillStyle = "#111826";
  ctx.fillRect(0, 0, CURB_W, ROAD_VIEW_H);

  // Crisp concrete grid lines
  ctx.strokeStyle = "rgba(148, 163, 184, 0.07)";
  ctx.lineWidth = 1;
  for (let gx = 40; gx < CURB_W; gx += 40) {
    ctx.beginPath();
    ctx.moveTo(gx, 0);
    ctx.lineTo(gx, ROAD_VIEW_H);
    ctx.stroke();
  }
  for (let gy = 40; gy < ROAD_VIEW_H; gy += 40) {
    ctx.beginPath();
    ctx.moveTo(0, gy);
    ctx.lineTo(CURB_W, gy);
    ctx.stroke();
  }

  // Perimeter safety curbs
  ctx.strokeStyle = "#f59e0b";
  ctx.lineWidth = 4;
  ctx.strokeRect(10, 10, CURB_W - 20, ROAD_VIEW_H - 20);

  const st = w.parkStage;

  // Target Glowing Parking Bay
  const holdFrac = Math.min(1, w.parkHoldSec / 0.5);
  ctx.save();
  ctx.translate(st.bayX, st.bayY);
  const bayPulse = 0.55 + 0.35 * Math.sin(w.timeSec * 5);
  ctx.fillStyle =
    holdFrac > 0.05
      ? `rgba(16, 185, 129, ${0.22 + holdFrac * 0.35})`
      : `rgba(245, 215, 150, ${0.12 + bayPulse * 0.1})`;
  ctx.fillRect(-st.bayW / 2, -st.bayH / 2, st.bayW, st.bayH);
  ctx.strokeStyle = holdFrac > 0.05 ? "#34d399" : "#f5d796";
  ctx.lineWidth = 2.6;
  ctx.setLineDash([8, 5]);
  ctx.strokeRect(-st.bayW / 2, -st.bayH / 2, st.bayW, st.bayH);
  ctx.setLineDash([]);

  ctx.fillStyle = holdFrac > 0.05 ? "#a7f3d0" : "#f5d796";
  ctx.font = "700 22px ui-monospace, monospace";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("P", 0, 0);

  // Hold progress arc when aligned inside the bay
  if (holdFrac > 0.02) {
    ctx.strokeStyle = "#34d399";
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(0, 0, 26, -Math.PI / 2, -Math.PI / 2 + holdFrac * Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();

  // Parked obstacles & concrete islands
  for (const obs of st.obstacles) {
    ctx.save();
    ctx.translate(obs.x, obs.y);
    ctx.fillStyle = obs.color;
    ctx.strokeStyle = obs.kind === "curb" ? "#f59e0b" : "#94a3b8";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(-obs.w / 2, -obs.h / 2, obs.w, obs.h, obs.kind === "curb" ? 4 : 8);
    ctx.fill();
    ctx.stroke();
    if (obs.kind === "car") {
      ctx.fillStyle = "#090f1d";
      ctx.fillRect(-obs.w / 2 + 5, -obs.h / 2 + 10, obs.w - 10, 12);
    }
    ctx.restore();
  }

  // Player Ackermann Car
  const blinkInvuln = w.timeSec < w.invulnUntil && Math.floor(w.timeSec * 16) % 2 === 0;
  if (!blinkInvuln) {
    drawPlayerCar(
      ctx,
      w.parkX,
      w.parkY,
      w.parkAngle,
      input.brake,
      w.gear === "R",
      w.steerAngle,
    );
  }

  // Stage helper caption top-left
  ctx.fillStyle = "rgba(7, 10, 16, 0.78)";
  ctx.fillRect(18, 18, 224, 26);
  ctx.fillStyle = "#e2e8f0";
  ctx.font = "600 11px ui-monospace, monospace";
  ctx.textAlign = "left";
  ctx.fillText(`BAY ${st.index + 1}/3 · STOP INSIDE [P]`, 26, 35);
}

function renderCockpitDash(
  ctx: CanvasRenderingContext2D,
  w: CurbWorld,
  input: CurbInput,
) {
  const y0 = ROAD_VIEW_H;
  ctx.fillStyle = "#090d16";
  ctx.fillRect(0, y0, CURB_W, DASH_H);

  // Brass top trim rail
  ctx.fillStyle = "rgba(245, 215, 150, 0.35)";
  ctx.fillRect(0, y0, CURB_W, 2);

  // 1. Left: Rotating Steering Wheel Indicator
  const wheelCx = 84;
  const wheelCy = y0 + 72;
  const wheelR = 44;
  ctx.save();
  ctx.translate(wheelCx, wheelCy);
  ctx.rotate(w.steerAngle * 1.9);
  ctx.strokeStyle = "#334155";
  ctx.lineWidth = 9;
  ctx.beginPath();
  ctx.arc(0, 0, wheelR, 0, Math.PI * 2);
  ctx.stroke();
  ctx.strokeStyle = "#f5d796";
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.arc(0, 0, wheelR, -Math.PI / 2 - 0.35, -Math.PI / 2 + 0.35);
  ctx.stroke();
  // Spokes
  ctx.strokeStyle = "#475569";
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.moveTo(-wheelR + 5, 0);
  ctx.lineTo(wheelR - 5, 0);
  ctx.moveTo(0, 0);
  ctx.lineTo(0, wheelR - 5);
  ctx.stroke();
  ctx.fillStyle = "#0f172a";
  ctx.beginPath();
  ctx.arc(0, 0, 12, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "#f5d796";
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.restore();

  // 2. Center: Digital Speedometer + RPM / Fuel / Quota Bar
  const kmh = Math.round(w.mission === "park" ? w.speed * 0.35 : w.speed / 3.1);
  ctx.fillStyle = "#f8fafc";
  ctx.font = "700 30px ui-monospace, SFMono-Regular, Menlo, monospace";
  ctx.textAlign = "center";
  ctx.fillText(String(kmh).padStart(3, "0"), 215, y0 + 62);
  ctx.fillStyle = "#94a3b8";
  ctx.font = "600 10px ui-monospace, monospace";
  ctx.fillText("KM / H", 215, y0 + 78);

  // RPM Bar
  const barX = 152;
  const barY = y0 + 92;
  const barW = 126;
  ctx.fillStyle = "#1e293b";
  ctx.fillRect(barX, barY, barW, 8);
  ctx.fillStyle = w.rpm01 > 0.82 ? "#f43f5e" : w.rpm01 > 0.55 ? "#f59e0b" : "#38bdf8";
  ctx.fillRect(barX, barY, barW * w.rpm01, 8);
  ctx.fillStyle = "#64748b";
  ctx.font = "600 9px ui-monospace, monospace";
  ctx.fillText(
    w.mission === "fuel"
      ? `FUEL ${Math.round(w.fuel)}%`
      : w.mission === "speed"
        ? `QUOTA ${Math.round(w.speedQuota)}%`
        : w.mission === "drift"
          ? `DRIFT ${w.driftPoints}`
          : "RPM TELEMETRY",
    215,
    y0 + 116,
  );

  // 3. Park Mode D/R Gear Shifter Button (touchable on canvas!)
  if (w.mission === "park") {
    ctx.fillStyle = w.gear === "R" ? "rgba(244, 63, 94, 0.25)" : "rgba(16, 185, 129, 0.2)";
    ctx.strokeStyle = w.gear === "R" ? "#fb7185" : "#34d399";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(284, y0 + 26, 48, 88, 8);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = w.gear === "D" ? "#34d399" : "#475569";
    ctx.font = "700 16px ui-monospace, monospace";
    ctx.fillText("D", 308, y0 + 54);
    ctx.fillStyle = w.gear === "R" ? "#fb7185" : "#475569";
    ctx.fillText("R", 308, y0 + 96);
  }

  // 4. Right: Interactive BRAKE & GAS Pedals
  // Brake Pedal
  ctx.fillStyle = input.brake ? "rgba(244, 63, 94, 0.32)" : "#151c2a";
  ctx.strokeStyle = input.brake ? "#fb7185" : "#334155";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(346, y0 + 38, 56, 76, 8);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = input.brake ? "#fecdd3" : "#94a3b8";
  ctx.font = "700 10px ui-monospace, monospace";
  ctx.fillText("BRAKE", 374, y0 + 80);

  // Gas Pedal
  ctx.fillStyle = input.throttle ? "rgba(16, 185, 129, 0.3)" : "#151c2a";
  ctx.strokeStyle = input.throttle ? "#34d399" : "#334155";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(410, y0 + 24, 56, 90, 8);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = input.throttle ? "#a7f3d0" : "#94a3b8";
  ctx.font = "700 10px ui-monospace, monospace";
  ctx.fillText("GAS", 438, y0 + 74);
}
