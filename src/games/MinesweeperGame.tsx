"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { GameComponentProps } from "@/lib/ai/types";
import { emitAsciiFx } from "@/lib/ascii/fx";
import { getMatchRng } from "@/lib/games/rng";
import { sfx } from "@/lib/sound/sfx";
import { UiIcon } from "@/components/InkwellIcons";

interface MineCell {
  mine: boolean;
  revealed: boolean;
  flagged: boolean;
  adj: number;
}

type Preset = "9x9" | "12x12";

function getPresetDims(preset: Preset) {
  return preset === "9x9" ? { size: 9, mines: 10 } : { size: 12, mines: 22 };
}

function emptyGrid(size: number): MineCell[][] {
  return Array.from({ length: size }, () =>
    Array.from({ length: size }, () => ({ mine: false, revealed: false, flagged: false, adj: 0 })),
  );
}

function populateMines(size: number, mineCount: number, safeR: number, safeC: number, rng: () => number): MineCell[][] {
  const g = emptyGrid(size);
  const candidates: Array<[number, number]> = [];
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (Math.abs(r - safeR) <= 1 && Math.abs(c - safeC) <= 1) continue;
      candidates.push([r, c]);
    }
  }
  for (let i = candidates.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [candidates[i], candidates[j]] = [candidates[j], candidates[i]];
  }
  for (let k = 0; k < Math.min(mineCount, candidates.length); k++) {
    const [mr, mc] = candidates[k];
    g[mr][mc].mine = true;
  }
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (g[r][c].mine) continue;
      let count = 0;
      for (let dr = -1; dr <= 1; dr++) {
        for (let dc = -1; dc <= 1; dc++) {
          const nr = r + dr;
          const nc = c + dc;
          if (nr >= 0 && nr < size && nc >= 0 && nc < size && g[nr][nc].mine) count++;
        }
      }
      g[r][c].adj = count;
    }
  }
  return g;
}

function floodReveal(grid: MineCell[][], startR: number, startC: number): number {
  const size = grid.length;
  const queue: Array<[number, number]> = [[startR, startC]];
  let newlyRevealed = 0;
  while (queue.length > 0) {
    const [r, c] = queue.shift()!;
    const cell = grid[r][c];
    if (cell.revealed || cell.flagged || cell.mine) continue;
    cell.revealed = true;
    newlyRevealed++;
    if (cell.adj === 0) {
      for (let dr = -1; dr <= 1; dr++) {
        for (let dc = -1; dc <= 1; dc++) {
          const nr = r + dr;
          const nc = c + dc;
          if (nr >= 0 && nr < size && nc >= 0 && nc < size && !grid[nr][nc].revealed) {
            queue.push([nr, nc]);
          }
        }
      }
    }
  }
  return newlyRevealed;
}

const ADJ_COLORS: Record<number, string> = {
  1: "#38bdf8",
  2: "#4ade80",
  3: "#fb7185",
  4: "#a78bfa",
  5: "#f97316",
  6: "#22d3ee",
  7: "#f2f2f2",
  8: "#999999",
};

export function MinesweeperGame({
  config,
  onStatusChange,
  onCommentary,
  onMatchEnd,
  onScoreChange,
}: GameComponentProps) {
  const [preset, setPreset] = useState<Preset>("9x9");
  const { size, mines } = getPresetDims(preset);

  const [grid, setGrid] = useState<MineCell[][]>(() => emptyGrid(size));
  const [generated, setGenerated] = useState(false);
  const [flagMode, setFlagMode] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [outcome, setOutcome] = useState<"playing" | "won" | "lost" | "p1done">("playing");
  const [player, setPlayer] = useState<1 | 2>(1);
  const [p1Result, setP1Result] = useState<{ won: boolean; time: number; safe: number } | null>(null);
  const rngRef = useRef<(() => number) | null>(null);
  const longPressRef = useRef<{ timer: ReturnType<typeof setTimeout> | null; fired: boolean }>({
    timer: null,
    fired: false,
  });

  const revealedCount = grid.flat().filter((c) => c.revealed && !c.mine).length;
  const flagCount = grid.flat().filter((c) => c.flagged).length;
  const totalSafe = size * size - mines;

  useEffect(() => {
    if (!generated || outcome !== "playing") return;
    const id = setInterval(() => {
      if (document.hidden || document.querySelector('[role="dialog"]')) return;
      setElapsed((e) => e + 1);
    }, 1000);
    return () => clearInterval(id);
  }, [generated, outcome]);

  useEffect(() => {
    if (outcome === "won") {
      if (config.opponent === "friend" && p1Result) {
        onStatusChange(
          p1Result.won
            ? elapsed < p1Result.time
              ? `P2 WINS (${elapsed}s vs ${p1Result.time}s)!`
              : p1Result.time < elapsed
                ? `P1 WINS (${p1Result.time}s vs ${elapsed}s)!`
                : `DRAW (${elapsed}s)!`
            : `P2 WINS BY CLEARING ALL MINES!`,
        );
      } else {
        onStatusChange(`FIELD CLEARED IN ${elapsed}s!`);
      }
    } else if (outcome === "lost") {
      if (config.opponent === "friend" && p1Result) {
        onStatusChange(
          p1Result.won
            ? `P1 WINS (P2 DETONATED AT ${revealedCount}/${totalSafe})!`
            : revealedCount > p1Result.safe
              ? `P2 WINS (${revealedCount} vs ${p1Result.safe} TILES)!`
              : p1Result.safe > revealedCount
                ? `P1 WINS (${p1Result.safe} vs ${revealedCount} TILES)!`
                : `DRAW (${revealedCount} TILES)!`,
        );
      } else {
        onStatusChange(`DETONATED — CLEARED ${revealedCount}/${totalSafe} SAFE CELLS`);
      }
    } else if (outcome === "p1done") {
      onStatusChange(`P1 FINISHED — PASS TO PLAYER 2`);
    } else {
      onStatusChange(
        `P${player} · MINES LEFT: ${Math.max(0, mines - flagCount)} · SAFE: ${revealedCount}/${totalSafe} · ${elapsed}s`,
      );
    }
  }, [outcome, elapsed, mines, flagCount, revealedCount, totalSafe, player, config.opponent, p1Result, onStatusChange]);

  const finishTurn = useCallback(
    (won: boolean, safeTiles: number) => {
      const scoreVal = safeTiles * 10 + (won ? Math.max(50, 300 - elapsed * 2) : 0);
      if (config.opponent === "friend" && player === 1) {
        setP1Result({ won, time: elapsed, safe: safeTiles });
        setOutcome("p1done");
        return;
      }

      setOutcome(won ? "won" : "lost");
      if (config.opponent === "friend" && p1Result) {
        const p1WonDuel =
          (p1Result.won && !won) ||
          (p1Result.won && won && p1Result.time < elapsed) ||
          (!p1Result.won && !won && p1Result.safe > safeTiles);
        const p2WonDuel =
          (!p1Result.won && won) ||
          (p1Result.won && won && elapsed < p1Result.time) ||
          (!p1Result.won && !won && safeTiles > p1Result.safe);
        if (p1WonDuel || p2WonDuel) {
          emitAsciiFx("win");
          sfx.win();
        }
        onMatchEnd?.({
          kind: p1WonDuel || p2WonDuel ? "win" : "draw",
          score: Math.max(p1Result.safe * 10, scoreVal),
        });
      } else {
        if (won) {
          emitAsciiFx("win");
          sfx.win();
          onCommentary(`Swept every mine in ${elapsed}s!`);
        } else {
          emitAsciiFx("explosion");
          sfx.lose();
          onCommentary("Step into a live mine — careful around those 3s!");
        }
        onScoreChange?.(scoreVal);
        onMatchEnd?.({ kind: won ? "win" : "lose", score: scoreVal });
      }
    },
    [config.opponent, elapsed, onCommentary, onMatchEnd, onScoreChange, p1Result, player],
  );

  const cloneGrid = (g: MineCell[][]) => g.map((row) => row.map((c) => ({ ...c })));

  const handleToggleFlag = (r: number, c: number) => {
    if (outcome !== "playing" || grid[r][c].revealed) return;
    const next = cloneGrid(grid);
    next[r][c].flagged = !next[r][c].flagged;
    sfx.click();
    setGrid(next);
  };

  const handleCellClick = (r: number, c: number) => {
    if (outcome !== "playing") return;
    if (flagMode && !grid[r][c].revealed) {
      handleToggleFlag(r, c);
      return;
    }

    if (!rngRef.current) rngRef.current = getMatchRng(`minesweeper-${preset}-p${player}`);
    let next = generated ? cloneGrid(grid) : populateMines(size, mines, r, c, rngRef.current);
    if (!generated) setGenerated(true);

    const target = next[r][c];
    if (target.flagged) return;

    // Chord reveal when clicking an already revealed numbered cell with matching adjacent flags
    if (target.revealed && target.adj > 0) {
      let adjFlags = 0;
      const neighbors: Array<[number, number]> = [];
      for (let dr = -1; dr <= 1; dr++) {
        for (let dc = -1; dc <= 1; dc++) {
          if (dr === 0 && dc === 0) continue;
          const nr = r + dr;
          const nc = c + dc;
          if (nr >= 0 && nr < size && nc >= 0 && nc < size) {
            if (next[nr][nc].flagged) adjFlags++;
            else if (!next[nr][nc].revealed) neighbors.push([nr, nc]);
          }
        }
      }
      if (adjFlags !== target.adj || neighbors.length === 0) return;

      for (const [nr, nc] of neighbors) {
        if (next[nr][nc].mine) {
          for (const row of next) for (const cell of row) if (cell.mine) cell.revealed = true;
          setGrid(next);
          finishTurn(false, next.flat().filter((x) => x.revealed && !x.mine).length);
          return;
        }
        floodReveal(next, nr, nc);
      }
    } else if (target.mine) {
      for (const row of next) for (const cell of row) if (cell.mine) cell.revealed = true;
      setGrid(next);
      finishTurn(false, next.flat().filter((x) => x.revealed && !x.mine).length);
      return;
    } else {
      const gained = floodReveal(next, r, c);
      if (gained > 4) sfx.capture();
      else sfx.click();
    }

    const safeNow = next.flat().filter((x) => x.revealed && !x.mine).length;
    onScoreChange?.(safeNow * 10);
    if (safeNow >= totalSafe) {
      next = next.map((row) => row.map((cell) => (cell.mine ? { ...cell, flagged: true } : cell)));
      setGrid(next);
      finishTurn(true, safeNow);
      return;
    }
    setGrid(next);
  };

  const resetBoard = (newPreset: Preset, nextPlayer: 1 | 2 = 1) => {
    const dims = getPresetDims(newPreset);
    rngRef.current = null;
    setPreset(newPreset);
    setGrid(emptyGrid(dims.size));
    setGenerated(false);
    setElapsed(0);
    setOutcome("playing");
    setPlayer(nextPlayer);
  };

  if (outcome === "p1done" && p1Result) {
    return (
      <div className="flex flex-col items-center gap-4 py-10 text-center">
        <p className="text-sm font-bold text-[#38bdf8]">
          PLAYER 1: {p1Result.won ? `CLEARED IN ${p1Result.time}s` : `${p1Result.safe}/${totalSafe} TILES`}
        </p>
        <button
          type="button"
          onClick={() => {
            sfx.click();
            resetBoard(preset, 2);
          }}
          className="px-5 py-2.5 text-xs font-bold border border-[#facc15] text-[#facc15] cursor-pointer"
        >
          [ START PLAYER 2 SWEEP → ]
        </button>
      </div>
    );
  }

  return (
    <div className="flex flex-col items-center gap-3.5">
      <div className="flex flex-wrap items-center justify-center gap-2 text-xs">
        {(["9x9", "12x12"] as const).map((p) => (
          <button
            key={p}
            type="button"
            disabled={generated && outcome === "playing"}
            onClick={() => {
              sfx.click();
              resetBoard(p, player);
            }}
            className="px-2.5 py-1 border text-[11px] font-bold cursor-pointer disabled:opacity-45"
            style={{
              borderColor: preset === p ? "#38bdf8" : "#282828",
              color: preset === p ? "#38bdf8" : "#858585",
            }}
          >
            {p === "9x9" ? "9×9 (10 MINES)" : "12×12 (22 MINES)"}
          </button>
        ))}

        <button
          type="button"
          onClick={() => {
            sfx.click();
            setFlagMode((f) => !f);
          }}
          className="px-2.5 py-1 border text-[11px] font-bold cursor-pointer"
            style={{
              borderColor: flagMode ? "#fb7185" : "#242424",
              color: flagMode ? "#fb7185" : "#d4d4d4",
              backgroundColor: flagMode ? "rgba(251,113,133,0.12)" : "#0d0d0d",
            }}
          >
            <span className="inline-flex items-center gap-1.5">
              <UiIcon kind="flag" className="w-3 h-3" />
              <span>{flagMode ? "FLAG MODE: ON" : "FLAG MODE: OFF"}</span>
            </span>
          </button>
      </div>

      <div className="border-2 border-[#242424] bg-[#070707] p-1.5 sm:p-2.5">
        <div className="grid gap-px sm:gap-0.5" style={{ gridTemplateColumns: `repeat(${size}, minmax(0, 1fr))` }}>
          {grid.map((row, r) =>
            row.map((cell, c) => {
              const sizeCls =
                size === 9
                  ? "w-[min(36px,9.4vw)] h-[min(36px,9.4vw)] sm:w-10 sm:h-10 text-xs sm:text-sm"
                  : "w-[min(28px,7.2vw)] h-[min(28px,7.2vw)] sm:w-8 sm:h-8 text-[10px] sm:text-xs";

              return (
                <button
                  key={`${r}-${c}`}
                  type="button"
                  onPointerDown={(e) => {
                    if (e.pointerType !== "touch" || outcome !== "playing" || cell.revealed) return;
                    longPressRef.current.fired = false;
                    if (longPressRef.current.timer) clearTimeout(longPressRef.current.timer);
                    longPressRef.current.timer = setTimeout(() => {
                      longPressRef.current.fired = true;
                      handleToggleFlag(r, c);
                    }, 360);
                  }}
                  onPointerUp={() => {
                    if (longPressRef.current.timer) {
                      clearTimeout(longPressRef.current.timer);
                      longPressRef.current.timer = null;
                    }
                  }}
                  onPointerCancel={() => {
                    if (longPressRef.current.timer) {
                      clearTimeout(longPressRef.current.timer);
                      longPressRef.current.timer = null;
                    }
                  }}
                  onClick={() => {
                    if (longPressRef.current.fired) {
                      longPressRef.current.fired = false;
                      return;
                    }
                    handleCellClick(r, c);
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    handleToggleFlag(r, c);
                  }}
                  className={`${sizeCls} border font-bold flex items-center justify-center transition-colors touch-manipulation ${
                    outcome === "playing" ? "cursor-pointer hover:border-[#38bdf8]" : "cursor-default"
                  }`}
                  style={{
                    borderColor: cell.revealed ? "#1c1c1c" : cell.flagged ? "#fb7185" : "#2e2e2e",
                    backgroundColor: cell.revealed
                      ? cell.mine
                        ? "rgba(244,63,94,0.28)"
                        : "#080808"
                      : "#121212",
                    color: cell.revealed
                      ? cell.mine
                        ? "#fb7185"
                        : ADJ_COLORS[cell.adj] ?? "#e5e5e5"
                      : cell.flagged
                        ? "#fb7185"
                        : "#525252",
                  }}
                >
                  {cell.revealed ? (
                    cell.mine ? "*" : cell.adj > 0 ? cell.adj : ""
                  ) : cell.flagged ? (
                    <UiIcon kind="flag" className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
                  ) : (
                    "·"
                  )}
                </button>
              );
            }),
          )}
        </div>
      </div>

      <p className="text-[11px] text-[#858585] text-center max-w-md">
        Tap/Click opens tiles · Right-click or Hold (mobile) plants a Flag · Click open numbers to chord-clear.
      </p>
    </div>
  );
}
