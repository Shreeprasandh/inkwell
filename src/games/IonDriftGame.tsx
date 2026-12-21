"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { GameComponentProps } from "@/lib/ai/types";
import { emitAsciiFx, emitHudState } from "@/lib/ascii/fx";
import { useCanvasStage } from "@/lib/ascii/useCanvasStage";
import {
  createIonDriftState,
  ION_CEIL_Y,
  ION_FLOOR_Y,
  ION_H,
  ION_PLAYER_R,
  ION_PLAYER_X,
  ION_W,
  stepIonDrift,
  type IonDriftState,
} from "@/lib/games/ionDriftEngine";
import { getMatchRng } from "@/lib/games/rng";
import { triggerHaptic, useWakeLock } from "@/lib/platform/device";
import { audioBus } from "@/lib/sound/audioBus";
import { sfx } from "@/lib/sound/sfx";

function createSeededIonState(key: string): IonDriftState {
  const rng = getMatchRng(key);
  const seed = Math.floor(rng() * 0xffffffff) || 1337;
  return createIonDriftState(seed);
}

export function IonDriftGame({
  config,
  onStatusChange,
  onMatchEnd,
  onScoreChange,
}: GameComponentProps) {
  const [phase, setPhase] = useState<"ready" | "playing" | "p1done" | "over">("ready");
  const [paused, setPaused] = useState(false);
  const [hud, setHud] = useState({
    score: 0,
    distance: 0,
    coins: 0,
    shield: 0,
    p1Score: 0,
    player: 1 as 1 | 2,
  });

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [initState] = useState(() => createSeededIonState("ion-drift-p1"));
  const stateRef = useRef<IonDriftState>(initState);
  const phaseRef = useRef<"ready" | "playing" | "p1done" | "over">("ready");
  const pausedRef = useRef(false);
  const thrustRef = useRef(false);
  const playerRef = useRef<1 | 2>(1);
  const p1ScoreRef = useRef(0);
  const voiceRef = useRef<ReturnType<typeof audioBus.createContinuousEngineVoice> | null>(null);

  useWakeLock(phase === "playing" && !paused);

  const syncHud = useCallback(
    (s: IonDriftState) => {
      setHud({
        score: s.score,
        distance: Math.floor(s.distance),
        coins: s.coins,
        shield: s.shieldCharges,
        p1Score: p1ScoreRef.current,
        player: playerRef.current,
      });
      onScoreChange?.(s.score);
    },
    [onScoreChange],
  );

  const startRun = useCallback(
    (forPlayer: 1 | 2) => {
      playerRef.current = forPlayer;
      if (forPlayer === 1) p1ScoreRef.current = 0;
      const next = createSeededIonState(`ion-drift-p${forPlayer}`);
      stateRef.current = next;
      thrustRef.current = false;
      phaseRef.current = "ready";
      pausedRef.current = false;
      setPhase("ready");
      setPaused(false);
      syncHud(next);
    },
    [syncHud],
  );

  useEffect(() => {
    const voice = audioBus.createContinuousEngineVoice();
    voiceRef.current = voice;
    return () => {
      voice.dispose();
      voiceRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (phase === "p1done") {
      onStatusChange?.(`P1 finished (${hud.p1Score} pts) — Player 2 ready`);
    } else if (phase === "over") {
      onStatusChange?.(`Run complete · ${hud.score} pts (${hud.distance}m)`);
    } else if (paused) {
      onStatusChange?.("Paused");
    } else if (phase === "ready") {
      onStatusChange?.("Hold Space or Touch to ignite thruster");
    } else {
      onStatusChange?.(`Player ${hud.player} · ${hud.distance}m · Shield ${hud.shield}`);
    }
  }, [hud.distance, hud.p1Score, hud.player, hud.score, hud.shield, onStatusChange, paused, phase]);

  useEffect(() => {
    const onBlur = () => {
      thrustRef.current = false;
      voiceRef.current?.update(0, false);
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
          if (next) {
            thrustRef.current = false;
            voiceRef.current?.update(0, false);
          }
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

      if (key === " " || key === "arrowup" || key === "w") {
        e.preventDefault();
        thrustRef.current = true;
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      const key = e.key.toLowerCase();
      if (key === " " || key === "arrowup" || key === "w") {
        thrustRef.current = false;
      }
    };

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, [startRun]);

  useCanvasStage(canvasRef, {
    width: ION_W,
    height: ION_H,
    paused: paused || phase === "p1done" || phase === "over",
    fixedStep: 1 / 60,
    onFixedStep: (fixedDt) => {
      if (pausedRef.current || phaseRef.current === "p1done" || phaseRef.current === "over") {
        voiceRef.current?.update(0, false);
        return;
      }
      const s = stateRef.current;
      const wasReady = s.phase === "ready";
      const ev = stepIonDrift(s, fixedDt, thrustRef.current);

      if (wasReady && s.phase === "playing") {
        phaseRef.current = "playing";
        setPhase("playing");
        sfx.banner();
      }

      if (s.phase === "playing") {
        const rpm = Math.min(1, 0.16 + (thrustRef.current ? 0.62 : 0) + (s.scrollSpeed - 235) / 360);
        voiceRef.current?.update(rpm, true);
      } else {
        voiceRef.current?.update(0, false);
      }

      if (ev.collectedCoin) {
        sfx.coinStreak(Math.min(8, s.comboCoins), 0);
        if (s.comboCoins > 0 && s.comboCoins % 5 === 0) {
          emitAsciiFx("combo", { label: `${s.comboCoins}x ION` });
        }
      }
      if (ev.collectedShield) {
        sfx.powerup();
        emitAsciiFx("powerup", { label: "AEGIS SHIELD" });
        triggerHaptic(14);
      }
      if (ev.shieldBreak) {
        sfx.error();
        emitAsciiFx("damage", { label: "SHIELD SAVED", shake: true });
        triggerHaptic([20, 14, 20]);
      }
      if (ev.missileLaunch) {
        sfx.laneWhoosh(1);
      }
      if (ev.crashed) {
        sfx.explosion();
        emitAsciiFx("damage", { label: "HULL BREACH", shake: true });
        triggerHaptic([32, 20, 32]);
        voiceRef.current?.update(0, false);

        if (config.opponent === "friend" && playerRef.current === 1) {
          p1ScoreRef.current = s.score;
          phaseRef.current = "p1done";
          setPhase("p1done");
          sfx.banner();
        } else {
          phaseRef.current = "over";
          setPhase("over");
          if (config.opponent === "friend") {
            const win = s.score > p1ScoreRef.current;
            const draw = s.score === p1ScoreRef.current;
            onMatchEnd?.({
              kind: draw ? "draw" : win ? "win" : "lose",
              score: Math.max(s.score, p1ScoreRef.current),
            });
          } else {
            onMatchEnd?.({ kind: s.distance >= 400 ? "win" : "lose", score: s.score });
          }
        }
      }

      emitHudState({
        intensity: Math.min(1, (s.scrollSpeed - 220) / 220),
        combo: s.comboCoins,
        urgent: s.missiles.some((m) => m.warnTimer > 0 && m.warnTimer < 0.45),
        buff:
          s.invulnTimer > 0
            ? { label: "AEGIS", remainingSec: s.invulnTimer, totalSec: 1.4, urgent: true }
            : null,
      });

      syncHud(s);
    },
    onFrame: (ctx) => {
      renderIonDrift(ctx, stateRef.current, playerRef.current);
    },
  });

  const togglePause = () => {
    if (phase !== "playing") return;
    const next = !paused;
    pausedRef.current = next;
    setPaused(next);
    if (next) {
      thrustRef.current = false;
      voiceRef.current?.update(0, false);
    }
  };

  return (
    <div className="flex w-full flex-col items-center gap-2.5 select-none">
      {/* Telemetry Bar */}
      <div className="flex w-[min(100%,var(--inkwell-arcade-wide-max),calc(var(--inkwell-arcade-wide-dvh)*640/420))] flex-wrap items-center justify-between gap-2 border border-[#242424] bg-[#0a0a0a]/95 px-3 py-2 font-mono text-[11px]">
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
            DIST <strong className="text-sky-300">{hud.distance}m</strong>
          </span>
          <span className="text-slate-400">
            IONS <strong className="text-emerald-300">{hud.coins}</strong>
          </span>
        </div>
        <div className="flex items-center gap-2">
          <span
            className={`rounded border px-1.5 py-0.5 text-[10px] ${
              hud.shield > 0
                ? "border-sky-400/45 bg-sky-400/15 text-sky-200"
                : "border-white/10 text-slate-500"
            }`}
          >
            {hud.shield > 0 ? "AEGIS ON" : "NO SHIELD"}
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

      {/* Main Stage */}
      <div
        className="relative w-[min(100%,var(--inkwell-arcade-wide-max),calc(var(--inkwell-arcade-wide-dvh)*640/420))] overflow-hidden rounded-xl border border-white/12 bg-[#070a10] shadow-2xl"
        style={{ aspectRatio: `${ION_W} / ${ION_H}`, touchAction: "none" }}
        onPointerDown={(e) => {
          if (phaseRef.current === "p1done") {
            startRun(2);
            return;
          }
          if (!pausedRef.current && phaseRef.current !== "over") {
            try {
              e.currentTarget.setPointerCapture(e.pointerId);
            } catch {
              // Ignore
            }
            thrustRef.current = true;
          }
        }}
        onPointerUp={(e) => {
          thrustRef.current = false;
          try {
            e.currentTarget.releasePointerCapture(e.pointerId);
          } catch {
            // Ignore
          }
        }}
        onPointerCancel={() => {
          thrustRef.current = false;
        }}
        onLostPointerCapture={() => {
          thrustRef.current = false;
        }}
      >
        <canvas ref={canvasRef} className="block h-full w-full" />

        {paused && phase === "playing" && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-[#070a10]/80 backdrop-blur-xs">
            <span className="font-mono text-xs tracking-[0.28em] text-amber-300">THRUST PAUSED</span>
            <button
              type="button"
              onClick={togglePause}
              className="rounded-lg border border-amber-400/50 bg-amber-400/15 px-4 py-1.5 font-mono text-xs font-semibold text-amber-100 hover:bg-amber-400/25"
            >
              RESUME (P)
            </button>
          </div>
        )}

        {phase === "p1done" && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-[#070a10]/85 px-6 text-center backdrop-blur-xs">
            <span className="font-mono text-[11px] tracking-[0.22em] text-amber-300">
              PLAYER 1 SCORE: {hud.p1Score}
            </span>
            <h3 className="text-lg font-semibold text-white">Hand Over Controls to Player 2</h3>
            <button
              type="button"
              onClick={() => startRun(2)}
              className="rounded-lg border border-sky-400/50 bg-sky-400/20 px-5 py-2 font-mono text-xs font-semibold text-sky-100 hover:bg-sky-400/30"
            >
              START PLAYER 2 RUN
            </button>
          </div>
        )}

        {phase === "over" && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-[#070a10]/86 px-6 text-center backdrop-blur-xs">
            <span className="font-mono text-[11px] tracking-[0.24em] text-rose-400">HULL BREACH</span>
            <div className="font-mono text-2xl font-bold text-amber-300">{hud.score} PTS</div>
            <p className="font-mono text-xs text-slate-300">
              {hud.distance}m traveled · {hud.coins} ions collected
            </p>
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
              onClick={() => startRun(1)}
              className="rounded-lg border border-amber-400/50 bg-amber-400/20 px-5 py-2 font-mono text-xs font-semibold text-amber-100 hover:bg-amber-400/30"
            >
              PLAY AGAIN (R)
            </button>
          </div>
        )}
      </div>

      <p className="text-center font-mono text-[11px] text-slate-400">
        Hold Space / W / Touch anywhere to ignite ion thruster · Release to glide · P pauses
      </p>
    </div>
  );
}

function renderIonDrift(ctx: CanvasRenderingContext2D, s: IonDriftState, player: 1 | 2): void {
  ctx.fillStyle = "#080c13";
  ctx.fillRect(0, 0, ION_W, ION_H);

  // Subtle parallax bulkhead columns
  const colSpacing = 128;
  const shift = (s.distance * 4.2) % colSpacing;
  ctx.fillStyle = "#0e1522";
  for (let x = -shift; x < ION_W + colSpacing; x += colSpacing) {
    ctx.fillRect(x, ION_CEIL_Y, 26, ION_FLOOR_Y - ION_CEIL_Y);
    ctx.fillStyle = "#162033";
    ctx.fillRect(x + 6, ION_CEIL_Y + 24, 14, 72);
    ctx.fillRect(x + 6, ION_FLOOR_Y - 96, 14, 72);
    ctx.fillStyle = "#0e1522";
  }

  // Horizontal telemetry grid
  ctx.strokeStyle = "rgba(148, 163, 184, 0.08)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let y = ION_CEIL_Y + 58; y < ION_FLOOR_Y; y += 58) {
    ctx.moveTo(0, y);
    ctx.lineTo(ION_W, y);
  }
  ctx.stroke();

  // Ceiling & Floor safety rails
  ctx.fillStyle = "#131b29";
  ctx.fillRect(0, 0, ION_W, ION_CEIL_Y);
  ctx.fillRect(0, ION_FLOOR_Y, ION_W, ION_H - ION_FLOOR_Y);
  ctx.fillStyle = "#f5c451";
  ctx.fillRect(0, ION_CEIL_Y - 2, ION_W, 2);
  ctx.fillRect(0, ION_FLOOR_Y, ION_W, 2);

  // Caution notches along floor & ceiling
  const notchShift = (s.distance * 8.3) % 36;
  ctx.fillStyle = "rgba(245, 196, 81, 0.28)";
  for (let x = -notchShift; x < ION_W + 36; x += 36) {
    ctx.fillRect(x, ION_CEIL_Y - 10, 14, 4);
    ctx.fillRect(x, ION_FLOOR_Y + 6, 14, 4);
  }

  // Coins
  for (const c of s.coinItems) {
    const pulse = 0.85 + Math.sin(s.time * 6 + c.phase) * 0.15;
    const r = 7.5 * pulse;
    ctx.fillStyle = "rgba(245, 196, 81, 0.18)";
    ctx.beginPath();
    ctx.arc(c.x, c.y, r + 4, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "#f5c451";
    ctx.beginPath();
    ctx.arc(c.x, c.y, r, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "#080c13";
    ctx.fillRect(c.x - 1.5, c.y - 3.5, 3, 7);
  }

  // Aegis Shield Orbs
  for (const orb of s.shieldOrbs) {
    const pulseR = 13 + Math.sin(s.time * 5) * 2;
    ctx.strokeStyle = "#38bdf8";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(orb.x, orb.y, pulseR, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = "rgba(56, 189, 248, 0.25)";
    ctx.beginPath();
    ctx.arc(orb.x, orb.y, 9, 0, Math.PI * 2);
    ctx.fill();
  }

  // Plasma Zappers
  for (const z of s.zappers) {
    const cos = Math.cos(z.angle);
    const sin = Math.sin(z.angle);
    const x1 = z.x - cos * z.halfLen;
    const y1 = z.y - sin * z.halfLen;
    const x2 = z.x + cos * z.halfLen;
    const y2 = z.y + sin * z.halfLen;

    // Outer plasma sheath
    ctx.strokeStyle = "rgba(251, 113, 133, 0.32)";
    ctx.lineWidth = 14;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();

    // Inner incandescent core
    ctx.strokeStyle = "#fda4af";
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();

    // Emitter caps
    for (const [ex, ey] of [
      [x1, y1],
      [x2, y2],
    ]) {
      ctx.fillStyle = "#1e293b";
      ctx.beginPath();
      ctx.arc(ex, ey, 8, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "#f5c451";
      ctx.lineWidth = 2;
      ctx.stroke();
    }
  }

  // Missiles & Warning Reticles
  for (const m of s.missiles) {
    if (m.warnTimer > 0) {
      const blink = Math.floor(m.warnTimer * 14) % 2 === 0;
      ctx.strokeStyle = blink ? "#fb7185" : "rgba(251, 113, 133, 0.45)";
      ctx.lineWidth = 1.5;
      ctx.setLineDash([6, 6]);
      ctx.beginPath();
      ctx.moveTo(0, m.y);
      ctx.lineTo(ION_W - 36, m.y);
      ctx.stroke();
      ctx.setLineDash([]);

      // Right-edge warning badge
      ctx.fillStyle = blink ? "#fb7185" : "#881337";
      ctx.fillRect(ION_W - 32, m.y - 12, 24, 24);
      ctx.fillStyle = "#fff";
      ctx.font = "bold 14px monospace";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("!", ION_W - 20, m.y + 1);
    } else {
      // Warhead silhouette + exhaust trail
      ctx.fillStyle = "rgba(245, 196, 81, 0.45)";
      ctx.beginPath();
      ctx.moveTo(m.x + 12, m.y - 4);
      ctx.lineTo(m.x + 34, m.y);
      ctx.lineTo(m.x + 12, m.y + 4);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = "#e2e8f0";
      ctx.beginPath();
      ctx.moveTo(m.x - 16, m.y);
      ctx.lineTo(m.x + 12, m.y - 7);
      ctx.lineTo(m.x + 12, m.y + 7);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = "#fb7185";
      ctx.beginPath();
      ctx.arc(m.x - 9, m.y, 3.2, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Sparks
  for (const sp of s.sparks) {
    ctx.globalAlpha = Math.max(0, sp.life / sp.maxLife);
    ctx.fillStyle = sp.color;
    ctx.fillRect(sp.x - 2, sp.y - 2, 4, 4);
  }
  ctx.globalAlpha = 1;

  // Player Jet-Suit Rig
  const py = s.playerY;
  const flicker = s.invulnTimer > 0 && Math.floor(s.time * 20) % 2 === 0;
  if (!flicker) {
    const tilt = Math.max(-0.35, Math.min(0.35, s.playerVy * 0.0009));
    ctx.save();
    ctx.translate(ION_PLAYER_X, py);
    ctx.rotate(tilt);

    // Thruster pack
    ctx.fillStyle = "#475569";
    ctx.fillRect(-15, -7, 8, 17);

    // Exhaust cone when thrusting
    if (s.thrusting && s.phase === "playing") {
      ctx.fillStyle = "#f5c451";
      ctx.beginPath();
      ctx.moveTo(-14, 10);
      ctx.lineTo(-10, 26 + Math.sin(s.time * 45) * 4);
      ctx.lineTo(-6, 10);
      ctx.closePath();
      ctx.fill();
    }

    // Suit torso & visor
    ctx.fillStyle = player === 2 ? "#7dd3fc" : "#f8fafc";
    ctx.beginPath();
    ctx.roundRect(-7, -13, 18, 26, 6);
    ctx.fill();

    ctx.fillStyle = "#0ea5e9";
    ctx.beginPath();
    ctx.roundRect(1, -9, 10, 8, 3);
    ctx.fill();

    ctx.restore();
  }

  // Shield Ring
  if (s.shieldCharges > 0 || s.invulnTimer > 0) {
    ctx.strokeStyle = s.invulnTimer > 0 ? "#f5c451" : "#38bdf8";
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.arc(ION_PLAYER_X, py, ION_PLAYER_R + 7, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Ready Prompt
  if (s.phase === "ready") {
    ctx.fillStyle = "rgba(8, 12, 19, 0.72)";
    ctx.fillRect(ION_W * 0.5 - 165, ION_H * 0.5 - 32, 330, 64);
    ctx.strokeStyle = "rgba(245, 196, 81, 0.5)";
    ctx.strokeRect(ION_W * 0.5 - 165, ION_H * 0.5 - 32, 330, 64);
    ctx.fillStyle = "#f8fafc";
    ctx.font = "bold 13px monospace";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("ION DRIFT · HOLD TO THRUST", ION_W * 0.5, ION_H * 0.5);
  }

  // Crash flash
  if (s.hitFlash > 0) {
    ctx.fillStyle = `rgba(251, 113, 133, ${s.hitFlash * 0.28})`;
    ctx.fillRect(0, 0, ION_W, ION_H);
  }
}
