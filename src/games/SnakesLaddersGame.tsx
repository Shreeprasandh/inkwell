"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { GameComponentProps, SeatNumber } from "@/lib/ai/types";
import { getOpponentComment } from "@/lib/ai/ollamaClient";
import { humanThinkMs } from "@/lib/ai/timing";
import { emitAsciiFx } from "@/lib/ascii/fx";
import { AsciiDie, useAnimatedDieRoll } from "@/components/AsciiDie";
import { useRemoteGameSync } from "@/lib/net/useRemoteGameSync";
import { sfx } from "@/lib/sound/sfx";

const LADDERS: Record<number, number> = {
  4: 14,
  9: 31,
  20: 38,
  28: 84,
  40: 59,
  51: 67,
  63: 81,
  71: 91,
};

const SNAKES: Record<number, number> = {
  17: 7,
  54: 34,
  62: 19,
  64: 60,
  87: 24,
  93: 73,
  95: 75,
  99: 78,
};

const RACER_META = [
  { glyph: "▲", hex: "#4ade80", bot: "YOU" },
  { glyph: "◆", hex: "#fb7185", bot: "LUNA" },
  { glyph: "●", hex: "#facc15", bot: "NOVA" },
  { glyph: "★", hex: "#38bdf8", bot: "KAI" },
] as const;

function tileNumber(row: number, col: number): number {
  const fromBottom = 9 - row;
  const base = fromBottom * 10;
  return fromBottom % 2 === 0 ? base + col + 1 : base + (10 - col);
}

function tileCenter(n: number): { x: number; y: number } {
  const fromBottom = Math.floor((n - 1) / 10);
  const row = 9 - fromBottom;
  const offset = (n - 1) % 10;
  const col = fromBottom % 2 === 0 ? offset : 9 - offset;
  return { x: col * 100 + 50, y: row * 100 + 50 };
}

function buildLadderSvg(from: number, to: number) {
  const a = tileCenter(from);
  const b = tileCenter(to);
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy) || 1;
  const nx = (-dy / len) * 14;
  const ny = (dx / len) * 14;
  const steps = Math.max(3, Math.floor(len / 34));
  const rungs: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    const mx = a.x + dx * t;
    const my = a.y + dy * t;
    rungs.push({ x1: mx - nx, y1: my - ny, x2: mx + nx, y2: my + ny });
  }
  return { a, b, nx, ny, rungs };
}

function buildSnakeSvg(from: number, to: number, idx: number) {
  const a = tileCenter(from);
  const b = tileCenter(to);
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy) || 1;
  const side = idx % 2 === 0 ? 1 : -1;
  const perpX = (-dy / len) * 62 * side;
  const perpY = (dx / len) * 62 * side;
  const c1 = { x: a.x + dx * 0.33 + perpX, y: a.y + dy * 0.33 + perpY };
  const c2 = { x: a.x + dx * 0.66 - perpX, y: a.y + dy * 0.66 - perpY };
  const path = `M ${a.x} ${a.y} C ${c1.x} ${c1.y}, ${c2.x} ${c2.y}, ${b.x} ${b.y}`;
  return { a, b, c1, c2, path };
}

function pointOnGlidePath(from: number, to: number, kind: "ladder" | "snake", t: number): { x: number; y: number } {
  const eased = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  if (kind === "ladder") {
    const a = tileCenter(from);
    const b = tileCenter(to);
    return { x: a.x + (b.x - a.x) * eased, y: a.y + (b.y - a.y) * eased };
  }
  const snakeKeys = Object.keys(SNAKES);
  const idx = Math.max(0, snakeKeys.indexOf(String(from)));
  const { a, c1, c2, b } = buildSnakeSvg(from, to, idx);
  const u = 1 - eased;
  return {
    x: u * u * u * a.x + 3 * u * u * eased * c1.x + 3 * u * eased * eased * c2.x + eased * eased * eased * b.x,
    y: u * u * u * a.y + 3 * u * u * eased * c1.y + 3 * u * eased * eased * c2.y + eased * eased * eased * b.y,
  };
}

interface SlSnapshot {
  seatCount?: 2 | 3 | 4;
  positions: number[];
  turnIdx: number;
  die: number;
  hasRolled: boolean;
  rolling: boolean;
  moving: boolean;
  activeJump?: { from: number; to: number; kind: "ladder" | "snake" } | null;
  eventBanner: string;
  winnerIdx: number | null;
}

export function SnakesLaddersGame({
  config,
  remote,
  onStatusChange,
  onCommentary,
  onMatchEnd,
  onScoreChange,
}: GameComponentProps) {
  const remoteConnectedCount = remote
    ? Math.min(4, Math.max(2, remote.seats.filter((s) => s.connected).length || 2))
    : 2;
  const defaultCount: 2 | 3 | 4 = remote
    ? (remoteConnectedCount as 2 | 3 | 4)
    : config.opponent === "friend"
      ? 2
      : 4;
  const [seatCount, setSeatCount] = useState<2 | 3 | 4>(defaultCount);
  const [positions, setPositions] = useState<number[]>([1, 1, 1, 1]);
  const [turnIdx, setTurnIdx] = useState(0);
  const [die, setDie] = useState(1);
  const [hasRolled, setHasRolled] = useState(false);
  const [rolling, setRolling] = useState(false);
  const [moving, setMoving] = useState(false);
  const { rollWithPhysics } = useAnimatedDieRoll();
  const [activeJump, setActiveJump] = useState<{ from: number; to: number; kind: "ladder" | "snake" } | null>(null);
  const [glide, setGlide] = useState<{
    from: number;
    to: number;
    kind: "ladder" | "snake";
    playerIdx: number;
    progress: number;
  } | null>(null);
  const [eventBanner, setEventBanner] = useState("ROLL DIE TO START CLIMBING");
  const [winnerIdx, setWinnerIdx] = useState<number | null>(null);
  const stepTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const glideRafRef = useRef<number | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (stepTimerRef.current) clearTimeout(stepTimerRef.current);
      if (glideRafRef.current !== null) cancelAnimationFrame(glideRafRef.current);
    };
  }, []);

  const effectiveCount: 2 | 3 | 4 = seatCount;
  const localSeat = remote?.localSeat ?? 1;
  const localIdx = localSeat - 1;

  const isSeatOfflineFallback = useMemo(() => {
    if (!remote || remote.role !== "host" || turnIdx <= 0) return false;
    const entry = remote.seats.find((s) => s.seat === turnIdx + 1);
    return !entry || !entry.connected;
  }, [remote, turnIdx]);

  const isAiTurn =
    ((!remote && (config.opponent === "luna" || config.opponent === "ollama") && turnIdx > 0) ||
      isSeatOfflineFallback) &&
    winnerIdx === null &&
    !moving &&
    !rolling;
  const canLocalAct =
    !isAiTurn &&
    winnerIdx === null &&
    !moving &&
    !rolling &&
    (!remote ||
      (remote.status === "connected" && localIdx < effectiveCount && turnIdx === localIdx));

  const remoteEndFiredRef = useRef(false);
  const guestHandlerRef = useRef<(act: { type: "ROLL" }, fromSeat: SeatNumber) => void>(() => {});

  const getSeatLabel = useCallback(
    (idx: number) => {
      if (remote) {
        if (idx + 1 === localSeat) return "YOU";
        const entry = remote.seats.find((s) => s.seat === idx + 1);
        if (entry) return `${entry.name}${entry.connected ? "" : " OFF"}`;
        return `BOT P${idx + 1}`;
      }
      if (config.opponent === "friend") return `P${idx + 1}`;
      if (idx === 0) return "YOU (P1)";
      return RACER_META[idx % 4].bot;
    },
    [remote, localSeat, config.opponent],
  );

  const { sendIntent, pushState } = useRemoteGameSync<SlSnapshot, { type: "ROLL" }>({
    gameId: "snakes-ladders",
    remote,
    getSnapshot: () => ({
      seatCount,
      positions,
      turnIdx,
      die,
      hasRolled,
      rolling,
      moving,
      activeJump,
      eventBanner,
      winnerIdx,
    }),
    applySnapshot: (snap) => {
      if (snap.seatCount === 2 || snap.seatCount === 3 || snap.seatCount === 4) {
        setSeatCount(snap.seatCount);
      }
      setPositions(snap.positions);
      setTurnIdx(snap.turnIdx);
      setDie(snap.die);
      setHasRolled(snap.hasRolled);
      setRolling(snap.rolling);
      setMoving(snap.moving);
      setActiveJump(snap.activeJump ?? null);
      setEventBanner(snap.eventBanner);
      setWinnerIdx(snap.winnerIdx);
      if (snap.rolling) sfx.dice();
      else if (snap.moving) sfx.click();
      onScoreChange?.(snap.positions[localIdx] ?? 1);
      if (snap.winnerIdx !== null && !remoteEndFiredRef.current) {
        remoteEndFiredRef.current = true;
        const won = snap.winnerIdx === localIdx;
        if (won) {
          emitAsciiFx("win");
          sfx.win();
        } else {
          sfx.lose();
        }
        onMatchEnd?.({
          kind: won ? "win" : "lose",
          score: snap.positions[localIdx] ?? 1,
          winnerSeat: (snap.winnerIdx + 1) as SeatNumber,
        });
      }
    },
    onGuestIntent: (act, fromSeat) => guestHandlerRef.current(act, fromSeat),
  });

  useEffect(() => {
    if (winnerIdx !== null) {
      onStatusChange(`${getSeatLabel(winnerIdx)} REACHED 100 — VICTORY!`);
    } else {
      onStatusChange(eventBanner);
    }
  }, [winnerIdx, eventBanner, getSeatLabel, onStatusChange]);

  const changeSeatCount = useCallback(
    (n: 2 | 3 | 4) => {
      if ((remote && remote.role !== "host") || hasRolled || moving || rolling) return;
      const nextBanner = `${n}P CLIMB READY — ROLL DIE TO START`;
      setSeatCount(n);
      setPositions([1, 1, 1, 1]);
      setTurnIdx(0);
      setDie(1);
      setWinnerIdx(null);
      setEventBanner(nextBanner);
      sfx.click();
      if (remote?.role === "host") {
        pushState({
          seatCount: n,
          positions: [1, 1, 1, 1],
          turnIdx: 0,
          die: 1,
          hasRolled: false,
          rolling: false,
          moving: false,
          activeJump: null,
          eventBanner: nextBanner,
          winnerIdx: null,
        });
      }
    },
    [remote, hasRolled, moving, rolling, pushState],
  );

  const rollHost = useCallback(() => {
    if (winnerIdx !== null || moving || rolling) return;
    setRolling(true);
    const activePlayer = turnIdx;
    const who = getSeatLabel(activePlayer);
    const startBanner = `${who} ROLLING THE DIE...`;
    setEventBanner(startBanner);
    pushState({
      seatCount: effectiveCount,
      positions,
      turnIdx,
      die,
      hasRolled,
      rolling: true,
      moving: false,
      eventBanner: startBanner,
      winnerIdx: null,
    });

    rollWithPhysics({
      onFrame: (face) => setDie(face),
      onSettled: (rolled) => {
        setRolling(false);
        setHasRolled(true);
        setDie(rolled);
        setMoving(true);
        const startPos = positions[activePlayer] ?? 1;
        const bonusTag = rolled === 6 ? " (BONUS ROLL!)" : "";

        // Overshoot hold pause (750ms) so exact-roll message stays readable before turn flips
        if (startPos + rolled > 100) {
          const nextTurn = rolled !== 6 ? (activePlayer + 1) % effectiveCount : activePlayer;
          const b = `${who} ROLLED ${rolled} — NEED EXACT ${100 - startPos} TO FINISH${bonusTag}`;
          setEventBanner(b);
          sfx.drop();
          pushState({
            seatCount: effectiveCount,
            positions,
            turnIdx: activePlayer,
            die: rolled,
            hasRolled: true,
            rolling: false,
            moving: true,
            eventBanner: b,
            winnerIdx: null,
          });
          stepTimerRef.current = setTimeout(() => {
            setMoving(false);
            if (rolled !== 6) setTurnIdx(nextTurn);
            pushState({
              seatCount: effectiveCount,
              positions,
              turnIdx: nextTurn,
              die: rolled,
              hasRolled: true,
              rolling: false,
              moving: false,
              eventBanner: b,
              winnerIdx: null,
            });
          }, 750);
          return;
        }

        let cur = startPos;
        const target = startPos + rolled;
        const workingPos = [...positions];
        const stepBanner = `${who} ROLLED ${rolled} → STEPPING FORWARD`;
        setEventBanner(stepBanner);
        pushState({
          seatCount: effectiveCount,
          positions: workingPos,
          turnIdx: activePlayer,
          die: rolled,
          hasRolled: true,
          rolling: false,
          moving: true,
          eventBanner: stepBanner,
          winnerIdx: null,
        });

        const finalizeTurn = (finalPos: number, bannerMsg: string) => {
          workingPos[activePlayer] = finalPos;
          setPositions([...workingPos]);
          setMoving(false);
          setActiveJump(null);
          setGlide(null);
          onScoreChange?.(workingPos[localIdx] ?? 1);

          if (finalPos === 100) {
            setWinnerIdx(activePlayer);
            pushState({
              seatCount: effectiveCount,
              positions: [...workingPos],
              turnIdx: activePlayer,
              die: rolled,
              hasRolled: true,
              rolling: false,
              moving: false,
              eventBanner: bannerMsg,
              winnerIdx: activePlayer,
            });
            const localWon = remote
              ? activePlayer === localIdx
              : activePlayer === 0 || config.opponent === "friend";
            if (localWon) {
              emitAsciiFx("win");
              sfx.win();
            } else {
              sfx.lose();
              if (!remote) {
                getOpponentComment(config, "Snakes & Ladders", `${who} reached tile 100!`, "win").then(
                  (msg) => {
                    if (mountedRef.current) onCommentary(msg);
                  },
                );
              }
            }
            onMatchEnd?.({
              kind: localWon ? "win" : "lose",
              score: workingPos[localIdx] ?? 1,
              winnerSeat: (activePlayer + 1) as SeatNumber,
            });
            return;
          }

          const nextTurn = rolled !== 6 ? (activePlayer + 1) % effectiveCount : activePlayer;
          if (rolled !== 6) setTurnIdx(nextTurn);
          pushState({
            seatCount: effectiveCount,
            positions: [...workingPos],
            turnIdx: nextTurn,
            die: rolled,
            hasRolled: true,
            rolling: false,
            moving: false,
            eventBanner: bannerMsg,
            winnerIdx: null,
          });
          if (activePlayer > 0 && !remote && config.opponent !== "friend") {
            const mood = LADDERS[target] ? "big_play" : SNAKES[target] ? "setback" : "move";
            getOpponentComment(
              config,
              "Snakes & Ladders",
              `${who} rolled ${rolled} to tile ${finalPos}.`,
              mood,
            ).then((msg) => {
              if (mountedRef.current) onCommentary(msg);
            });
          }
        };

        const runGlide = (
          from: number,
          to: number,
          kind: "ladder" | "snake",
          durationMs: number,
          bannerMsg: string,
        ) => {
          const startedAt = performance.now();
          setGlide({ from, to, kind, playerIdx: activePlayer, progress: 0 });
          const tickGlide = (now: number) => {
            if (!mountedRef.current) return;
            const t = Math.min(1, Math.max(0, (now - startedAt) / durationMs));
            setGlide({ from, to, kind, playerIdx: activePlayer, progress: t });
            if (t < 1) {
              glideRafRef.current = requestAnimationFrame(tickGlide);
            } else {
              glideRafRef.current = null;
              finalizeTurn(to, bannerMsg);
            }
          };
          glideRafRef.current = requestAnimationFrame(tickGlide);
        };

        const hop = () => {
          if (cur < target) {
            cur++;
            workingPos[activePlayer] = cur;
            setPositions([...workingPos]);
            sfx.click();
            pushState({
              seatCount: effectiveCount,
              positions: [...workingPos],
              turnIdx: activePlayer,
              die: rolled,
              hasRolled: true,
              rolling: false,
              moving: true,
              eventBanner: stepBanner,
              winnerIdx: null,
            });
            stepTimerRef.current = setTimeout(hop, 100);
            return;
          }

          if (LADDERS[cur]) {
            const dest = LADDERS[cur];
            const lb = `${who} ROLLED ${rolled} → LADDER CLIMB ${cur} ↑ ${dest}!${bonusTag}`;
            const jumpObj = { from: cur, to: dest, kind: "ladder" as const };
            setActiveJump(jumpObj);
            setEventBanner(lb);
            sfx.powerup();
            emitAsciiFx("powerup", { label: `LADDER ↑ ${dest}` });
            pushState({
              seatCount: effectiveCount,
              positions: [...workingPos],
              turnIdx: activePlayer,
              die: rolled,
              hasRolled: true,
              rolling: false,
              moving: true,
              activeJump: jumpObj,
              eventBanner: lb,
              winnerIdx: null,
            });
            runGlide(cur, dest, "ladder", 500, lb);
            return;
          }

          if (SNAKES[cur]) {
            const dest = SNAKES[cur];
            const sb = `${who} ROLLED ${rolled} → SNAKE SLIDE ${cur} ↓ ${dest}!${bonusTag}`;
            const jumpObj = { from: cur, to: dest, kind: "snake" as const };
            setActiveJump(jumpObj);
            setEventBanner(sb);
            sfx.explosion();
            emitAsciiFx("damage", { label: `SNAKE ↓ ${dest}`, shake: true });
            pushState({
              seatCount: effectiveCount,
              positions: [...workingPos],
              turnIdx: activePlayer,
              die: rolled,
              hasRolled: true,
              rolling: false,
              moving: true,
              activeJump: jumpObj,
              eventBanner: sb,
              winnerIdx: null,
            });
            runGlide(cur, dest, "snake", 560, sb);
            return;
          }

          const tb = `${who} ROLLED ${rolled} → TILE ${cur}${bonusTag}`;
          setEventBanner(tb);
          finalizeTurn(cur, tb);
        };

        stepTimerRef.current = setTimeout(hop, 160);
      },
    });
  }, [
    winnerIdx,
    moving,
    rolling,
    turnIdx,
    getSeatLabel,
    positions,
    die,
    hasRolled,
    rollWithPhysics,
    effectiveCount,
    localIdx,
    remote,
    config,
    onScoreChange,
    onMatchEnd,
    onCommentary,
    pushState,
  ]);

  useEffect(() => {
    guestHandlerRef.current = (act, fromSeat) => {
      if (turnIdx === fromSeat - 1 && act.type === "ROLL") rollHost();
    };
  }, [turnIdx, rollHost]);

  const roll = useCallback(() => {
    if (!canLocalAct) return;
    if (remote && remote.role === "guest") {
      sendIntent({ type: "ROLL" });
      return;
    }
    rollHost();
  }, [canLocalAct, remote, sendIntent, rollHost]);

  useEffect(() => {
    if (!isAiTurn) return;
    const ms =
      effectiveCount > 2
        ? Math.min(620, humanThinkMs(config.difficulty, "quick"))
        : humanThinkMs(config.difficulty, "quick");
    const t = setTimeout(() => rollHost(), ms);
    return () => clearTimeout(t);
  }, [isAiTurn, effectiveCount, config.difficulty, rollHost]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector('[role="dialog"]')) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.code === "Space") {
        e.preventDefault();
        if (canLocalAct) roll();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [canLocalAct, roll]);

  return (
    <div className="flex flex-col lg:flex-row items-center justify-center gap-6">
      {/* 10x10 Board with Drawn Snakes & Ladders Overlay */}
      <div className="border border-[#1c3826] bg-[#060b08]/90 p-1 sm:p-2">
        <div className="relative">
          <div className="grid grid-cols-10 gap-px sm:gap-0.5">
            {Array.from({ length: 10 }).map((_, r) =>
              Array.from({ length: 10 }).map((__, c) => {
                const num = tileNumber(r, c);
                const ladderTo = LADDERS[num];
                const snakeTo = SNAKES[num];
                const tokensHere = Array.from({ length: effectiveCount })
                  .map((_, pIdx) => pIdx)
                  .filter((pIdx) => positions[pIdx] === num && !(glide && glide.playerIdx === pIdx));

                return (
                  <div
                    key={num}
                    className="relative w-[30px] h-[30px] sm:w-12 sm:h-12 md:w-[56px] md:h-[56px] border flex items-center justify-center p-0.5 text-[8px] sm:text-[9px] overflow-hidden"
                    style={{
                      borderColor: ladderTo ? "#22c55e" : snakeTo ? "#fb7185" : "#16261d",
                      backgroundColor:
                        num === 100
                          ? "rgba(250,204,21,0.16)"
                          : ladderTo
                            ? "rgba(74,222,128,0.1)"
                            : snakeTo
                              ? "rgba(251,113,133,0.1)"
                              : "#08100b",
                    }}
                  >
                    <span className="pointer-events-none absolute top-0.5 left-1 text-[7px] sm:text-[9px] font-bold opacity-75 leading-none z-10">
                      {num}
                    </span>
                    <div className="relative flex flex-wrap content-center items-center justify-center gap-0.5 pt-1 sm:pt-1.5 z-20 leading-none">
                      {tokensHere.map((pIdx) => {
                        const m = RACER_META[pIdx % 4];
                        const isMine = pIdx === localIdx;
                        const isActive = turnIdx === pIdx && winnerIdx === null;
                        const count = tokensHere.length;
                        const sizeClass =
                          count >= 3
                            ? "w-2.5 h-2.5 sm:w-4 sm:h-4 md:w-[18px] md:h-[18px] text-[6px] sm:text-[9px] md:text-[10px]"
                            : count === 2
                              ? "w-3.5 h-3.5 sm:w-5 sm:h-5 md:w-[22px] md:h-[22px] text-[8px] sm:text-[11px] md:text-xs"
                              : "w-[20px] h-[20px] sm:w-7 sm:h-7 md:w-8 md:h-8 text-[10px] sm:text-sm md:text-base";
                        return (
                          <span
                            key={`p${pIdx}-${positions[pIdx]}`}
                            className={`rounded-full border border-[#070707] sm:border-2 flex items-center justify-center font-black shadow-[0_2px_6px_rgba(0,0,0,0.85)] transition-transform ${sizeClass} ${
                              moving && isActive
                                ? "animate-token-hop scale-110"
                                : isActive
                                  ? "scale-105"
                                  : ""
                            } ${
                              isMine
                                ? "ring-1 sm:ring-2 ring-white/90"
                                : isActive
                                  ? "ring-1 ring-[#facc15]/80"
                                  : ""
                            }`}
                            style={{ backgroundColor: m.hex, color: "#060606" }}
                            title={getSeatLabel(pIdx)}
                          >
                            {m.glyph}
                          </span>
                        );
                      })}
                    </div>
                  </div>
                );
              }),
            )}
          </div>

          {/* Drawn Ladders & Curved Snakes Overlay */}
          <svg
            viewBox="0 0 1000 1000"
            className="absolute inset-0 w-full h-full pointer-events-none z-10"
          >
            {Object.entries(LADDERS).map(([fromStr, to]) => {
              const from = Number(fromStr);
              const isLit = activeJump?.kind === "ladder" && activeJump.from === from;
              const { a, b, nx, ny, rungs } = buildLadderSvg(from, to);
              return (
                <g key={`L-${from}`} opacity={isLit ? 0.95 : 0.62}>
                  <line x1={a.x - nx} y1={a.y - ny} x2={b.x - nx} y2={b.y - ny} stroke="#4ade80" strokeWidth={isLit ? 9 : 6} />
                  <line x1={a.x + nx} y1={a.y + ny} x2={b.x + nx} y2={b.y + ny} stroke="#4ade80" strokeWidth={isLit ? 9 : 6} />
                  {rungs.map((rg, idx) => (
                    <line key={idx} x1={rg.x1} y1={rg.y1} x2={rg.x2} y2={rg.y2} stroke="#86efac" strokeWidth={5} />
                  ))}
                </g>
              );
            })}

            {Object.entries(SNAKES).map(([fromStr, to], idx) => {
              const from = Number(fromStr);
              const isLit = activeJump?.kind === "snake" && activeJump.from === from;
              const { a, b, path } = buildSnakeSvg(from, to, idx);
              return (
                <g key={`S-${from}`} opacity={isLit ? 0.98 : 0.72}>
                  <path
                    d={path}
                    fill="none"
                    stroke="#fb7185"
                    strokeWidth={isLit ? 14 : 10}
                    strokeLinecap="round"
                  />
                  <path
                    d={path}
                    fill="none"
                    stroke="#4c0519"
                    strokeWidth={6}
                    strokeDasharray="10 14"
                    strokeLinecap="round"
                  />
                  <circle cx={a.x} cy={a.y} r={16} fill="#fb7185" stroke="#ffe4e6" strokeWidth={2} />
                  <circle cx={a.x - 5} cy={a.y - 3} r={2.5} fill="#09090b" />
                  <circle cx={a.x + 5} cy={a.y - 3} r={2.5} fill="#09090b" />
                  <circle cx={b.x} cy={b.y} r={6} fill="#fda4af" />
                </g>
              );
            })}

            {glide && (() => {
              const pt = pointOnGlidePath(glide.from, glide.to, glide.kind, glide.progress);
              const m = RACER_META[glide.playerIdx % 4];
              return (
                <g transform={`translate(${pt.x}, ${pt.y})`}>
                  {glide.playerIdx === localIdx && (
                    <circle r={31} fill="none" stroke="rgba(255,255,255,0.9)" strokeWidth={3.5} />
                  )}
                  <circle r={26} fill={m.hex} stroke="#070707" strokeWidth={4} />
                  <text
                    textAnchor="middle"
                    dominantBaseline="central"
                    fill="#060606"
                    fontSize={26}
                    fontWeight="900"
                  >
                    {m.glyph}
                  </text>
                </g>
              );
            })()}
          </svg>
        </div>
      </div>

      {/* Controls & Multi-Seat Legend */}
      <div className="border border-[#242424] bg-[#070a08]/90 p-3.5 sm:p-5 flex flex-col items-center gap-3.5 w-full max-w-[280px] sm:w-auto sm:min-w-[244px]">
        {(!remote || remote.role === "host") && !hasRolled && (
          <div className="flex flex-wrap items-center justify-center gap-1 text-[10px]">
            <span className="text-[#858585] mr-1">SEATS:</span>
            {([2, 3, 4] as const).map((n) => (
              <button
                key={n}
                type="button"
                onClick={() => changeSeatCount(n)}
                className={`px-2 py-0.5 border cursor-pointer ${
                  seatCount === n
                    ? "border-[#4ade80] text-[#4ade80] font-bold bg-[#4ade80]/10"
                    : "border-[#2e2e2e] text-[#858585] hover:text-[#ededed]"
                }`}
              >
                {n}P
              </button>
            ))}
          </div>
        )}

        <div className="w-full text-xs space-y-1 tabular-nums">
          {Array.from({ length: effectiveCount }).map((_, idx) => {
            const m = RACER_META[idx % 4];
            const active = turnIdx === idx && winnerIdx === null;
            return (
              <div
                key={idx}
                className="flex items-center justify-between px-2 py-1 border"
                style={{
                  borderColor: active ? m.hex : "#1d2922",
                  backgroundColor: active ? `${m.hex}18` : "transparent",
                  color: m.hex,
                }}
              >
                <span className="font-bold truncate pr-2">
                  {active ? "▸ " : `${m.glyph} `}
                  {getSeatLabel(idx)}
                </span>
                <span className="font-bold shrink-0">TILE {positions[idx]}</span>
              </div>
            );
          })}
        </div>

        <AsciiDie
          value={die}
          rolling={rolling}
          accentColor={RACER_META[turnIdx % 4].hex}
          disabled={!canLocalAct}
          onClick={roll}
          caption={rolling ? "ROLLING..." : moving ? "HOPPING..." : hasRolled ? `ROLLED ${die}` : "READY TO ROLL"}
        />

        <button
          type="button"
          disabled={!canLocalAct}
          onClick={roll}
          className="px-5 py-2.5 text-xs font-bold border hover:bg-white/10 disabled:opacity-35 cursor-pointer"
          style={{
            borderColor: RACER_META[turnIdx % 4].hex,
            color: RACER_META[turnIdx % 4].hex,
          }}
        >
          {rolling ? "[ ROLLING... ]" : moving ? "[ HOPPING... ]" : "[ ROLL DIE (SPACE) ]"}
        </button>

        <div className="text-[10px] text-[#7a7a7a] text-center space-y-1 pt-2 border-t border-[#1b2820] w-full">
          <div className="text-[#4ade80]">GREEN RAILS = LADDERS UP</div>
          <div className="text-[#fb7185]">CORAL SERPENTS = SLIDE DOWN</div>
          <div>ROLL 6 = BONUS TURN</div>
        </div>
      </div>
    </div>
  );
}
