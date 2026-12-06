"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { GameComponentProps } from "@/lib/ai/types";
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
  p1Pos: number;
  p2Pos: number;
  turn: 1 | 2;
  die: number;
  hasRolled: boolean;
  rolling: boolean;
  moving: boolean;
  eventBanner: string;
  winner: 1 | 2 | null;
}

export function SnakesLaddersGame({
  config,
  remote,
  onStatusChange,
  onCommentary,
  onMatchEnd,
  onScoreChange,
}: GameComponentProps) {
  const [p1Pos, setP1Pos] = useState(1);
  const [p2Pos, setP2Pos] = useState(1);
  const [turn, setTurn] = useState<1 | 2>(1);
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
    player: 1 | 2;
    progress: number;
  } | null>(null);
  const [eventBanner, setEventBanner] = useState("ROLL DIE TO START CLIMBING");
  const [winner, setWinner] = useState<1 | 2 | null>(null);
  const stepTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const glideRafRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (stepTimerRef.current) clearTimeout(stepTimerRef.current);
      if (glideRafRef.current !== null) cancelAnimationFrame(glideRafRef.current);
    };
  }, []);

  const isAiTurn = (config.opponent === "luna" || config.opponent === "ollama") && turn === 2 && !winner && !moving && !rolling;
  const localSeat = remote?.localSeat ?? 1;
  const canLocalAct = !isAiTurn && !winner && !moving && !rolling && (!remote || (remote.status === "connected" && turn === localSeat));
  const remoteEndFiredRef = useRef(false);
  const pushRef = useRef<(s?: SlSnapshot) => void>(() => {});

  useEffect(() => {
    if (winner === 1) {
      onStatusChange(remote ? `${remote.role === "host" ? "YOU" : remote.peerName} REACHED 100 — VICTORY!` : "PLAYER 1 REACHED 100 — VICTORY!");
    } else if (winner === 2) {
      onStatusChange(
        remote
          ? `${remote.role === "guest" ? "YOU" : remote.peerName} REACHED 100 — VICTORY!`
          : config.opponent === "friend"
            ? "PLAYER 2 REACHED 100!"
            : "LUNA REACHED 100!",
      );
    } else {
      onStatusChange(eventBanner);
    }
  }, [winner, eventBanner, config.opponent, remote, onStatusChange]);

  const rollHost = useCallback(() => {
    if (winner || moving || rolling) return;
    setRolling(true);
    const who = turn === 1 ? "P1" : remote ? remote.peerName : config.opponent === "friend" ? "P2" : "LUNA";
    const startBanner = `${who} ROLLING THE DIE...`;
    setEventBanner(startBanner);
    pushRef.current({ p1Pos, p2Pos, turn, die, hasRolled, rolling: true, moving: false, eventBanner: startBanner, winner: null });

    rollWithPhysics({
      onFrame: (face) => setDie(face),
      onSettled: (rolled) => {
        setRolling(false);
        setHasRolled(true);
        setDie(rolled);
        setMoving(true);
        const activePlayer = turn;
        const startPos = activePlayer === 1 ? p1Pos : p2Pos;
        const setPos = activePlayer === 1 ? setP1Pos : setP2Pos;
        const bonusTag = rolled === 6 ? " (BONUS ROLL!)" : "";

        if (startPos + rolled > 100) {
          const nextTurn: 1 | 2 = rolled !== 6 ? (activePlayer === 1 ? 2 : 1) : activePlayer;
          const b = `${who} ROLLED ${rolled} — NEED EXACT ${100 - startPos} TO FINISH${bonusTag}`;
          setEventBanner(b);
          setMoving(false);
          if (rolled !== 6) setTurn(nextTurn);
          pushRef.current({ p1Pos, p2Pos, turn: nextTurn, die: rolled, hasRolled: true, rolling: false, moving: false, eventBanner: b, winner: null });
          return;
        }

        let cur = startPos;
        const target = startPos + rolled;
        let nextP1Val = p1Pos;
        let nextP2Val = p2Pos;
        const stepBanner = `${who} ROLLED ${rolled} → STEPPING FORWARD`;
        setEventBanner(stepBanner);
        pushRef.current({ p1Pos: nextP1Val, p2Pos: nextP2Val, turn: activePlayer, die: rolled, hasRolled: true, rolling: false, moving: true, eventBanner: stepBanner, winner: null });

        const finalizeTurn = (finalPos: number, bannerMsg: string) => {
          if (activePlayer === 1) nextP1Val = finalPos;
          else nextP2Val = finalPos;
          setMoving(false);
          setActiveJump(null);
          setGlide(null);
          onScoreChange?.(remote ? (localSeat === 1 ? nextP1Val : nextP2Val) : nextP1Val);

          if (finalPos === 100) {
            setWinner(activePlayer);
            pushRef.current({ p1Pos: nextP1Val, p2Pos: nextP2Val, turn: activePlayer, die: rolled, hasRolled: true, rolling: false, moving: false, eventBanner: bannerMsg, winner: activePlayer });
            const localWon = remote ? activePlayer === localSeat : activePlayer === 1 || config.opponent === "friend";
            if (localWon) {
              emitAsciiFx("win");
              sfx.win();
            } else {
              sfx.lose();
              if (!remote) getOpponentComment(config, "Snakes & Ladders", "Reached tile 100!", "win").then(onCommentary);
            }
            onMatchEnd?.({ kind: localWon ? "win" : "lose", score: localSeat === 1 ? nextP1Val : nextP2Val });
            return;
          }
          const nextTurn: 1 | 2 = rolled !== 6 ? (activePlayer === 1 ? 2 : 1) : activePlayer;
          if (rolled !== 6) setTurn(nextTurn);
          pushRef.current({ p1Pos: nextP1Val, p2Pos: nextP2Val, turn: nextTurn, die: rolled, hasRolled: true, rolling: false, moving: false, eventBanner: bannerMsg, winner: null });
          if (activePlayer === 2 && !remote && config.opponent !== "friend") {
            const mood = LADDERS[target] ? "big_play" : SNAKES[target] ? "setback" : "move";
            getOpponentComment(config, "Snakes & Ladders", `Rolled ${rolled} to tile ${finalPos}.`, mood).then(
              onCommentary,
            );
          }
        };

        const runGlide = (from: number, to: number, kind: "ladder" | "snake", durationMs: number, bannerMsg: string) => {
          const startedAt = performance.now();
          setGlide({ from, to, kind, player: activePlayer, progress: 0 });
          const tickGlide = (now: number) => {
            const t = Math.min(1, (now - startedAt) / durationMs);
            setGlide({ from, to, kind, player: activePlayer, progress: t });
            if (t < 1) {
              glideRafRef.current = requestAnimationFrame(tickGlide);
            } else {
              glideRafRef.current = null;
              setPos(to);
              finalizeTurn(to, bannerMsg);
            }
          };
          glideRafRef.current = requestAnimationFrame(tickGlide);
        };

        const hop = () => {
          if (cur < target) {
            cur++;
            if (activePlayer === 1) nextP1Val = cur;
            else nextP2Val = cur;
            setPos(cur);
            sfx.click();
            pushRef.current({ p1Pos: nextP1Val, p2Pos: nextP2Val, turn: activePlayer, die: rolled, hasRolled: true, rolling: false, moving: true, eventBanner: stepBanner, winner: null });
            stepTimerRef.current = setTimeout(hop, 105);
            return;
          }

          if (LADDERS[cur]) {
            const dest = LADDERS[cur];
            const lb = `${who} ROLLED ${rolled} → LADDER CLIMB ${cur} ↑ ${dest}!${bonusTag}`;
            setActiveJump({ from: cur, to: dest, kind: "ladder" });
            setEventBanner(lb);
            sfx.powerup();
            emitAsciiFx("powerup", { label: `LADDER ↑ ${dest}` });
            runGlide(cur, dest, "ladder", 500, lb);
            return;
          }

          if (SNAKES[cur]) {
            const dest = SNAKES[cur];
            const sb = `${who} ROLLED ${rolled} → SNAKE SLIDE ${cur} ↓ ${dest}!${bonusTag}`;
            setActiveJump({ from: cur, to: dest, kind: "snake" });
            setEventBanner(sb);
            sfx.explosion();
            emitAsciiFx("damage", { label: `SNAKE ↓ ${dest}`, shake: true });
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
  }, [winner, moving, rolling, turn, p1Pos, p2Pos, die, hasRolled, config, remote, localSeat, rollWithPhysics, onCommentary, onMatchEnd, onScoreChange]);

  const { sendIntent, pushState } = useRemoteGameSync<SlSnapshot, { type: "ROLL" }>({
    gameId: "snakes-ladders",
    remote,
    getSnapshot: () => ({ p1Pos, p2Pos, turn, die, hasRolled, rolling, moving, eventBanner, winner }),
    applySnapshot: (snap) => {
      setP1Pos(snap.p1Pos);
      setP2Pos(snap.p2Pos);
      setTurn(snap.turn);
      setDie(snap.die);
      setHasRolled(snap.hasRolled);
      setRolling(snap.rolling);
      setMoving(snap.moving);
      setEventBanner(snap.eventBanner);
      setWinner(snap.winner);
      if (snap.rolling) sfx.dice();
      else if (snap.moving) sfx.click();
      onScoreChange?.(localSeat === 1 ? snap.p1Pos : snap.p2Pos);
      if (snap.winner && !remoteEndFiredRef.current) {
        remoteEndFiredRef.current = true;
        const won = snap.winner === localSeat;
        if (won) {
          emitAsciiFx("win");
          sfx.win();
        } else {
          sfx.lose();
        }
        onMatchEnd?.({ kind: won ? "win" : "lose", score: localSeat === 1 ? snap.p1Pos : snap.p2Pos });
      }
    },
    onGuestIntent: (act) => {
      if (turn === 2 && act.type === "ROLL") rollHost();
    },
  });

  useEffect(() => {
    pushRef.current = pushState;
  }, [pushState]);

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
    const t = setTimeout(() => rollHost(), humanThinkMs(config.difficulty, "quick"));
    return () => clearTimeout(t);
  }, [isAiTurn, config.difficulty, rollHost]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector('[role="dialog"]')) return;
      if (e.code === "Space" && canLocalAct) {
        e.preventDefault();
        roll();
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
                const hasP1 = p1Pos === num && !(glide && glide.player === 1);
                const hasP2 = p2Pos === num && !(glide && glide.player === 2);

                return (
                  <div
                    key={num}
                    className="w-[27px] h-[27px] sm:w-10 sm:h-10 md:w-11 md:h-11 border flex flex-col items-center justify-between p-0.5 text-[8px] sm:text-[9px]"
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
                    <div className="w-full flex justify-between text-[7px] sm:text-[8px] opacity-75 leading-none">
                      <span>{num}</span>
                    </div>
                    <div className="flex gap-0.5 sm:gap-1 text-[10px] sm:text-xs font-bold z-20 leading-none">
                      {hasP1 && (
                        <span
                          key={`p1-${p1Pos}`}
                          className={`text-[#4ade80] ${moving && turn === 1 ? "animate-token-hop" : ""}`}
                        >
                          ▲
                        </span>
                      )}
                      {hasP2 && (
                        <span
                          key={`p2-${p2Pos}`}
                          className={`text-[#fb7185] ${moving && turn === 2 ? "animate-token-hop" : ""}`}
                        >
                          ◆
                        </span>
                      )}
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
                  {/* Snake Head */}
                  <circle cx={a.x} cy={a.y} r={16} fill="#fb7185" stroke="#ffe4e6" strokeWidth={2} />
                  <circle cx={a.x - 5} cy={a.y - 3} r={2.5} fill="#09090b" />
                  <circle cx={a.x + 5} cy={a.y - 3} r={2.5} fill="#09090b" />
                  {/* Tail tip */}
                  <circle cx={b.x} cy={b.y} r={6} fill="#fda4af" />
                </g>
              );
            })}

            {glide && (() => {
              const pt = pointOnGlidePath(glide.from, glide.to, glide.kind, glide.progress);
              const color = glide.player === 1 ? "#4ade80" : "#fb7185";
              return (
                <g transform={`translate(${pt.x}, ${pt.y})`}>
                  <circle r={22} fill="rgba(9,9,11,0.85)" stroke={color} strokeWidth={4} />
                  <text
                    textAnchor="middle"
                    dominantBaseline="central"
                    fill={color}
                    fontSize={24}
                    fontWeight="bold"
                  >
                    {glide.player === 1 ? "▲" : "◆"}
                  </text>
                </g>
              );
            })()}
          </svg>
        </div>
      </div>

      {/* Controls & Legend */}
      <div className="border border-[#232734] bg-[#070a08]/90 p-3.5 sm:p-5 flex flex-col items-center gap-4 w-full max-w-[260px] sm:w-auto sm:min-w-[230px]">
        <div className="text-xs space-y-1 text-center tabular-nums">
          <div className="text-[#4ade80] font-bold">▲ P1 TILE: {p1Pos}</div>
          <div className="text-[#fb7185] font-bold">
            ◆ {config.opponent === "friend" ? "P2" : "LUNA"} TILE: {p2Pos}
          </div>
        </div>

        <AsciiDie
          value={die}
          rolling={rolling}
          accentColor="#facc15"
          disabled={!canLocalAct}
          onClick={roll}
          caption={rolling ? "ROLLING..." : moving ? "HOPPING..." : hasRolled ? `ROLLED ${die}` : "READY TO ROLL"}
        />

        <button
          type="button"
          disabled={!canLocalAct}
          onClick={roll}
          className="px-5 py-2.5 text-xs font-bold border border-[#4ade80] text-[#4ade80] hover:bg-emerald-500/15 disabled:opacity-35 cursor-pointer"
        >
          {rolling ? "[ ROLLING... ]" : moving ? "[ HOPPING... ]" : "[ ROLL DIE (SPACE) ]"}
        </button>

        <div className="text-[10px] text-[#7c8296] text-center space-y-1 pt-2 border-t border-[#1b2820] w-full">
          <div className="text-[#4ade80]">GREEN RAILS = LADDERS UP</div>
          <div className="text-[#fb7185]">CORAL SERPENTS = SLIDE DOWN</div>
          <div>ROLL 6 = BONUS TURN</div>
        </div>
      </div>
    </div>
  );
}
