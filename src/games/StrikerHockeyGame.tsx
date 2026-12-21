"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { GameComponentProps, SeatNumber } from "@/lib/ai/types";
import { emitAsciiFx } from "@/lib/ascii/fx";
import { useCanvasStage } from "@/lib/ascii/useCanvasStage";
import {
  clampMalletTarget,
  computeHockeyAiTarget,
  createInitialHockeyWorld,
  GOAL_HALF_W,
  GOAL_LEFT,
  GOAL_RIGHT,
  HOCKEY_H,
  HOCKEY_W,
  MALLET_R,
  PUCK_R,
  stepHockeyWorld,
  type HockeyWorld,
} from "@/lib/games/strikerHockeyEngine";
import { useRemoteGameSync } from "@/lib/net/useRemoteGameSync";
import { triggerHaptic, useWakeLock } from "@/lib/platform/device";
import { sfx } from "@/lib/sound/sfx";

interface HockeyNetSnapshot {
  v: 1;
  px: number;
  py: number;
  pvx: number;
  pvy: number;
  m0x: number;
  m0y: number;
  m1x: number;
  m1y: number;
  scores: [number, number];
  targetGoals: number;
  goalPauseSec: number;
  winnerIdx: 0 | 1 | null;
}

type HockeyIntent =
  | { type: "MOVE_PADDLE"; x: number; y: number }
  | { type: "SET_TARGET"; targetGoals: number };

export function StrikerHockeyGame({ config, remote, onMatchEnd, onStatusChange, onScoreChange }: GameComponentProps) {
  const isHost = !remote || remote.role === "host";
  const localSeatNum = remote?.localSeat ?? 1;
  const localIdx: 0 | 1 = localSeatNum === 2 ? 1 : 0;
  const isSpectator = Boolean(remote && localSeatNum > 2);

  const [scores, setScores] = useState<[number, number]>([0, 0]);
  const [targetGoals, setTargetGoals] = useState(7);
  const [hasScored, setHasScored] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const worldRef = useRef<HockeyWorld>(createInitialHockeyWorld(7));
  const target0Ref = useRef<{ x: number; y: number }>({ x: HOCKEY_W / 2, y: HOCKEY_H - 96 });
  const target1Ref = useRef<{ x: number; y: number }>({ x: HOCKEY_W / 2, y: 96 });
  const activePointersRef = useRef<Map<number, 0 | 1>>(new Map());
  const keysRef = useRef<Record<string, boolean>>({});
  const lastPushRef = useRef(0);
  const lastIntentRef = useRef(0);
  const mountedRef = useRef(true);
  const endFiredRef = useRef(false);
  const guestHandlerRef = useRef<(act: HockeyIntent, fromSeat: SeatNumber) => void>(() => {});

  useWakeLock(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) {
        return;
      }
      if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.code)) {
        e.preventDefault();
      }
      keysRef.current[e.code] = true;
    };
    const onKeyUp = (e: KeyboardEvent) => {
      keysRef.current[e.code] = false;
    };
    const clearKeys = () => {
      keysRef.current = {};
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", clearKeys);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", clearKeys);
    };
  }, []);

  const getSeatLabel = useCallback(
    (idx: 0 | 1): string => {
      if (remote) {
        if (idx === localIdx && !isSpectator) return "YOU";
        const s = remote.seats.find((x) => x.seat === idx + 1);
        return s?.connected && s.name ? s.name.slice(0, 10).toUpperCase() : `P${idx + 1}`;
      }
      if (config.opponent === "friend") return `PLAYER ${idx + 1}`;
      return idx === 0 ? "YOU" : "LUNA";
    },
    [remote, localIdx, isSpectator, config.opponent],
  );

  const checkMatchEnd = useCallback(
    (w: HockeyWorld) => {
      onScoreChange?.(w.scores[localIdx]);
      if (w.winnerIdx === null || endFiredRef.current) return;
      endFiredRef.current = true;
      const won = w.winnerIdx === localIdx || (!remote && config.opponent === "friend");
      if (won) {
        emitAsciiFx("win");
        sfx.win();
      } else {
        sfx.lose();
      }
      onMatchEnd?.({
        kind: won ? "win" : "lose",
        score: w.scores[localIdx] * 100 - w.scores[1 - localIdx] * 25,
        winnerSeat: ((w.winnerIdx + 1) as SeatNumber),
      });
    },
    [localIdx, onScoreChange, remote, config.opponent, onMatchEnd],
  );

  const buildNetSnapshot = (): HockeyNetSnapshot => {
    const w = worldRef.current;
    return {
      v: 1,
      px: Math.round(w.px * 10) / 10,
      py: Math.round(w.py * 10) / 10,
      pvx: Math.round(w.pvx),
      pvy: Math.round(w.pvy),
      m0x: Math.round(w.m0x * 10) / 10,
      m0y: Math.round(w.m0y * 10) / 10,
      m1x: Math.round(w.m1x * 10) / 10,
      m1y: Math.round(w.m1y * 10) / 10,
      scores: [w.scores[0], w.scores[1]],
      targetGoals: w.targetGoals,
      goalPauseSec: Math.round(w.goalPauseSec * 100) / 100,
      winnerIdx: w.winnerIdx,
    };
  };

  const { pushState, sendIntent } = useRemoteGameSync<HockeyNetSnapshot, HockeyIntent>({
    gameId: "striker-hockey",
    remote,
    getSnapshot: buildNetSnapshot,
    applySnapshot: (next) => {
      if (!mountedRef.current || next?.v !== 1) return;
      const w = worldRef.current;
      w.px = next.px;
      w.py = next.py;
      w.pvx = next.pvx;
      w.pvy = next.pvy;
      w.m0x = next.m0x;
      w.m0y = next.m0y;
      // Only overwrite local P2 target if we aren't actively dragging locally
      if (isSpectator || localIdx === 0) {
        w.m1x = next.m1x;
        w.m1y = next.m1y;
      }
      w.targetGoals = next.targetGoals;
      w.goalPauseSec = next.goalPauseSec;
      w.winnerIdx = next.winnerIdx;
      if (w.scores[0] !== next.scores[0] || w.scores[1] !== next.scores[1]) {
        w.scores = [next.scores[0], next.scores[1]];
        setScores([next.scores[0], next.scores[1]]);
        setHasScored(next.scores[0] > 0 || next.scores[1] > 0);
      }
      setTargetGoals(next.targetGoals);
      checkMatchEnd(w);
    },
    onGuestIntent: (act, fromSeat) => guestHandlerRef.current(act, fromSeat),
  });

  useEffect(() => {
    const label =
      scores[0] === 0 && scores[1] === 0
        ? `FIRST TO ${targetGoals} GOALS · DRAG MALLET OR USE ARROWS/WASD`
        : `${getSeatLabel(0)} ${scores[0]} — ${scores[1]} ${getSeatLabel(1)} (FIRST TO ${targetGoals})`;
    onStatusChange(label);
  }, [scores, targetGoals, getSeatLabel, onStatusChange]);

  const handleHostIntent = useCallback(
    (act: HockeyIntent, fromSeat: SeatNumber) => {
      if (!isHost) return;
      if (act.type === "SET_TARGET" && fromSeat === 1 && !hasScored) {
        const fresh = createInitialHockeyWorld(act.targetGoals);
        worldRef.current = fresh;
        target0Ref.current = { x: fresh.m0x, y: fresh.m0y };
        target1Ref.current = { x: fresh.m1x, y: fresh.m1y };
        setTargetGoals(act.targetGoals);
        setScores([0, 0]);
        endFiredRef.current = false;
        sfx.click();
        pushState(buildNetSnapshot());
        return;
      }
      if (act.type === "MOVE_PADDLE" && fromSeat === 2) {
        target1Ref.current = clampMalletTarget(1, act.x, act.y);
      }
    },
    [isHost, hasScored, pushState],
  );

  useEffect(() => {
    guestHandlerRef.current = handleHostIntent;
  }, [handleHostIntent]);

  // View flips board cleanly upside down when remote Seat 2 plays at bottom!
  const flipPerspective = Boolean(remote && !isSpectator && localIdx === 1);

  useCanvasStage(canvasRef, {
    width: HOCKEY_W,
    height: HOCKEY_H,
    paused: false,
    keysRef,
    onFrame: (ctx, dt, simTime) => {
      if (dt > 0 && isHost && worldRef.current.winnerIdx === null) {
        // Keyboard paddle driving
        const spd = 560 * dt;
        if (keysRef.current.ArrowLeft || keysRef.current.KeyA) target0Ref.current.x -= spd;
        if (keysRef.current.ArrowRight || keysRef.current.KeyD) target0Ref.current.x += spd;
        if (keysRef.current.ArrowUp || keysRef.current.KeyW) target0Ref.current.y -= spd;
        if (keysRef.current.ArrowDown || keysRef.current.KeyS) target0Ref.current.y += spd;
        target0Ref.current = clampMalletTarget(0, target0Ref.current.x, target0Ref.current.y);

        // AI opponent if solo vs Luna/Ollama (or remote Seat 2 disconnected)
        const remoteP2Connected = Boolean(remote?.seats.find((s) => s.seat === 2 && s.connected));
        if ((!remote && config.opponent !== "friend") || (remote && !remoteP2Connected)) {
          target1Ref.current = computeHockeyAiTarget(worldRef.current, config.difficulty);
        }

        const ev = stepHockeyWorld(worldRef.current, dt, target0Ref.current, target1Ref.current);
        if (ev.paddleHit) sfx.ballClack(600, ev.hitPan);
        if (ev.wallHit) sfx.railThud(450, ev.hitPan);
        if (ev.scoredBy !== null) {
          triggerHaptic(ev.scoredBy === localIdx ? [14, 18, 14] : 22);
          if (ev.scoredBy === localIdx) sfx.levelUp();
          else sfx.bust();
          const s = worldRef.current.scores;
          setScores([s[0], s[1]]);
          setHasScored(true);
          checkMatchEnd(worldRef.current);
          if (remote) pushState(buildNetSnapshot());
        } else if (remote && performance.now() - lastPushRef.current > 36) {
          lastPushRef.current = performance.now();
          pushState(buildNetSnapshot());
        }
      } else if (dt > 0 && !isHost && !isSpectator) {
        // Guest local responsive prediction on own mallet
        worldRef.current.m1x = target1Ref.current.x;
        worldRef.current.m1y = target1Ref.current.y;
      }

      drawHockeyRink(ctx, worldRef.current, {
        flipPerspective,
        simTime,
        scores,
      });
    },
  });

  const pointerToWorld = useCallback(
    (clientX: number, clientY: number): { x: number; y: number } | null => {
      const c = canvasRef.current;
      if (!c) return null;
      const r = c.getBoundingClientRect();
      if (!r.width || !r.height) return null;
      const nx = ((clientX - r.left) / r.width) * HOCKEY_W;
      const ny = ((clientY - r.top) / r.height) * HOCKEY_H;
      return flipPerspective ? { x: HOCKEY_W - nx, y: HOCKEY_H - ny } : { x: nx, y: ny };
    },
    [flipPerspective],
  );

  const drivePointer = (e: React.PointerEvent<HTMLCanvasElement>, pointerSeat: 0 | 1) => {
    const pt = pointerToWorld(e.clientX, e.clientY);
    if (!pt || isSpectator || worldRef.current.winnerIdx !== null) return;
    if (!remote) {
      if (config.opponent === "friend") {
        if (pointerSeat === 0) target0Ref.current = clampMalletTarget(0, pt.x, pt.y);
        else target1Ref.current = clampMalletTarget(1, pt.x, pt.y);
      } else {
        target0Ref.current = clampMalletTarget(0, pt.x, pt.y);
      }
      return;
    }
    const clamped = clampMalletTarget(localIdx, pt.x, pt.y);
    if (localIdx === 0) {
      target0Ref.current = clamped;
    } else {
      target1Ref.current = clamped;
      const now = performance.now();
      if (now - lastIntentRef.current > 32) {
        lastIntentRef.current = now;
        sendIntent({ type: "MOVE_PADDLE", x: clamped.x, y: clamped.y });
      }
    }
  };

  return (
    <div className="flex flex-col items-center gap-2 w-full">
      {/* Top Goals Strip */}
      <div className="w-full max-w-[460px] flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 border border-[#1d2c35] bg-[#070b0e]/95 text-xs">
        <div className="flex items-center gap-3 font-bold tabular-nums">
          <span className="text-[#38bdf8]">
            {getSeatLabel(0)}: <strong className="text-base">{scores[0]}</strong>
          </span>
          <span className="text-[#566773]">vs</span>
          <span className="text-[#f43f5e]">
            {getSeatLabel(1)}: <strong className="text-base">{scores[1]}</strong>
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          {!remote || isHost ? (
            <div className="flex border border-[#1d2c35]">
              {([5, 7, 9] as const).map((g) => (
                <button
                  key={g}
                  type="button"
                  disabled={hasScored}
                  onClick={() => {
                    if (remote) {
                      handleHostIntent({ type: "SET_TARGET", targetGoals: g }, 1);
                    } else {
                      const fresh = createInitialHockeyWorld(g);
                      worldRef.current = fresh;
                      target0Ref.current = { x: fresh.m0x, y: fresh.m0y };
                      target1Ref.current = { x: fresh.m1x, y: fresh.m1y };
                      setTargetGoals(g);
                      setScores([0, 0]);
                      sfx.click();
                    }
                  }}
                  className={`px-2 py-0.5 text-[10px] font-bold cursor-pointer disabled:cursor-default ${
                    targetGoals === g ? "bg-[#38bdf8]/20 text-[#38bdf8]" : "text-[#6b7d88]"
                  }`}
                >
                  FT{g}
                </button>
              ))}
            </div>
          ) : (
            <span className="text-[10px] font-bold text-[#94a3b8]">FT{targetGoals}</span>
          )}
          {!remote && config.opponent === "friend" && (
            <span className="text-[9px] px-1.5 py-0.5 border border-[#f5c451]/50 text-[#f5c451]">
              DUAL-TOUCH
            </span>
          )}
        </div>
      </div>

      {/* Rink Canvas */}
      <canvas
        ref={canvasRef}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          const pt = pointerToWorld(e.clientX, e.clientY);
          const seatForPtr: 0 | 1 = pt && pt.y < HOCKEY_H / 2 && !remote && config.opponent === "friend" ? 1 : 0;
          activePointersRef.current.set(e.pointerId, seatForPtr);
          drivePointer(e, seatForPtr);
        }}
        onPointerMove={(e) => {
          const seatForPtr = activePointersRef.current.get(e.pointerId);
          if (seatForPtr !== undefined) {
            drivePointer(e, seatForPtr);
          } else if (e.pointerType === "mouse" && !remote && config.opponent !== "friend") {
            drivePointer(e, 0);
          }
        }}
        onPointerUp={(e) => {
          activePointersRef.current.delete(e.pointerId);
          try {
            e.currentTarget.releasePointerCapture(e.pointerId);
          } catch {
            // Ignore
          }
        }}
        onPointerCancel={(e) => activePointersRef.current.delete(e.pointerId)}
        className="touch-none select-none border border-[#1e313d] bg-[#05090d] shadow-[0_18px_50px_rgba(0,0,0,0.88)] w-[min(84vw,350px,calc(52dvh*480/760))] sm:w-[min(var(--inkwell-hockey-max),calc(var(--inkwell-hockey-dvh)*480/760))] aspect-[480/760] cursor-none sm:cursor-grab"
        aria-label="Striker Hockey ice rink canvas"
      />
    </div>
  );
}

function drawHockeyRink(
  ctx: CanvasRenderingContext2D,
  w: HockeyWorld,
  opts: { flipPerspective: boolean; simTime: number; scores: [number, number] },
): void {
  ctx.save();
  ctx.clearRect(0, 0, HOCKEY_W, HOCKEY_H);
  if (opts.flipPerspective) {
    ctx.translate(HOCKEY_W, HOCKEY_H);
    ctx.rotate(Math.PI);
  }

  // Dark brushed Obsidian Rink
  const bg = ctx.createLinearGradient(0, 0, 0, HOCKEY_H);
  bg.addColorStop(0, "#090f16");
  bg.addColorStop(0.5, "#0b131c");
  bg.addColorStop(1, "#090f16");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, HOCKEY_W, HOCKEY_H);

  // Subtle air-jet grid perforation dots
  ctx.fillStyle = "rgba(148, 163, 184, 0.08)";
  for (let gx = 32; gx < HOCKEY_W; gx += 32) {
    for (let gy = 32; gy < HOCKEY_H; gy += 32) {
      ctx.fillRect(gx - 1, gy - 1, 2, 2);
    }
  }

  // Center divider & faceoff circle
  ctx.strokeStyle = "rgba(56, 189, 248, 0.25)";
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(0, HOCKEY_H / 2);
  ctx.lineTo(HOCKEY_W, HOCKEY_H / 2);
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(HOCKEY_W / 2, HOCKEY_H / 2, 74, 0, Math.PI * 2);
  ctx.stroke();

  // Top & Bottom Goal Creases
  ctx.strokeStyle = "rgba(244, 63, 94, 0.5)";
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(HOCKEY_W / 2, 0, GOAL_HALF_W, 0, Math.PI);
  ctx.stroke();
  ctx.fillStyle = "#f43f5e";
  ctx.fillRect(GOAL_LEFT, 0, GOAL_RIGHT - GOAL_LEFT, 6);

  ctx.strokeStyle = "rgba(56, 189, 248, 0.5)";
  ctx.beginPath();
  ctx.arc(HOCKEY_W / 2, HOCKEY_H, GOAL_HALF_W, Math.PI, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = "#38bdf8";
  ctx.fillRect(GOAL_LEFT, HOCKEY_H - 6, GOAL_RIGHT - GOAL_LEFT, 6);

  // Wall corners trim
  ctx.strokeStyle = "#263644";
  ctx.lineWidth = 6;
  ctx.strokeRect(3, 3, HOCKEY_W - 6, HOCKEY_H - 6);

  // Draw Mallets
  const drawMallet = (mx: number, my: number, primary: string, edge: string) => {
    ctx.fillStyle = "rgba(0,0,0,0.5)";
    ctx.beginPath();
    ctx.arc(mx + 2, my + 4, MALLET_R, 0, Math.PI * 2);
    ctx.fill();

    const mg = ctx.createRadialGradient(mx - 6, my - 6, 4, mx, my, MALLET_R);
    mg.addColorStop(0, primary);
    mg.addColorStop(1, edge);
    ctx.fillStyle = mg;
    ctx.beginPath();
    ctx.arc(mx, my, MALLET_R, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = "rgba(255,255,255,0.5)";
    ctx.lineWidth = 2;
    ctx.stroke();

    // Inner tactile grip knob
    ctx.fillStyle = "#080b0e";
    ctx.beginPath();
    ctx.arc(mx, my, MALLET_R * 0.42, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = primary;
    ctx.lineWidth = 2;
    ctx.stroke();
  };

  drawMallet(w.m1x, w.m1y, "#fb7185", "#9f1239");
  drawMallet(w.m0x, w.m0y, "#38bdf8", "#0369a1");

  // Draw Puck (Gold Amber Disk)
  ctx.fillStyle = "rgba(0,0,0,0.45)";
  ctx.beginPath();
  ctx.arc(w.px + 2, w.py + 3, PUCK_R, 0, Math.PI * 2);
  ctx.fill();

  const pg = ctx.createRadialGradient(w.px - 4, w.py - 4, 2, w.px, w.py, PUCK_R);
  pg.addColorStop(0, "#fef08a");
  pg.addColorStop(0.7, "#f5c451");
  pg.addColorStop(1, "#b45309");
  ctx.fillStyle = pg;
  ctx.beginPath();
  ctx.arc(w.px, w.py, PUCK_R, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "#fef9c3";
  ctx.lineWidth = 1.5;
  ctx.stroke();

  if (w.goalPauseSec > 0) {
    ctx.fillStyle = "rgba(7, 10, 14, 0.72)";
    ctx.fillRect(HOCKEY_W / 2 - 120, HOCKEY_H / 2 - 28, 240, 56);
    ctx.strokeStyle = "#f5c451";
    ctx.lineWidth = 2;
    ctx.strokeRect(HOCKEY_W / 2 - 120, HOCKEY_H / 2 - 28, 240, 56);
    ctx.fillStyle = "#f5c451";
    ctx.font = "bold 24px ui-monospace, SFMono-Regular, Menlo, monospace";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(`GOAL! ${opts.scores[0]} – ${opts.scores[1]}`, HOCKEY_W / 2, HOCKEY_H / 2);
  }

  ctx.restore();
}
