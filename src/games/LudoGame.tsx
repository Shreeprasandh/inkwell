"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { MatchConfig } from "@/lib/ai/types";
import { getOpponentComment } from "@/lib/ai/ollamaClient";
import { humanThinkMs } from "@/lib/ai/timing";
import { emitAsciiFx } from "@/lib/ascii/fx";
import { sfx } from "@/lib/sound/sfx";

// 52-cell outer track coordinates [row, col] on 15x15 Ludo grid (clockwise from Red start (6,1))
const TRACK: Array<[number, number]> = [
  [6, 1], [6, 2], [6, 3], [6, 4], [6, 5],
  [5, 6], [4, 6], [3, 6], [2, 6], [1, 6], [0, 6],
  [0, 7], [0, 8],
  [1, 8], [2, 8], [3, 8], [4, 8], [5, 8],
  [6, 9], [6, 10], [6, 11], [6, 12], [6, 13], [6, 14],
  [7, 14], [8, 14],
  [8, 13], [8, 12], [8, 11], [8, 10], [8, 9],
  [9, 8], [10, 8], [11, 8], [12, 8], [13, 8], [14, 8],
  [14, 7], [14, 6],
  [13, 6], [12, 6], [11, 6], [10, 6], [9, 6],
  [8, 5], [8, 4], [8, 3], [8, 2], [8, 1], [8, 0],
  [7, 0], [6, 0],
];

const SAFE_TRACK = new Set([0, 8, 13, 21, 26, 34, 39, 47]);

// Red (P1) starts at track index 0 -> home column row 7, cols 1..6
const RED_HOME: Array<[number, number]> = [
  [7, 1], [7, 2], [7, 3], [7, 4], [7, 5], [7, 6],
];
// Yellow (P2/Luna) starts opposite at track index 26 -> home column row 7, cols 13..8
const YELLOW_HOME: Array<[number, number]> = [
  [7, 13], [7, 12], [7, 11], [7, 10], [7, 9], [7, 8],
];

const DIE_ART: Record<number, [string, string, string]> = {
  1: ["┌───┐", "│ ● │", "└───┘"],
  2: ["┌───┐", "│● ●│", "└───┘"],
  3: ["┌───┐", "│●●●│", "└───┘"],
  4: ["┌───┐", "│: :│", "└───┘"],
  5: ["┌───┐", "│:●:│", "└───┘"],
  6: ["┌───┐", "│:::│", "└───┘"],
};

// Token progress: -1 = yard, 0..50 = outer track steps from player's start, 51..56 = home col, 57 = crown!
function getCoord(player: 1 | 2, prog: number): [number, number] | null {
  if (prog < 0 || prog >= 57) return null;
  if (prog <= 50) {
    const idx = ((player === 1 ? 0 : 26) + prog) % 52;
    return TRACK[idx];
  }
  const homeIdx = prog - 51;
  return player === 1 ? RED_HOME[homeIdx] : YELLOW_HOME[homeIdx];
}

function getGlobalTrackIdx(player: 1 | 2, prog: number): number | null {
  if (prog < 0 || prog > 50) return null;
  return ((player === 1 ? 0 : 26) + prog) % 52;
}

export function LudoGame({
  config,
  onStatusChange,
  onCommentary,
}: {
  config: MatchConfig;
  onStatusChange: (s: string) => void;
  onCommentary: (t: string) => void;
}) {
  const [p1Tokens, setP1Tokens] = useState<number[]>([-1, -1, -1, -1]);
  const [p2Tokens, setP2Tokens] = useState<number[]>([-1, -1, -1, -1]);
  const [turn, setTurn] = useState<1 | 2>(1);
  const [die, setDie] = useState<number | null>(null);
  const [rolling, setRolling] = useState(false);
  const [winner, setWinner] = useState<1 | 2 | null>(null);
  const [note, setNote] = useState("ROLL DIE TO DEPLOY FROM YARD");
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  const isAiTurn = config.opponent !== "friend" && turn === 2 && !winner;

  const activeTokens = turn === 1 ? p1Tokens : p2Tokens;
  const movableIndices = useMemo(() => {
    if (die === null || winner) return [];
    const res: number[] = [];
    activeTokens.forEach((prog, i) => {
      if (prog === -1 && die === 6) res.push(i);
      else if (prog >= 0 && prog + die <= 57) res.push(i);
    });
    return res;
  }, [activeTokens, die, winner]);

  useEffect(() => {
    if (winner === 1) onStatusChange("RED (PLAYER 1) WINS LUDO!");
    else if (winner === 2)
      onStatusChange(config.opponent === "friend" ? "GOLD (PLAYER 2) WINS LUDO!" : "LUNA WINS LUDO!");
    else onStatusChange(note);
  }, [winner, note, config.opponent, onStatusChange]);

  const rollDie = useCallback(() => {
    if (winner || rolling || die !== null) return;
    setRolling(true);
    sfx.dice();

    timerRef.current = setTimeout(() => {
      const rolled = 1 + Math.floor(Math.random() * 6);
      setRolling(false);
      setDie(rolled);
      const who = turn === 1 ? "P1 RED" : config.opponent === "friend" ? "P2 GOLD" : "LUNA";

      const curTokens = turn === 1 ? p1Tokens : p2Tokens;
      const canMove = curTokens.some((p) => (p === -1 && rolled === 6) || (p >= 0 && p + rolled <= 57));
      if (!canMove) {
        setNote(`${who} ROLLED ${rolled} — NO MOVES, TURN PASSES`);
        timerRef.current = setTimeout(() => {
          setDie(null);
          setTurn(turn === 1 ? 2 : 1);
        }, 700);
      } else {
        setNote(`${who} ROLLED ${rolled} — PICK A HIGHLIGHTED TOKEN`);
      }
    }, 240);
  }, [winner, rolling, die, turn, p1Tokens, p2Tokens, config.opponent]);

  const moveToken = useCallback(
    (tokenIdx: number) => {
      if (die === null || winner || !movableIndices.includes(tokenIdx)) return;
      const rolled = die;
      const myTokens = [...(turn === 1 ? p1Tokens : p2Tokens)];
      const oppTokens = [...(turn === 1 ? p2Tokens : p1Tokens)];
      const setMy = turn === 1 ? setP1Tokens : setP2Tokens;
      const setOpp = turn === 1 ? setP2Tokens : setP1Tokens;

      const curProg = myTokens[tokenIdx];
      const nextProg = curProg === -1 ? 0 : curProg + rolled;
      myTokens[tokenIdx] = nextProg;

      let captured = false;
      const landingTrack = getGlobalTrackIdx(turn, nextProg);
      if (landingTrack !== null && !SAFE_TRACK.has(landingTrack)) {
        oppTokens.forEach((op, oi) => {
          const oppTrack = getGlobalTrackIdx(turn === 1 ? 2 : 1, op);
          if (oppTrack === landingTrack) {
            oppTokens[oi] = -1;
            captured = true;
          }
        });
      }

      setMy(myTokens);
      if (captured) {
        setOpp(oppTokens);
        sfx.explosion();
        emitAsciiFx("capture");
      } else if (nextProg === 57) {
        sfx.capture();
        emitAsciiFx("capture");
      } else {
        sfx.drop();
      }

      setDie(null);

      if (myTokens.every((p) => p === 57)) {
        setWinner(turn);
        emitAsciiFx("win");
        if (turn === 1 || config.opponent === "friend") sfx.win();
        else sfx.lose();
        return;
      }

      const who = turn === 1 ? "P1 RED" : config.opponent === "friend" ? "P2 GOLD" : "LUNA";
      const bonus = rolled === 6 || captured || nextProg === 57;
      if (bonus) {
        setNote(
          captured
            ? `${who} CAPTURED A TOKEN! BONUS ROLL!`
            : nextProg === 57
              ? `${who} TOKEN CROWNED! BONUS ROLL!`
              : `${who} ROLLED 6 — BONUS ROLL!`,
        );
      } else {
        setTurn(turn === 1 ? 2 : 1);
        setNote(`${turn === 1 ? (config.opponent === "friend" ? "P2 GOLD" : "LUNA") : "P1 RED"} TURN — ROLL DIE`);
      }

      if (turn === 2) {
        const mood = captured ? "big_play" : nextProg === 57 ? "capture" : "move";
        getOpponentComment(config, "Ludo", captured ? "Captured your token!" : `Moved token to ${nextProg}.`, mood).then(
          onCommentary,
        );
      }
    },
    [die, winner, movableIndices, turn, p1Tokens, p2Tokens, config, onCommentary],
  );

  // AI Roll + Pick
  useEffect(() => {
    if (!isAiTurn) return;
    if (die === null && !rolling) {
      const t = setTimeout(() => rollDie(), humanThinkMs(config.difficulty, "quick"));
      return () => clearTimeout(t);
    }
    if (die !== null && movableIndices.length > 0) {
      const t = setTimeout(() => {
        let bestIdx = movableIndices[0];
        if (config.difficulty === "casual") {
          bestIdx = movableIndices[Math.floor(Math.random() * movableIndices.length)];
        } else {
          let bestScore = -Infinity;
          for (const idx of movableIndices) {
            const cur = p2Tokens[idx];
            const nxt = cur === -1 ? 0 : cur + die;
            let score = nxt * 0.5;
            if (cur === -1) score += 35;
            if (nxt === 57) score += 80;
            const land = getGlobalTrackIdx(2, nxt);
            if (land !== null && !SAFE_TRACK.has(land)) {
              const hits = p1Tokens.some((op) => getGlobalTrackIdx(1, op) === land);
              if (hits) score += 120;
            }
            if (land !== null && SAFE_TRACK.has(land)) score += 20;
            if (score > bestScore) {
              bestScore = score;
              bestIdx = idx;
            }
          }
        }
        moveToken(bestIdx);
      }, humanThinkMs(config.difficulty, "quick"));
      return () => clearTimeout(t);
    }
  }, [isAiTurn, die, rolling, movableIndices, config.difficulty, p1Tokens, p2Tokens, rollDie, moveToken]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector('[role="dialog"]')) return;
      if (e.code === "Space" && !isAiTurn && die === null && !rolling && !winner) {
        e.preventDefault();
        rollDie();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isAiTurn, die, rolling, winner, rollDie]);

  // Build lookup of board cells -> tokens
  const cellTokens = new Map<string, Array<{ player: 1 | 2; idx: number }>>();
  p1Tokens.forEach((p, i) => {
    const c = getCoord(1, p);
    if (c) {
      const k = `${c[0]}-${c[1]}`;
      cellTokens.set(k, [...(cellTokens.get(k) ?? []), { player: 1, idx: i }]);
    }
  });
  p2Tokens.forEach((p, i) => {
    const c = getCoord(2, p);
    if (c) {
      const k = `${c[0]}-${c[1]}`;
      cellTokens.set(k, [...(cellTokens.get(k) ?? []), { player: 2, idx: i }]);
    }
  });

  const trackCoordSet = new Map<string, number>();
  TRACK.forEach(([r, c], i) => trackCoordSet.set(`${r}-${c}`, i));

  return (
    <div className="flex flex-col lg:flex-row items-center justify-center gap-6">
      {/* 15x15 Ludo Board */}
      <div className="border-2 border-[#3b2f1a] bg-[#090807]/90 p-2">
        <div
          className="grid gap-0.5"
          style={{ gridTemplateColumns: "repeat(15, minmax(0, 1fr))" }}
        >
          {Array.from({ length: 15 }).map((_, r) =>
            Array.from({ length: 15 }).map((__, c) => {
              const inRedYard = r < 6 && c < 6;
              const inGreenYard = r < 6 && c > 8;
              const inBlueYard = r > 8 && c < 6;
              const inYellowYard = r > 8 && c > 8;
              const inCenter = r >= 6 && r <= 8 && c >= 6 && c <= 8;

              const isRedHome = RED_HOME.some(([hr, hc]) => hr === r && hc === c);
              const isYellowHome = YELLOW_HOME.some(([hr, hc]) => hr === r && hc === c);
              const tIdx = trackCoordSet.get(`${r}-${c}`);
              const isSafe = tIdx !== undefined && SAFE_TRACK.has(tIdx);

              // Yard token slots (positions [2,2],[2,3],[3,2],[3,3] for Red; [11,11],[11,12],[12,11],[12,12] for Yellow)
              const redYardIdx =
                r === 2 && c === 2 ? 0 : r === 2 && c === 3 ? 1 : r === 3 && c === 2 ? 2 : r === 3 && c === 3 ? 3 : -1;
              const yellowYardIdx =
                r === 11 && c === 11 ? 0 : r === 11 && c === 12 ? 1 : r === 12 && c === 11 ? 2 : r === 12 && c === 12 ? 3 : -1;

              const tokensHere = cellTokens.get(`${r}-${c}`) ?? [];
              const yardToken =
                redYardIdx !== -1 && p1Tokens[redYardIdx] === -1
                  ? { player: 1 as const, idx: redYardIdx }
                  : yellowYardIdx !== -1 && p2Tokens[yellowYardIdx] === -1
                    ? { player: 2 as const, idx: yellowYardIdx }
                    : null;

              const interactiveToken =
                yardToken && yardToken.player === turn && movableIndices.includes(yardToken.idx) && !isAiTurn
                  ? yardToken
                  : tokensHere.find((t) => t.player === turn && movableIndices.includes(t.idx) && !isAiTurn) ?? null;

              let bg = "#0b0b10";
              let border = "#1b1d26";
              if (inRedYard) {
                bg = "rgba(248,113,113,0.12)";
                border = "#3d1e1e";
              } else if (inYellowYard) {
                bg = "rgba(251,191,36,0.12)";
                border = "#3d311a";
              } else if (inGreenYard) {
                bg = "rgba(74,222,128,0.06)";
                border = "#172b1d";
              } else if (inBlueYard) {
                bg = "rgba(56,189,248,0.06)";
                border = "#172536";
              } else if (inCenter) {
                bg = r === 7 && c === 7 ? "rgba(251,191,36,0.22)" : "#13131b";
                border = "#3b2f1a";
              } else if (isRedHome || tIdx === 0) {
                bg = "rgba(248,113,113,0.16)";
                border = "#7f1d1d";
              } else if (isYellowHome || tIdx === 26) {
                bg = "rgba(251,191,36,0.16)";
                border = "#78350f";
              }

              return (
                <button
                  key={`${r}-${c}`}
                  type="button"
                  disabled={!interactiveToken}
                  onClick={() => interactiveToken && moveToken(interactiveToken.idx)}
                  className={`w-5 h-5 sm:w-7 sm:h-7 border flex items-center justify-center text-[10px] sm:text-xs font-bold transition-all ${
                    interactiveToken ? "cursor-pointer scale-110 ring-1 ring-white animate-pulse" : "cursor-default"
                  }`}
                  style={{ backgroundColor: bg, borderColor: border }}
                >
                  {yardToken ? (
                    <span style={{ color: yardToken.player === 1 ? "#f87171" : "#fbbf24" }}>●</span>
                  ) : tokensHere.length > 0 ? (
                    <span
                      style={{
                        color: tokensHere[0].player === 1 ? "#f87171" : "#fbbf24",
                      }}
                    >
                      {tokensHere.length > 1 ? tokensHere.length : "●"}
                    </span>
                  ) : r === 7 && c === 7 ? (
                    <span className="text-[#fbbf24]">♔</span>
                  ) : isSafe ? (
                    <span className="text-[#64748b] text-[9px]">★</span>
                  ) : null}
                </button>
              );
            }),
          )}
        </div>
      </div>

      {/* Controls */}
      <div className="border border-[#2b2519] bg-[#090807]/90 p-5 flex flex-col items-center gap-4 min-w-[230px]">
        <div className="text-xs space-y-1 text-center">
          <div className="text-[#f87171] font-bold">
            ● P1 RED CROWNED: {p1Tokens.filter((p) => p === 57).length}/4
          </div>
          <div className="text-[#fbbf24] font-bold">
            ● {config.opponent === "friend" ? "P2" : "LUNA"} GOLD CROWNED:{" "}
            {p2Tokens.filter((p) => p === 57).length}/4
          </div>
        </div>

        <pre className={`text-sm leading-tight font-bold text-[#fbbf24] ${rolling ? "animate-ascii-shake" : ""}`}>
          {DIE_ART[die ?? 6].join("\n")}
        </pre>

        <button
          type="button"
          disabled={isAiTurn || rolling || die !== null || Boolean(winner)}
          onClick={rollDie}
          className="px-5 py-2.5 text-xs font-bold border border-[#fbbf24] text-[#fbbf24] hover:bg-amber-500/15 disabled:opacity-35 cursor-pointer"
        >
          {die !== null ? `ROLLED ${die} — MOVE TOKEN` : "[ ROLL DIE (SPACE) ]"}
        </button>

        {movableIndices.length > 0 && !isAiTurn && (
          <div className="flex flex-wrap justify-center gap-1.5">
            {movableIndices.map((idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => moveToken(idx)}
                className="px-2.5 py-1 text-[11px] border border-[#e6e4dd] text-[#e6e4dd] hover:bg-white/10 cursor-pointer"
              >
                TOKEN #{idx + 1}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
