"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { GameComponentProps } from "@/lib/ai/types";
import { emitAsciiFx, emitHudState } from "@/lib/ascii/fx";
import { useCanvasStage } from "@/lib/ascii/useCanvasStage";
import {
  CLASSICAL_CHARTS,
  createPulseWorld,
  HIT_ZONE_Y,
  LANE_W,
  pressPulseLane,
  PULSE_H,
  PULSE_LANES,
  PULSE_W,
  stepPulseWorld,
  type PulseEvent,
  type PulseSongId,
  type PulseWorld,
} from "@/lib/games/ivoryPulseEngine";
import { triggerHaptic, useWakeLock } from "@/lib/platform/device";
import { sfx } from "@/lib/sound/sfx";

const KEY_LABELS = ["D", "F", "J", "K"] as const;

export function IvoryPulseGame({
  config,
  onStatusChange,
  onMatchEnd,
  onScoreChange,
}: GameComponentProps) {
  const [songId, setSongId] = useState<PulseSongId>("ode");
  const [phase, setPhase] = useState<"playing" | "p1done" | "over">("playing");
  const [paused, setPaused] = useState(false);
  const [hud, setHud] = useState({
    score: 0,
    combo: 0,
    bestCombo: 0,
    mult: 1,
    lives: 3,
    encore: 1,
    notesHit: 0,
    p1Score: 0,
    player: 1 as 1 | 2,
    reason: "",
  });

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const songRef = useRef<PulseSongId>("ode");
  const worldRef = useRef<PulseWorld>(createPulseWorld("ode", config.difficulty));
  const phaseRef = useRef<"playing" | "p1done" | "over">("playing");
  const pausedRef = useRef(false);
  const playerRef = useRef<1 | 2>(1);
  const p1ScoreRef = useRef(0);
  const lastHudSyncRef = useRef(0);

  useWakeLock(phase === "playing" && !paused);

  const syncHud = useCallback(
    (w: PulseWorld) => {
      setHud({
        score: w.score,
        combo: w.combo,
        bestCombo: w.bestCombo,
        mult: w.multiplier,
        lives: w.lives,
        encore: w.encoreLevel,
        notesHit: w.notesHit,
        p1Score: p1ScoreRef.current,
        player: playerRef.current,
        reason: w.overReason,
      });
      onScoreChange?.(w.score);
    },
    [onScoreChange],
  );

  const handleEvents = useCallback(
    (events: PulseEvent[]) => {
      const w = worldRef.current;
      for (const ev of events) {
        if (ev.type === "hit" && ev.midi !== undefined) {
          sfx.pianoNote(ev.midi, 0.9, ev.pan ?? 0);
          triggerHaptic(5);
        } else if (ev.type === "miss") {
          sfx.error();
          emitAsciiFx("damage", { label: ev.label, shake: true });
          triggerHaptic(18);
        } else if (ev.type === "encore") {
          sfx.powerup();
          emitAsciiFx("stage", { label: ev.label });
          triggerHaptic([10, 14, 10]);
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
              onMatchEnd?.({ kind: w.notesHit >= 24 ? "win" : "lose", score: w.score });
            }
          }
        }
      }
    },
    [config.opponent, onMatchEnd],
  );

  const startRun = useCallback(
    (nextSong: PulseSongId = songRef.current, forPlayer: 1 | 2 = 1) => {
      songRef.current = nextSong;
      setSongId(nextSong);
      playerRef.current = forPlayer;
      if (forPlayer === 1) p1ScoreRef.current = 0;
      worldRef.current = createPulseWorld(nextSong, config.difficulty);
      phaseRef.current = "playing";
      pausedRef.current = false;
      setPhase("playing");
      setPaused(false);
      syncHud(worldRef.current);
    },
    [config.difficulty, syncHud],
  );

  const hitLane = useCallback(
    (lane: 0 | 1 | 2 | 3) => {
      if (pausedRef.current || phaseRef.current !== "playing") return;
      const evs = pressPulseLane(worldRef.current, lane);
      if (evs.length > 0) {
        handleEvents(evs);
        syncHud(worldRef.current);
      }
    },
    [handleEvents, syncHud],
  );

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
      if (e.repeat) return;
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
        startRun(songRef.current, 1);
        return;
      }
      if ((key === "enter" || key === " ") && phaseRef.current === "p1done") {
        e.preventDefault();
        startRun(songRef.current, 2);
        return;
      }

      if (key === "d" || key === "1" || key === "a") hitLane(0);
      else if (key === "f" || key === "2" || key === "s") hitLane(1);
      else if (key === "j" || key === "3" || key === "k") hitLane(key === "k" ? 3 : 2);
      else if (key === "l" || key === "4") hitLane(3);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [hitLane, startRun]);

  useEffect(() => {
    const song = worldRef.current.song;
    if (paused && phase === "playing") onStatusChange("PAUSED · PRESS P TO RESUME");
    else if (phase === "p1done") onStatusChange(`P1 SCORED ${hud.p1Score} · PASS TO PLAYER 2`);
    else if (phase === "over") onStatusChange(`${hud.reason || "PERFORMANCE COMPLETE"} · SCORE ${hud.score}`);
    else onStatusChange(`${song.title} · ENCORE ${hud.encore}× · SCORE ${hud.score}`);

    emitHudState({
      intensity: Math.min(1, hud.combo / 28),
      combo: hud.combo,
      buff: hud.mult >= 2 ? { label: `${hud.mult}× FEVER`, remainingSec: 4, totalSec: 5 } : null,
      urgent: hud.lives === 1 && phase === "playing",
    });
  }, [hud, onStatusChange, paused, phase]);

  useCanvasStage(canvasRef, {
    width: PULSE_W,
    height: PULSE_H,
    paused: paused || phase !== "playing",
    fixedStep: 1 / 60,
    onFixedStep: (fixedDt) => {
      if (pausedRef.current || phaseRef.current !== "playing") return;
      const w = worldRef.current;
      const evs = stepPulseWorld(w, fixedDt);
      if (evs.length > 0) {
        handleEvents(evs);
        syncHud(w);
      } else if (w.timeSec - lastHudSyncRef.current >= 0.14) {
        lastHudSyncRef.current = w.timeSec;
        syncHud(w);
      }
    },
    onFrame: (ctx) => {
      renderPulseScene(ctx, worldRef.current);
    },
  });

  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (pausedRef.current || phaseRef.current !== "playing") return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    if (!rect.width) return;
    const lx = ((e.clientX - rect.left) / rect.width) * PULSE_W;
    const lane = Math.max(0, Math.min(3, Math.floor(lx / LANE_W))) as 0 | 1 | 2 | 3;
    hitLane(lane);
  };

  const togglePause = () => {
    if (phase !== "playing") return;
    const next = !paused;
    pausedRef.current = next;
    setPaused(next);
  };

  return (
    <div className="flex w-full flex-col items-center gap-2 select-none">
      {/* Classical Song Movement Tabs */}
      <div className="flex w-[min(100%,var(--inkwell-arcade-tall-max))] flex-wrap items-center justify-center gap-1 border border-[#242424] bg-[#0a0a0a] p-1 font-mono text-[10px]">
        {CLASSICAL_CHARTS.map((c) => (
          <button
            key={c.id}
            type="button"
            onClick={() => startRun(c.id, 1)}
            className={`rounded px-2 py-1 tracking-wider transition-colors ${
              songId === c.id
                ? "bg-amber-400/20 text-amber-200 ring-1 ring-amber-400/40"
                : "text-slate-400 hover:text-slate-200"
            }`}
          >
            {c.title}
          </button>
        ))}
      </div>

      {/* Telemetry Strip */}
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
          <span className="text-slate-400">
            STREAK <strong className="text-emerald-300">{hud.combo}</strong> ({hud.mult}×)
          </span>
        </div>
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1" title="Tempo Shield">
            {[0, 1, 2].map((i) => (
              <span
                key={i}
                className={`inline-block h-2 w-2 rounded-full ${
                  i < hud.lives ? "bg-sky-400" : "bg-slate-700"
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

      {/* 4-Lane Synth Canvas */}
      <div className="relative w-[min(100%,var(--inkwell-arcade-tall-max),calc(var(--inkwell-arcade-tall-dvh)*440/620))]">
        <canvas
          ref={canvasRef}
          onPointerDown={handleCanvasPointerDown}
          className="block w-full cursor-pointer touch-none rounded-xl border border-white/15 bg-[#06080e] shadow-2xl"
          style={{ aspectRatio: `${PULSE_W} / ${PULSE_H}` }}
        />

        {paused && phase === "playing" && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 rounded-xl bg-[#06080e]/82 backdrop-blur-[2px]">
            <div className="font-mono text-xs tracking-[0.25em] text-amber-300 uppercase">
              RECITAL PAUSED
            </div>
            <button
              type="button"
              onClick={togglePause}
              className="rounded-md border border-amber-400/50 bg-amber-400/15 px-4 py-1.5 font-mono text-xs font-semibold text-amber-200 hover:bg-amber-400/25"
            >
              RESUME MUSIC
            </button>
          </div>
        )}

        {phase === "p1done" && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 rounded-xl bg-[#06080e]/86 p-6 text-center backdrop-blur-[2px]">
            <div className="font-mono text-xs tracking-[0.22em] text-amber-300 uppercase">
              PLAYER 1 FINISHED
            </div>
            <div className="font-mono text-2xl font-bold text-white">{hud.p1Score} PTS</div>
            <button
              type="button"
              onClick={() => startRun(songId, 2)}
              className="mt-1 rounded-md border border-sky-400/50 bg-sky-400/15 px-4 py-2 font-mono text-xs font-semibold tracking-wider text-sky-200 hover:bg-sky-400/25"
            >
              START PLAYER 2 ENCORE
            </button>
          </div>
        )}

        {phase === "over" && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 rounded-xl bg-[#06080e]/86 p-6 text-center backdrop-blur-[2px]">
            <div className="font-mono text-xs tracking-[0.22em] text-amber-300 uppercase">
              RECITAL COMPLETE
            </div>
            {config.opponent === "friend" ? (
              <div className="font-mono text-lg font-bold text-white">
                P1 {hud.p1Score} — P2 {hud.score}
              </div>
            ) : (
              <div className="font-mono text-2xl font-bold text-white">{hud.score} PTS</div>
            )}
            <div className="font-mono text-xs text-slate-400">
              {hud.notesHit} notes · Best Streak: {hud.bestCombo}× · Encore {hud.encore}×
            </div>
            <button
              type="button"
              onClick={() => startRun(songId, 1)}
              className="mt-1 rounded-md border border-amber-400/50 bg-amber-400/15 px-4 py-1.5 font-mono text-xs font-semibold tracking-wider text-amber-200 hover:bg-amber-400/25"
            >
              PLAY ENCORE AGAIN
            </button>
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 font-mono text-[10px] text-slate-400">
        <span>TAP LANES OR KEYS D · F · J · K (1–4)</span>
        <span>PUBLIC-DOMAIN CLASSICAL SYNTH · TAP TOP NOTE TO BEGIN</span>
      </div>
    </div>
  );
}

function renderPulseScene(ctx: CanvasRenderingContext2D, w: PulseWorld) {
  ctx.fillStyle = "#06080e";
  ctx.fillRect(0, 0, PULSE_W, PULSE_H);

  // Subtle horizontal tempo staff lines
  ctx.strokeStyle = "rgba(148, 163, 184, 0.06)";
  ctx.lineWidth = 1;
  for (let y = 80; y < HIT_ZONE_Y; y += 64) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(PULSE_W, y);
    ctx.stroke();
  }

  // 4 Piano Columns + Lane Press Glow
  for (let l = 0; l < PULSE_LANES; l++) {
    const lx = l * LANE_W;
    if (w.laneFlash[l] > 0.02) {
      ctx.fillStyle = `rgba(245, 215, 150, ${w.laneFlash[l] * 0.18})`;
      ctx.fillRect(lx, 0, LANE_W, PULSE_H);
    }
    if (l > 0) {
      ctx.strokeStyle = "rgba(148, 163, 184, 0.16)";
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(lx, 0);
      ctx.lineTo(lx, PULSE_H);
      ctx.stroke();
    }
  }

  // Gold Hit Receptor Band
  ctx.fillStyle = "rgba(245, 215, 150, 0.09)";
  ctx.fillRect(0, HIT_ZONE_Y - 18, PULSE_W, 36);
  ctx.strokeStyle = "rgba(245, 215, 150, 0.55)";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(0, HIT_ZONE_Y);
  ctx.lineTo(PULSE_W, HIT_ZONE_Y);
  ctx.stroke();

  // Falling Obsidian & Brass Synth Key Tiles
  for (const n of w.notes) {
    if (n.y + n.h < -10 || n.y > PULSE_H + 10) continue;
    const x = n.lane * LANE_W + 7;
    const wTile = LANE_W - 14;

    if (n.hit) {
      ctx.save();
      ctx.globalAlpha = 0.22;
      ctx.fillStyle = "#f5d796";
      ctx.beginPath();
      ctx.roundRect(x, n.y, wTile, n.h, 8);
      ctx.fill();
      ctx.restore();
      continue;
    }

    const grad = ctx.createLinearGradient(x, n.y, x, n.y + n.h);
    grad.addColorStop(0, n.missed ? "#881337" : "#1f293b");
    grad.addColorStop(1, n.missed ? "#4c0519" : "#0b111e");
    ctx.fillStyle = grad;
    ctx.strokeStyle = n.missed ? "#fb7185" : w.multiplier >= 3 ? "#fbbf24" : "#e2e8f0";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(x, n.y, wTile, n.h, 8);
    ctx.fill();
    ctx.stroke();

    // Inner brass strike bar near bottom of each tile
    ctx.fillStyle = n.missed ? "#fb7185" : "#f5d796";
    ctx.fillRect(x + 12, n.y + n.h - 14, wTile - 24, 4);
  }

  // Bottom Piano Key Receptor Caps (D · F · J · K)
  for (let l = 0; l < PULSE_LANES; l++) {
    const lx = l * LANE_W + 6;
    const pressed = w.laneFlash[l] > 0.2;
    ctx.fillStyle = pressed ? "rgba(245, 215, 150, 0.28)" : "#0e1524";
    ctx.strokeStyle = pressed ? "#fde047" : "#334155";
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.roundRect(lx, HIT_ZONE_Y + 28, LANE_W - 12, PULSE_H - (HIT_ZONE_Y + 38), 7);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = pressed ? "#fef9c3" : "#94a3b8";
    ctx.font = "700 14px ui-monospace, monospace";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(KEY_LABELS[l], l * LANE_W + LANE_W / 2, HIT_ZONE_Y + 62);
  }

  // Composer Title Watermark Top Center
  ctx.fillStyle = "rgba(148, 163, 184, 0.78)";
  ctx.font = "600 10px ui-monospace, monospace";
  ctx.textAlign = "center";
  ctx.fillText(`${w.song.title} · ${w.song.composer}`, PULSE_W / 2, 22);

  // Judgment Popups
  ctx.font = "700 12px ui-monospace, monospace";
  for (const p of w.popups) {
    ctx.globalAlpha = Math.max(0, 1 - p.life / p.maxLife);
    ctx.fillStyle = "#04060a";
    ctx.fillText(p.text, p.x + 1, p.y + 1);
    ctx.fillStyle = p.color;
    ctx.fillText(p.text, p.x, p.y);
  }
  ctx.globalAlpha = 1;
}
