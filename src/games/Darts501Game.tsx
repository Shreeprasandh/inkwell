"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { GameComponentProps, SeatNumber } from "@/lib/ai/types";
import { emitAsciiFx } from "@/lib/ascii/fx";
import { useCanvasStage } from "@/lib/ascii/useCanvasStage";
import {
  applyDartThrow,
  computeDartsAiThrow,
  computeDartsSoloScore,
  createInitialDartsState,
  DART_RINGS,
  DARTBOARD_ORDER,
  findDartsCheckout,
  getDartTargetCoords,
  getThreeDartAverage,
  type DartModePoints,
  type Darts501Snapshot,
} from "@/lib/games/darts501Engine";
import { getActiveMatchSeed, getMatchRng } from "@/lib/games/rng";
import { useRemoteGameSync } from "@/lib/net/useRemoteGameSync";
import { sfx } from "@/lib/sound/sfx";
import { humanThinkMs } from "@/lib/ai/timing";

type DartsIntent =
  | { type: "SET_CONFIG"; startScore?: DartModePoints; doubleOut?: boolean; playerCount?: number }
  | { type: "THROW"; nx: number; ny: number };

const BOARD_CANVAS_SIZE = 720;
const BOARD_CENTER = BOARD_CANVAS_SIZE / 2;
const BOARD_DOUBLE_R = 270; // r=1.0 in normalized space maps cleanly to 270px inside 720x720 canvas
const SEAT_COLORS = ["#38bdf8", "#f5c451", "#34d399", "#fb7185"] as const;

export function Darts501Game({ config, remote, onMatchEnd, onStatusChange, onScoreChange }: GameComponentProps) {
  const defaultCount = remote ? remote.maxSeats : getActiveMatchSeed()?.startsWith("DAILY-") ? 1 : 2;
  const [snap, setSnap] = useState<Darts501Snapshot>(() => createInitialDartsState({ playerCount: defaultCount }));
  const [outChartOn, setOutChartOn] = useState(true);
  const [selectedPreset, setSelectedPreset] = useState<"FREE" | "T20" | "T19" | "BULL">("T20");

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const snapRef = useRef(snap);
  const keysRef = useRef<Record<string, boolean>>({});
  const aimPosRef = useRef<{ nx: number; ny: number }>(getDartTargetCoords("T20"));
  const swayOffsetRef = useRef<{ dx: number; dy: number }>({ dx: 0, dy: 0 });
  const impactFlashRef = useRef<number>(0);
  const mountedRef = useRef(true);
  const endFiredRef = useRef(false);
  const guestHandlerRef = useRef<(act: DartsIntent, fromSeat: SeatNumber) => void>(() => {});

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    snapRef.current = snap;
  }, [snap]);

  const localSeatNum = remote?.localSeat ?? 1;
  const localIdx = localSeatNum - 1;
  const isSpectator = Boolean(remote && localSeatNum > snap.playerCount);

  const isSeatBot = useCallback(
    (idx: number): boolean => {
      if (!remote) return config.opponent === "friend" ? false : idx !== 0;
      const s = remote.seats.find((x) => x.seat === idx + 1);
      return !s?.connected;
    },
    [remote, config.opponent],
  );

  const getSeatLabel = useCallback(
    (idx: number): string => {
      if (remote) {
        if (idx === localIdx && !isSpectator) return "YOU";
        const s = remote.seats.find((x) => x.seat === idx + 1);
        return s?.connected && s.name ? s.name.slice(0, 10).toUpperCase() : `BOT-${idx + 1}`;
      }
      if (config.opponent === "friend") return `PLAYER ${idx + 1}`;
      if (idx === 0) return "YOU";
      return snap.playerCount === 2 ? "LUNA" : `BOT-${idx + 1}`;
    },
    [remote, localIdx, isSpectator, config.opponent, snap.playerCount],
  );

  const getSharedSeatLabel = useCallback(
    (idx: number): string => {
      if (remote) {
        const s = remote.seats.find((x) => x.seat === idx + 1);
        return s?.connected && s.name ? s.name.slice(0, 10).toUpperCase() : `BOT-${idx + 1}`;
      }
      return getSeatLabel(idx);
    },
    [remote, getSeatLabel],
  );

  const finishMatchCheck = useCallback(
    (next: Darts501Snapshot) => {
      const safeIdx = isSpectator ? 0 : Math.min(next.playerCount - 1, Math.max(0, localIdx));
      const pState = next.players[safeIdx];
      const liveScore =
        next.playerCount === 1
          ? Math.round(getThreeDartAverage(pState) * 10)
          : next.startScore - pState.remaining;
      onScoreChange?.(next.phase === "GAME_OVER" && next.playerCount === 1 ? computeDartsSoloScore(next.startScore, pState) : liveScore);

      if (next.phase !== "GAME_OVER" || !next.winnerIndices || endFiredRef.current) return;
      endFiredRef.current = true;
      const won = next.winnerIndices.includes(safeIdx) || (!remote && config.opponent === "friend");
      if (won) {
        emitAsciiFx("win");
        sfx.win();
      } else {
        sfx.lose();
      }
      const winSeat = ((next.winnerIndices[0] ?? 0) + 1) as SeatNumber;
      onMatchEnd?.({
        kind: next.playerCount === 1 || won ? "win" : "lose",
        score: next.playerCount === 1 ? computeDartsSoloScore(next.startScore, pState) : next.startScore,
        winnerSeat: winSeat,
      });
    },
    [isSpectator, localIdx, onScoreChange, remote, config.opponent, onMatchEnd],
  );

  const { pushState, sendIntent } = useRemoteGameSync<Darts501Snapshot, DartsIntent>({
    gameId: "darts501",
    remote,
    getSnapshot: () => snapRef.current,
    applySnapshot: (next) => {
      if (!mountedRef.current || next?.v !== 1) return;
      snapRef.current = next;
      setSnap(next);
      if (next.phase !== "GAME_OVER") endFiredRef.current = false;
      finishMatchCheck(next);
    },
    onGuestIntent: (act, fromSeat) => guestHandlerRef.current(act, fromSeat),
  });

  useEffect(() => {
    onStatusChange(snap.banner);
  }, [snap.banner, onStatusChange]);

  const handleHostIntent = useCallback(
    (act: DartsIntent, fromSeat: SeatNumber) => {
      const actorIdx = fromSeat - 1;
      const cur = snapRef.current;

      if (act.type === "SET_CONFIG" && !cur.hasStarted && actorIdx === 0) {
        const fresh = createInitialDartsState({
          startScore: act.startScore ?? cur.startScore,
          doubleOut: act.doubleOut ?? cur.doubleOut,
          playerCount: act.playerCount ?? cur.playerCount,
        });
        snapRef.current = fresh;
        setSnap(fresh);
        endFiredRef.current = false;
        sfx.click();
        pushState(fresh);
        return;
      }

      if (cur.phase !== "PLAYING" || actorIdx !== cur.turnIdx) return;

      if (act.type === "THROW") {
        const next = applyDartThrow(cur, act.nx, act.ny, getSharedSeatLabel);
        impactFlashRef.current = 1;
        if (next.banner.startsWith("BUST")) {
          sfx.bust();
        } else {
          const prevTurn = cur.turnIdx;
          const lastHit =
            next.turnIdx === prevTurn && next.dartsInVisit.length > 0
              ? next.dartsInVisit[next.dartsInVisit.length - 1]
              : next.players[prevTurn].lastVisit[next.players[prevTurn].lastVisit.length - 1];
          if (lastHit?.multiplier === 3 || lastHit?.label === "DBULL") {
            sfx.levelUp();
          } else if ((lastHit?.points ?? 0) > 0) {
            sfx.drop();
          } else {
            sfx.error();
          }
        }
        snapRef.current = next;
        setSnap(next);
        pushState(next);
        finishMatchCheck(next);
      }
    },
    [getSharedSeatLabel, pushState, finishMatchCheck],
  );

  useEffect(() => {
    guestHandlerRef.current = handleHostIntent;
  }, [handleHostIntent]);

  const canActTurn =
    snap.phase === "PLAYING" &&
    !isSpectator &&
    (!remote ? !isSeatBot(snap.turnIdx) : snap.turnIdx === localIdx);

  const dispatchAction = useCallback(
    (act: DartsIntent) => {
      if (isSpectator) return;
      if (remote && remote.role === "guest") {
        sendIntent(act);
        return;
      }
      handleHostIntent(act, ((snapRef.current.turnIdx + 1) as SeatNumber));
    },
    [isSpectator, remote, sendIntent, handleHostIntent],
  );

  const fireDartAtAim = useCallback(() => {
    if (!canActTurn || snapRef.current.phase !== "PLAYING") return;
    const rng = getMatchRng(`darts-throw:${snapRef.current.throwSeq}`);
    const jitterScale = config.difficulty === "casual" ? 0.015 : config.difficulty === "tactical" ? 0.022 : 0.028;
    const nx = aimPosRef.current.nx + swayOffsetRef.current.dx + (rng() - 0.5) * jitterScale;
    const ny = aimPosRef.current.ny + swayOffsetRef.current.dy + (rng() - 0.5) * jitterScale;
    dispatchAction({ type: "THROW", nx, ny });
  }, [canActTurn, config.difficulty, dispatchAction]);

  const botTurnActive =
    snap.phase === "PLAYING" &&
    isSeatBot(snap.turnIdx) &&
    (!remote || remote.role === "host");

  useEffect(() => {
    if (!botTurnActive) return;
    const t = setTimeout(() => {
      if (!mountedRef.current) return;
      const cur = snapRef.current;
      if (cur.phase !== "PLAYING" || !isSeatBot(cur.turnIdx)) return;
      const rng = getMatchRng(`darts-ai:${cur.throwSeq}`);
      const { nx, ny } = computeDartsAiThrow(cur, config.difficulty, rng);
      aimPosRef.current = { nx, ny };
      handleHostIntent({ type: "THROW", nx, ny }, ((cur.turnIdx + 1) as SeatNumber));
    }, humanThinkMs(config.difficulty, "quick"));
    return () => clearTimeout(t);
  }, [botTurnActive, snap.throwSeq, snap.turnIdx, config.difficulty, isSeatBot, handleHostIntent]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (document.querySelector('[role="dialog"]')) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      keysRef.current[e.code] = true;
      if ((e.code === "Space" || e.code === "Enter") && canActTurn && snapRef.current.phase === "PLAYING") {
        e.preventDefault();
        fireDartAtAim();
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      keysRef.current[e.code] = false;
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, [canActTurn, fireDartAtAim]);

  const activePlayer = snap.players[snap.turnIdx];
  const dartsLeft = Math.max(1, 3 - snap.dartsInVisit.length);
  const checkoutPath =
    outChartOn && snap.phase === "PLAYING"
      ? findDartsCheckout(activePlayer.remaining, dartsLeft, snap.doubleOut)
      : null;

  useCanvasStage(canvasRef, {
    width: BOARD_CANVAS_SIZE,
    height: BOARD_CANVAS_SIZE,
    paused: false,
    keysRef,
    onFrame: (ctx, dt, simTime) => {
      if (canActTurn && dt > 0 && snapRef.current.phase === "PLAYING") {
        const speed = 0.72 * dt;
        if (keysRef.current.ArrowLeft || keysRef.current.KeyA) {
          aimPosRef.current.nx = Math.max(-1.12, aimPosRef.current.nx - speed);
          setSelectedPreset("FREE");
        }
        if (keysRef.current.ArrowRight || keysRef.current.KeyD) {
          aimPosRef.current.nx = Math.min(1.12, aimPosRef.current.nx + speed);
          setSelectedPreset("FREE");
        }
        if (keysRef.current.ArrowUp || keysRef.current.KeyW) {
          aimPosRef.current.ny = Math.max(-1.12, aimPosRef.current.ny - speed);
          setSelectedPreset("FREE");
        }
        if (keysRef.current.ArrowDown || keysRef.current.KeyS) {
          aimPosRef.current.ny = Math.min(1.12, aimPosRef.current.ny + speed);
          setSelectedPreset("FREE");
        }
      }

      if (impactFlashRef.current > 0 && dt > 0) {
        impactFlashRef.current = Math.max(0, impactFlashRef.current - dt * 5);
      }

      // Natural hand-breathing Lissajous sway while aiming
      const swayAmp = config.difficulty === "casual" ? 0.042 : config.difficulty === "tactical" ? 0.062 : 0.082;
      swayOffsetRef.current = {
        dx: Math.sin(simTime * 2.35) * swayAmp,
        dy: Math.sin(simTime * 3.15 + 0.9) * (swayAmp * 0.85),
      };

      const curCheckout = outChartOn
        ? findDartsCheckout(
            snapRef.current.players[snapRef.current.turnIdx].remaining,
            Math.max(1, 3 - snapRef.current.dartsInVisit.length),
            snapRef.current.doubleOut,
          )
        : null;

      drawDartboardScene(ctx, snapRef.current, {
        aimNx: aimPosRef.current.nx + swayOffsetRef.current.dx,
        aimNy: aimPosRef.current.ny + swayOffsetRef.current.dy,
        showReticle: canActTurn && snapRef.current.phase === "PLAYING",
        suggestedLabel: curCheckout?.[0] ?? null,
        simTime,
      });
    },
  });

  const handleBoardPointer = (e: React.PointerEvent<HTMLCanvasElement>, shouldThrow = false) => {
    if (!canActTurn || snap.phase !== "PLAYING") return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const px = ((e.clientX - rect.left) / rect.width) * BOARD_CANVAS_SIZE;
    const py = ((e.clientY - rect.top) / rect.height) * BOARD_CANVAS_SIZE;
    const nx = Math.max(-1.12, Math.min(1.12, (px - BOARD_CENTER) / BOARD_DOUBLE_R));
    const ny = Math.max(-1.12, Math.min(1.12, (py - BOARD_CENTER) / BOARD_DOUBLE_R));
    aimPosRef.current = { nx, ny };
    setSelectedPreset("FREE");
    if (shouldThrow) {
      fireDartAtAim();
    }
  };

  const snapAimPreset = (preset: "T20" | "T19" | "BULL") => {
    sfx.click();
    setSelectedPreset(preset);
    aimPosRef.current = getDartTargetCoords(preset);
  };

  return (
    <div className="flex flex-col items-center gap-2.5 w-full max-w-[780px] mx-auto">
      {/* Mode & Player Scoreboards */}
      <div className="w-full flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 border border-[#242a2e] bg-[#080a0c]/95 text-xs">
        <div className="flex flex-wrap items-center gap-1.5">
          {!remote && (
            <div className="flex border border-[#242a2e]">
              {([1, 2, 3, 4] as const).map((cnt) => (
                <button
                  key={cnt}
                  type="button"
                  disabled={snap.hasStarted}
                  onClick={() => dispatchAction({ type: "SET_CONFIG", playerCount: cnt })}
                  className={`px-2 py-0.5 text-[10px] font-bold cursor-pointer disabled:cursor-default ${
                    snap.playerCount === cnt ? "bg-[#f5c451]/18 text-[#f5c451]" : "text-[#7a868d] hover:text-[#ededed]"
                  }`}
                >
                  {cnt}P
                </button>
              ))}
            </div>
          )}
          <div className="flex border border-[#242a2e]">
            {([501, 301] as const).map((pts) => (
              <button
                key={pts}
                type="button"
                disabled={snap.hasStarted}
                onClick={() => dispatchAction({ type: "SET_CONFIG", startScore: pts })}
                className={`px-2 py-0.5 text-[10px] font-bold cursor-pointer disabled:cursor-default ${
                  snap.startScore === pts ? "bg-[#f5c451]/18 text-[#f5c451]" : "text-[#7a868d] hover:text-[#ededed]"
                }`}
              >
                {pts}
              </button>
            ))}
          </div>
          <button
            type="button"
            disabled={snap.hasStarted}
            onClick={() => dispatchAction({ type: "SET_CONFIG", doubleOut: !snap.doubleOut })}
            className={`px-2 py-0.5 text-[10px] font-bold border cursor-pointer disabled:cursor-default ${
              snap.doubleOut ? "border-[#34d399]/60 text-[#34d399] bg-[#34d399]/10" : "border-[#2a3136] text-[#9aa5ac]"
            }`}
          >
            {snap.doubleOut ? "DOUBLE-OUT" : "STRAIGHT-OUT"}
          </button>
        </div>

        <button
          type="button"
          onClick={() => {
            sfx.click();
            setOutChartOn((v) => !v);
          }}
          className={`px-2 py-0.5 text-[10px] font-bold border cursor-pointer ${
            outChartOn ? "border-[#f5c451] text-[#f5c451] bg-[#f5c451]/12" : "border-[#2a3136] text-[#7a868d]"
          }`}
        >
          {outChartOn ? "OUT CHART: ON" : "OUT CHART: OFF"}
        </button>
      </div>

      {/* Seat / Score Cards */}
      <div className={`w-full grid gap-1.5 ${snap.playerCount === 1 ? "grid-cols-1 max-w-[360px]" : snap.playerCount === 2 ? "grid-cols-2" : snap.playerCount === 3 ? "grid-cols-1 sm:grid-cols-3" : "grid-cols-2 sm:grid-cols-4"}`}>
        {snap.players.map((p, idx) => {
          const active = idx === snap.turnIdx && snap.phase === "PLAYING";
          const color = SEAT_COLORS[idx % 4];
          return (
            <div
              key={idx}
              className={`border px-2.5 py-1.5 flex items-center justify-between gap-2 ${
                active ? "bg-[#111519]" : "border-[#21272c] bg-[#080a0c]/85 opacity-80"
              }`}
              style={active ? { borderColor: color } : undefined}
            >
              <div className="min-w-0">
                <div className="text-[10px] sm:text-xs font-bold truncate" style={{ color }}>
                  {active ? "▸ " : ""}
                  {getSeatLabel(idx)}
                </div>
                <div className="text-[9px] text-[#7a868d] tabular-nums">
                  {p.dartsThrown}D · 3DA {getThreeDartAverage(p)}
                </div>
              </div>
              <div className="text-lg sm:text-xl font-black tracking-tight tabular-nums text-[#f5f5f5]">
                {p.remaining}
              </div>
            </div>
          );
        })}
      </div>

      {/* Live Visit & Checkout Assistant Strip */}
      <div className="w-full flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 border border-[#21272c] bg-[#090b0e] text-[10px] sm:text-xs">
        <div className="flex items-center gap-1.5">
          <span className="text-[#8e98a0] font-bold">VISIT:</span>
          {[0, 1, 2].map((slot) => {
            const hit = snap.dartsInVisit[slot];
            return (
              <span
                key={slot}
                className={`min-w-[44px] text-center px-1.5 py-0.5 font-bold border tabular-nums ${
                  hit
                    ? hit.multiplier === 3 || hit.label === "DBULL"
                      ? "border-[#f5c451] text-[#f5c451] bg-[#f5c451]/15"
                      : "border-[#38bdf8]/50 text-[#e5e7eb] bg-[#131a20]"
                    : "border-[#1f252a] text-[#4e5960]"
                }`}
              >
                {hit ? hit.label : "·"}
              </span>
            );
          })}
        </div>

        <div className="flex items-center gap-1.5">
          {checkoutPath ? (
            <>
              <span className="text-[#34d399] font-bold">FINISH:</span>
              <span className="px-2 py-0.5 border border-[#34d399]/60 bg-[#07261a] text-[#6ee7b7] font-bold tracking-wider">
                {checkoutPath.join(" → ")}
              </span>
            </>
          ) : (
            <span className="text-[#6f7b83]">
              {activePlayer.remaining > 170 ? "BUILD SCORE (T20)" : "SET UP FINISH"}
            </span>
          )}
        </div>
      </div>

      {/* Bristle Sisal Dartboard Canvas */}
      <div className="relative flex justify-center w-full">
        <canvas
          ref={canvasRef}
          onPointerMove={(e) => {
            if (e.buttons === 1 || e.pointerType === "mouse") {
              handleBoardPointer(e, false);
            }
          }}
          onPointerDown={(e) => handleBoardPointer(e, false)}
          onPointerUp={(e) => {
            if (e.pointerType !== "mouse" || e.button === 0) {
              handleBoardPointer(e, true);
            }
          }}
          className={`touch-none select-none border border-[#272e34] bg-[#070707] shadow-[0_18px_50px_rgba(0,0,0,0.85)] w-[min(86vw,400px,calc(var(--inkwell-darts-dvh)))] sm:w-[min(var(--inkwell-darts-max),calc(var(--inkwell-darts-dvh)))] aspect-square ${
            canActTurn ? "cursor-crosshair" : "cursor-default"
          }`}
          aria-label="501 Bristle Dartboard canvas"
        />
      </div>

      {/* Quick Aim Presets + Throw Trigger */}
      <div className="w-full border border-[#242a2e] bg-[#080a0c]/95 p-2 flex flex-wrap items-center justify-between gap-2 select-none">
        <div className="flex items-center gap-1.5">
          <span className="text-[10px] text-[#7a868d] font-bold">TARGET:</span>
          {(["T20", "T19", "BULL"] as const).map((tag) => (
            <button
              key={tag}
              type="button"
              disabled={!canActTurn}
              onClick={() => snapAimPreset(tag)}
              className={`px-2.5 py-1 text-[10px] font-bold border cursor-pointer disabled:opacity-40 ${
                selectedPreset === tag
                  ? "border-[#f5c451] bg-[#f5c451]/15 text-[#f5c451]"
                  : "border-[#2a3136] text-[#9aa5ac] hover:text-[#ededed]"
              }`}
            >
              {tag}
            </button>
          ))}
        </div>

        <button
          type="button"
          disabled={!canActTurn}
          onClick={fireDartAtAim}
          className="flex-1 sm:flex-initial px-4 py-2 text-[11px] sm:text-xs font-bold tracking-wider sm:tracking-widest border border-[#f5c451] bg-[#f5c451]/18 text-[#f5c451] hover:bg-[#f5c451]/28 disabled:opacity-40 cursor-pointer whitespace-nowrap"
        >
          <span className="sm:hidden">[ THROW {snap.dartsInVisit.length + 1}/3 ]</span>
          <span className="hidden sm:inline">[ SPACE · THROW DART {snap.dartsInVisit.length + 1}/3 ]</span>
        </button>
      </div>
    </div>
  );
}

// =============================================================================
// BRISTLE SISAL DARTBOARD CANVAS RENDERER
// =============================================================================

function drawDartboardScene(
  ctx: CanvasRenderingContext2D,
  snap: Darts501Snapshot,
  opts: {
    aimNx: number;
    aimNy: number;
    showReticle: boolean;
    suggestedLabel: string | null;
    simTime: number;
  },
): void {
  ctx.clearRect(0, 0, BOARD_CANVAS_SIZE, BOARD_CANVAS_SIZE);

  // Dark surround backboard
  const bg = ctx.createRadialGradient(BOARD_CENTER, BOARD_CENTER, 80, BOARD_CENTER, BOARD_CENTER, 355);
  bg.addColorStop(0, "#15181c");
  bg.addColorStop(1, "#08090b");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, BOARD_CANVAS_SIZE, BOARD_CANVAS_SIZE);

  // Outer spider surround ring
  ctx.fillStyle = "#0e1013";
  ctx.beginPath();
  ctx.arc(BOARD_CENTER, BOARD_CENTER, BOARD_DOUBLE_R + 68, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "#2b3238";
  ctx.lineWidth = 3;
  ctx.stroke();

  const sliceRad = (18 * Math.PI) / 180;
  const rInner = BOARD_DOUBLE_R * DART_RINGS.innerSingle;
  const rTriple = BOARD_DOUBLE_R * DART_RINGS.triple;
  const rOuter = BOARD_DOUBLE_R * DART_RINGS.outerSingle;
  const rDouble = BOARD_DOUBLE_R * DART_RINGS.double;

  for (let i = 0; i < 20; i++) {
    const centerA = -Math.PI / 2 + i * sliceRad;
    const a0 = centerA - sliceRad / 2;
    const a1 = centerA + sliceRad / 2;
    const isEven = i % 2 === 0; // 20 (i=0) is Black single & Red double/triple

    const singleFill = isEven ? "#141518" : "#efe5cb";
    const ringFill = isEven ? "#dc2626" : "#15803d";

    const drawAnnulus = (rIn: number, rOut: number, fill: string) => {
      ctx.fillStyle = fill;
      ctx.beginPath();
      ctx.arc(BOARD_CENTER, BOARD_CENTER, rOut, a0, a1);
      ctx.arc(BOARD_CENTER, BOARD_CENTER, rIn, a1, a0, true);
      ctx.closePath();
      ctx.fill();
    };

    drawAnnulus(BOARD_DOUBLE_R * DART_RINGS.outerBull, rInner, singleFill);
    drawAnnulus(rInner, rTriple, ringFill);
    drawAnnulus(rTriple, rOuter, singleFill);
    drawAnnulus(rOuter, rDouble, ringFill);

    // Radial spider wire
    ctx.strokeStyle = "#b8bec8";
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(
      BOARD_CENTER + Math.cos(a0) * BOARD_DOUBLE_R * DART_RINGS.outerBull,
      BOARD_CENTER + Math.sin(a0) * BOARD_DOUBLE_R * DART_RINGS.outerBull,
    );
    ctx.lineTo(BOARD_CENTER + Math.cos(a0) * rDouble, BOARD_CENTER + Math.sin(a0) * rDouble);
    ctx.stroke();

    // Crisp Metallic Sector Numbers
    const numR = BOARD_DOUBLE_R + 36;
    ctx.fillStyle = "#e5e7eb";
    ctx.font = "bold 24px ui-monospace, SFMono-Regular, Menlo, monospace";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(
      String(DARTBOARD_ORDER[i]),
      BOARD_CENTER + Math.cos(centerA) * numR,
      BOARD_CENTER + Math.sin(centerA) * numR,
    );
  }

  // Outer Bull (25) & Double Bull (50)
  ctx.fillStyle = "#15803d";
  ctx.beginPath();
  ctx.arc(BOARD_CENTER, BOARD_CENTER, BOARD_DOUBLE_R * DART_RINGS.outerBull, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = "#dc2626";
  ctx.beginPath();
  ctx.arc(BOARD_CENTER, BOARD_CENTER, BOARD_DOUBLE_R * DART_RINGS.doubleBull, 0, Math.PI * 2);
  ctx.fill();

  // Concentric spider wire rings
  ctx.strokeStyle = "#c8ced8";
  ctx.lineWidth = 1.4;
  for (const rFrac of [
    DART_RINGS.doubleBull,
    DART_RINGS.outerBull,
    DART_RINGS.innerSingle,
    DART_RINGS.triple,
    DART_RINGS.outerSingle,
    DART_RINGS.double,
  ]) {
    ctx.beginPath();
    ctx.arc(BOARD_CENTER, BOARD_CENTER, BOARD_DOUBLE_R * rFrac, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Checkout suggestion beacon
  if (opts.suggestedLabel) {
    const tgt = getDartTargetCoords(opts.suggestedLabel);
    const sx = BOARD_CENTER + tgt.nx * BOARD_DOUBLE_R;
    const sy = BOARD_CENTER + tgt.ny * BOARD_DOUBLE_R;
    const pulse = 0.55 + 0.35 * Math.sin(opts.simTime * 5.5);
    ctx.strokeStyle = `rgba(52, 211, 153, ${pulse})`;
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.arc(sx, sy, 14, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Draw landed darts in current visit (with crisp shadow + flight X)
  for (let i = 0; i < snap.dartsInVisit.length; i++) {
    const d = snap.dartsInVisit[i];
    const dx = BOARD_CENTER + d.nx * BOARD_DOUBLE_R;
    const dy = BOARD_CENTER + d.ny * BOARD_DOUBLE_R;

    ctx.fillStyle = "rgba(0,0,0,0.55)";
    ctx.beginPath();
    ctx.arc(dx + 4, dy + 6, 5, 0, Math.PI * 2);
    ctx.fill();

    // Brass dart barrel + bright flight fin
    ctx.strokeStyle = "#f5c451";
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(dx - 5, dy - 5);
    ctx.lineTo(dx + 5, dy + 5);
    ctx.moveTo(dx + 5, dy - 5);
    ctx.lineTo(dx - 5, dy + 5);
    ctx.stroke();

    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.arc(dx, dy, 3.2, 0, Math.PI * 2);
    ctx.fill();
  }

  // Active breathing aim reticle
  if (opts.showReticle) {
    const rx = BOARD_CENTER + opts.aimNx * BOARD_DOUBLE_R;
    const ry = BOARD_CENTER + opts.aimNy * BOARD_DOUBLE_R;
    ctx.strokeStyle = "rgba(245, 196, 81, 0.92)";
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.arc(rx, ry, 11, 0, Math.PI * 2);
    ctx.moveTo(rx - 17, ry);
    ctx.lineTo(rx - 6, ry);
    ctx.moveTo(rx + 6, ry);
    ctx.lineTo(rx + 17, ry);
    ctx.moveTo(rx, ry - 17);
    ctx.lineTo(rx, ry - 6);
    ctx.moveTo(rx, ry + 6);
    ctx.lineTo(rx, ry + 17);
    ctx.stroke();
  }
}
