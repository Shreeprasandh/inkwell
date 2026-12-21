"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { GameComponentProps } from "@/lib/ai/types";
import { emitAsciiFx, emitHudState } from "@/lib/ascii/fx";
import { useCanvasStage } from "@/lib/ascii/useCanvasStage";
import { getMatchRng } from "@/lib/games/rng";
import {
  createCrossWorld,
  CROSS_COLS,
  CROSS_H,
  CROSS_TILE,
  CROSS_VISIBLE_ROWS,
  CROSS_W,
  hopCross,
  stepCrossWorld,
  type CrossEvent,
  type CrossStrip,
  type CrossWorld,
} from "@/lib/games/signalCrossEngine";
import { useSwipeGesture } from "@/lib/input/useSwipeGesture";
import { triggerHaptic, useWakeLock } from "@/lib/platform/device";
import { sfx } from "@/lib/sound/sfx";

export function SignalCrossGame({
  config,
  onStatusChange,
  onMatchEnd,
  onScoreChange,
}: GameComponentProps) {
  const [phase, setPhase] = useState<"playing" | "p1done" | "over">("playing");
  const [paused, setPaused] = useState(false);
  const [hud, setHud] = useState({
    score: 0,
    rows: 0,
    tokens: 0,
    p1Score: 0,
    player: 1 as 1 | 2,
    reason: "",
  });

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [initState] = useState(() => {
    const rng = getMatchRng("signal-cross-p1");
    return { rng, world: createCrossWorld(config.difficulty, rng) };
  });
  const rngRef = useRef<() => number>(initState.rng);
  const worldRef = useRef<CrossWorld>(initState.world);
  const phaseRef = useRef<"playing" | "p1done" | "over">("playing");
  const pausedRef = useRef(false);
  const playerRef = useRef<1 | 2>(1);
  const p1ScoreRef = useRef(0);
  const lastHudSyncRef = useRef(0);

  useWakeLock(phase === "playing" && !paused);

  const syncHud = useCallback(
    (w: CrossWorld) => {
      setHud({
        score: w.score,
        rows: w.maxRow,
        tokens: w.tokens,
        p1Score: p1ScoreRef.current,
        player: playerRef.current,
        reason: w.overReason,
      });
      onScoreChange?.(w.score);
    },
    [onScoreChange],
  );

  const handleEvents = useCallback(
    (events: CrossEvent[]) => {
      const w = worldRef.current;
      for (const ev of events) {
        if (ev.type === "hop") {
          sfx.click();
          triggerHaptic(5);
        } else if (ev.type === "token") {
          sfx.coinStreak(w.tokens % 8, 0);
          triggerHaptic(8);
        } else if (ev.type === "train-warn") {
          sfx.sonar();
        } else if (ev.type === "gameover") {
          sfx.explosion();
          emitAsciiFx("explosion", { label: ev.label, shake: true });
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
              onMatchEnd?.({ kind: w.maxRow >= 30 ? "win" : "lose", score: w.score });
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
      rngRef.current = getMatchRng(`signal-cross-p${forPlayer}`);
      worldRef.current = createCrossWorld(config.difficulty, rngRef.current);
      phaseRef.current = "playing";
      pausedRef.current = false;
      setPhase("playing");
      setPaused(false);
      syncHud(worldRef.current);
    },
    [config.difficulty, syncHud],
  );

  const doHop = useCallback(
    (dir: "up" | "down" | "left" | "right") => {
      if (phaseRef.current !== "playing" || pausedRef.current) return;
      const evs = hopCross(worldRef.current, dir, rngRef.current);
      if (evs.length > 0) {
        handleEvents(evs);
        syncHud(worldRef.current);
      }
    },
    [handleEvents, syncHud],
  );

  useSwipeGesture(canvasRef, {
    enabled: phase === "playing" && !paused,
    onSwipe: (dir) => {
      doHop(dir);
    },
    onTap: () => {
      // Simple tap/click hops cleanly forward (swipes handle all 4 directions without double-firing!)
      doHop("up");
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

      if (key === "arrowup" || key === "w" || key === " ") {
        e.preventDefault();
        doHop("up");
      } else if (key === "arrowdown" || key === "s") {
        e.preventDefault();
        doHop("down");
      } else if (key === "arrowleft" || key === "a") {
        e.preventDefault();
        doHop("left");
      } else if (key === "arrowright" || key === "d") {
        e.preventDefault();
        doHop("right");
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [doHop, startRun]);

  useEffect(() => {
    if (paused && phase === "playing") onStatusChange("PAUSED · PRESS P TO RESUME");
    else if (phase === "p1done") onStatusChange(`P1 SCORED ${hud.p1Score} · PASS TO PLAYER 2`);
    else if (phase === "over") onStatusChange(`${hud.reason || "CROSSING ENDED"} · SCORE ${hud.score}`);
    else onStatusChange(`LANE ${hud.rows} · TOKENS ${hud.tokens} · SCORE ${hud.score}`);

    emitHudState({
      intensity: Math.min(1, hud.rows / 60),
      combo: hud.tokens,
      buff: null,
      urgent: false,
    });
  }, [hud, onStatusChange, paused, phase]);

  useCanvasStage(canvasRef, {
    width: CROSS_W,
    height: CROSS_H,
    paused: paused || phase !== "playing",
    fixedStep: 1 / 60,
    onFixedStep: (fixedDt) => {
      if (phaseRef.current !== "playing" || pausedRef.current) return;
      const w = worldRef.current;
      const evs = stepCrossWorld(w, fixedDt, rngRef.current);
      if (evs.length > 0) {
        handleEvents(evs);
        syncHud(w);
      } else if (w.timeSec - lastHudSyncRef.current >= 0.14) {
        lastHudSyncRef.current = w.timeSec;
        syncHud(w);
      }
    },
    onFrame: (ctx) => {
      renderSignalCross(ctx, worldRef.current);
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
            LANES <strong className="text-emerald-300">{hud.rows}</strong>
          </span>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-slate-400">
            TOKENS <strong className="text-yellow-300">{hud.tokens}</strong>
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

      {/* Crossing Viewport */}
      <div className="relative w-[min(100%,var(--inkwell-arcade-tall-max),calc(var(--inkwell-arcade-tall-dvh)*468/624))]">
        <canvas
          ref={canvasRef}
          className="block w-full cursor-pointer touch-none rounded-xl border border-white/15 bg-[#080d14] shadow-2xl"
          style={{ aspectRatio: `${CROSS_W} / ${CROSS_H}` }}
        />

        {paused && phase === "playing" && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 rounded-xl bg-[#080d14]/82 backdrop-blur-[2px]">
            <div className="font-mono text-xs tracking-[0.25em] text-amber-300 uppercase">
              CROSSING PAUSED
            </div>
            <button
              type="button"
              onClick={togglePause}
              className="rounded-md border border-amber-400/50 bg-amber-400/15 px-4 py-1.5 font-mono text-xs font-semibold text-amber-200 hover:bg-amber-400/25"
            >
              RESUME HOP
            </button>
          </div>
        )}

        {phase === "p1done" && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 rounded-xl bg-[#080d14]/86 p-6 text-center backdrop-blur-[2px]">
            <div className="font-mono text-xs tracking-[0.22em] text-amber-300 uppercase">
              PLAYER 1 FINISHED
            </div>
            <div className="font-mono text-2xl font-bold text-white">{hud.p1Score} PTS</div>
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
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 rounded-xl bg-[#080d14]/86 p-6 text-center backdrop-blur-[2px]">
            <div className="font-mono text-xs tracking-[0.22em] text-rose-300 uppercase">
              {hud.reason || "CROSSING ENDED"}
            </div>
            {config.opponent === "friend" ? (
              <div className="font-mono text-lg font-bold text-white">
                P1 {hud.p1Score} — P2 {hud.score}
              </div>
            ) : (
              <div className="font-mono text-2xl font-bold text-white">{hud.score} PTS</div>
            )}
            <div className="font-mono text-xs text-slate-400">
              {hud.rows} lanes crossed · {hud.tokens} gold tokens
            </div>
            <button
              type="button"
              onClick={() => startRun(1)}
              className="mt-1 rounded-md border border-amber-400/50 bg-amber-400/15 px-4 py-1.5 font-mono text-xs font-semibold tracking-wider text-amber-200 hover:bg-amber-400/25"
            >
              CROSS AGAIN
            </button>
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 font-mono text-[10px] text-slate-400">
        <span>TAP / SPACE: HOP FORWARD · SWIPE OR WASD: ALL DIRECTIONS</span>
        <span>WATCH FLASHING RED RAIL BEACONS</span>
      </div>
    </div>
  );
}

function rowToScreenY(row: number, camRow: number): number {
  return CROSS_H - (row - camRow + 1) * CROSS_TILE;
}

function renderSignalCross(ctx: CanvasRenderingContext2D, w: CrossWorld) {
  ctx.fillStyle = "#080d14";
  ctx.fillRect(0, 0, CROSS_W, CROSS_H);

  const minRow = Math.floor(w.camRow) - 1;
  const maxRow = minRow + CROSS_VISIBLE_ROWS + 3;

  // Draw strips top-to-bottom (higher world row first for crisp 2.5D overlap!)
  for (let r = maxRow; r >= minRow; r--) {
    const strip = w.strips.get(r);
    if (!strip) continue;
    const sy = rowToScreenY(r, w.camRow);
    drawStripBase(ctx, strip, sy, w.timeSec);
  }

  // Draw movers, obstacles, tokens, and player in back-to-front row order
  const playerDrawRow =
    w.hopTimer > 0
      ? w.hopFromRow + (w.hopToRow - w.hopFromRow) * (1 - w.hopTimer / w.hopDur)
      : w.row;

  for (let r = maxRow; r >= minRow; r--) {
    const strip = w.strips.get(r);
    if (strip) {
      const sy = rowToScreenY(r, w.camRow);
      drawStripEntities(ctx, strip, sy, w.timeSec);
    }
    if (Math.round(playerDrawRow) === r) {
      drawHopperAvatar(ctx, w, playerDrawRow);
    }
  }
}

function drawStripBase(
  ctx: CanvasRenderingContext2D,
  s: CrossStrip,
  sy: number,
  clock: number,
) {
  if (s.kind === "plaza") {
    ctx.fillStyle = s.row % 2 === 0 ? "#13221d" : "#162922";
    ctx.fillRect(0, sy, CROSS_W, CROSS_TILE);
    ctx.fillStyle = "rgba(52, 211, 153, 0.06)";
    for (let c = 0; c < CROSS_COLS; c++) {
      if ((c + s.row) % 2 === 0) {
        ctx.fillRect(c * CROSS_TILE + 2, sy + 2, CROSS_TILE - 4, CROSS_TILE - 4);
      }
    }
    // Subtle stone curb edge at bottom of strip
    ctx.fillStyle = "#0b1512";
    ctx.fillRect(0, sy + CROSS_TILE - 3, CROSS_W, 3);
  } else if (s.kind === "road") {
    ctx.fillStyle = "#181e2a";
    ctx.fillRect(0, sy, CROSS_W, CROSS_TILE);
    ctx.fillStyle = "rgba(226, 232, 240, 0.2)";
    for (let x = 14; x < CROSS_W; x += 48) {
      ctx.fillRect(x, sy + CROSS_TILE / 2 - 1.5, 22, 3);
    }
    ctx.fillStyle = "#0e121b";
    ctx.fillRect(0, sy + CROSS_TILE - 2, CROSS_W, 2);
  } else if (s.kind === "river") {
    ctx.fillStyle = "#0a2235";
    ctx.fillRect(0, sy, CROSS_W, CROSS_TILE);
    // Animated water ripple streaks
    ctx.fillStyle = "rgba(56, 189, 248, 0.16)";
    const shift = (clock * 28 * s.dir) % 64;
    for (let x = -64; x < CROSS_W + 64; x += 64) {
      ctx.fillRect(x + shift, sy + 14, 24, 3);
      ctx.fillRect(x + shift + 28, sy + 34, 18, 3);
    }
  } else if (s.kind === "rail") {
    ctx.fillStyle = "#13141c";
    ctx.fillRect(0, sy, CROSS_W, CROSS_TILE);
    // Wooden/steel sleepers
    ctx.fillStyle = "#2b2520";
    for (let x = 6; x < CROSS_W; x += 18) {
      ctx.fillRect(x, sy + 7, 7, CROSS_TILE - 14);
    }
    // Twin gleaming steel rails
    ctx.fillStyle = "#94a3b8";
    ctx.fillRect(0, sy + 13, CROSS_W, 3.5);
    ctx.fillRect(0, sy + CROSS_TILE - 16.5, CROSS_W, 3.5);

    // Flashing red crossing signal beacons during 1.35s warning!
    if (s.railWarning || s.railTrainActive) {
      const blink = Math.floor(clock * 14) % 2 === 0;
      ctx.fillStyle = blink ? "#fb7185" : "#881337";
      ctx.beginPath();
      ctx.arc(14, sy + CROSS_TILE / 2, 7, 0, Math.PI * 2);
      ctx.arc(CROSS_W - 14, sy + CROSS_TILE / 2, 7, 0, Math.PI * 2);
      ctx.fill();
      if (s.railWarning) {
        ctx.fillStyle = "rgba(244, 63, 94, 0.12)";
        ctx.fillRect(0, sy, CROSS_W, CROSS_TILE);
      }
    }
  }
}

function drawStripEntities(
  ctx: CanvasRenderingContext2D,
  s: CrossStrip,
  sy: number,
  clock: number,
) {
  // Carved obsidian plaza bollards / stylized cypress pillars
  for (const col of s.blockedCols) {
    const cx = col * CROSS_TILE + CROSS_TILE / 2;
    const cy = sy + CROSS_TILE / 2;
    ctx.fillStyle = "rgba(0,0,0,0.45)";
    ctx.beginPath();
    ctx.ellipse(cx + 2, cy + 12, 16, 8, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#064e3b";
    ctx.strokeStyle = "#34d399";
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.roundRect(cx - 14, cy - 18, 28, 28, 6);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = "#10b981";
    ctx.beginPath();
    ctx.roundRect(cx - 10, cy - 22, 20, 14, 4);
    ctx.fill();
  }

  // Movers: River Pontoons, 2.5D Extruded Cars/Trucks, Silver Bullet Express Train
  for (const m of s.movers) {
    if (m.kind === "raft") {
      ctx.fillStyle = "#5c2d16";
      ctx.strokeStyle = "#d97706";
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.roundRect(m.x, sy + 9, m.w, CROSS_TILE - 18, 6);
      ctx.fill();
      ctx.stroke();
      // Deck plank slats
      ctx.strokeStyle = "rgba(245, 215, 150, 0.25)";
      ctx.lineWidth = 1.2;
      for (let lx = m.x + 14; lx < m.x + m.w - 8; lx += 16) {
        ctx.beginPath();
        ctx.moveTo(lx, sy + 11);
        ctx.lineTo(lx, sy + CROSS_TILE - 11);
        ctx.stroke();
      }
    } else if (m.kind === "train") {
      // Sleek armored bullet express train!
      ctx.fillStyle = "#1e293b";
      ctx.strokeStyle = "#f8fafc";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(m.x, sy + 5, m.w, CROSS_TILE - 12, 6);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = "#38bdf8";
      for (let wx = m.x + 18; wx < m.x + m.w - 24; wx += 26) {
        ctx.fillRect(wx, sy + 12, 16, 12);
      }
      // Bright headlamp cone at leading nose
      const noseX = s.dir === 1 ? m.x + m.w : m.x;
      ctx.fillStyle = "rgba(254, 240, 138, 0.25)";
      ctx.beginPath();
      ctx.moveTo(noseX, sy + 10);
      ctx.lineTo(noseX + s.dir * 75, sy);
      ctx.lineTo(noseX + s.dir * 75, sy + CROSS_TILE);
      ctx.lineTo(noseX, sy + CROSS_TILE - 10);
      ctx.closePath();
      ctx.fill();
    } else {
      // 2.5D Extruded Vehicle with roof cabin, headlight glow & shadow
      ctx.fillStyle = "rgba(0,0,0,0.45)";
      ctx.beginPath();
      ctx.roundRect(m.x + 2, sy + 12, m.w, CROSS_TILE - 16, 6);
      ctx.fill();

      // Lower chassis
      ctx.fillStyle = m.color;
      ctx.strokeStyle = "rgba(255,255,255,0.22)";
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.roundRect(m.x, sy + 8, m.w, CROSS_TILE - 18, 7);
      ctx.fill();
      ctx.stroke();

      // Raised cabin roof
      ctx.fillStyle = "rgba(15, 23, 42, 0.72)";
      ctx.beginPath();
      ctx.roundRect(m.x + 9, sy + 5, m.w - 18, CROSS_TILE - 24, 4);
      ctx.fill();

      // Headlights & red taillights
      const frontX = s.dir === 1 ? m.x + m.w - 3 : m.x;
      const rearX = s.dir === 1 ? m.x : m.x + m.w - 3;
      ctx.fillStyle = "#fef08a";
      ctx.fillRect(frontX, sy + 12, 3, 6);
      ctx.fillRect(frontX, sy + CROSS_TILE - 20, 3, 6);
      ctx.fillStyle = "#ef4444";
      ctx.fillRect(rearX, sy + 12, 3, 6);
      ctx.fillRect(rearX, sy + CROSS_TILE - 20, 3, 6);
    }
  }

  // Collectible Gold Transit Token
  if (!s.tokenTaken && s.tokenCol >= 0) {
    const tx = s.tokenCol * CROSS_TILE + CROSS_TILE / 2;
    const ty = sy + CROSS_TILE / 2 + Math.sin(clock * 6 + s.row) * 3;
    ctx.fillStyle = "#f59e0b";
    ctx.strokeStyle = "#fef08a";
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.arc(tx, ty, 8, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }
}

function drawHopperAvatar(
  ctx: CanvasRenderingContext2D,
  w: CrossWorld,
  drawRow: number,
) {
  const sy = rowToScreenY(drawRow, w.camRow) + CROSS_TILE / 2;
  const hopFrac = w.hopTimer > 0 ? 1 - w.hopTimer / w.hopDur : 0;
  const arcY = w.hopTimer > 0 ? Math.sin(hopFrac * Math.PI) * 18 : 0;
  const stretch = w.hopTimer > 0 ? 1 + Math.sin(hopFrac * Math.PI) * 0.16 : 1;

  // Ground shadow
  ctx.fillStyle = "rgba(0, 0, 0, 0.5)";
  ctx.beginPath();
  ctx.ellipse(w.px, sy + 10, 14 / stretch, 7 / stretch, 0, 0, Math.PI * 2);
  ctx.fill();

  // Tactile Inkwell Gold & Obsidian Courier Bot (100% original geometric silhouette!)
  ctx.save();
  ctx.translate(w.px, sy - arcY);
  ctx.scale(1 / Math.sqrt(stretch), stretch);

  // Extruded cube body
  ctx.fillStyle = "#182132";
  ctx.strokeStyle = "#f5d796";
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.roundRect(-13, -15, 26, 26, 7);
  ctx.fill();
  ctx.stroke();

  // Glowing golden roof crest & directional visor
  ctx.fillStyle = "#f59e0b";
  ctx.beginPath();
  ctx.roundRect(-8, -19, 16, 7, 3);
  ctx.fill();

  const vx = w.facing === "left" ? -10 : w.facing === "right" ? 2 : -6;
  const vy = w.facing === "down" ? 2 : -9;
  ctx.fillStyle = "#38bdf8";
  ctx.fillRect(vx, vy, w.facing === "left" || w.facing === "right" ? 8 : 12, 5);
  ctx.restore();
}
