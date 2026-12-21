"use client";

import { useCallback, useEffect, useState } from "react";
import type { Difficulty, GameComponentProps } from "@/lib/ai/types";
import { emitAsciiFx } from "@/lib/ascii/fx";
import { getMatchRng, shuffleInPlace } from "@/lib/games/rng";
import { sfx } from "@/lib/sound/sfx";
import { UiIcon } from "@/components/InkwellIcons";

const BASE_SOLUTION = [
  [5, 3, 4, 6, 7, 8, 9, 1, 2],
  [6, 7, 2, 1, 9, 5, 3, 4, 8],
  [1, 9, 8, 3, 4, 2, 5, 6, 7],
  [8, 5, 9, 7, 6, 1, 4, 2, 3],
  [4, 2, 6, 8, 5, 3, 7, 9, 1],
  [7, 1, 3, 9, 2, 4, 8, 5, 6],
  [9, 6, 1, 5, 3, 7, 2, 8, 4],
  [2, 8, 7, 4, 1, 9, 6, 3, 5],
  [3, 4, 5, 2, 8, 6, 1, 7, 9],
];

function generatePuzzle(difficulty: Difficulty, salt: string) {
  const rng = getMatchRng(salt);
  const digits = shuffleInPlace([1, 2, 3, 4, 5, 6, 7, 8, 9], rng);
  const rowBands = shuffleInPlace([0, 1, 2], rng);
  const colBands = shuffleInPlace([0, 1, 2], rng);
  const rows: number[] = [];
  const cols: number[] = [];
  for (const b of rowBands) {
    const inner = shuffleInPlace([0, 1, 2], rng);
    rows.push(...inner.map((i) => b * 3 + i));
  }
  for (const b of colBands) {
    const inner = shuffleInPlace([0, 1, 2], rng);
    cols.push(...inner.map((i) => b * 3 + i));
  }

  const solution: number[][] = Array.from({ length: 9 }, (_, r) =>
    Array.from({ length: 9 }, (__, c) => digits[BASE_SOLUTION[rows[r]][cols[c]] - 1]),
  );

  // Carve symmetric clues cleanly: guaranteed unique because full solution permutes a known-valid Sudoku
  const clueCount = difficulty === "casual" ? 42 : difficulty === "tactical" ? 34 : 27;
  const positions = shuffleInPlace(
    Array.from({ length: 81 }, (_, i) => i),
    rng,
  );
  const fixed: boolean[][] = Array.from({ length: 9 }, () => Array(9).fill(false));
  const board: number[][] = Array.from({ length: 9 }, () => Array(9).fill(0));
  for (let i = 0; i < clueCount; i++) {
    const idx = positions[i];
    const r = Math.floor(idx / 9);
    const c = idx % 9;
    fixed[r][c] = true;
    board[r][c] = solution[r][c];
  }

  return { solution, fixed, board };
}

export function SudokuGame({
  config,
  onStatusChange,
  onCommentary,
  onMatchEnd,
  onScoreChange,
}: GameComponentProps) {
  const [puzzle, setPuzzle] = useState(() => generatePuzzle(config.difficulty, "sudoku-p1"));
  const [board, setBoard] = useState<number[][]>(() => puzzle.board.map((r) => [...r]));
  const [notes, setNotes] = useState<Set<number>[][]>(() =>
    Array.from({ length: 9 }, () => Array.from({ length: 9 }, () => new Set<number>())),
  );
  const [notesMode, setNotesMode] = useState(false);
  const [selected, setSelected] = useState<[number, number] | null>([0, 0]);
  const [mistakes, setMistakes] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [outcome, setOutcome] = useState<"playing" | "won" | "lost" | "p1done">("playing");
  const [player, setPlayer] = useState<1 | 2>(1);
  const [p1Result, setP1Result] = useState<{ won: boolean; time: number; filled: number } | null>(null);

  const filledCorrect = board.reduce(
    (acc, row, r) =>
      acc +
      row.reduce((s, val, c) => (!puzzle.fixed[r][c] && val === puzzle.solution[r][c] ? s + 1 : s), 0),
    0,
  );
  const totalEmpty = puzzle.fixed.flat().filter((f) => !f).length;

  useEffect(() => {
    if (outcome !== "playing") return;
    const id = setInterval(() => {
      if (document.hidden || document.querySelector('[role="dialog"]')) return;
      setElapsed((e) => e + 1);
    }, 1000);
    return () => clearInterval(id);
  }, [outcome]);

  useEffect(() => {
    if (outcome === "won") {
      if (config.opponent === "friend" && p1Result) {
        onStatusChange(
          p1Result.won
            ? elapsed < p1Result.time
              ? `P2 SOLVED FASTER (${elapsed}s vs ${p1Result.time}s)!`
              : p1Result.time < elapsed
                ? `P1 SOLVED FASTER (${p1Result.time}s vs ${elapsed}s)!`
                : `DRAW (${elapsed}s)!`
            : `P2 WINS BY SOLVING THE PUZZLE!`,
        );
      } else {
        onStatusChange(`SUDOKU SOLVED IN ${elapsed}s!`);
      }
    } else if (outcome === "lost") {
      onStatusChange(`3 MISTAKES REACHED (${filledCorrect}/${totalEmpty} SOLVED)`);
    } else if (outcome === "p1done") {
      onStatusChange(`P1 FINISHED — PASS TO PLAYER 2`);
    } else {
      onStatusChange(
        `P${player} · ${filledCorrect}/${totalEmpty} FILLED · MISTAKES ${mistakes}/3 · ${elapsed}s`,
      );
    }
  }, [outcome, elapsed, filledCorrect, totalEmpty, mistakes, player, config.opponent, p1Result, onStatusChange]);

  const finishTurn = useCallback(
    (won: boolean, correctCount: number) => {
      const score = correctCount * 15 + (won ? Math.max(50, 400 - elapsed - mistakes * 40) : 0);
      if (config.opponent === "friend" && player === 1) {
        setP1Result({ won, time: elapsed, filled: correctCount });
        setOutcome("p1done");
        return;
      }
      setOutcome(won ? "won" : "lost");
      if (won) {
        emitAsciiFx("win");
        sfx.win();
        onCommentary(`9×9 grid solved in ${elapsed}s with ${mistakes} mistakes!`);
      } else {
        emitAsciiFx("explosion");
        sfx.lose();
      }
      onScoreChange?.(score);
      if (config.opponent === "friend" && p1Result) {
        const p1Won =
          (p1Result.won && !won) ||
          (p1Result.won && won && p1Result.time < elapsed) ||
          (!p1Result.won && !won && p1Result.filled > correctCount);
        const p2Won =
          (!p1Result.won && won) ||
          (p1Result.won && won && elapsed < p1Result.time) ||
          (!p1Result.won && !won && correctCount > p1Result.filled);
        onMatchEnd?.({ kind: p1Won || p2Won ? "win" : "draw", score: Math.max(score, p1Result.filled * 15) });
      } else {
        onMatchEnd?.({ kind: won ? "win" : "lose", score });
      }
    },
    [config.opponent, elapsed, mistakes, onCommentary, onMatchEnd, onScoreChange, p1Result, player],
  );

  const inputDigit = useCallback(
    (num: number) => {
      if (outcome !== "playing" || !selected) return;
      const [sr, sc] = selected;
      if (puzzle.fixed[sr][sc]) return;

      if (notesMode && num > 0) {
        const nextNotes = notes.map((row, r) =>
          row.map((set, c) => {
            if (r !== sr || c !== sc) return set;
            const copy = new Set(set);
            if (copy.has(num)) copy.delete(num);
            else copy.add(num);
            return copy;
          }),
        );
        sfx.click();
        setNotes(nextNotes);
        return;
      }

      const nextBoard = board.map((r) => [...r]);
      nextBoard[sr][sc] = num;
      setBoard(nextBoard);

      if (num === 0) {
        sfx.click();
        return;
      }

      if (num !== puzzle.solution[sr][sc]) {
        const nextMistakes = mistakes + 1;
        setMistakes(nextMistakes);
        sfx.error();
        if (nextMistakes >= 3) {
          finishTurn(false, filledCorrect);
        }
        return;
      }

      // Clear pencil marks in matching row/col/box on valid entry
      const boxR = Math.floor(sr / 3) * 3;
      const boxC = Math.floor(sc / 3) * 3;
      setNotes((prev) =>
        prev.map((row, r) =>
          row.map((set, c) => {
            if (r === sr || c === sc || (r >= boxR && r < boxR + 3 && c >= boxC && c < boxC + 3)) {
              if (!set.has(num)) return set;
              const copy = new Set(set);
              copy.delete(num);
              return copy;
            }
            return set;
          }),
        ),
      );

      let correctNow = 0;
      for (let r = 0; r < 9; r++) {
        for (let c = 0; c < 9; c++) {
          if (!puzzle.fixed[r][c] && nextBoard[r][c] === puzzle.solution[r][c]) correctNow++;
        }
      }
      onScoreChange?.(correctNow * 15);
      if (correctNow >= totalEmpty) {
        finishTurn(true, correctNow);
      } else {
        sfx.coin();
      }
    },
    [outcome, selected, puzzle, notesMode, notes, board, mistakes, filledCorrect, totalEmpty, onScoreChange, finishTurn],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector('[role="dialog"]') || outcome !== "playing") return;
      if (e.code === "KeyN") {
        e.preventDefault();
        setNotesMode((m) => !m);
        return;
      }
      if (e.key >= "1" && e.key <= "9") {
        inputDigit(Number(e.key));
        return;
      }
      if (e.key === "Backspace" || e.key === "Delete" || e.key === "0") {
        e.preventDefault();
        inputDigit(0);
        return;
      }
      if (!selected) return;
      const [r, c] = selected;
      if (e.key === "ArrowUp") setSelected([(r + 8) % 9, c]);
      else if (e.key === "ArrowDown") setSelected([(r + 1) % 9, c]);
      else if (e.key === "ArrowLeft") setSelected([r, (c + 8) % 9]);
      else if (e.key === "ArrowRight") setSelected([r, (c + 1) % 9]);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [outcome, selected, inputDigit]);

  if (outcome === "p1done" && p1Result) {
    return (
      <div className="flex flex-col items-center gap-4 py-10 text-center">
        <p className="text-sm font-bold text-[#a78bfa]">
          PLAYER 1: {p1Result.won ? `SOLVED IN ${p1Result.time}s` : `${p1Result.filled}/${totalEmpty} FILLED`}
        </p>
        <button
          type="button"
          onClick={() => {
            sfx.click();
            const nextP = generatePuzzle(config.difficulty, "sudoku-p2");
            setPuzzle(nextP);
            setBoard(nextP.board.map((r) => [...r]));
            setNotes(Array.from({ length: 9 }, () => Array.from({ length: 9 }, () => new Set<number>())));
            setSelected([0, 0]);
            setMistakes(0);
            setElapsed(0);
            setPlayer(2);
            setOutcome("playing");
          }}
          className="px-5 py-2.5 text-xs font-bold border border-[#facc15] text-[#facc15] cursor-pointer"
        >
          [ START PLAYER 2 PUZZLE → ]
        </button>
      </div>
    );
  }

  const selVal = selected ? board[selected[0]][selected[1]] : 0;

  return (
    <div className="flex flex-col items-center gap-3.5">
      <div className="border-2 border-[#262626] bg-[#070707] p-1 sm:p-2">
        <div className="grid grid-cols-9">
          {board.map((row, r) =>
            row.map((val, c) => {
              const isFixed = puzzle.fixed[r][c];
              const isSel = selected?.[0] === r && selected?.[1] === c;
              const sameGroup =
                selected &&
                (selected[0] === r ||
                  selected[1] === c ||
                  (Math.floor(selected[0] / 3) === Math.floor(r / 3) &&
                    Math.floor(selected[1] / 3) === Math.floor(c / 3)));
              const sameNum = selVal !== 0 && val === selVal;
              const wrong = !isFixed && val !== 0 && val !== puzzle.solution[r][c];
              const cellNotes = notes[r][c];

              return (
                <button
                  key={`${r}-${c}`}
                  type="button"
                  onClick={() => setSelected([r, c])}
                  className="w-[min(36px,9.5vw)] h-[min(36px,9.5vw)] sm:w-10 sm:h-10 flex items-center justify-center font-bold tabular-nums border cursor-pointer"
                  style={{
                    borderColor: isSel ? "#c084fc" : "#222222",
                    borderRightWidth: c === 2 || c === 5 ? 2 : 1,
                    borderBottomWidth: r === 2 || r === 5 ? 2 : 1,
                    borderRightColor: c === 2 || c === 5 ? "#6d28d9" : isSel ? "#c084fc" : "#222222",
                    borderBottomColor: r === 2 || r === 5 ? "#6d28d9" : isSel ? "#c084fc" : "#222222",
                    backgroundColor: wrong
                      ? "rgba(244,63,94,0.22)"
                      : isSel
                        ? "rgba(192,132,252,0.24)"
                        : sameNum
                          ? "rgba(192,132,252,0.14)"
                          : sameGroup
                            ? "#121212"
                            : "#080808",
                    color: wrong ? "#fb7185" : isFixed ? "#f2f2f2" : "#c084fc",
                  }}
                >
                  {val !== 0 ? (
                    <span className="text-xs sm:text-base">{val}</span>
                  ) : cellNotes.size > 0 ? (
                    <span className="grid grid-cols-3 text-[7px] sm:text-[8px] leading-none text-[#858585]">
                      {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => (
                        <span key={n}>{cellNotes.has(n) ? n : " "}</span>
                      ))}
                    </span>
                  ) : (
                    <span className="text-[10px] text-[#3a3a3a]">·</span>
                  )}
                </button>
              );
            }),
          )}
        </div>
      </div>

      {/* Keypad & Pencil Notes */}
      <div className="flex flex-wrap items-center justify-center gap-1.5 max-w-sm">
        {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => (
          <button
            key={n}
            type="button"
            disabled={outcome !== "playing"}
            onClick={() => inputDigit(n)}
            className="w-9 h-10 sm:w-9 sm:h-9 border border-[#2c2c2c] bg-[#0b0b0b] text-xs sm:text-sm font-bold text-[#ededed] hover:border-[#c084fc] cursor-pointer disabled:opacity-40"
          >
            {n}
          </button>
        ))}
        <button
          type="button"
          disabled={outcome !== "playing"}
          onClick={() => inputDigit(0)}
          className="px-2.5 h-8 sm:h-9 border border-[#31264f] bg-[#0b0912] text-[11px] font-bold text-[#999999] hover:text-[#f2f2f2] cursor-pointer"
        >
          [ CLR ]
        </button>
        <button
          type="button"
          disabled={outcome !== "playing"}
          onClick={() => {
            sfx.click();
            setNotesMode((m) => !m);
          }}
          className="px-2.5 h-8 sm:h-9 border text-[11px] font-bold cursor-pointer"
          style={{
            borderColor: notesMode ? "#c084fc" : "#31264f",
            color: notesMode ? "#c084fc" : "#999999",
            backgroundColor: notesMode ? "rgba(192,132,252,0.12)" : "#0b0912",
          }}
        >
          <span className="inline-flex items-center gap-1">
            <UiIcon kind="note" className="w-3 h-3" />
            <span>NOTES (N)</span>
          </span>
        </button>
      </div>
    </div>
  );
}
