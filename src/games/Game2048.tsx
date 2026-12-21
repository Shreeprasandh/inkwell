"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { GameComponentProps } from "@/lib/ai/types";
import { emitAsciiFx } from "@/lib/ascii/fx";
import { getMatchRng } from "@/lib/games/rng";
import { DPadControls } from "@/components/ArcadeControls";
import { sfx } from "@/lib/sound/sfx";

type Grid = number[][];

function emptyGrid(): Grid {
  return Array.from({ length: 4 }, () => [0, 0, 0, 0]);
}

function spawnTile(grid: Grid, rng: () => number): Grid {
  const empty: Array<[number, number]> = [];
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 4; c++) {
      if (grid[r][c] === 0) empty.push([r, c]);
    }
  }
  if (empty.length === 0) return grid;
  const [r, c] = empty[Math.floor(rng() * empty.length)];
  const next = grid.map((row) => [...row]);
  next[r][c] = rng() < 0.9 ? 2 : 4;
  return next;
}

function slideLine(line: number[]): { out: number[]; gained: number } {
  const nums = line.filter((n) => n !== 0);
  const out: number[] = [];
  let gained = 0;
  let i = 0;
  while (i < nums.length) {
    if (i + 1 < nums.length && nums[i] === nums[i + 1]) {
      const merged = nums[i] * 2;
      out.push(merged);
      gained += merged;
      i += 2;
    } else {
      out.push(nums[i]);
      i += 1;
    }
  }
  while (out.length < 4) out.push(0);
  return { out, gained };
}

function hasAnyMoves(g: Grid): boolean {
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 4; c++) {
      if (g[r][c] === 0) return true;
      if (r < 3 && g[r][c] === g[r + 1][c]) return true;
      if (c < 3 && g[r][c] === g[r][c + 1]) return true;
    }
  }
  return false;
}

const TILE_STYLE: Record<number, { bg: string; border: string; text: string }> = {
  0: { bg: "#0c0c0c", border: "#1f1f1f", text: "#2e2e2e" },
  2: { bg: "#171c28", border: "#323b54", text: "#f2f2f2" },
  4: { bg: "#1c2420", border: "#345944", text: "#bbf7d0" },
  8: { bg: "#291b10", border: "#9a3412", text: "#fdba74" },
  16: { bg: "#331710", border: "#c2410c", text: "#fb923c" },
  32: { bg: "#3a141c", border: "#be123c", text: "#fda4af" },
  64: { bg: "#441016", border: "#e11d48", text: "#fecdd3" },
  128: { bg: "#342b0c", border: "#ca8a04", text: "#fef08a" },
  256: { bg: "#3e3108", border: "#eab308", text: "#fde047" },
  512: { bg: "#4a3806", border: "#facc15", text: "#fef9c3" },
  1024: { bg: "#10323e", border: "#06b6d4", text: "#a5f3fc" },
  2048: { bg: "#0d3b2b", border: "#10b981", text: "#6ee7b7" },
};

export function Game2048({
  config,
  onStatusChange,
  onCommentary,
  onMatchEnd,
  onScoreChange,
}: GameComponentProps) {
  const rngRef = useRef<(() => number) | null>(null);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);

  const [initialTuple] = useState<{ grid: Grid; rng: () => number }>(() => {
    const r = getMatchRng("2048");
    return { grid: spawnTile(spawnTile(emptyGrid(), r), r), rng: r };
  });
  const [grid, setGrid] = useState<Grid>(initialTuple.grid);
  useEffect(() => {
    if (!rngRef.current) rngRef.current = initialTuple.rng;
  }, [initialTuple]);
  const [score, setScore] = useState(0);
  const [reached2048, setReached2048] = useState(false);
  const [phase, setPhase] = useState<"playing" | "p1done" | "over">("playing");
  const [player, setPlayer] = useState<1 | 2>(1);
  const [p1Score, setP1Score] = useState(0);

  const maxTile = Math.max(...grid.flat());

  useEffect(() => {
    if (phase === "over") {
      if (config.opponent === "friend") {
        onStatusChange(
          p1Score > score
            ? `P1 WINS 2048 (${p1Score} vs ${score})!`
            : score > p1Score
              ? `P2 WINS 2048 (${score} vs ${p1Score})!`
              : `DRAW (${score} PTS)!`,
        );
      } else {
        onStatusChange(`NO MOVES LEFT · MAX TILE ${maxTile} · FINAL SCORE ${score}`);
      }
    } else if (phase === "p1done") {
      onStatusChange(`P1 FINISHED (${p1Score} PTS) — PASS TO PLAYER 2`);
    } else {
      onStatusChange(`P${player} · SCORE ${score} · MAX TILE ${maxTile}${reached2048 ? " · INFINITE MODE" : ""}`);
    }
  }, [phase, score, p1Score, player, maxTile, reached2048, config.opponent, onStatusChange]);

  const finishRun = useCallback(
    (finalScore: number, wonBoard = false) => {
      if (config.opponent === "friend" && player === 1) {
        setP1Score(finalScore);
        setPhase("p1done");
        return;
      }
      setPhase("over");
      const best = config.opponent === "friend" ? Math.max(p1Score, finalScore) : finalScore;
      onScoreChange?.(best);
      if (config.opponent === "friend") {
        const p1Won = p1Score > finalScore;
        const p2Won = finalScore > p1Score;
        if (p1Won || p2Won) sfx.win();
        onMatchEnd?.({ kind: p1Won || p2Won ? "win" : "draw", score: best });
      } else {
        onMatchEnd?.({ kind: wonBoard || reached2048 ? "win" : "lose", score: finalScore });
      }
    },
    [config.opponent, onMatchEnd, onScoreChange, p1Score, player, reached2048],
  );

  const move = useCallback(
    (dx: number, dy: number) => {
      if (phase !== "playing") return;
      if (!rngRef.current) rngRef.current = getMatchRng("2048");
      const rng = rngRef.current;

      const next = emptyGrid();
      let gainedTotal = 0;

      if (dx !== 0) {
        for (let r = 0; r < 4; r++) {
          const line = dx === -1 ? [...grid[r]] : [...grid[r]].reverse();
          const { out, gained } = slideLine(line);
          gainedTotal += gained;
          next[r] = dx === -1 ? out : [...out].reverse();
        }
      } else {
        for (let c = 0; c < 4; c++) {
          const col = [grid[0][c], grid[1][c], grid[2][c], grid[3][c]];
          const line = dy === -1 ? col : [...col].reverse();
          const { out, gained } = slideLine(line);
          gainedTotal += gained;
          const restored = dy === -1 ? out : [...out].reverse();
          for (let r = 0; r < 4; r++) next[r][c] = restored[r];
        }
      }

      const changed = next.some((row, r) => row.some((v, c) => v !== grid[r][c]));
      if (!changed) return;

      const spawned = spawnTile(next, rng);
      const nextScore = score + gainedTotal;
      setGrid(spawned);
      setScore(nextScore);
      onScoreChange?.(nextScore);

      if (gainedTotal > 0) sfx.coin();
      else sfx.click();

      const nextMax = Math.max(...spawned.flat());
      if (nextMax >= 2048 && !reached2048) {
        setReached2048(true);
        sfx.win();
        emitAsciiFx("win");
        onCommentary("2048 Tile forged! Keep merging toward 4096+!");
      }

      if (!hasAnyMoves(spawned)) {
        sfx.explosion();
        emitAsciiFx("explosion");
        finishRun(nextScore, nextMax >= 2048);
      }
    },
    [phase, grid, score, reached2048, onCommentary, onScoreChange, finishRun],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector('[role="dialog"]') || phase !== "playing") return;
      if (e.code === "ArrowLeft" || e.code === "KeyA") {
        e.preventDefault();
        move(-1, 0);
      } else if (e.code === "ArrowRight" || e.code === "KeyD") {
        e.preventDefault();
        move(1, 0);
      } else if (e.code === "ArrowUp" || e.code === "KeyW") {
        e.preventDefault();
        move(0, -1);
      } else if (e.code === "ArrowDown" || e.code === "KeyS") {
        e.preventDefault();
        move(0, 1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [phase, move]);

  if (phase === "p1done") {
    return (
      <div className="flex flex-col items-center gap-4 py-10 text-center">
        <p className="text-sm font-bold text-[#f59e0b]">PLAYER 1 SCORE: {p1Score} PTS</p>
        <button
          type="button"
          onClick={() => {
            sfx.click();
            const r = getMatchRng("2048-p2");
            rngRef.current = r;
            setPlayer(2);
            setScore(0);
            setReached2048(false);
            setGrid(spawnTile(spawnTile(emptyGrid(), r), r));
            setPhase("playing");
          }}
          className="px-5 py-2.5 text-xs font-bold border border-[#facc15] text-[#facc15] cursor-pointer"
        >
          [ START PLAYER 2 RUN → ]
        </button>
      </div>
    );
  }

  return (
    <div className="flex flex-col items-center gap-4">
      {reached2048 && phase === "playing" && (
        <div className="flex flex-wrap items-center justify-center gap-2 text-xs px-3 py-1.5 border border-[#10b981] bg-[#0d3b2b]/50 text-[#6ee7b7]">
          <span className="font-bold">★ 2048 REACHED — INFINITE CLIMB ACTIVE!</span>
          <button
            type="button"
            onClick={() => finishRun(score, true)}
            className="px-2 py-0.5 border border-[#6ee7b7] hover:bg-[#10b981]/20 cursor-pointer"
          >
            [ BANK SCORE &amp; FINISH ]
          </button>
        </div>
      )}

      <div
        onTouchStart={(e) => {
          const t = e.touches[0];
          touchStartRef.current = { x: t.clientX, y: t.clientY };
        }}
        onTouchEnd={(e) => {
          if (!touchStartRef.current) return;
          const t = e.changedTouches[0];
          const dx = t.clientX - touchStartRef.current.x;
          const dy = t.clientY - touchStartRef.current.y;
          touchStartRef.current = null;
          if (Math.hypot(dx, dy) < 20) return;
          if (Math.abs(dx) > Math.abs(dy)) move(dx > 0 ? 1 : -1, 0);
          else move(0, dy > 0 ? 1 : -1);
        }}
        className="border-2 border-[#3d2d14] bg-[#070707] p-2 sm:p-3 touch-none select-none"
      >
        <div className="grid grid-cols-4 gap-1.5 sm:gap-2">
          {grid.map((row, r) =>
            row.map((val, c) => {
              const st = TILE_STYLE[val] ?? { bg: "#3b1764", border: "#a855f7", text: "#f3e8ff" };
              return (
                <div
                  key={`${r}-${c}`}
                  className="w-[66px] h-[66px] sm:w-20 sm:h-20 border flex items-center justify-center font-bold tabular-nums transition-colors"
                  style={{
                    backgroundColor: st.bg,
                    borderColor: st.border,
                    color: st.text,
                    fontSize: val >= 1024 ? "18px" : val >= 128 ? "22px" : "26px",
                  }}
                >
                  {val === 0 ? "·" : val}
                </div>
              );
            }),
          )}
        </div>
      </div>

      <div className="md:hidden">
        <DPadControls accentColor="#f59e0b" onDirection={move} />
      </div>
      <p className="text-[11px] text-[#858585] text-center">
        Swipe or use Arrows / WASD to slide &amp; merge matching numbers. Push infinitely past 2048!
      </p>
    </div>
  );
}
