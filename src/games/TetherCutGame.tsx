"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { GameComponentProps } from "@/lib/ai/types";
import { emitAsciiFx, emitHudState } from "@/lib/ascii/fx";
import { useCanvasStage } from "@/lib/ascii/useCanvasStage";
import {
  createTetherChamber,
  cutTethersBySegment,
  PAYLOAD_RADIUS,
  stepTetherWorld,
  TETHER_CHAMBERS,
  TETHER_H,
  TETHER_W,
  triggerTetherClick,
  VAULT_RADIUS,
  type TetherCutState,
} from "@/lib/games/tetherCutEngine";
import { useCoalescedStroke } from "@/lib/input/useCoalescedStroke";
import { triggerHaptic, useWakeLock } from "@/lib/platform/device";
import { sfx } from "@/lib/sound/sfx";

export function TetherCutGame({
  config,
  onStatusChange,
  onMatchEnd,
  onScoreChange,
}: GameComponentProps) {
  const [phase, setPhase] = useState<TetherCutState["phase"] | "p1done">("playing");
  const [paused, setPaused] = useState(false);
  const [hud, setHud] = useState({
    score: 0,
    chamber: 1,
    chamberName: TETHER_CHAMBERS[0].name,
    stars: 0,
    totalStars: 0,
    p1Score: 0,
    player: 1 as 1 | 2,
  });

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [initChamber] = useState(() => createTetherChamber(0, 0, 0));
  const stateRef = useRef<TetherCutState>(initChamber);
  const pausedRef = useRef(false);
  const p1DoneRef = useRef(false);
  const playerRef = useRef<1 | 2>(1);
  const p1ScoreRef = useRef(0);
  const prevStarsBeforeChamberRef = useRef(0);
  const prevScoreBeforeChamberRef = useRef(0);

  useWakeLock(!paused && phase === "playing");

  const syncHud = useCallback(
    (s: TetherCutState) => {
      setHud({
        score: s.score,
        chamber: s.chamberIndex + 1,
        chamberName: s.chamberName,
        stars: s.starsCollected,
        totalStars: s.totalStarsEarned,
        p1Score: p1ScoreRef.current,
        player: playerRef.current,
      });
      onScoreChange?.(s.score);
    },
    [onScoreChange],
  );

  const loadChamber = useCallback(
    (idx: number, totalStars: number, cumScore: number) => {
      prevStarsBeforeChamberRef.current = totalStars;
      prevScoreBeforeChamberRef.current = cumScore;
      const next = createTetherChamber(idx, totalStars, cumScore);
      stateRef.current = next;
      p1DoneRef.current = false;
      pausedRef.current = false;
      setPaused(false);
      setPhase("playing");
      syncHud(next);
    },
    [syncHud],
  );

  const startRun = useCallback(
    (forPlayer: 1 | 2) => {
      playerRef.current = forPlayer;
      if (forPlayer === 1) p1ScoreRef.current = 0;
      loadChamber(0, 0, 0);
    },
    [loadChamber],
  );

  useEffect(() => {
    if (phase === "p1done") {
      onStatusChange?.(`P1 finished (${hud.p1Score} pts) — Player 2 ready`);
    } else if (paused) {
      onStatusChange?.("Paused");
    } else if (phase === "victory") {
      onStatusChange?.(`Vault complete · ${hud.totalStars}/${TETHER_CHAMBERS.length * 3} stars`);
    } else if (phase === "failed") {
      onStatusChange?.(`Chamber ${hud.chamber} dropped — Retry chamber`);
    } else {
      onStatusChange?.(
        `Chamber ${hud.chamber}/${TETHER_CHAMBERS.length} · ${hud.chamberName} · ${hud.stars}/3 stars`,
      );
    }
  }, [
    hud.chamber,
    hud.chamberName,
    hud.p1Score,
    hud.stars,
    hud.totalStars,
    onStatusChange,
    paused,
    phase,
  ]);

  useEffect(() => {
    const onBlur = () => {
      if (!pausedRef.current && stateRef.current.phase === "playing" && !p1DoneRef.current) {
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
        if (!p1DoneRef.current && stateRef.current.phase === "playing") {
          e.preventDefault();
          const next = !pausedRef.current;
          pausedRef.current = next;
          setPaused(next);
        }
        return;
      }

      if (key === "r" && !pausedRef.current && !p1DoneRef.current) {
        e.preventDefault();
        loadChamber(
          stateRef.current.chamberIndex,
          prevStarsBeforeChamberRef.current,
          prevScoreBeforeChamberRef.current,
        );
        return;
      }

      if (key === "enter" || key === " ") {
        if (p1DoneRef.current) {
          e.preventDefault();
          startRun(2);
        } else if (stateRef.current.phase === "chamberClear") {
          e.preventDefault();
          loadChamber(
            stateRef.current.chamberIndex + 1,
            stateRef.current.totalStarsEarned,
            stateRef.current.score,
          );
        } else if (stateRef.current.phase === "failed") {
          e.preventDefault();
          loadChamber(
            stateRef.current.chamberIndex,
            prevStarsBeforeChamberRef.current,
            prevScoreBeforeChamberRef.current,
          );
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [loadChamber, startRun]);

  useCoalescedStroke(canvasRef, {
    logicalWidth: TETHER_W,
    logicalHeight: TETHER_H,
    enabled: !paused && phase === "playing",
    maxPointers: 1,
    onSegment: ({ prevX, prevY, x, y }) => {
      const cuts = cutTethersBySegment(stateRef.current, prevX, prevY, x, y);
      if (cuts > 0) {
        sfx.tetherSnap();
        triggerHaptic(10);
      }
    },
  });

  useCanvasStage(canvasRef, {
    width: TETHER_W,
    height: TETHER_H,
    paused: paused || phase === "p1done",
    fixedStep: 1 / 60,
    onFixedStep: (fixedDt) => {
      if (pausedRef.current || p1DoneRef.current) return;
      const s = stateRef.current;
      const ev = stepTetherWorld(s, fixedDt);

      if (ev.tetherSnapped) {
        sfx.pinStick(2);
        triggerHaptic(7);
      }
      if (ev.bubbleCaptured) {
        sfx.powerup();
      }
      if (ev.starCollected) {
        sfx.coinStreak(3 + s.starsCollected, 0);
        emitAsciiFx("combo", { label: `STAR ${s.starsCollected}/3` });
        triggerHaptic(11);
      }
      if (ev.chamberCleared) {
        sfx.win();
        emitAsciiFx("stage", { label: `${s.chamberName} SEALED`, shake: true });
        triggerHaptic([14, 16, 14]);
        if (s.phase === "victory") {
          if (config.opponent === "friend" && playerRef.current === 1) {
            p1ScoreRef.current = s.score;
            p1DoneRef.current = true;
            setPhase("p1done");
            sfx.banner();
          } else {
            setPhase("victory");
            if (config.opponent === "friend") {
              const win = s.score > p1ScoreRef.current;
              const draw = s.score === p1ScoreRef.current;
              onMatchEnd?.({
                kind: draw ? "draw" : win ? "win" : "lose",
                score: Math.max(s.score, p1ScoreRef.current),
              });
            } else {
              onMatchEnd?.({ kind: "win", score: s.score });
            }
          }
        } else {
          setPhase("chamberClear");
        }
      }
      if (ev.failed) {
        sfx.lose();
        emitAsciiFx("damage", { label: "PAYLOAD LOST", shake: true });
        triggerHaptic([24, 16, 24]);
        setPhase("failed");
      }

      emitHudState({
        intensity: s.phase === "playing" ? 0.35 : 0.1,
        combo: s.starsCollected,
      });
      syncHud(s);
    },
    onFrame: (ctx) => {
      renderTetherChamber(ctx, stateRef.current);
    },
  });

  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (pausedRef.current || p1DoneRef.current || stateRef.current.phase !== "playing") return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * TETHER_W;
    const y = ((e.clientY - rect.top) / rect.height) * TETHER_H;
    const action = triggerTetherClick(stateRef.current, x, y);
    if (action === "cut") {
      sfx.tetherSnap();
      triggerHaptic(10);
    } else if (action === "bellows") {
      sfx.laneWhoosh(0);
      triggerHaptic(9);
    } else if (action === "bubblePop") {
      sfx.drop();
      triggerHaptic(8);
    }
  };

  const togglePause = () => {
    if (p1DoneRef.current || stateRef.current.phase !== "playing") return;
    const next = !paused;
    pausedRef.current = next;
    setPaused(next);
  };

  return (
    <div className="flex w-full flex-col items-center gap-2.5 select-none">
      {/* Telemetry Strip */}
      <div className="flex w-[min(100%,var(--inkwell-arcade-tall-max),calc(var(--inkwell-arcade-tall-dvh)*480/600))] flex-wrap items-center justify-between gap-2 border border-[#242424] bg-[#0a0a0a]/95 px-3 py-2 font-mono text-[11px]">
        <div className="flex items-center gap-3">
          {config.opponent === "friend" && (
            <span className="rounded bg-amber-400/15 px-1.5 py-0.5 text-[10px] font-bold text-amber-200">
              P{hud.player}
            </span>
          )}
          <span className="text-slate-400">
            CHAMBER <strong className="text-sky-300">{hud.chamber}/{TETHER_CHAMBERS.length}</strong>
          </span>
          <span className="text-slate-400">
            STARS <strong className="text-amber-300">{hud.stars}/3</strong>
          </span>
          <span className="text-slate-400">
            SCORE <strong className="text-emerald-300">{hud.score}</strong>
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() =>
              loadChamber(
                stateRef.current.chamberIndex,
                prevStarsBeforeChamberRef.current,
                prevScoreBeforeChamberRef.current,
              )
            }
            className="rounded border border-white/15 px-2 py-0.5 text-[10px] text-slate-300 hover:border-sky-400/50 hover:text-sky-200"
          >
            RESET (R)
          </button>
          <button
            type="button"
            onClick={togglePause}
            className="rounded border border-white/15 px-2 py-0.5 text-[10px] text-slate-300 hover:border-amber-400/50 hover:text-amber-200"
          >
            {paused ? "RESUME" : "PAUSE"}
          </button>
        </div>
      </div>

      {/* Stage Canvas */}
      <div
        className="relative w-[min(100%,var(--inkwell-arcade-tall-max),calc(var(--inkwell-arcade-tall-dvh)*480/600))] overflow-hidden rounded-xl border border-white/12 bg-[#080c13] shadow-2xl"
        style={{ aspectRatio: `${TETHER_W} / ${TETHER_H}`, touchAction: "none" }}
        onPointerDown={handleCanvasPointerDown}
      >
        <canvas ref={canvasRef} className="block h-full w-full" />

        {paused && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-[#080c13]/82 backdrop-blur-xs">
            <span className="font-mono text-xs tracking-[0.26em] text-amber-300">CHAMBER PAUSED</span>
            <button
              type="button"
              onClick={togglePause}
              className="rounded-lg border border-amber-400/50 bg-amber-400/15 px-4 py-1.5 font-mono text-xs font-semibold text-amber-100 hover:bg-amber-400/25"
            >
              RESUME (P)
            </button>
          </div>
        )}

        {phase === "chamberClear" && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-[#080c13]/82 px-6 text-center backdrop-blur-xs">
            <span className="font-mono text-[11px] tracking-[0.24em] text-emerald-300">
              VAULT LOCKED · {hud.stars}/3 STARS
            </span>
            <div className="font-mono text-2xl font-bold text-amber-300">{hud.score} PTS</div>
            <button
              type="button"
              onClick={() =>
                loadChamber(
                  stateRef.current.chamberIndex + 1,
                  stateRef.current.totalStarsEarned,
                  stateRef.current.score,
                )
              }
              className="rounded-lg border border-emerald-400/50 bg-emerald-400/20 px-5 py-2 font-mono text-xs font-semibold text-emerald-100 hover:bg-emerald-400/30"
            >
              NEXT CHAMBER (ENTER)
            </button>
          </div>
        )}

        {phase === "failed" && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-[#080c13]/84 px-6 text-center backdrop-blur-xs">
            <span className="font-mono text-[11px] tracking-[0.24em] text-rose-400">
              PAYLOAD DROPPED
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  loadChamber(
                    stateRef.current.chamberIndex,
                    prevStarsBeforeChamberRef.current,
                    prevScoreBeforeChamberRef.current,
                  )
                }
                className="rounded-lg border border-amber-400/50 bg-amber-400/20 px-4 py-2 font-mono text-xs font-semibold text-amber-100 hover:bg-amber-400/30"
              >
                RETRY CHAMBER (R)
              </button>
              {config.opponent === "friend" && (
                <button
                  type="button"
                  onClick={() => {
                    if (playerRef.current === 1) {
                      p1ScoreRef.current = prevScoreBeforeChamberRef.current;
                      p1DoneRef.current = true;
                      setPhase("p1done");
                      sfx.banner();
                    } else {
                      const finalScore = prevScoreBeforeChamberRef.current;
                      const win = finalScore > p1ScoreRef.current;
                      const draw = finalScore === p1ScoreRef.current;
                      onMatchEnd?.({
                        kind: draw ? "draw" : win ? "win" : "lose",
                        score: Math.max(finalScore, p1ScoreRef.current),
                      });
                    }
                  }}
                  className="rounded-lg border border-sky-400/40 bg-sky-400/15 px-3 py-2 font-mono text-xs font-semibold text-sky-100 hover:bg-sky-400/25"
                >
                  END RUN
                </button>
              )}
            </div>
          </div>
        )}

        {phase === "p1done" && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-[#080c13]/86 px-6 text-center backdrop-blur-xs">
            <span className="font-mono text-[11px] tracking-[0.22em] text-amber-300">
              PLAYER 1 SCORE: {hud.p1Score}
            </span>
            <h3 className="text-lg font-semibold text-white">Hand Over Shears to Player 2</h3>
            <button
              type="button"
              onClick={() => startRun(2)}
              className="rounded-lg border border-sky-400/50 bg-sky-400/20 px-5 py-2 font-mono text-xs font-semibold text-sky-100 hover:bg-sky-400/30"
            >
              START PLAYER 2 RUN
            </button>
          </div>
        )}

        {phase === "victory" && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-[#080c13]/86 px-6 text-center backdrop-blur-xs">
            <span className="font-mono text-[11px] tracking-[0.24em] text-emerald-300">
              ALL 6 CHAMBERS CLEARED · {hud.totalStars}/{TETHER_CHAMBERS.length * 3} STARS
            </span>
            <div className="font-mono text-2xl font-bold text-amber-300">{hud.score} PTS</div>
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
              PLAY AGAIN
            </button>
          </div>
        )}
      </div>

      <p className="text-center font-mono text-[11px] text-slate-400">
        Swipe or tap ropes to snip · Click vents & floating bubbles to steer · R resets chamber · P pauses
      </p>
    </div>
  );
}

function renderTetherChamber(ctx: CanvasRenderingContext2D, s: TetherCutState): void {
  ctx.fillStyle = "#090d14";
  ctx.fillRect(0, 0, TETHER_W, TETHER_H);

  // Subtle brass grid
  ctx.strokeStyle = "rgba(245, 196, 81, 0.05)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = 40; x < TETHER_W; x += 40) {
    ctx.moveTo(x, 0);
    ctx.lineTo(x, TETHER_H);
  }
  for (let y = 40; y < TETHER_H; y += 40) {
    ctx.moveTo(0, y);
    ctx.lineTo(TETHER_W, y);
  }
  ctx.stroke();

  // Auto-winch dotted grab rings
  for (const a of s.anchors) {
    if (!a.active && !a.cut && a.autoRadius) {
      ctx.strokeStyle = "rgba(56, 189, 248, 0.25)";
      ctx.lineWidth = 1.2;
      ctx.setLineDash([5, 5]);
      ctx.beginPath();
      ctx.arc(a.x, a.y, a.autoRadius, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }

  // Pneumatic Air Bellows Vents
  for (const b of s.bellows) {
    const scale = b.pulseTimer > 0 ? 1.18 : 1;
    ctx.save();
    ctx.translate(b.x, b.y);
    ctx.rotate(Math.atan2(b.dirY, b.dirX));
    ctx.scale(scale, scale);
    ctx.fillStyle = "#1e293b";
    ctx.strokeStyle = "#94a3b8";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, 0, 18, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    // Nozzle cone
    ctx.fillStyle = "#e2e8f0";
    ctx.fillRect(10, -7, 11, 14);
    ctx.restore();
  }

  // Rotating Saw Hazards
  for (const h of s.hazards) {
    ctx.save();
    ctx.translate(h.x, h.y);
    ctx.rotate(s.time * 3.8);
    ctx.fillStyle = "#be123c";
    for (let i = 0; i < 8; i++) {
      ctx.rotate(Math.PI / 4);
      ctx.beginPath();
      ctx.moveTo(0, -h.r - 4);
      ctx.lineTo(5, -h.r + 5);
      ctx.lineTo(-5, -h.r + 5);
      ctx.closePath();
      ctx.fill();
    }
    ctx.fillStyle = "#1e293b";
    ctx.beginPath();
    ctx.arc(0, 0, h.r - 3, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#fb7185";
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();
  }

  // Brass Stars (3-point/4-point crisp vector diamond star)
  for (const st of s.stars) {
    if (st.collected) continue;
    const pulse = 1 + Math.sin(s.time * 5 + st.id) * 0.08;
    ctx.save();
    ctx.translate(st.x, st.y);
    ctx.scale(pulse, pulse);
    ctx.fillStyle = "#f5c451";
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const r = i % 2 === 0 ? 12 : 5;
      const a = (i * Math.PI) / 4 - Math.PI / 2;
      if (i === 0) ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
      else ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    }
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  // Magnetic Vault Receptor
  ctx.fillStyle = "rgba(52, 211, 153, 0.14)";
  ctx.beginPath();
  ctx.arc(s.vaultX, s.vaultY, VAULT_RADIUS + 8, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "#34d399";
  ctx.lineWidth = 2.6;
  ctx.beginPath();
  ctx.arc(s.vaultX, s.vaultY, VAULT_RADIUS, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = "#064e3b";
  ctx.beginPath();
  ctx.arc(s.vaultX, s.vaultY, VAULT_RADIUS - 8, 0, Math.PI * 2);
  ctx.fill();

  // Active Tethers
  for (const a of s.anchors) {
    if (a.active && !a.cut) {
      const dist = Math.hypot(s.payloadX - a.x, s.payloadY - a.y);
      const taut = dist >= a.length * 0.96;
      ctx.strokeStyle = a.elastic ? "#38bdf8" : taut ? "#f5c451" : "#cbd5e1";
      ctx.lineWidth = taut ? 3.2 : 2.4;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(s.payloadX, s.payloadY);
      ctx.stroke();
    }

    // Anchor Pin
    ctx.fillStyle = a.cut ? "#334155" : "#1e293b";
    ctx.beginPath();
    ctx.arc(a.x, a.y, 8, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = a.active ? "#f5c451" : "#64748b";
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  // Payload Orb
  ctx.fillStyle = "#e2e8f0";
  ctx.beginPath();
  ctx.arc(s.payloadX, s.payloadY, PAYLOAD_RADIUS, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "#f5c451";
  ctx.lineWidth = 2.6;
  ctx.stroke();
  ctx.fillStyle = "#f5c451";
  ctx.beginPath();
  ctx.arc(s.payloadX, s.payloadY, 5, 0, Math.PI * 2);
  ctx.fill();

  // Anti-Gravity Buoyant Bubbles
  for (const bb of s.bubbles) {
    if (bb.popped) continue;
    ctx.strokeStyle = "#7dd3fc";
    ctx.lineWidth = 2;
    ctx.fillStyle = "rgba(125, 211, 252, 0.16)";
    ctx.beginPath();
    ctx.arc(bb.x, bb.y, bb.captured ? 25 : 22, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }

  // Scissor Slash Trail
  if (s.slashTrail.length > 1) {
    ctx.strokeStyle = "#f5c451";
    ctx.lineWidth = 2.8;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(s.slashTrail[0].x, s.slashTrail[0].y);
    for (let i = 1; i < s.slashTrail.length; i++) {
      ctx.lineTo(s.slashTrail[i].x, s.slashTrail[i].y);
    }
    ctx.stroke();
  }

  // Particles
  for (const p of s.particles) {
    ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
    ctx.fillStyle = p.color;
    ctx.fillRect(p.x - 2, p.y - 2, 4, 4);
  }
  ctx.globalAlpha = 1;
}
