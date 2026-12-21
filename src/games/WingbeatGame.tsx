"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { GameComponentProps } from "@/lib/ai/types";
import { emitAsciiFx, emitHudState } from "@/lib/ascii/fx";
import { useCanvasStage } from "@/lib/ascii/useCanvasStage";
import { getMatchRng } from "@/lib/games/rng";
import {
  BIRD_R,
  BIRD_X,
  createWingWorld,
  flapWing,
  getWingMedal,
  GROUND_Y,
  PILLAR_W,
  stepWingWorld,
  WING_H,
  WING_W,
  type WingEvent,
  type WingWorld,
} from "@/lib/games/wingbeatEngine";
import { triggerHaptic, useWakeLock } from "@/lib/platform/device";
import { sfx } from "@/lib/sound/sfx";

export function WingbeatGame({
  config,
  onStatusChange,
  onMatchEnd,
  onScoreChange,
}: GameComponentProps) {
  const [phase, setPhase] = useState<"ready" | "playing" | "p1done" | "over">("ready");
  const [paused, setPaused] = useState(false);
  const [hud, setHud] = useState({
    score: 0,
    gates: 0,
    rings: 0,
    medal: "NONE",
    p1Score: 0,
    player: 1 as 1 | 2,
    reason: "",
  });

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [initState] = useState(() => ({
    rng: getMatchRng("wingbeat-p1"),
    world: createWingWorld(config.difficulty),
  }));
  const rngRef = useRef<() => number>(initState.rng);
  const worldRef = useRef<WingWorld>(initState.world);
  const phaseRef = useRef<"ready" | "playing" | "p1done" | "over">("ready");
  const pausedRef = useRef(false);
  const playerRef = useRef<1 | 2>(1);
  const p1ScoreRef = useRef(0);

  useWakeLock(phase === "playing" && !paused);

  const syncHud = useCallback(
    (w: WingWorld) => {
      setHud({
        score: w.score,
        gates: w.gatesCleared,
        rings: w.ringsCollected,
        medal: getWingMedal(w.score),
        p1Score: p1ScoreRef.current,
        player: playerRef.current,
        reason: w.overReason,
      });
      onScoreChange?.(w.score);
    },
    [onScoreChange],
  );

  const handleEvents = useCallback(
    (events: WingEvent[]) => {
      const w = worldRef.current;
      for (const ev of events) {
        if (ev.type === "flap") {
          sfx.laneWhoosh(0);
          triggerHaptic(5);
        } else if (ev.type === "pass") {
          sfx.coinStreak(w.gatesCleared % 8, 0);
          triggerHaptic(6);
        } else if (ev.type === "ring") {
          sfx.powerup();
          emitAsciiFx("powerup", { label: ev.label });
          triggerHaptic([10, 14, 10]);
        } else if (ev.type === "crash") {
          sfx.explosion();
          emitAsciiFx("explosion", { label: "IMPACT!", shake: true });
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
              onMatchEnd?.({ kind: w.score >= 10 ? "win" : "lose", score: w.score });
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
      rngRef.current = getMatchRng(`wingbeat-p${forPlayer}`);
      worldRef.current = createWingWorld(config.difficulty);
      phaseRef.current = "ready";
      pausedRef.current = false;
      setPhase("ready");
      setPaused(false);
      syncHud(worldRef.current);
    },
    [config.difficulty, syncHud],
  );

  const doFlap = useCallback(() => {
    if (pausedRef.current) return;
    if (phaseRef.current === "p1done") {
      startRun(2);
      return;
    }
    if (phaseRef.current === "over") return;
    const evs = flapWing(worldRef.current, rngRef.current);
    if (phaseRef.current === "ready") {
      phaseRef.current = "playing";
      setPhase("playing");
    }
    if (evs.length > 0) handleEvents(evs);
  }, [handleEvents, startRun]);

  // Pause automatically on blur / tab hide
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

  // Keyboard bindings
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

      if (key === " " || key === "arrowup" || key === "w") {
        e.preventDefault();
        if (phaseRef.current === "over") startRun(1);
        else doFlap();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [doFlap, startRun]);

  // Status + HUD sync
  useEffect(() => {
    if (paused && phase === "playing") {
      onStatusChange("PAUSED · PRESS P TO RESUME");
    } else if (phase === "ready") {
      const pfx = config.opponent === "friend" ? `P${hud.player} · ` : "";
      onStatusChange(`${pfx}TAP OR PRESS SPACE TO LAUNCH`);
    } else if (phase === "p1done") {
      onStatusChange(`P1 SCORED ${hud.p1Score} · PASS TO PLAYER 2`);
    } else if (phase === "over") {
      onStatusChange(`${hud.reason || "FLIGHT ENDED"} · SCORE ${hud.score}`);
    } else {
      const pfx = config.opponent === "friend" ? `P${hud.player} · ` : "";
      onStatusChange(`${pfx}GATES ${hud.gates} · SCORE ${hud.score}`);
    }
    emitHudState({
      intensity: Math.min(1, hud.gates / 25),
      combo: hud.rings,
      buff: null,
      urgent: false,
    });
  }, [config.opponent, hud, onStatusChange, paused, phase]);

  useCanvasStage(canvasRef, {
    width: WING_W,
    height: WING_H,
    paused: paused || phase === "p1done",
    fixedStep: 1 / 60,
    onFixedStep: (fixedDt) => {
      if (pausedRef.current || phaseRef.current === "p1done") return;
      const w = worldRef.current;
      const evs = stepWingWorld(w, fixedDt, rngRef.current);
      if (evs.length > 0) {
        handleEvents(evs);
        syncHud(w);
      }
    },
    onFrame: (ctx) => {
      renderWingScene(ctx, worldRef.current);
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
            GATES <strong className="text-sky-300">{hud.gates}</strong>
          </span>
        </div>
        <div className="flex items-center gap-2">
          {hud.medal !== "NONE" && (
            <span className="rounded bg-amber-400/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-200">
              {hud.medal}
            </span>
          )}
          <button
            type="button"
            onClick={togglePause}
            disabled={phase !== "playing"}
            className="rounded border border-white/15 px-2 py-0.5 text-[10px] text-slate-300 hover:border-amber-400/50 hover:text-amber-200 disabled:opacity-40"
          >
            {paused ? "RESUME" : "PAUSE"}
          </button>
        </div>
      </div>

      {/* Interactive Pillar Glider Canvas */}
      <div className="relative w-[min(100%,var(--inkwell-arcade-tall-max),calc(var(--inkwell-arcade-tall-dvh)*460/620))]">
        <canvas
          ref={canvasRef}
          onPointerDown={(e) => {
            e.preventDefault();
            doFlap();
          }}
          className="block w-full cursor-pointer touch-none rounded-xl border border-white/15 bg-[#060910] shadow-2xl"
          style={{ aspectRatio: `${WING_W} / ${WING_H}` }}
        />

        {paused && phase === "playing" && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 rounded-xl bg-[#060910]/82 backdrop-blur-[2px]">
            <div className="font-mono text-xs tracking-[0.25em] text-amber-300 uppercase">
              FLIGHT PAUSED
            </div>
            <button
              type="button"
              onClick={togglePause}
              className="rounded-md border border-amber-400/50 bg-amber-400/15 px-4 py-1.5 font-mono text-xs font-semibold text-amber-200 hover:bg-amber-400/25"
            >
              RESUME GLIDE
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
              START PLAYER 2 FLIGHT
            </button>
          </div>
        )}

        {phase === "over" && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 rounded-xl bg-[#060910]/86 p-6 text-center backdrop-blur-[2px]">
            <div className="font-mono text-xs tracking-[0.22em] text-rose-300 uppercase">
              {hud.reason || "FLIGHT ENDED"}
            </div>
            {config.opponent === "friend" ? (
              <div className="font-mono text-lg font-bold text-white">
                P1 {hud.p1Score} — P2 {hud.score}
              </div>
            ) : (
              <div className="font-mono text-2xl font-bold text-white">{hud.score} PTS</div>
            )}
            <div className="font-mono text-xs text-slate-400">
              {hud.gates} gates · {hud.rings} slipstream rings · Medal: {hud.medal}
            </div>
            <button
              type="button"
              onClick={() => startRun(1)}
              className="mt-1 rounded-md border border-amber-400/50 bg-amber-400/15 px-4 py-1.5 font-mono text-xs font-semibold tracking-wider text-amber-200 hover:bg-amber-400/25"
            >
              FLY AGAIN
            </button>
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 font-mono text-[10px] text-slate-400">
        <span>TAP / CLICK / SPACE TO BEAT WINGS</span>
        <span>THREAD GOLDEN RINGS FOR +3 BONUS</span>
      </div>
    </div>
  );
}

function renderWingScene(ctx: CanvasRenderingContext2D, w: WingWorld) {
  ctx.save();
  if (w.shakeTimer > 0) {
    ctx.translate(
      Math.sin(w.timeSec * 85) * w.shakeTimer * 18,
      Math.cos(w.timeSec * 72) * w.shakeTimer * 14,
    );
  }

  // 4 Dynamic Altitude Biomes shifting every 10 gates (Twilight -> Monsoon -> Aurora -> Solar Eclipse)
  const biomeIdx = Math.floor(w.gatesCleared / 10) % 4;
  const biomes = [
    { top: "#05070e", mid: "#0b1222", bot: "#1a2438", mono: "#0a101d", win: "rgba(245, 215, 150, 0.14)", cloud: "rgba(148, 163, 184, 0.06)", rain: false },
    { top: "#050c14", mid: "#0d1f2d", bot: "#183344", mono: "#081520", win: "rgba(56, 189, 248, 0.16)", cloud: "rgba(125, 211, 252, 0.08)", rain: true },
    { top: "#040d0c", mid: "#0b2421", bot: "#153d34", mono: "#071a18", win: "rgba(52, 211, 153, 0.18)", cloud: "rgba(52, 211, 153, 0.09)", rain: false },
    { top: "#12070a", mid: "#281116", bot: "#4a1e1c", mono: "#180a0d", win: "rgba(251, 191, 36, 0.18)", cloud: "rgba(251, 146, 60, 0.09)", rain: false },
  ] as const;
  const b = biomes[biomeIdx];

  // Deep atmospheric sky gradient
  const sky = ctx.createLinearGradient(0, 0, 0, GROUND_Y);
  sky.addColorStop(0, b.top);
  sky.addColorStop(0.58, b.mid);
  sky.addColorStop(1, b.bot);
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, WING_W, WING_H);

  // Soft volumetric parallax cloud strata
  ctx.fillStyle = b.cloud;
  for (let i = 0; i < 6; i++) {
    const cx = (((i * 118 - w.scrollX * 0.14) % (WING_W + 140)) + (WING_W + 140)) % (WING_W + 140) - 70;
    const cy = 78 + (i % 3) * 56;
    ctx.beginPath();
    ctx.ellipse(cx, cy, 62 + (i % 2) * 24, 15, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  // Subtle receding night monoliths parallax layer
  const bgShift = (w.scrollX * 0.22) % 160;
  ctx.fillStyle = b.mono;
  for (let x = -bgShift; x < WING_W + 160; x += 80) {
    const h = 110 + (((Math.floor((x + w.scrollX * 0.22) / 80) * 37) & 63) + 20);
    ctx.fillRect(x, GROUND_Y - h, 46, h);
    ctx.fillStyle = b.win;
    ctx.fillRect(x + 8, GROUND_Y - h + 14, 4, 24);
    ctx.fillStyle = b.mono;
  }

  // Diagonal rain streaks during Monsoon Storm biome!
  if (b.rain) {
    ctx.strokeStyle = "rgba(186, 230, 253, 0.18)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let i = 0; i < 24; i++) {
      const rx = ((i * 57 - w.timeSec * 220) % WING_W + WING_W) % WING_W;
      const ry = ((i * 83 + w.timeSec * 460) % GROUND_Y + GROUND_Y) % GROUND_Y;
      ctx.moveTo(rx, ry);
      ctx.lineTo(rx - 8, ry + 18);
    }
    ctx.stroke();
  }

  // Distant drifting ink stars
  ctx.fillStyle = "rgba(245, 215, 150, 0.28)";
  for (let i = 0; i < 18; i++) {
    const sx = ((i * 89 - w.scrollX * 0.08) % WING_W + WING_W) % WING_W;
    const sy = 36 + ((i * 53) % 240);
    ctx.fillRect(sx, sy, 2, 2);
  }

  // Chamfered Obsidian Monolith Calipers (zero Mario green pipes!)
  for (const g of w.gates) {
    const topH = Math.max(0, g.gapY - g.gapH * 0.5);
    const botY = g.gapY + g.gapH * 0.5;
    const botH = Math.max(0, GROUND_Y - botY);
    const moving = g.oscAmp > 0;
    const trim = moving ? "#38bdf8" : "#d4a84f";

    // Upper pillar shaft + chamfered brass caliper lip
    if (topH > 0) {
      ctx.fillStyle = "#111827";
      ctx.fillRect(g.x + 3, 0, PILLAR_W - 6, topH);
      ctx.strokeStyle = "#334155";
      ctx.lineWidth = 1.5;
      ctx.strokeRect(g.x + 3, -2, PILLAR_W - 6, topH + 2);

      // Subtle architectural flutes
      ctx.fillStyle = "rgba(255,255,255,0.04)";
      ctx.fillRect(g.x + 12, 0, 6, Math.max(0, topH - 18));

      // Chamfered caliper jaw head
      ctx.fillStyle = "#1a2438";
      ctx.strokeStyle = trim;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(g.x - 4, topH - 20);
      ctx.lineTo(g.x + PILLAR_W + 4, topH - 20);
      ctx.lineTo(g.x + PILLAR_W + 4, topH - 6);
      ctx.lineTo(g.x + PILLAR_W - 4, topH);
      ctx.lineTo(g.x + 4, topH);
      ctx.lineTo(g.x - 4, topH - 6);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }

    // Lower pillar shaft + caliper jaw head
    if (botH > 0) {
      ctx.fillStyle = "#111827";
      ctx.fillRect(g.x + 3, botY, PILLAR_W - 6, botH);
      ctx.strokeStyle = "#334155";
      ctx.lineWidth = 1.5;
      ctx.strokeRect(g.x + 3, botY, PILLAR_W - 6, botH + 2);

      ctx.fillStyle = "rgba(255,255,255,0.04)";
      ctx.fillRect(g.x + 12, botY + 18, 6, Math.max(0, botH - 18));

      ctx.fillStyle = "#1a2438";
      ctx.strokeStyle = trim;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(g.x + 4, botY);
      ctx.lineTo(g.x + PILLAR_W - 4, botY);
      ctx.lineTo(g.x + PILLAR_W + 4, botY + 6);
      ctx.lineTo(g.x + PILLAR_W + 4, botY + 20);
      ctx.lineTo(g.x - 4, botY + 20);
      ctx.lineTo(g.x - 4, botY + 6);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }

    // Golden Slipstream Ring inside gap
    if (g.hasRing && !g.ringTaken) {
      const rx = g.x + PILLAR_W * 0.5;
      const ry = g.gapY;
      const pulse = 1 + Math.sin(w.timeSec * 8) * 0.1;
      ctx.save();
      ctx.translate(rx, ry);
      ctx.scale(0.62 * pulse, pulse);
      ctx.strokeStyle = "#fbbf24";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(0, 0, 15, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = "#fef9c3";
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(0, 0, 10, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
  }

  // Scrolling obsidian deck floor with brass ruler ticks
  ctx.fillStyle = "#090d16";
  ctx.fillRect(0, GROUND_Y, WING_W, WING_H - GROUND_Y);
  ctx.fillStyle = "#d4a84f";
  ctx.fillRect(0, GROUND_Y, WING_W, 2.5);
  const tickOff = w.scrollX % 28;
  ctx.strokeStyle = "rgba(212, 168, 79, 0.32)";
  ctx.lineWidth = 1.5;
  for (let tx = -tickOff; tx < WING_W + 28; tx += 28) {
    ctx.beginPath();
    ctx.moveTo(tx, GROUND_Y + 3);
    ctx.lineTo(tx - 10, GROUND_Y + 18);
    ctx.stroke();
  }

  // Particles
  for (const p of w.particles) {
    ctx.globalAlpha = Math.max(0, 1 - p.life / p.maxLife);
    ctx.fillStyle = p.color;
    ctx.fillRect(p.x - p.size / 2, p.y - p.size / 2, p.size, p.size);
  }
  ctx.globalAlpha = 1;

  // Origami Paper-Ink Swift (custom geometric vector craft!)
  ctx.save();
  ctx.translate(BIRD_X, w.birdY);
  ctx.rotate(w.birdAngle);

  // Back wing
  const flapOffset = Math.sin(w.wingPhase * Math.PI) * 14 - 4;
  ctx.fillStyle = "#b45309";
  ctx.beginPath();
  ctx.moveTo(-4, -2);
  ctx.lineTo(-16, -14 + flapOffset);
  ctx.lineTo(4, -4);
  ctx.closePath();
  ctx.fill();

  // Main origami fuselage
  ctx.fillStyle = "#f8fafc";
  ctx.strokeStyle = "#f5d796";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(BIRD_R + 6, 0); // sleek beak prow
  ctx.lineTo(-BIRD_R - 4, -BIRD_R * 0.72);
  ctx.lineTo(-BIRD_R * 0.45, 0);
  ctx.lineTo(-BIRD_R - 4, BIRD_R * 0.72);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Golden dorsal fold accent
  ctx.fillStyle = "#f59e0b";
  ctx.beginPath();
  ctx.moveTo(BIRD_R + 5, 0);
  ctx.lineTo(-BIRD_R * 0.45, 0);
  ctx.lineTo(-BIRD_R - 2, -BIRD_R * 0.6);
  ctx.closePath();
  ctx.fill();

  // Fore wing flapping downward on pulse
  ctx.fillStyle = "#fef3c7";
  ctx.strokeStyle = "#d97706";
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(5, 1);
  ctx.lineTo(-12, 13 - flapOffset);
  ctx.lineTo(-6, -1);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Sharp obsidian eye dot
  ctx.fillStyle = "#090d16";
  ctx.beginPath();
  ctx.arc(6, -2.5, 2.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Score watermark centered high in sky
  if (w.state === "playing") {
    ctx.fillStyle = "rgba(248, 250, 252, 0.92)";
    ctx.font = "700 34px ui-monospace, SFMono-Regular, Menlo, monospace";
    ctx.textAlign = "center";
    ctx.fillText(String(w.score), WING_W / 2, 62);
  } else if (w.state === "ready") {
    ctx.fillStyle = "#f5d796";
    ctx.font = "700 14px ui-monospace, SFMono-Regular, Menlo, monospace";
    ctx.textAlign = "center";
    ctx.fillText("TAP OR PRESS SPACE TO FLY", WING_W / 2, 128);
  }

  // Impact flash overlay
  if (w.flashAlpha > 0) {
    ctx.fillStyle = `rgba(255, 245, 235, ${w.flashAlpha})`;
    ctx.fillRect(0, 0, WING_W, WING_H);
  }

  ctx.restore();
}
