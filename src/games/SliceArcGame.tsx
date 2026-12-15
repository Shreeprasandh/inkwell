"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { GameComponentProps } from "@/lib/ai/types";
import { emitAsciiFx, emitHudState } from "@/lib/ascii/fx";
import { useCanvasStage } from "@/lib/ascii/useCanvasStage";
import { getMatchRng } from "@/lib/games/rng";
import {
  applyBladeSegment,
  createSliceWorld,
  SLICE_H,
  SLICE_W,
  stepSliceWorld,
  type SliceEvent,
  type SliceMode,
  type SliceWorld,
} from "@/lib/games/sliceArcEngine";
import { useCoalescedStroke, type StrokeSample } from "@/lib/input/useCoalescedStroke";
import { triggerHaptic, useWakeLock } from "@/lib/platform/device";
import { sfx } from "@/lib/sound/sfx";

interface BladePoint {
  x: number;
  y: number;
  t: number;
}

export function SliceArcGame({
  config,
  onStatusChange,
  onMatchEnd,
  onScoreChange,
}: GameComponentProps) {
  const [mode, setMode] = useState<SliceMode>("classic");
  const [phase, setPhase] = useState<"playing" | "p1done" | "over">("playing");
  const [paused, setPaused] = useState(false);
  const [hud, setHud] = useState({
    score: 0,
    lives: 3,
    timeLeft: 60,
    wave: 0,
    bestCombo: 0,
    p1Score: 0,
    player: 1 as 1 | 2,
    buff: "" as string,
    reason: "",
  });

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const worldRef = useRef<SliceWorld>(createSliceWorld("classic", config.difficulty));
  const rngRef = useRef<() => number>(getMatchRng("slice-arc-p1"));
  const trailsRef = useRef<Map<number, BladePoint[]>>(new Map());
  const simTimeRef = useRef(0);
  const phaseRef = useRef<"playing" | "p1done" | "over">("playing");
  const playerRef = useRef<1 | 2>(1);
  const p1ScoreRef = useRef(0);
  const lastWhooshRef = useRef(0);

  useWakeLock(phase === "playing" && !paused);

  const syncHudSnapshot = useCallback((w: SliceWorld) => {
    const buff =
      w.timeSec < w.frenzyUntil
        ? "FRENZY 2×"
        : w.timeSec < w.freezeUntil
          ? "FREEZE"
          : "";
    setHud({
      score: w.score,
      lives: w.lives,
      timeLeft: Math.ceil(w.timeLeftSec),
      wave: w.wave,
      bestCombo: w.bestCombo,
      p1Score: p1ScoreRef.current,
      player: playerRef.current,
      buff,
      reason: w.overReason,
    });
    onScoreChange?.(w.score);
  }, [onScoreChange]);

  const handleEvents = useCallback(
    (events: SliceEvent[]) => {
      const w = worldRef.current;
      for (const ev of events) {
        const pan = (ev.x / SLICE_W) * 2 - 1;
        if (ev.type === "slice") {
          sfx.fruitSlice(Math.max(1, w.comboCount), pan);
          triggerHaptic(8);
        } else if (ev.type === "crit") {
          sfx.fruitSlice(6, pan);
          emitAsciiFx("capture", { label: `CRIT +${ev.value ?? 20}` });
          triggerHaptic(14);
        } else if (ev.type === "combo") {
          sfx.combo(ev.value ?? 3);
          emitAsciiFx("combo", { label: ev.label ?? "COMBO!", shake: true });
          triggerHaptic([12, 18, 12]);
        } else if (ev.type === "powerup") {
          sfx.powerup();
          emitAsciiFx("powerup", { label: ev.label });
          triggerHaptic([10, 20, 14]);
        } else if (ev.type === "bomb") {
          sfx.explosion();
          emitAsciiFx("explosion", { label: "MINE!", shake: true });
          triggerHaptic([35, 25, 45]);
        } else if (ev.type === "miss") {
          sfx.bust();
          emitAsciiFx("damage", { shake: true });
        } else if (ev.type === "gameover") {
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
              if (win || draw) sfx.win();
              else sfx.win();
              onMatchEnd?.({ kind: draw ? "draw" : "win", score: Math.max(w.score, p1ScoreRef.current) });
            } else {
              const won = w.mode === "blitz" ? w.score >= 180 : w.score >= 220;
              if (won) {
                emitAsciiFx("win");
                sfx.win();
              } else {
                sfx.lose();
              }
              onMatchEnd?.({ kind: won ? "win" : "lose", score: w.score });
            }
          }
        }
      }
      if (events.length > 0) {
        syncHudSnapshot(w);
      }
    },
    [config.opponent, onMatchEnd, syncHudSnapshot],
  );

  const resetRun = useCallback(
    (nextMode: SliceMode, nextPlayer: 1 | 2 = 1) => {
      playerRef.current = nextPlayer;
      if (nextPlayer === 1) p1ScoreRef.current = 0;
      rngRef.current = getMatchRng(nextPlayer === 1 ? "slice-arc-p1" : "slice-arc-p2");
      worldRef.current = createSliceWorld(nextMode, config.difficulty);
      trailsRef.current.clear();
      phaseRef.current = "playing";
      setMode(nextMode);
      setPhase("playing");
      setPaused(false);
      syncHudSnapshot(worldRef.current);
    },
    [config.difficulty, syncHudSnapshot],
  );

  useEffect(() => {
    const w = worldRef.current;
    if (phase === "over") {
      if (config.opponent === "friend") {
        onStatusChange(
          hud.score > hud.p1Score
            ? `P2 WINS SLICE ARC (${hud.score} vs ${hud.p1Score})!`
            : hud.p1Score > hud.score
              ? `P1 WINS SLICE ARC (${hud.p1Score} vs ${hud.score})!`
              : `DRAW (${hud.score} - ${hud.p1Score})!`,
        );
      } else {
        onStatusChange(`${hud.reason || "RUN COMPLETE"} — FINAL SCORE: ${hud.score}`);
      }
    } else if (phase === "p1done") {
      onStatusChange(`P1 SCORED ${hud.p1Score} — PASS TO PLAYER 2`);
    } else if (paused) {
      onStatusChange("PAUSED — PRESS P TO RESUME");
    } else {
      onStatusChange(
        mode === "classic"
          ? `CLASSIC · SCORE ${hud.score} · LIVES ${hud.lives}/3${hud.buff ? ` · ${hud.buff}` : ""}`
          : `60s BLITZ · SCORE ${hud.score} · ${hud.timeLeft}s LEFT${hud.buff ? ` · ${hud.buff}` : ""}`,
      );
    }
    const buffObj =
      w.timeSec < w.frenzyUntil
        ? { label: "FRENZY 2×", remainingSec: Math.max(0, w.frenzyUntil - w.timeSec), totalSec: 6.5 }
        : w.timeSec < w.freezeUntil
          ? { label: "FREEZE", remainingSec: Math.max(0, w.freezeUntil - w.timeSec), totalSec: 5.0 }
          : null;
    emitHudState({
      intensity: Math.min(1, w.wave / 12 + (buffObj ? 0.3 : 0)),
      combo: w.bestCombo,
      buff: buffObj,
      urgent: mode === "classic" ? hud.lives === 1 : hud.timeLeft <= 10 && phase === "playing",
    });
  }, [phase, paused, mode, hud, config.opponent, onStatusChange]);

  const handleStrokeSegment = useCallback(
    (s: StrokeSample) => {
      if (phaseRef.current !== "playing" || paused) return;
      const now = simTimeRef.current;
      const arr = trailsRef.current.get(s.pointerId) ?? [];
      if (arr.length === 0) arr.push({ x: s.prevX, y: s.prevY, t: now });
      arr.push({ x: s.x, y: s.y, t: now });
      if (arr.length > 22) arr.splice(0, arr.length - 22);
      trailsRef.current.set(s.pointerId, arr);

      if (s.speed > 620 && now - lastWhooshRef.current > 0.16) {
        lastWhooshRef.current = now;
        sfx.bladeWhoosh(Math.min(1, s.speed / 1800), (s.x / SLICE_W) * 2 - 1);
      }

      const evs = applyBladeSegment(worldRef.current, s.prevX, s.prevY, s.x, s.y, s.speed, rngRef.current);
      if (evs.length > 0) handleEvents(evs);
    },
    [paused, handleEvents],
  );

  const handleStrokeEnd = useCallback((pointerId: number) => {
    trailsRef.current.delete(pointerId);
  }, []);

  useCoalescedStroke(canvasRef, {
    logicalWidth: SLICE_W,
    logicalHeight: SLICE_H,
    enabled: phase === "playing" && !paused,
    maxPointers: 2,
    onSegment: handleStrokeSegment,
    onStrokeEnd: handleStrokeEnd,
  });

  // Keyboard pause + desktop quick-slash arcs (1-4 / Arrows / Space)
  useEffect(() => {
    const triggerKeySlash = (x1: number, y1: number, x2: number, y2: number) => {
      if (phaseRef.current !== "playing" || paused) return;
      const now = simTimeRef.current;
      trailsRef.current.set(-1, [
        { x: x1, y: y1, t: now - 0.04 },
        { x: (x1 + x2) * 0.5, y: (y1 + y2) * 0.5 - 18, t: now - 0.02 },
        { x: x2, y: y2, t: now },
      ]);
      sfx.bladeWhoosh(0.8, 0);
      const evs = applyBladeSegment(worldRef.current, x1, y1, x2, y2, 1600, rngRef.current);
      if (evs.length > 0) handleEvents(evs);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (document.querySelector('[role="dialog"]')) return;
      if (e.code === "KeyP" || e.code === "Escape") {
        if (phaseRef.current === "playing") {
          e.preventDefault();
          setPaused((p) => !p);
        }
        return;
      }
      if (phaseRef.current !== "playing" || paused) return;
      if (e.code === "Digit1" || e.code === "ArrowLeft") {
        e.preventDefault();
        triggerKeySlash(70, 320, 290, 95);
      } else if (e.code === "Digit2" || e.code === "ArrowUp") {
        e.preventDefault();
        triggerKeySlash(180, 220, 470, 120);
      } else if (e.code === "Digit3" || e.code === "ArrowRight") {
        e.preventDefault();
        triggerKeySlash(350, 95, 575, 320);
      } else if (e.code === "Digit4" || e.code === "ArrowDown" || e.code === "Space") {
        e.preventDefault();
        triggerKeySlash(90, 240, 550, 240);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [paused, handleEvents]);

  // Auto-pause on tab hide
  useEffect(() => {
    const onBlur = () => {
      if (phaseRef.current === "playing") setPaused(true);
    };
    window.addEventListener("blur", onBlur);
    return () => window.removeEventListener("blur", onBlur);
  }, []);

  const lastHudSyncRef = useRef(0);

  const stageSimRef = useCanvasStage(canvasRef, {
    width: SLICE_W,
    height: SLICE_H,
    paused: paused || phase !== "playing",
    fixedStep: 1 / 60,
    onFixedStep: (dt, simTime) => {
      simTimeRef.current = simTime;
      const w = worldRef.current;
      const evs = stepSliceWorld(w, dt, rngRef.current);
      if (evs.length > 0) handleEvents(evs);

      // Prune stale blade trail points (>125ms old in simTime)
      for (const [pid, pts] of trailsRef.current.entries()) {
        while (pts.length > 0 && simTime - pts[0].t > 0.125) {
          pts.shift();
        }
        if (pts.length === 0) trailsRef.current.delete(pid);
      }

      if (simTime - lastHudSyncRef.current >= 0.2) {
        lastHudSyncRef.current = simTime;
        syncHudSnapshot(w);
      }
    },
    onFrame: (ctx, _dt, simTime) => {
      simTimeRef.current = simTime;
      renderSliceWorld(ctx, worldRef.current, trailsRef.current, simTime);
    },
  });
  void stageSimRef;

  return (
    <div className="flex flex-col items-center gap-2.5 w-full select-none">
      {/* Mode & Live Telemetry Strip */}
      <div className="w-full max-w-[720px] flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 border border-[#2d1c22] bg-[#0b0608]/95 text-xs">
        <div className="flex items-center gap-1.5">
          {(["classic", "blitz"] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => {
                sfx.click();
                resetRun(m, 1);
              }}
              className={`px-2 py-0.5 text-[10px] border font-bold cursor-pointer ${
                mode === m
                  ? "border-[#f43f5e] text-[#f43f5e] bg-[#f43f5e]/15"
                  : "border-[#2e2025] text-[#858585] hover:text-[#ededed]"
              }`}
            >
              {m === "classic" ? "CLASSIC (3 MISS)" : "60s BLITZ"}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-3 text-[11px] font-bold tabular-nums">
          <span className="text-[#facc15]">SCORE {hud.score}</span>
          {mode === "classic" ? (
            <span className="flex items-center gap-1">
              {[0, 1, 2].map((idx) => (
                <span
                  key={idx}
                  className={`inline-block w-2.5 h-2.5 border ${
                    idx < hud.lives
                      ? "border-[#f43f5e] bg-[#f43f5e]"
                      : "border-[#3f252c] bg-transparent"
                  }`}
                />
              ))}
            </span>
          ) : (
            <span className={hud.timeLeft <= 10 ? "text-[#f43f5e] animate-pulse" : "text-[#38bdf8]"}>
              {hud.timeLeft}s
            </span>
          )}
          {hud.buff && (
            <span className="px-1.5 py-0.5 text-[9px] border border-[#f5c451] text-[#f5c451] bg-[#f5c451]/15">
              {hud.buff}
            </span>
          )}
          <button
            type="button"
            onClick={() => setPaused((p) => !p)}
            className="px-2 py-0.5 text-[10px] border border-[#2e2025] text-[#a3a3a3] hover:text-[#ededed] cursor-pointer"
          >
            {paused ? "[ RESUME ]" : "[ PAUSE ]"}
          </button>
        </div>
      </div>

      {/* Main Slicing Canvas */}
      <div className="relative flex justify-center w-full px-3.5 sm:px-0">
        <canvas
          ref={canvasRef}
          style={{ aspectRatio: `${SLICE_W} / ${SLICE_H}` }}
          className="touch-none select-none [-webkit-touch-callout:none] border border-[#2d1c22] bg-[#090507] cursor-crosshair w-[min(100%,var(--inkwell-arcade-wide-max),calc(var(--inkwell-arcade-wide-dvh)*640/440))]"
          aria-label="Slice Arc canvas"
        />

        {paused && phase === "playing" && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/75 gap-3">
            <div className="text-sm font-bold tracking-widest text-[#facc15]">[ PAUSED ]</div>
            <button
              type="button"
              onClick={() => setPaused(false)}
              className="px-4 py-1.5 text-xs font-bold border border-[#f43f5e] text-[#f43f5e] hover:bg-[#f43f5e]/15 cursor-pointer"
            >
              [ RESUME SLICE ]
            </button>
          </div>
        )}

        {phase === "p1done" && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/85 gap-3 p-4 text-center">
            <div className="text-xs text-[#a3a3a3]">PLAYER 1 FINISHED</div>
            <div className="text-xl font-bold text-[#facc15] tabular-nums">{hud.p1Score} PTS</div>
            <button
              type="button"
              onClick={() => resetRun(mode, 2)}
              className="px-4 py-2 text-xs font-bold border border-[#f43f5e] text-[#f43f5e] hover:bg-[#f43f5e]/15 cursor-pointer"
            >
              [ START PLAYER 2 RUN ]
            </button>
          </div>
        )}
      </div>

      <div className="text-[10px] text-[#858585] text-center">
        DRAG OR SWIPE TO SLICE · AVOID CRIMSON IRON MINES · KEYS 1–4 OR ARROWS FOR QUICK SLASHES
      </div>
    </div>
  );
}

function renderSliceWorld(
  ctx: CanvasRenderingContext2D,
  w: SliceWorld,
  trails: Map<number, BladePoint[]>,
  simTime: number,
): void {
  const frozen = w.timeSec < w.freezeUntil;
  const frenzy = w.timeSec < w.frenzyUntil;

  // Obsidian backdrop
  ctx.fillStyle = frozen ? "#061019" : frenzy ? "#120906" : "#090507";
  ctx.fillRect(0, 0, SLICE_W, SLICE_H);

  // Architectural hairline grid
  ctx.strokeStyle = frozen ? "rgba(56,189,248,0.08)" : "rgba(255,255,255,0.035)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = 40; x < SLICE_W; x += 40) {
    ctx.moveTo(x, 0);
    ctx.lineTo(x, SLICE_H);
  }
  for (let y = 40; y < SLICE_H; y += 40) {
    ctx.moveTo(0, y);
    ctx.lineTo(SLICE_W, y);
  }
  ctx.stroke();

  // Decaying ink/juice splatters on background
  for (const sp of w.splatters) {
    ctx.save();
    ctx.globalAlpha = Math.max(0, sp.alpha);
    ctx.fillStyle = sp.color;
    ctx.beginPath();
    ctx.arc(sp.x, sp.y, sp.r, 0, Math.PI * 2);
    ctx.fill();
    for (const d of sp.dots) {
      ctx.beginPath();
      ctx.arc(sp.x + d.dx, sp.y + d.dy, d.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  // Bisected halves
  for (const h of w.halves) {
    const fade = Math.max(0, 1 - h.life / h.maxLife);
    ctx.save();
    ctx.globalAlpha = fade;
    ctx.translate(h.x, h.y);
    ctx.rotate(h.rot);
    ctx.beginPath();
    ctx.arc(0, 0, h.r, h.side === 1 ? 0 : Math.PI, h.side === 1 ? Math.PI : Math.PI * 2);
    ctx.closePath();
    ctx.fillStyle = h.rindColor;
    ctx.fill();
    ctx.beginPath();
    ctx.arc(0, 0, h.r * 0.8, h.side === 1 ? 0 : Math.PI, h.side === 1 ? Math.PI : Math.PI * 2);
    ctx.closePath();
    ctx.fillStyle = h.pulpColor;
    ctx.fill();
    ctx.restore();
  }

  // Active flying targets
  for (const t of w.targets) {
    if (t.sliced) continue;
    ctx.save();
    ctx.translate(t.x, t.y);
    ctx.rotate(t.rot);

    if (t.kind === "bomb") {
      // Spiked obsidian iron mine (distinct danger silhouette — no Halfbrick art)
      ctx.fillStyle = "#18181b";
      ctx.strokeStyle = "#f43f5e";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(0, 0, t.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      for (let k = 0; k < 8; k++) {
        const a = (k * Math.PI) / 4;
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * (t.r - 2), Math.sin(a) * (t.r - 2));
        ctx.lineTo(Math.cos(a) * (t.r + 6), Math.sin(a) * (t.r + 6));
        ctx.stroke();
      }
      const pulse = 0.55 + 0.45 * Math.sin(simTime * 14);
      ctx.fillStyle = `rgba(244, 63, 94, ${pulse})`;
      ctx.beginPath();
      ctx.arc(0, 0, t.r * 0.36, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "#fef2f2";
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(-5, -5);
      ctx.lineTo(5, 5);
      ctx.moveTo(5, -5);
      ctx.lineTo(-5, 5);
      ctx.stroke();
    } else {
      // Crisp outer halo ring for special targets (ice / frenzy / dragon)
      if (t.kind === "ice" || t.kind === "frenzy" || t.kind === "dragon") {
        ctx.strokeStyle = t.rindColor;
        ctx.globalAlpha = 0.45 + 0.3 * Math.sin(simTime * 10);
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(0, 0, t.r + 5, 0, Math.PI * 2);
        ctx.stroke();
        ctx.globalAlpha = 1;
      }

      // Soft drop shadow behind fruit for depth
      ctx.fillStyle = "rgba(0, 0, 0, 0.35)";
      ctx.beginPath();
      ctx.arc(3, 5, t.r, 0, Math.PI * 2);
      ctx.fill();

      // Outer rind with directional depth
      ctx.fillStyle = t.rindColor;
      ctx.beginPath();
      ctx.arc(0, 0, t.r, 0, Math.PI * 2);
      ctx.fill();

      // Inner pith ring
      ctx.fillStyle = "#fafaf9";
      ctx.beginPath();
      ctx.arc(0, 0, t.r * 0.86, 0, Math.PI * 2);
      ctx.fill();

      // Juicy radially-lit pulp core
      const pulpGrad = ctx.createRadialGradient(-t.r * 0.25, -t.r * 0.25, t.r * 0.1, 0, 0, t.r * 0.8);
      pulpGrad.addColorStop(0, "#ffffff");
      pulpGrad.addColorStop(0.22, t.pulpColor);
      pulpGrad.addColorStop(1, t.rindColor);
      ctx.fillStyle = pulpGrad;
      ctx.beginPath();
      ctx.arc(0, 0, t.r * 0.77, 0, Math.PI * 2);
      ctx.fill();

      // Radial botanical segments / seeds
      ctx.strokeStyle = "rgba(255,255,255,0.34)";
      ctx.lineWidth = 1.2;
      for (let s = 0; s < 6; s++) {
        const a = (s * Math.PI) / 3;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(Math.cos(a) * t.r * 0.73, Math.sin(a) * t.r * 0.73);
        ctx.stroke();
      }
      ctx.fillStyle = t.seedColor;
      for (let s = 0; s < 6; s++) {
        const a = (s * Math.PI) / 3 + Math.PI / 6;
        ctx.beginPath();
        ctx.ellipse(Math.cos(a) * t.r * 0.44, Math.sin(a) * t.r * 0.44, 3.1, 1.9, a, 0, Math.PI * 2);
        ctx.fill();
      }

      // Glossy wet specular crescent highlight
      ctx.fillStyle = "rgba(255, 255, 255, 0.48)";
      ctx.beginPath();
      ctx.ellipse(-t.r * 0.3, -t.r * 0.32, t.r * 0.28, t.r * 0.14, -0.6, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  // Juice droplet particles
  for (const p of w.particles) {
    const alpha = Math.max(0, 1 - p.life / p.maxLife);
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.fillStyle = p.color;
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // Tapered obsidian-steel & brushed-gold blade trails
  for (const pts of trails.values()) {
    if (pts.length < 2) continue;
    for (let i = 1; i < pts.length; i++) {
      const ratio = i / (pts.length - 1);
      const a = pts[i - 1];
      const b = pts[i];
      ctx.strokeStyle = `rgba(245, 196, 81, ${ratio * 0.85})`;
      ctx.lineWidth = 2 + ratio * 7;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();

      ctx.strokeStyle = `rgba(254, 249, 195, ${ratio})`;
      ctx.lineWidth = 1 + ratio * 3.2;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }
  }

  // Floating combo/crit popups
  ctx.font = "700 13px monospace";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  for (const pop of w.popups) {
    const alpha = Math.max(0, 1 - pop.life / pop.maxLife);
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.fillStyle = "#070707";
    ctx.fillText(pop.text, pop.x + 1, pop.y + 1);
    ctx.fillStyle = pop.color;
    ctx.fillText(pop.text, pop.x, pop.y);
    ctx.restore();
  }

  // Brief impact flash overlay
  if (w.flashAlpha > 0.01) {
    ctx.save();
    ctx.globalAlpha = w.flashAlpha;
    ctx.fillStyle = w.flashColor;
    ctx.fillRect(0, 0, SLICE_W, SLICE_H);
    ctx.restore();
  }
}
