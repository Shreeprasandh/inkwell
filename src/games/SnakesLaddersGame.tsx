"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { MatchConfig } from "@/lib/ai/types";
import { getOpponentComment } from "@/lib/ai/ollamaClient";
import { humanThinkMs } from "@/lib/ai/timing";
import { emitAsciiFx } from "@/lib/ascii/fx";
import { AsciiDie, useAnimatedDieRoll } from "@/components/AsciiDie";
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
  const c1x = a.x + dx * 0.33 + perpX;
  const c1y = a.y + dy * 0.33 + perpY;
  const c2x = a.x + dx * 0.66 - perpX;
  const c2y = a.y + dy * 0.66 - perpY;
  const path = `M ${a.x} ${a.y} C ${c1x} ${c1y}, ${c2x} ${c2y}, ${b.x} ${b.y}`;
  return { a, b, path };
}

export function SnakesLaddersGame({
  config,
  onStatusChange,
  onCommentary,
}: {
  config: MatchConfig;
  onStatusChange: (s: string) => void;
  onCommentary: (t: string) => void;
}) {
  const [p1Pos, setP1Pos] = useState(1);
  const [p2Pos, setP2Pos] = useState(1);
  const [turn, setTurn] = useState<1 | 2>(1);
  const [die, setDie] = useState(1);
  const [rolling, setRolling] = useState(false);
  const [moving, setMoving] = useState(false);
  const { rollWithPhysics } = useAnimatedDieRoll();
  const [activeJump, setActiveJump] = useState<{ from: number; to: number; kind: "ladder" | "snake" } | null>(null);
  const [eventBanner, setEventBanner] = useState("ROLL DIE TO START CLIMBING");
  const [winner, setWinner] = useState<1 | 2 | null>(null);
  const stepTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (stepTimerRef.current) clearTimeout(stepTimerRef.current);
    };
  }, []);

  const isAiTurn = config.opponent !== "friend" && turn === 2 && !winner && !moving && !rolling;

  useEffect(() => {
    if (winner === 1) onStatusChange("PLAYER 1 REACHED 100 — VICTORY!");
    else if (winner === 2)
      onStatusChange(config.opponent === "friend" ? "PLAYER 2 REACHED 100!" : "LUNA REACHED 100!");
    else onStatusChange(eventBanner);
  }, [winner, eventBanner, config.opponent, onStatusChange]);

  const roll = useCallback(() => {
    if (winner || moving || rolling) return;
    setRolling(true);
    const who = turn === 1 ? "P1" : config.opponent === "friend" ? "P2" : "LUNA";
    setEventBanner(`${who} ROLLING THE DIE...`);

    rollWithPhysics({
      onFrame: (face) => setDie(face),
      onSettled: (rolled) => {
        setRolling(false);
        setMoving(true);
        const startPos = turn === 1 ? p1Pos : p2Pos;
        const setPos = turn === 1 ? setP1Pos : setP2Pos;

        if (startPos + rolled > 100) {
          setEventBanner(`${who} ROLLED ${rolled} — NEED EXACT ${100 - startPos} TO FINISH`);
          setMoving(false);
          if (rolled !== 6) setTurn(turn === 1 ? 2 : 1);
          return;
        }

        let cur = startPos;
        const target = startPos + rolled;
        setEventBanner(`${who} ROLLED ${rolled} → STEPPING FORWARD`);

        const finalizeTurn = (finalPos: number) => {
          setMoving(false);
          setActiveJump(null);
          if (finalPos === 100) {
            setWinner(turn);
            emitAsciiFx("win");
            if (turn === 1 || config.opponent === "friend") sfx.win();
            else sfx.lose();
            return;
          }
          if (rolled !== 6) {
            setTurn(turn === 1 ? 2 : 1);
          }
          if (turn === 2) {
            const mood = LADDERS[target] ? "big_play" : SNAKES[target] ? "setback" : "move";
            getOpponentComment(config, "Snakes & Ladders", `Rolled ${rolled} to tile ${finalPos}.`, mood).then(
              onCommentary,
            );
          }
        };

        const hop = () => {
          if (cur < target) {
            cur++;
            setPos(cur);
            sfx.click();
            stepTimerRef.current = setTimeout(hop, 105);
            return;
          }

          if (LADDERS[cur]) {
            const dest = LADDERS[cur];
            setActiveJump({ from: cur, to: dest, kind: "ladder" });
            setEventBanner(`${who} ROLLED ${rolled} → LADDER CLIMB ${cur} ↑ ${dest}!`);
            sfx.capture();
            emitAsciiFx("capture");
            stepTimerRef.current = setTimeout(() => {
              setPos(dest);
              finalizeTurn(dest);
            }, 520);
            return;
          }

          if (SNAKES[cur]) {
            const dest = SNAKES[cur];
            setActiveJump({ from: cur, to: dest, kind: "snake" });
            setEventBanner(`${who} ROLLED ${rolled} → SNAKE SLIDE ${cur} ↓ ${dest}!`);
            sfx.explosion();
            emitAsciiFx("explosion");
            stepTimerRef.current = setTimeout(() => {
              setPos(dest);
              finalizeTurn(dest);
            }, 560);
            return;
          }

          setEventBanner(`${who} ROLLED ${rolled} → TILE ${cur}${rolled === 6 ? " (BONUS ROLL!)" : ""}`);
          finalizeTurn(cur);
        };

        stepTimerRef.current = setTimeout(hop, 160);
      },
    });
  }, [winner, moving, rolling, turn, p1Pos, p2Pos, config, rollWithPhysics, onCommentary]);

  useEffect(() => {
    if (!isAiTurn) return;
    const t = setTimeout(() => roll(), humanThinkMs(config.difficulty, "quick"));
    return () => clearTimeout(t);
  }, [isAiTurn, config.difficulty, roll]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector('[role="dialog"]')) return;
      if (e.code === "Space" && !isAiTurn && !moving && !winner) {
        e.preventDefault();
        roll();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isAiTurn, moving, winner, roll]);

  return (
    <div className="flex flex-col lg:flex-row items-center justify-center gap-6">
      {/* 10x10 Board with Drawn Snakes & Ladders Overlay */}
      <div className="border border-[#1c3826] bg-[#060b08]/90 p-2">
        <div className="relative">
          <div className="grid grid-cols-10 gap-0.5">
            {Array.from({ length: 10 }).map((_, r) =>
              Array.from({ length: 10 }).map((__, c) => {
                const num = tileNumber(r, c);
                const ladderTo = LADDERS[num];
                const snakeTo = SNAKES[num];
                const hasP1 = p1Pos === num;
                const hasP2 = p2Pos === num;

                return (
                  <div
                    key={num}
                    className="w-8 h-8 sm:w-10 sm:h-10 md:w-11 md:h-11 border flex flex-col items-center justify-between p-0.5 text-[9px]"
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
                    <div className="w-full flex justify-between text-[8px] opacity-75">
                      <span>{num}</span>
                    </div>
                    <div className="flex gap-1 text-xs font-bold z-20">
                      {hasP1 && (
                        <span
                          key={`p1-${p1Pos}`}
                          className={`text-[#4ade80] drop-shadow-[0_0_6px_#4ade80] ${
                            moving && turn === 1 ? "animate-token-hop" : ""
                          }`}
                        >
                          ▲
                        </span>
                      )}
                      {hasP2 && (
                        <span
                          key={`p2-${p2Pos}`}
                          className={`text-[#fb7185] drop-shadow-[0_0_6px_#fb7185] ${
                            moving && turn === 2 ? "animate-token-hop" : ""
                          }`}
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
          </svg>
        </div>
      </div>

      {/* Controls & Legend */}
      <div className="border border-[#232734] bg-[#070a08]/90 p-5 flex flex-col items-center gap-4 min-w-[230px]">
        <div className="text-xs space-y-1 text-center">
          <div className="text-[#4ade80] font-bold">▲ P1 TILE: {p1Pos}</div>
          <div className="text-[#fb7185] font-bold">
            ◆ {config.opponent === "friend" ? "P2" : "LUNA"} TILE: {p2Pos}
          </div>
        </div>

        <AsciiDie
          value={die}
          rolling={rolling}
          accentColor="#facc15"
          disabled={isAiTurn || moving || rolling || Boolean(winner)}
          onClick={roll}
          caption={rolling ? "ROLLING..." : moving ? "HOPPING..." : `ROLLED ${die}`}
        />

        <button
          type="button"
          disabled={isAiTurn || moving || rolling || Boolean(winner)}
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
